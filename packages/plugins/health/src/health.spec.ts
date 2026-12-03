import * as fs from 'fs'
import * as path from 'path'
import { BridgeGlobals, resetBridge, resetPlatform, setPlatform } from '@wearjs/core'
import { BridgeHealth, DevHealth, Health, type HealthSample } from './index'

afterEach(() => {
  resetPlatform()
  resetBridge()
  delete (globalThis as BridgeGlobals).WearAndroidBridge
  delete (globalThis as BridgeGlobals).WearWatchosBridge
})

describe('DevHealth', () => {
  it('keeps a decided permission and answers a new request with the set answer', async () => {
    const dev = new DevHealth()
    dev.permissions.steps = 'denied'
    dev.answer = 'denied'
    await expect(dev.requestPermissions({ read: ['heartRate', 'steps'] })).resolves.toMatchObject({
      heartRate: 'denied',
      steps: 'denied',
    })
    dev.answer = 'granted'
    await expect(
      dev.requestPermissions({ read: ['steps', 'activeEnergy'] }),
    ).resolves.toMatchObject({ steps: 'denied', activeEnergy: 'granted' })
    dev.permissions.heartRate = 'granted'
    await expect(dev.checkPermissions()).resolves.toMatchObject({ heartRate: 'granted' })
  })

  it('grants requested permissions and tracks streaming state', async () => {
    const dev = new DevHealth()
    await expect(dev.checkPermissions()).resolves.toMatchObject({ heartRate: 'prompt' })
    await expect(dev.requestPermissions({ read: ['heartRate', 'steps'] })).resolves.toEqual({
      heartRate: 'granted',
      steps: 'granted',
      activeEnergy: 'prompt',
      dailySteps: 'prompt',
      dailyDistance: 'prompt',
      dailyEnergy: 'prompt',
    })
    await expect(dev.checkPermissions()).resolves.toMatchObject({ steps: 'granted' })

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

  it('records whether the workout is kept: saved unless told otherwise', async () => {
    const dev = new DevHealth()
    await dev.startWorkout({ activity: 'cycling' })
    await dev.endWorkout()
    expect(dev.lastWorkoutSaved).toBe(true)
    await dev.startWorkout({ activity: 'cycling' })
    await dev.endWorkout({ save: false })
    expect(dev.lastWorkoutSaved).toBe(false)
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
      args: { read: ['heartRate', 'activeEnergy'], daily: [] },
    })
    ;(globalThis as BridgeGlobals).__wearNativeResponse?.(
      request.callbackId,
      JSON.stringify({ granted: ['heartRate'] }),
    )
    // A shell that predates daily totals answers without `daily`.
    await expect(call).resolves.toEqual({
      heartRate: 'granted',
      steps: 'prompt',
      activeEnergy: 'denied',
      dailySteps: 'prompt',
      dailyDistance: 'prompt',
      dailyEnergy: 'prompt',
    })
  })

  it('reads a heart rate, null when there is none, and checks maxAgeMs', async () => {
    const messages: string[] = []
    ;(globalThis as BridgeGlobals).WearWatchosBridge = {
      postMessage: message => messages.push(message),
    }
    setPlatform('watchos')
    const plugin = new BridgeHealth()
    await expect(plugin.readHeartRate({ maxAgeMs: 0 })).rejects.toThrow(
      'Health.readHeartRate maxAgeMs must be a positive number of milliseconds',
    )
    const first = plugin.readHeartRate({ maxAgeMs: 600000 })
    await new Promise(resolve => setTimeout(resolve, 0))
    const request = JSON.parse(messages[0])
    expect(request).toMatchObject({ method: 'readHeartRate', args: { maxAgeMs: 600000 } })
    const reading = { bpm: 64, timestamp: 1796200000000, source: 'stored' }
    ;(globalThis as BridgeGlobals).__wearNativeResponse?.(
      request.callbackId,
      JSON.stringify({ reading }),
    )
    await expect(first).resolves.toEqual(reading)
    const second = plugin.readHeartRate()
    await new Promise(resolve => setTimeout(resolve, 0))
    const next = JSON.parse(messages[1])
    expect(next.args).toEqual({})
    ;(globalThis as BridgeGlobals).__wearNativeResponse?.(
      next.callbackId,
      JSON.stringify({ reading: null }),
    )
    await expect(second).resolves.toBeNull()
  })

  it('asks for daily totals of known metrics only', async () => {
    const messages: string[] = []
    ;(globalThis as BridgeGlobals).WearWatchosBridge = {
      postMessage: message => messages.push(message),
    }
    setPlatform('watchos')
    const plugin = new BridgeHealth()
    await expect(plugin.getDailyTotals({ metrics: [] })).rejects.toThrow(
      'Health.getDailyTotals needs metrics from steps, distance, energy',
    )
    await expect(plugin.getDailyTotals({ metrics: ['heartRate' as never] })).rejects.toThrow(
      'Health.getDailyTotals needs metrics',
    )
    const call = plugin.getDailyTotals({ metrics: ['steps', 'energy'] })
    await new Promise(resolve => setTimeout(resolve, 0))
    const request = JSON.parse(messages[0])
    expect(request).toMatchObject({
      method: 'getDailyTotals',
      args: { metrics: ['steps', 'energy'] },
    })
    const totals = { steps: 4200, from: 1796158800000, updatedAt: 1796200000000 }
    ;(globalThis as BridgeGlobals).__wearNativeResponse?.(
      request.callbackId,
      JSON.stringify(totals),
    )
    await expect(call).resolves.toEqual(totals)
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

// A shell that answers each method from `answers`: a result, or a failure
// as `{ error, code }`.
const answeringShell = (
  platform: 'watchos' | 'wearos',
  answers: Record<string, unknown> = {},
): string[] => {
  const methods: string[] = []
  const bridge = {
    postMessage: (raw: string) => {
      const request = JSON.parse(raw)
      methods.push(request.method)
      const answer = answers[request.method] as { error?: string; code?: string } | undefined
      const respond = (globalThis as BridgeGlobals).__wearNativeResponse
      setTimeout(() => {
        if (answer?.error) respond?.(request.callbackId, undefined, answer.error, answer.code)
        else
          respond?.(request.callbackId, answer === undefined ? undefined : JSON.stringify(answer))
      })
    },
  }
  if (platform === 'watchos') (globalThis as BridgeGlobals).WearWatchosBridge = bridge
  else (globalThis as BridgeGlobals).WearAndroidBridge = bridge
  setPlatform(platform)
  return methods
}

describe('BridgeHealth checkPermissions', () => {
  it('asks the Wear OS shell, which checks every permission without asking', async () => {
    const methods = answeringShell('wearos', {
      checkPermissions: {
        heartRate: 'granted',
        steps: 'denied',
        activeEnergy: 'denied',
        dailySteps: 'prompt',
        dailyDistance: 'prompt',
        dailyEnergy: 'prompt',
      },
    })
    await expect(new BridgeHealth().checkPermissions()).resolves.toEqual({
      heartRate: 'granted',
      steps: 'denied',
      activeEnergy: 'denied',
      dailySteps: 'prompt',
      dailyDistance: 'prompt',
      dailyEnergy: 'prompt',
    })
    expect(methods).toEqual(['checkPermissions'])
  })

  it('reads a permission the Wear OS shell leaves out as prompt', async () => {
    answeringShell('wearos', { checkPermissions: { heartRate: 'granted' } })
    await expect(new BridgeHealth().checkPermissions()).resolves.toMatchObject({
      heartRate: 'granted',
      dailyEnergy: 'prompt',
    })
  })

  it('reports what requestPermissions resolved on watchOS, without a native call', async () => {
    const methods = answeringShell('watchos', { requestPermissions: { granted: ['heartRate'] } })
    const plugin = new BridgeHealth()
    await expect(plugin.checkPermissions()).resolves.toMatchObject({ heartRate: 'prompt' })
    await plugin.requestPermissions({ read: ['heartRate'] })
    await expect(plugin.checkPermissions()).resolves.toMatchObject({
      heartRate: 'granted',
      steps: 'prompt',
    })
    expect(methods).toEqual(['requestPermissions'])
  })

  it('falls back to the remembered states when a Wear OS shell has no check call', async () => {
    answeringShell('wearos', {
      checkPermissions: {
        error: 'Health.checkPermissions is not supported',
        code: 'NOT_IMPLEMENTED',
      },
      requestPermissions: { granted: ['steps'] },
    })
    const plugin = new BridgeHealth()
    await plugin.requestPermissions({ read: ['steps', 'heartRate'] })
    await expect(plugin.checkPermissions()).resolves.toMatchObject({
      steps: 'granted',
      heartRate: 'denied',
      activeEnergy: 'prompt',
    })
  })

  it('passes any other failure of the check on', async () => {
    answeringShell('wearos', {
      checkPermissions: { error: 'Health.checkPermissions failed: boom', code: 'NATIVE_ERROR' },
    })
    await expect(new BridgeHealth().checkPermissions()).rejects.toMatchObject({
      code: 'NATIVE_ERROR',
    })
  })
})

describe('BridgeHealth endWorkout', () => {
  it('sends the save option, and an empty object without one', async () => {
    const messages: string[] = []
    ;(globalThis as BridgeGlobals).WearWatchosBridge = {
      postMessage: message => messages.push(message),
    }
    setPlatform('watchos')
    const health = new BridgeHealth()
    void health.endWorkout({ save: false })
    void health.endWorkout()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(JSON.parse(messages[0])).toMatchObject({ method: 'endWorkout', args: { save: false } })
    expect(JSON.parse(messages[1])).toMatchObject({ method: 'endWorkout', args: {} })
  })
})

describe('README', () => {
  const readme = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8')

  it('uses only methods, events and metrics the API has', () => {
    const methods = new Set(Object.getOwnPropertyNames(DevHealth.prototype))
    const used = [...readme.matchAll(/Health\.([a-zA-Z]+)\(/g)].map(m => m[1])
    expect(used.length).toBeGreaterThan(0)
    for (const name of used) expect(methods.has(name)).toBe(true)
    for (const event of ['sample', 'workout']) expect(readme).toContain(`\`${event}\``)
    for (const metric of ['heartRate', 'steps', 'activeEnergy']) expect(readme).toContain(metric)
  })

  it('reports daily totals and a heart rate in development', async () => {
    const dev = new DevHealth()
    await expect(dev.requestPermissions({ daily: ['steps', 'energy'] })).resolves.toMatchObject({
      steps: 'prompt',
      dailySteps: 'granted',
      dailyEnergy: 'granted',
      dailyDistance: 'prompt',
    })
    dev.dailyTotals = { steps: 1234, distance: 900 }
    const totals = await dev.getDailyTotals({ metrics: ['steps', 'energy'] })
    expect(totals.steps).toBe(1234)
    expect(totals).not.toHaveProperty('energy')
    expect(totals).not.toHaveProperty('distance')
    expect(new Date(totals.from).getHours()).toBe(0)
    await expect(dev.readHeartRate()).resolves.toBeNull()
    dev.heartRate = { bpm: 70, timestamp: Date.now() - 120000, source: 'stored' }
    await expect(dev.readHeartRate()).resolves.toMatchObject({ bpm: 70 })
    await expect(dev.readHeartRate({ maxAgeMs: 60000 })).resolves.toBeNull()
  })

  it('runs its quick start against the development fallback', async () => {
    const dev = new DevHealth()
    const permissions = await dev.requestPermissions({ read: ['heartRate'] })
    expect(permissions.heartRate).toBe('granted')
    await dev.startWorkout({ activity: 'running' })
    await dev.startUpdates({ metric: 'heartRate' })
    await dev.stopUpdates({ metric: 'heartRate' })
    await dev.endWorkout()
    expect(dev.workout.active).toBe(false)
  })
})
