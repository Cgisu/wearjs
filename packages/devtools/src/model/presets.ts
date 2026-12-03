import type { EmitPluginEventCommand } from '@wearjs/core/devtools'
import type { ButtonPress, ButtonsPlugin } from '@wearjs/plugin-buttons'
import type { DailyTotals, HealthEvent, HealthSample, WorkoutState } from '@wearjs/plugin-health'
import type { LocationAvailability, LocationEvent, Position } from '@wearjs/plugin-location'
import type { AltitudeReading, AxisBatch, MotionSensor, StepsReading } from '@wearjs/plugin-motion'
import type { NotificationActionEvent, NotificationsEvent } from '@wearjs/plugin-notifications'
import type { PhoneLinkEvent, PhoneMessage, ReachabilityState } from '@wearjs/plugin-phone-link'
import type { SessionEnded, SessionsEvent } from '@wearjs/plugin-sessions'
import type { SignInPlugin } from '@wearjs/plugin-sign-in'

/** One event of a preset, as the plugin's listeners receive it. */
export interface PresetEvent {
  readonly event: string
  readonly data: unknown
}

/** A ready-made plugin event, or a timed sequence of them, that the Bridge panel can send. */
export interface SensorPreset {
  /** Stable id, `<capability>.<name>`. */
  readonly id: string
  /** The plugin name on the bridge (`Health`). */
  readonly plugin: string
  /** The `capabilities` key of wear.config.json that turns the plugin's native handler on. */
  readonly capability: string
  readonly name: string
  /** What it sends, in a few words. */
  readonly summary: string
  /** Events in the run; 1 for a single event. */
  readonly count: number
  /** Milliseconds between two events of a sequence; 0 for a single event. */
  readonly intervalMs: number
  /** Platforms whose watches have the source; absent when every platform has it. */
  readonly platforms?: readonly ('watchos' | 'wearos')[]
  /** The event at `index` (from 0), stamped with `now` (epoch milliseconds). */
  eventAt(index: number, now: number): PresetEvent
}

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

/**
 * The payload of each event of a plugin. The keys must be exactly the
 * plugin's event names `K`: a missing name fails the constraint, and when a
 * name is renamed or removed every payload becomes `never`, so the presets
 * of that plugin stop compiling.
 */
type EventsOf<K extends string, M extends Record<K, unknown>> =
  Equal<keyof M, K> extends true ? M : { [E in keyof M]: never }

type EventName<P extends { addListener(event: never, listener: never): unknown }> = Parameters<
  P['addListener']
>[0]

/** An event without data; the plugins deliver `{}`. */
type NoData = Record<string, never>

/** Event names and payloads of the plugins with native events, from their own types. */
interface PluginEvents {
  Health: EventsOf<
    HealthEvent,
    { sample: HealthSample; workout: WorkoutState; dailyTotals: DailyTotals }
  >
  Location: EventsOf<LocationEvent, { position: Position; availability: LocationAvailability }>
  Motion: EventsOf<
    MotionSensor,
    {
      accelerometer: AxisBatch
      gyroscope: AxisBatch
      steps: StepsReading
      altitude: AltitudeReading
    }
  >
  Buttons: EventsOf<EventName<ButtonsPlugin>, { press: ButtonPress }>
  Sessions: EventsOf<SessionsEvent, { expiring: NoData; ended: SessionEnded }>
  SignIn: EventsOf<EventName<SignInPlugin>, { revoked: NoData }>
  PhoneLink: EventsOf<
    PhoneLinkEvent,
    { message: PhoneMessage; context: PhoneMessage; reachabilityChange: ReachabilityState }
  >
  Notifications: EventsOf<NotificationsEvent, { action: NotificationActionEvent }>
}

type PluginName = keyof PluginEvents

const CAPABILITY: Record<PluginName, string> = {
  Health: 'health',
  Location: 'location',
  Motion: 'motion',
  Buttons: 'buttons',
  Sessions: 'sessions',
  SignIn: 'signIn',
  PhoneLink: 'phoneLink',
  Notifications: 'notifications',
}

interface Definition<P extends PluginName, E extends keyof PluginEvents[P] & string> {
  readonly key: string
  readonly name: string
  readonly summary: string
  readonly event: E
  readonly count?: number
  readonly intervalMs?: number
  readonly platforms?: readonly ('watchos' | 'wearos')[]
  data(index: number, now: number): PluginEvents[P][E]
}

/** One definition per event of the plugin, told apart by `event`, so `data` is typed by it. */
type DefinitionOf<P extends PluginName> = {
  [E in keyof PluginEvents[P] & string]: Definition<P, E>
}[keyof PluginEvents[P] & string]

function preset<P extends PluginName>(plugin: P, definition: DefinitionOf<P>): SensorPreset {
  const count = Math.max(1, Math.floor(definition.count ?? 1))
  return {
    id: `${CAPABILITY[plugin]}.${definition.key}`,
    plugin,
    capability: CAPABILITY[plugin],
    name: definition.name,
    summary: definition.summary,
    count,
    intervalMs: count > 1 ? Math.max(1, definition.intervalMs ?? 1000) : 0,
    ...(definition.platforms ? { platforms: definition.platforms } : {}),
    eventAt: (index, now) => ({ event: definition.event, data: definition.data(index, now) }),
  }
}

const round = (value: number, digits: number): number => {
  const scale = 10 ** digits
  return Math.round(value * scale) / scale
}

/**
 * The walk starts at the Royal Observatory, Greenwich, on the prime meridian:
 * a public landmark, so a recorded session never holds a private place.
 */
export const WALK_ORIGIN = { latitude: 51.4779, longitude: -0.0015 } as const
/** Metres per degree of latitude, near enough for a few metres. */
const METRES_PER_DEGREE = 111_320
const WALK_STEP_M = 3

/** The presets, grouped by plugin in this order. */
export const SENSOR_PRESETS: readonly SensorPreset[] = [
  preset('Health', {
    key: 'heartRateRamp',
    name: 'Heart rate ramp',
    summary: '70 to 150 bpm over 30 s, one sample a second',
    event: 'sample',
    count: 31,
    intervalMs: 1000,
    data: (index, now) => ({
      metric: 'heartRate',
      value: Math.round(70 + (80 * index) / 30),
      timestamp: now,
    }),
  }),
  preset('Health', {
    key: 'heartRate',
    name: 'Heart rate sample',
    summary: 'One sample at 72 bpm',
    event: 'sample',
    data: (_index, now) => ({ metric: 'heartRate', value: 72, timestamp: now }),
  }),
  preset('Health', {
    key: 'steps',
    name: 'Steps',
    summary: 'Step count from 2 to 20, one sample a second',
    event: 'sample',
    count: 10,
    intervalMs: 1000,
    data: (index, now) => ({ metric: 'steps', value: (index + 1) * 2, timestamp: now }),
  }),
  preset('Location', {
    key: 'walk',
    name: 'Short walk',
    summary: `10 positions ${WALK_STEP_M} m apart, heading north from the Royal Observatory, Greenwich, every 2 s`,
    event: 'position',
    count: 10,
    intervalMs: 2000,
    data: (index, now) => ({
      latitude: round(WALK_ORIGIN.latitude + (index * WALK_STEP_M) / METRES_PER_DEGREE, 7),
      longitude: WALK_ORIGIN.longitude,
      accuracy: 5,
      speed: WALK_STEP_M / 2,
      heading: 0,
      timestamp: now,
    }),
  }),
  preset('Location', {
    key: 'availability',
    name: 'Location lost and back',
    summary: 'Unavailable, then available again after 5 s',
    event: 'availability',
    count: 2,
    intervalMs: 5000,
    data: index => ({ available: index > 0 }),
  }),
  preset('Motion', {
    key: 'steps',
    name: 'Step count rises',
    summary: 'Steps from 2 to 20, one reading a second',
    event: 'steps',
    count: 10,
    intervalMs: 1000,
    data: (index, now) => ({ steps: (index + 1) * 2, t: now }),
  }),
  preset('Motion', {
    key: 'altitude',
    name: 'Climb 10 m',
    summary: 'Relative altitude from 0 to 10 m over 10 s',
    event: 'altitude',
    count: 11,
    intervalMs: 1000,
    // Air pressure falls by about 0.012 kPa a metre near sea level.
    data: (index, now) => ({
      relativeAltitude: index,
      pressure: round(101.325 - 0.012 * index, 3),
      t: now,
    }),
  }),
  preset('Buttons', {
    key: 'stem1',
    name: 'Press stem1',
    summary: 'The first multifunction button',
    event: 'press',
    platforms: ['wearos'],
    data: () => ({ button: 'stem1' }),
  }),
  preset('Sessions', {
    key: 'expiring',
    name: 'Session expiring',
    summary: 'The warning before the time limit ends the session',
    event: 'expiring',
    data: () => ({}),
  }),
  preset('Sessions', {
    key: 'ended',
    name: 'Session ended',
    summary: 'Ended by the time limit (reason expired)',
    event: 'ended',
    data: () => ({ reason: 'expired' }),
  }),
  preset('PhoneLink', {
    key: 'message',
    name: 'Message from the phone',
    summary: 'An interactive message with a text field',
    event: 'message',
    data: () => ({ text: 'Hello from the phone' }),
  }),
  preset('Notifications', {
    key: 'tap',
    name: 'Notification tapped',
    summary: 'Action tap on notification dev-1',
    event: 'action',
    data: () => ({ id: 'dev-1', actionId: 'tap', data: {} }),
  }),
  preset('SignIn', {
    key: 'revoked',
    name: 'Credential revoked',
    summary: 'The user stopped using the account with this app',
    event: 'revoked',
    data: () => ({}),
  }),
]

/** The command that sends event `index` of a preset. */
export function presetCommand(
  preset: SensorPreset,
  index: number,
  now: number,
): EmitPluginEventCommand {
  const { event, data } = preset.eventAt(index, now)
  return { type: 'emitPluginEvent', plugin: preset.plugin, event, data }
}

/**
 * How a plugin's presets stand for the connected app:
 * - `ready`: nothing against them
 * - `unused`: the app reports bridge calls but none to this plugin
 * - `off`: the build has the plugin's capability off, so a watch build has no native handler
 * - `unsupported`: the platform's watches do not have the source
 */
export type PresetStatus = 'ready' | 'unused' | 'off' | 'unsupported'

export interface PresetGroup {
  readonly plugin: string
  readonly capability: string
  readonly status: PresetStatus
  /** Short mark for a status other than `ready`. */
  readonly mark?: string
  /** One sentence on the mark. */
  readonly note?: string
  readonly presets: readonly SensorPreset[]
}

export interface PresetContext {
  /** The capabilities the app's build declares (its `hello`); unknown when absent. */
  readonly capabilities?: Readonly<Record<string, boolean>>
  /** The app's platform (its `hello`). */
  readonly platform?: string
  /** Plugins seen in the session's bridge calls and events. */
  readonly seen?: Iterable<string>
  /**
   * Whether the app reports its plugin calls. Apps on a watch do; the
   * development fallbacks in a browser preview do not, so there a plugin
   * that has no calls is not marked as unused.
   */
  readonly reportsCalls?: boolean
}

/** Which plugins the app has called, as `presetGroups` reads it. */
export interface PresetUsage {
  readonly seen: ReadonlySet<string>
  readonly reportsCalls: boolean
}

/**
 * Remembers the plugins the app has called, from bridge calls only: an event
 * the inspector sends does not count as use. What it has seen stays when the
 * calls are cleared, so the marks do not move during a run or after Clear.
 */
export function createPresetUsage(): {
  observe(calls: readonly { readonly plugin: string }[]): PresetUsage
} {
  const seen = new Set<string>()
  let usage: PresetUsage = { seen: new Set(), reportsCalls: false }
  return {
    observe(calls) {
      const before = seen.size
      calls.forEach(call => {
        if (call.plugin !== '') seen.add(call.plugin)
      })
      if (seen.size !== before) {
        usage = { seen: new Set(seen), reportsCalls: true }
      }
      return usage
    },
  }
}

const STATUS_ORDER: readonly PresetStatus[] = ['ready', 'unused', 'off', 'unsupported']

const PLATFORM_TITLE: Record<string, string> = { watchos: 'watchOS', wearos: 'Wear OS' }

/** The presets grouped by plugin: ready plugins first; unused, off and unsupported ones last and marked. */
export function presetGroups(
  presets: readonly SensorPreset[],
  context: PresetContext = {},
): PresetGroup[] {
  const seen = new Set(context.seen ?? [])
  const byPlugin = new Map<string, SensorPreset[]>()
  for (const item of presets) {
    const list = byPlugin.get(item.plugin) ?? []
    list.push(item)
    byPlugin.set(item.plugin, list)
  }
  const groups: PresetGroup[] = []
  byPlugin.forEach((list, plugin) => {
    const capability = list[0].capability
    const platform = context.platform
    const unsupported =
      platform !== undefined &&
      platform in PLATFORM_TITLE &&
      list.every(
        item => item.platforms !== undefined && !item.platforms.includes(platform as never),
      )
    const base = { plugin, capability, presets: list }
    if (unsupported) {
      const title = PLATFORM_TITLE[platform as string]
      groups.push({
        ...base,
        status: 'unsupported',
        mark: `Not on ${title}`,
        note: `${title} watches do not have this source.`,
      })
    } else if (context.capabilities?.[capability] === false) {
      groups.push({
        ...base,
        status: 'off',
        mark: 'Capability off',
        note: `capabilities.${capability} is off in wear.config.json, so a watch build cannot deliver these.`,
      })
    } else if (context.reportsCalls === true && !seen.has(plugin)) {
      groups.push({
        ...base,
        status: 'unused',
        mark: 'Not used yet',
        note: `The app has not called ${plugin} yet.`,
      })
    } else {
      groups.push({ ...base, status: 'ready' })
    }
  })
  return groups
    .map((group, index) => ({ group, index }))
    .sort(
      (a, b) =>
        STATUS_ORDER.indexOf(a.group.status) - STATUS_ORDER.indexOf(b.group.status) ||
        a.index - b.index,
    )
    .map(item => item.group)
}

/** A sequence that is running: `sent` of `total` events are out. */
export interface PresetRun {
  readonly presetId: string
  readonly plugin: string
  readonly name: string
  readonly sent: number
  readonly total: number
}

export type PresetChangeKind = 'sent' | 'started' | 'progress' | 'finished' | 'stopped'

/** What changed: `sent` for a single event, the others for a sequence. */
export interface PresetChange {
  readonly kind: PresetChangeKind
  readonly preset: SensorPreset
  readonly sent: number
}

export interface PresetRunnerOptions {
  send(command: EmitPluginEventCommand): void
  /** Called after every change with the running sequences by plugin. */
  onChange?(runs: ReadonlyMap<string, PresetRun>, change: PresetChange): void
  /** Defaults to `Date.now`. */
  now?(): number
  /** Defaults to `setTimeout` / `clearTimeout`. */
  setTimer?(callback: () => void, ms: number): unknown
  clearTimer?(handle: unknown): void
}

export interface PresetRunner {
  /** Send a preset: a single event now, or the first event of a sequence and the rest on a timer. Stops the plugin's running sequence first. */
  start(preset: SensorPreset): void
  /** Stop the plugin's running sequence, if any. */
  stop(plugin: string): void
  stopAll(): void
  /** The running sequences by plugin. */
  running(): ReadonlyMap<string, PresetRun>
}

/** Runs presets: at most one sequence per plugin at a time. */
export function createPresetRunner(options: PresetRunnerOptions): PresetRunner {
  const now = options.now ?? (() => Date.now())
  const setTimer =
    options.setTimer ?? ((callback: () => void, ms: number): unknown => setTimeout(callback, ms))
  const clearTimer =
    options.clearTimer ??
    ((handle: unknown): void => clearTimeout(handle as ReturnType<typeof setTimeout>))
  interface Active {
    preset: SensorPreset
    sent: number
    timer: unknown
  }
  const active = new Map<string, Active>()
  let runs: ReadonlyMap<string, PresetRun> = new Map()

  const publish = (change: PresetChange): void => {
    const next = new Map<string, PresetRun>()
    active.forEach((item, plugin) =>
      next.set(plugin, {
        presetId: item.preset.id,
        plugin,
        name: item.preset.name,
        sent: item.sent,
        total: item.preset.count,
      }),
    )
    runs = next
    options.onChange?.(runs, change)
  }

  const sendAt = (preset: SensorPreset, index: number): void => {
    options.send(presetCommand(preset, index, now()))
  }

  const tick = (plugin: string, item: Active): void => {
    if (active.get(plugin) !== item) {
      return
    }
    sendAt(item.preset, item.sent)
    item.sent += 1
    if (item.sent >= item.preset.count) {
      active.delete(plugin)
      publish({ kind: 'finished', preset: item.preset, sent: item.sent })
      return
    }
    item.timer = setTimer(() => tick(plugin, item), item.preset.intervalMs)
    publish({ kind: 'progress', preset: item.preset, sent: item.sent })
  }

  const stop = (plugin: string): void => {
    const item = active.get(plugin)
    if (!item) {
      return
    }
    clearTimer(item.timer)
    active.delete(plugin)
    publish({ kind: 'stopped', preset: item.preset, sent: item.sent })
  }

  return {
    start(preset) {
      stop(preset.plugin)
      if (preset.count <= 1) {
        sendAt(preset, 0)
        publish({ kind: 'sent', preset, sent: 1 })
        return
      }
      const item: Active = { preset, sent: 0, timer: undefined }
      active.set(preset.plugin, item)
      sendAt(preset, 0)
      item.sent = 1
      item.timer = setTimer(() => tick(preset.plugin, item), preset.intervalMs)
      publish({ kind: 'started', preset, sent: 1 })
    },
    stop,
    stopAll() {
      Array.from(active.keys()).forEach(stop)
    },
    running: () => runs,
  }
}
