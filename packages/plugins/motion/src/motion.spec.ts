import { BridgeGlobals, getBridge, resetBridge, resetPlatform, setPlatform } from '@wearjs/core'
import { fakeHost } from '../../../../test-support/fake-host'
import {
  BridgeMotion,
  DevMotion,
  MAX_RATE_HZ,
  Motion,
  STANDARD_GRAVITY,
  type AxisBatch,
} from './index'

afterEach(() => {
  resetPlatform()
  resetBridge()
  delete (globalThis as BridgeGlobals).WearAndroidBridge
  delete (globalThis as BridgeGlobals).WearWatchosBridge
})

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

const fakeShell = (platform: 'watchos' | 'wearos', results: Record<string, unknown> = {}) => {
  const calls: { method: string; args: unknown }[] = []
  const bridge = fakeHost(request => {
    calls.push({ method: request.method, args: request.args })
    const result = results[request.method] as { error?: string; code?: string } | undefined
    const respond = (globalThis as BridgeGlobals).__wearNativeResponse
    setTimeout(() => {
      // `{ error, code }` answers with a failure.
      if (result?.error)
        respond?.(request.callbackId, undefined, result.code ?? 'NATIVE_ERROR', result.error)
      else respond?.(request.callbackId, result === undefined ? undefined : JSON.stringify(result))
    })
  })
  if (platform === 'watchos') (globalThis as BridgeGlobals).WearWatchosBridge = bridge
  else (globalThis as BridgeGlobals).WearAndroidBridge = bridge
  setPlatform(platform)
  return calls
}

describe('BridgeMotion', () => {
  // registerPlugin resolves once and caches, so the singleton is exercised here only.
  it('routes the singleton through the native bridge on a watch', async () => {
    const availability = { accelerometer: true, gyroscope: true, steps: true, altitude: false }
    const calls = fakeShell('wearos', { getAvailability: availability })
    await expect(Motion.getAvailability()).resolves.toEqual(availability)
    expect(calls).toEqual([{ method: 'getAvailability', args: {} }])
  })

  it('checks the permission in the shell on a watch, without asking', async () => {
    for (const platform of ['watchos', 'wearos'] as const) {
      const calls = fakeShell(platform, { checkPermissions: { display: 'denied' } })
      await expect(new BridgeMotion().checkPermissions()).resolves.toEqual({ motion: 'denied' })
      expect(calls).toEqual([{ method: 'checkPermissions', args: {} }])
      resetBridge()
    }
  })

  it('falls back to what requestPermissions resolved when the shell has no check call', async () => {
    const calls = fakeShell('watchos', {
      checkPermissions: {
        error: 'Motion.checkPermissions is not supported',
        code: 'NOT_IMPLEMENTED',
      },
      requestPermissions: { display: 'granted' },
    })
    const plugin = new BridgeMotion()
    await expect(plugin.checkPermissions()).resolves.toEqual({ motion: 'prompt' })
    await plugin.requestPermissions()
    await expect(plugin.checkPermissions()).resolves.toEqual({ motion: 'granted' })
    expect(calls.map(call => call.method)).toEqual([
      'checkPermissions',
      'requestPermissions',
      'checkPermissions',
    ])
  })

  it('passes any other failure of the check on', async () => {
    fakeShell('wearos', {
      checkPermissions: { error: 'Motion.checkPermissions failed: boom', code: 'NATIVE_ERROR' },
    })
    await expect(new BridgeMotion().checkPermissions()).rejects.toMatchObject({
      code: 'NATIVE_ERROR',
    })
  })

  it('sends a rate only for the axis sensors and checks it first', async () => {
    const calls = fakeShell('wearos')
    const plugin = new BridgeMotion()
    await plugin.startUpdates({ sensor: 'accelerometer' })
    await plugin.startUpdates({ sensor: 'gyroscope', hz: 25 })
    await plugin.startUpdates({ sensor: 'steps', hz: 25 })
    await plugin.stopUpdates({ sensor: 'gyroscope' })
    await expect(
      plugin.startUpdates({ sensor: 'accelerometer', hz: MAX_RATE_HZ + 1 }),
    ).rejects.toThrow(`Motion.startUpdates hz must be above 0 and at most ${MAX_RATE_HZ}`)
    await expect(plugin.startUpdates({ sensor: 'compass' as never })).rejects.toThrow(
      'Motion.startUpdates needs a sensor from accelerometer, gyroscope, steps, altitude',
    )
    expect(calls).toEqual([
      { method: 'startUpdates', args: { sensor: 'accelerometer', hz: 10 } },
      { method: 'startUpdates', args: { sensor: 'gyroscope', hz: 25 } },
      { method: 'startUpdates', args: { sensor: 'steps' } },
      { method: 'stopUpdates', args: { sensor: 'gyroscope' } },
    ])
  })

  it('turns watchOS acceleration from g into m/s² and leaves Wear OS values alone', async () => {
    const batch = { samples: [{ x: 0, y: 0.5, z: -1, t: 1 }] }
    for (const [platform, factor] of [
      ['watchos', STANDARD_GRAVITY],
      ['wearos', 1],
    ] as const) {
      fakeShell(platform)
      const received: AxisBatch[] = []
      await new BridgeMotion().addListener('accelerometer', data => received.push(data))
      ;(globalThis as BridgeGlobals).__wearNativeEvent?.(
        'Motion',
        'accelerometer',
        JSON.stringify(batch),
      )
      await flush()
      expect(received[0].samples[0]).toEqual({ x: 0, y: 0.5 * factor, z: -1 * factor, t: 1 })
      resetBridge()
    }
  })

  it('scales watchOS acceleration once for every listener, without changing the event', async () => {
    fakeShell('watchos')
    const plugin = new BridgeMotion()
    const first: AxisBatch[] = []
    const second: AxisBatch[] = []
    await plugin.addListener('accelerometer', data => first.push(data))
    await plugin.addListener('accelerometer', data => second.push(data))
    const raw: unknown[] = []
    getBridge().addListener('Motion', 'accelerometer', data => raw.push(data))
    ;(globalThis as BridgeGlobals).__wearNativeEvent?.(
      'Motion',
      'accelerometer',
      JSON.stringify({ samples: [{ x: 1, y: 0, z: 0, t: 1 }] }),
    )
    await flush()
    expect(first[0].samples[0].x).toBe(STANDARD_GRAVITY)
    expect(second[0].samples[0].x).toBe(STANDARD_GRAVITY)
    expect(raw).toEqual([{ samples: [{ x: 1, y: 0, z: 0, t: 1 }] }])
  })

  it('passes gyroscope, steps and altitude through unchanged', async () => {
    fakeShell('watchos')
    const plugin = new BridgeMotion()
    const seen: unknown[] = []
    await plugin.addListener('gyroscope', data => seen.push(data))
    await plugin.addListener('steps', data => seen.push(data))
    const gyro = { samples: [{ x: 0.1, y: 0.2, z: 0.3, t: 2 }] }
    ;(globalThis as BridgeGlobals).__wearNativeEvent?.('Motion', 'gyroscope', JSON.stringify(gyro))
    ;(globalThis as BridgeGlobals).__wearNativeEvent?.('Motion', 'steps', '{"steps":12,"t":3}')
    await flush()
    expect(seen).toEqual([gyro, { steps: 12, t: 3 }])
  })
})

describe('DevMotion', () => {
  it('answers a prompt with the set answer and keeps a decided permission', async () => {
    const dev = new DevMotion()
    dev.answer = 'denied'
    await expect(dev.requestPermissions()).resolves.toEqual({ motion: 'denied' })
    dev.answer = 'granted'
    await expect(dev.requestPermissions()).resolves.toEqual({ motion: 'denied' })
    dev.permission = 'granted'
    await expect(dev.checkPermissions()).resolves.toEqual({ motion: 'granted' })
  })

  it('records started sensors, rejects a missing one, and emits readings', async () => {
    const dev = new DevMotion()
    await expect(dev.checkPermissions()).resolves.toEqual({ motion: 'prompt' })
    await expect(dev.requestPermissions()).resolves.toEqual({ motion: 'granted' })
    await expect(dev.checkPermissions()).resolves.toEqual({ motion: 'granted' })
    await dev.startUpdates({ sensor: 'accelerometer', hz: 20 })
    await dev.startUpdates({ sensor: 'steps' })
    expect([...dev.running]).toEqual([
      ['accelerometer', 20],
      ['steps', undefined],
    ])
    dev.available.altitude = false
    await expect(dev.startUpdates({ sensor: 'altitude' })).rejects.toThrow(
      'Motion.startUpdates failed: this watch has no altitude sensor',
    )
    const readings: unknown[] = []
    await dev.addListener('altitude', data => readings.push(data))
    dev.emit('altitude', { relativeAltitude: 1.5, pressure: 101.2, t: 4 })
    expect(readings).toEqual([{ relativeAltitude: 1.5, pressure: 101.2, t: 4 }])
    await dev.stopUpdates({ sensor: 'steps' })
    expect(dev.running.has('steps')).toBe(false)
  })
})
