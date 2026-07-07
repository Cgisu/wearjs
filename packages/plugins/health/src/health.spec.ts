import { BridgeGlobals, resetBridge, resetPlatform, setPlatform } from '@wearjs/core'
import { BridgeHealth, DevHealth, Health, type HealthSample } from './index'

afterEach(() => {
  resetPlatform()
  resetBridge()
  delete (globalThis as BridgeGlobals).WearAndroidBridge
  delete (globalThis as BridgeGlobals).WearWatchosBridge
})

describe('DevHealth', () => {
  it('grants requested permissions and tracks streaming state', async () => {
    const dev = new DevHealth()
    await expect(dev.requestPermissions({ read: ['heartRate', 'steps'] })).resolves.toEqual({
      granted: ['heartRate', 'steps'],
    })

    await dev.startUpdates({ metric: 'heartRate' })
    expect(dev.streaming.has('heartRate')).toBe(true)
    await dev.stopUpdates({ metric: 'heartRate' })
    expect(dev.streaming.has('heartRate')).toBe(false)
  })

  it('emits workout state on start and end', async () => {
    const dev = new DevHealth()
    const states: boolean[] = []
    await dev.addListener('workout', data => states.push(data.active))

    await dev.startWorkout({ activity: 'running' })
    expect(dev.workout).toEqual({ active: true, activity: 'running' })
    await dev.endWorkout()
    expect(dev.workout).toEqual({ active: false })
    expect(states).toEqual([true, false])
  })

  it('delivers simulated samples to listeners and stops on remove', async () => {
    const dev = new DevHealth()
    const samples: HealthSample[] = []
    const handle = await dev.addListener('sample', data => samples.push(data))

    dev.emit('sample', { metric: 'heartRate', value: 72, timestamp: 1000 })
    dev.emit('sample', { metric: 'heartRate', value: 74, timestamp: 2000 })
    expect(samples).toEqual([
      { metric: 'heartRate', value: 72, timestamp: 1000 },
      { metric: 'heartRate', value: 74, timestamp: 2000 },
    ])

    handle.remove()
    dev.emit('sample', { metric: 'heartRate', value: 76, timestamp: 3000 })
    expect(samples).toHaveLength(2)
  })
})

// registerPlugin caches the resolved implementation, so the Health singleton
// is used in exactly one test; the bridge mechanics use fresh BridgeHealth
// instances (see the phone-link suite for the same pattern).
describe('Health registry', () => {
  it('routes the singleton through the native bridge on a watch platform', async () => {
    const messages: string[] = []
    ;(globalThis as BridgeGlobals).WearAndroidBridge = {
      postMessage: message => messages.push(message),
    }
    setPlatform('wearos')

    const call = Health.startUpdates({ metric: 'heartRate' })
    await new Promise(resolve => setTimeout(resolve, 0)) // registry resolves lazily
    const request = JSON.parse(messages[0])
    expect(request).toMatchObject({
      plugin: 'Health',
      method: 'startUpdates',
      args: { metric: 'heartRate' },
    })
    ;(globalThis as BridgeGlobals).__wearNativeResponse?.(request.callbackId)
    await expect(call).resolves.toBeUndefined()
  })
})

describe('BridgeHealth', () => {
  it('resolves requestPermissions from the native response', async () => {
    const messages: string[] = []
    ;(globalThis as BridgeGlobals).WearWatchosBridge = {
      postMessage: message => messages.push(message),
    }
    setPlatform('watchos')

    const call = new BridgeHealth().requestPermissions({ read: ['heartRate', 'activeEnergy'] })
    await new Promise(resolve => setTimeout(resolve, 0))
    const request = JSON.parse(messages[0])
    expect(request).toMatchObject({
      plugin: 'Health',
      method: 'requestPermissions',
      args: { read: ['heartRate', 'activeEnergy'] },
    })
    ;(globalThis as BridgeGlobals).__wearNativeResponse?.(
      request.callbackId,
      JSON.stringify({ granted: ['heartRate'] }),
    )
    await expect(call).resolves.toEqual({ granted: ['heartRate'] })
  })

  it('routes native sample events to addListener subscribers', async () => {
    ;(globalThis as BridgeGlobals).WearAndroidBridge = {
      postMessage: () => undefined,
    }
    setPlatform('wearos')

    const samples: HealthSample[] = []
    await new BridgeHealth().addListener('sample', data => samples.push(data))
    ;(globalThis as BridgeGlobals).__wearNativeEvent?.(
      'Health',
      'sample',
      JSON.stringify({ metric: 'heartRate', value: 68, timestamp: 4200 }),
    )
    expect(samples).toEqual([{ metric: 'heartRate', value: 68, timestamp: 4200 }])
  })
})
