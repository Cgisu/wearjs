import { resetDevPluginEvents, setPlatform } from '@wearjs/core'
import type { EmitPluginEventCommand } from '@wearjs/core/devtools'
import { Buttons } from '@wearjs/plugin-buttons'
import { Health } from '@wearjs/plugin-health'
import { Location } from '@wearjs/plugin-location'
import { Motion } from '@wearjs/plugin-motion'
import { Notifications } from '@wearjs/plugin-notifications'
import { PhoneLink } from '@wearjs/plugin-phone-link'
import { Sessions } from '@wearjs/plugin-sessions'
import { SignIn } from '@wearjs/plugin-sign-in'
import {
  createPresetRunner,
  createPresetUsage,
  presetCommand,
  presetGroups,
  SENSOR_PRESETS,
  WALK_ORIGIN,
} from './presets'
import type { PresetChange, PresetRun, SensorPreset } from './presets'

const byId = (id: string): SensorPreset => {
  const found = SENSOR_PRESETS.find(item => item.id === id)
  if (!found) throw new Error(`no preset ${id}`)
  return found
}
const all = (item: SensorPreset, start = 1000) =>
  Array.from({ length: item.count }, (_, index) => item.eventAt(index, start + index))

describe('sensor presets', () => {
  it('have unique ids named after their capability', () => {
    const ids = SENSOR_PRESETS.map(item => item.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const item of SENSOR_PRESETS) {
      expect(item.id.startsWith(`${item.capability}.`)).toBe(true)
      expect(item.name).not.toBe('')
      expect(item.summary).not.toBe('')
    }
  })

  it('give a sequence an interval and a single event none', () => {
    for (const item of SENSOR_PRESETS) {
      if (item.count > 1) expect(item.intervalMs).toBeGreaterThan(0)
      else expect(item.intervalMs).toBe(0)
    }
  })

  it('cover the plugins that have native events', () => {
    expect(Array.from(new Set(SENSOR_PRESETS.map(item => item.plugin)))).toEqual([
      'Health',
      'Location',
      'Motion',
      'Buttons',
      'Sessions',
      'PhoneLink',
      'Notifications',
      'SignIn',
    ])
  })

  it('ramp the heart rate from 70 to 150 bpm over 30 s, one sample a second', () => {
    const ramp = byId('health.heartRateRamp')
    expect(ramp).toMatchObject({ plugin: 'Health', count: 31, intervalMs: 1000 })
    const events = all(ramp)
    expect(events.every(item => item.event === 'sample')).toBe(true)
    const values = events.map(item => (item.data as { value: number }).value)
    expect(values[0]).toBe(70)
    expect(values[30]).toBe(150)
    expect(values.every((value, index) => index === 0 || value >= values[index - 1])).toBe(true)
    expect(events[3].data).toEqual({ metric: 'heartRate', value: 78, timestamp: 1003 })
  })

  it('walk north from the labelled public origin a few metres a step', () => {
    const walk = byId('location.walk')
    expect(walk.summary).toContain('Royal Observatory, Greenwich')
    const positions = all(walk).map(item => item.data as { latitude: number; longitude: number })
    expect(positions[0]).toMatchObject(WALK_ORIGIN)
    for (let index = 1; index < positions.length; index++) {
      const metres = (positions[index].latitude - positions[index - 1].latitude) * 111_320
      expect(metres).toBeGreaterThan(2)
      expect(metres).toBeLessThan(5)
      expect(positions[index].longitude).toBe(WALK_ORIGIN.longitude)
    }
    expect(all(walk)[0].data).toMatchObject({ accuracy: 5, timestamp: 1000 })
  })

  it('lose the location and bring it back', () => {
    expect(all(byId('location.availability')).map(item => item.data)).toEqual([
      { available: false },
      { available: true },
    ])
  })

  it('build the emitPluginEvent command of an event', () => {
    expect(presetCommand(byId('buttons.stem1'), 0, 5)).toEqual({
      type: 'emitPluginEvent',
      plugin: 'Buttons',
      event: 'press',
      data: { button: 'stem1' },
    })
  })
})

describe('presetGroups', () => {
  const order = (groups: ReturnType<typeof presetGroups>) =>
    groups.map(group => `${group.plugin}:${group.status}`)

  it('keeps the order and marks nothing when nothing is known', () => {
    const groups = presetGroups(SENSOR_PRESETS)
    expect(groups.every(group => group.status === 'ready' && group.mark === undefined)).toBe(true)
    expect(groups[0].plugin).toBe('Health')
    expect(groups[0].presets.map(item => item.id)).toEqual([
      'health.heartRateRamp',
      'health.heartRate',
      'health.steps',
    ])
  })

  it('lists plugins whose capability is off last, marked', () => {
    const groups = presetGroups(SENSOR_PRESETS, {
      capabilities: { health: false, location: true, motion: true },
    })
    expect(order(groups).slice(-1)).toEqual(['Health:off'])
    expect(groups[groups.length - 1]).toMatchObject({
      mark: 'Capability off',
      note: expect.stringContaining('capabilities.health'),
    })
    expect(groups[0].plugin).toBe('Location')
  })

  it('marks unused plugins only when the app reports its calls', () => {
    const context = { seen: ['Health', 'Haptics'], capabilities: { signIn: false } }
    expect(presetGroups(SENSOR_PRESETS, context).filter(g => g.status === 'unused')).toEqual([])
    const groups = presetGroups(SENSOR_PRESETS, { ...context, reportsCalls: true })
    expect(order(groups)).toEqual([
      'Health:ready',
      'Location:unused',
      'Motion:unused',
      'Buttons:unused',
      'Sessions:unused',
      'PhoneLink:unused',
      'Notifications:unused',
      'SignIn:off',
    ])
    expect(groups[1]).toMatchObject({ mark: 'Not used yet' })
  })

  it('marks presets a platform does not have', () => {
    const watch = presetGroups(SENSOR_PRESETS, { platform: 'watchos' })
    expect(order(watch).slice(-1)).toEqual(['Buttons:unsupported'])
    expect(watch[watch.length - 1].mark).toBe('Not on watchOS')
    for (const platform of ['wearos', 'dev']) {
      expect(presetGroups(SENSOR_PRESETS, { platform }).every(g => g.status === 'ready')).toBe(true)
    }
  })
})

describe('createPresetUsage', () => {
  it('counts calls only, and keeps what it saw when the calls are cleared', () => {
    const usage = createPresetUsage()
    expect(usage.observe([])).toEqual({ seen: new Set(), reportsCalls: false })
    const first = usage.observe([{ plugin: 'Haptics' }, { plugin: 'Health' }])
    expect(first).toEqual({ seen: new Set(['Haptics', 'Health']), reportsCalls: true })
    expect(usage.observe([{ plugin: 'Health' }])).toBe(first)
    expect(usage.observe([])).toBe(first)
    expect(usage.observe([{ plugin: 'Motion' }]).seen).toEqual(
      new Set(['Haptics', 'Health', 'Motion']),
    )
  })

  it('does not take a call the tools answered as a sign that the app reports its calls', () => {
    const usage = createPresetUsage()
    const answered = usage.observe([{ plugin: 'Storage', simulated: true }])
    expect(answered).toEqual({ seen: new Set(['Storage']), reportsCalls: false })
    expect(presetGroups(SENSOR_PRESETS, answered).some(group => group.status === 'unused')).toBe(
      false,
    )
    expect(usage.observe([{ plugin: 'Storage', simulated: true }, { plugin: 'Haptics' }])).toEqual({
      seen: new Set(['Storage', 'Haptics']),
      reportsCalls: true,
    })
  })

  it('keeps a plugin marked while the inspector sends it events', () => {
    const usage = createPresetUsage().observe([{ plugin: 'Haptics' }])
    const groups = presetGroups(SENSOR_PRESETS, usage)
    expect(groups.find(group => group.plugin === 'Health')?.status).toBe('unused')
  })
})

describe('createPresetRunner', () => {
  beforeEach(() => jest.useFakeTimers({ now: 10_000 }))
  afterEach(() => jest.useRealTimers())

  const make = () => {
    const sent: EmitPluginEventCommand[] = []
    const changes: PresetChange[] = []
    let runs: ReadonlyMap<string, PresetRun> = new Map()
    const runner = createPresetRunner({
      send: command => sent.push(command),
      onChange: (next, change) => {
        runs = next
        changes.push(change)
      },
    })
    return { runner, sent, changes, runs: () => runs }
  }

  it('sends the first event at once and the rest one interval apart, with progress', () => {
    const { runner, sent, changes, runs } = make()
    runner.start(byId('health.heartRateRamp'))
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ plugin: 'Health', event: 'sample' })
    expect((sent[0].data as { timestamp: number }).timestamp).toBe(10_000)
    expect(runs().get('Health')).toEqual({
      presetId: 'health.heartRateRamp',
      plugin: 'Health',
      name: 'Heart rate ramp',
      sent: 1,
      total: 31,
    })
    jest.advanceTimersByTime(999)
    expect(sent).toHaveLength(1)
    jest.advanceTimersByTime(1)
    expect(sent).toHaveLength(2)
    expect((sent[1].data as { timestamp: number }).timestamp).toBe(11_000)
    expect(runs().get('Health')?.sent).toBe(2)
    jest.advanceTimersByTime(29_000)
    expect(sent).toHaveLength(31)
    expect((sent[30].data as { value: number }).value).toBe(150)
    expect(runs().size).toBe(0)
    expect(runner.running().size).toBe(0)
    expect(changes[0].kind).toBe('started')
    expect(changes[changes.length - 1]).toMatchObject({ kind: 'finished', sent: 31 })
    jest.advanceTimersByTime(10_000)
    expect(sent).toHaveLength(31)
  })

  it('stops a sequence', () => {
    const { runner, sent, changes } = make()
    runner.start(byId('location.walk'))
    jest.advanceTimersByTime(4000)
    runner.stop('Location')
    expect(sent).toHaveLength(3)
    expect(changes[changes.length - 1]).toMatchObject({ kind: 'stopped', sent: 3 })
    jest.advanceTimersByTime(60_000)
    expect(sent).toHaveLength(3)
    expect(runner.running().size).toBe(0)
    runner.stop('Location')
    expect(changes).toHaveLength(4)
  })

  it('runs one sequence per plugin: a new one replaces the running one', () => {
    const { runner, sent, changes } = make()
    runner.start(byId('health.heartRateRamp'))
    runner.start(byId('health.steps'))
    expect(changes.map(change => change.kind)).toEqual(['started', 'stopped', 'started'])
    jest.advanceTimersByTime(60_000)
    const steps = sent.slice(1).map(command => (command.data as { metric: string }).metric)
    expect(steps).toHaveLength(10)
    expect(steps.every(metric => metric === 'steps')).toBe(true)
  })

  it('runs sequences of different plugins side by side and stops them all', () => {
    const { runner, sent } = make()
    runner.start(byId('health.heartRateRamp'))
    runner.start(byId('motion.altitude'))
    expect(Array.from(runner.running().keys())).toEqual(['Health', 'Motion'])
    jest.advanceTimersByTime(2000)
    expect(sent).toHaveLength(6)
    runner.stopAll()
    expect(runner.running().size).toBe(0)
    jest.advanceTimersByTime(60_000)
    expect(sent).toHaveLength(6)
  })

  it('sends a single event without a run', () => {
    const { runner, sent, changes } = make()
    runner.start(byId('signIn.revoked'))
    expect(sent).toEqual([
      { type: 'emitPluginEvent', plugin: 'SignIn', event: 'revoked', data: {} },
    ])
    expect(changes).toEqual([expect.objectContaining({ kind: 'sent', sent: 1 })])
    expect(runner.running().size).toBe(0)
  })

  it('stops the running sequence of the plugin before a single event', () => {
    const { runner, sent } = make()
    runner.start(byId('health.heartRateRamp'))
    runner.start(byId('health.heartRate'))
    expect(runner.running().size).toBe(0)
    jest.advanceTimersByTime(5000)
    expect(sent).toHaveLength(2)
  })
})

// Each preset sent the way the inspector sends it reaches the listeners of
// the plugin's development fallback with the data the plugin's types define.
describe('presets and the plugins', () => {
  const g = globalThis as { __WEAR_DEV__?: boolean; __WEAR_DEVTOOLS__?: unknown }
  const send = (command: EmitPluginEventCommand): void =>
    (g.__WEAR_DEVTOOLS__ as { send(command: unknown): void }).send(command)

  type Listening = (event: string, listener: (data?: unknown) => void) => Promise<unknown>
  const plugins: Record<string, unknown> = {
    Health,
    Location,
    Motion,
    Buttons,
    Sessions,
    PhoneLink,
    Notifications,
    SignIn,
  }

  beforeAll(() => {
    g.__WEAR_DEV__ = true
    setPlatform('dev')
  })
  afterAll(() => {
    resetDevPluginEvents()
    delete g.__WEAR_DEV__
  })

  it.each(SENSOR_PRESETS.map(item => [item.id, item] as const))(
    '%s reaches the development fallback',
    async (_id, item) => {
      const listener = jest.fn()
      const addListener = (plugins[item.plugin] as { addListener: Listening }).addListener
      const handle = (await addListener(item.eventAt(0, 0).event, listener)) as {
        remove(): void
      }
      const command = presetCommand(item, 0, 42)
      send(command)
      handle.remove()
      expect(listener).toHaveBeenCalledTimes(1)
      // Every plugin hands the listener the event's data; an event without data is {}.
      expect(listener).toHaveBeenCalledWith(command.data)
    },
  )
})
