import {
  EventEmitter,
  createBridgePlugin,
  describePlugin,
  getPlatform,
  invalidArgument,
  onDevPluginEvent,
  registerPlugin,
  type PermissionState,
  type PluginListenerHandle,
} from '@wearjs/core'
import { FALLBACK_FAILURES } from './fallback-failures'
import { HEALTH_FAILURES } from './failures'

/**
 * Health metrics streamed as samples. Values are normalized in JS so app
 * code reads one unit per metric on every platform:
 * - `heartRate` — beats per minute
 * - `steps` — cumulative count since the workout started (or since
 *   `startUpdates`, outside a workout)
 * - `activeEnergy` — cumulative kilocalories, counted the same way; on
 *   Wear OS the platform's figure includes basal energy
 */
export type HealthMetric = 'heartRate' | 'steps' | 'activeEnergy'

/** Workout activity types, mapped to native workout configurations. */
export type WorkoutActivity = 'running' | 'walking' | 'cycling' | 'swimming' | 'other'

export interface HealthSample {
  metric: HealthMetric
  /** bpm, step count, or kcal — the unit implied by `metric`. */
  value: number
  /** Epoch milliseconds when the sample was measured. */
  timestamp: number
}

/**
 * The state of the workout session: `{ active: false }` without one, and
 * `{ active: true, activity, paused }` while one runs. `paused` is the state
 * the platform last reported.
 */
export interface WorkoutState {
  active: boolean
  activity?: WorkoutActivity
  /** Whether the workout is paused; present while `active`. */
  paused?: boolean
}

/** A workout state as a shell sends it, in the documented shape. */
const workoutState = (raw: unknown): WorkoutState => {
  const data = (raw ?? {}) as Partial<WorkoutState>
  if (data.active !== true) return { active: false }
  return { active: true, activity: data.activity ?? 'other', paused: data.paused === true }
}

/**
 * Totals for the current day (from local midnight):
 * - `steps` — step count
 * - `distance` — meters walked or run
 * - `energy` — kilocalories burned in all, resting energy included (active
 *   plus basal on watchOS; the platform's daily calories on Wear OS)
 */
export type DailyMetric = 'steps' | 'distance' | 'energy'

/**
 * Every {@link DailyMetric}. `getDailyTotals` rejects a `metrics` list that is
 * empty or names anything outside it with `INVALID_ARGUMENT`.
 */
export const DAILY_METRICS: readonly DailyMetric[] = ['steps', 'distance', 'energy']

/** Today's totals. A metric without a value yet is absent. */
export interface DailyTotals {
  steps?: number
  distance?: number
  energy?: number
  /** Epoch milliseconds of the local midnight the totals count from. */
  from: number
  /** Epoch milliseconds when the values were last brought up to date. */
  updatedAt: number
}

/** A heart rate the platform has measured. */
export interface HeartRateReading {
  /** Beats per minute, rounded. */
  bpm: number
  /** Epoch milliseconds when it was measured. */
  timestamp: number
  /**
   * `stored`: the newest sample the watch recorded on its own schedule
   * (watchOS); `measured`: read from the sensor for this call (Wear OS), or
   * the live value of a running stream or workout.
   */
  source: 'stored' | 'measured'
}

/**
 * Events pushed from native, with what each delivers:
 * - `sample`: a new {@link HealthSample} for a metric with live updates
 * - `workout`: the workout session started, ended, paused or resumed
 *   ({@link WorkoutState}), whether the app or the system changed it
 * - `dailyTotals`: new {@link DailyTotals} while the app is in front (Wear OS
 *   delivers them in batches; watchOS when the store changes)
 */
export interface HealthEvents {
  sample: HealthSample
  workout: WorkoutState
  dailyTotals: DailyTotals
}

/** The name of a {@link HealthEvents} event. */
export type HealthEvent = keyof HealthEvents

/**
 * What `requestPermissions` asks for and `checkPermissions` reports: reading
 * a metric's samples (`heartRate`, `steps`, `activeEnergy`) and reading a
 * daily total (`dailySteps`, `dailyDistance`, `dailyEnergy`).
 */
export type HealthPermission = HealthMetric | 'dailySteps' | 'dailyDistance' | 'dailyEnergy'

/**
 * Every {@link HealthPermission}, in the order `checkPermissions` and
 * `requestPermissions` report them. A permission the app has not been asked
 * about reads as `prompt`.
 */
export const HEALTH_PERMISSIONS: readonly HealthPermission[] = [
  'heartRate',
  'steps',
  'activeEnergy',
  'dailySteps',
  'dailyDistance',
  'dailyEnergy',
]

/** The state of every {@link HealthPermission}. */
export type HealthPermissionStatus = Record<HealthPermission, PermissionState>

/**
 * The permission that reads each {@link DailyMetric}: `requestPermissions`
 * asks for it when `daily` names the metric, and the plugin records the
 * answer under it.
 */
export const DAILY_PERMISSIONS: Readonly<Record<DailyMetric, HealthPermission>> = {
  steps: 'dailySteps',
  distance: 'dailyDistance',
  energy: 'dailyEnergy',
}

/** Checks the `metrics` of `getDailyTotals`: a non-empty list of known names. */
const checkDailyMetrics = (metrics: unknown): DailyMetric[] => {
  if (
    !Array.isArray(metrics) ||
    metrics.length === 0 ||
    metrics.some(metric => DAILY_METRICS.indexOf(metric as DailyMetric) < 0)
  ) {
    invalidArgument(
      `Health.getDailyTotals needs metrics from ${DAILY_METRICS.join(', ')}, e.g. { metrics: ['steps'] }`,
    )
  }
  return metrics as DailyMetric[]
}

/** Options of `requestPermissions`: the metrics to read (`read`) and the daily totals (`daily`). */
export interface HealthPermissionRequest {
  read?: HealthMetric[]
  daily?: DailyMetric[]
}

interface CheckedRequest {
  read: HealthMetric[]
  daily: DailyMetric[]
}

const permissionRequest = (options: HealthPermissionRequest | undefined): CheckedRequest => {
  const daily = options?.daily ?? []
  if (daily.length > 0) checkDailyMetrics(daily)
  return { read: options?.read ?? [], daily }
}

/**
 * The permissions the app has asked about in this run; one never asked about
 * is `prompt`. `checkPermissions` reports it where the shell has no check
 * call: on watchOS, and in an app-owned Wear OS shell without the method.
 */
class PermissionMemo {
  private known: Partial<HealthPermissionStatus> = {}

  record(requested: CheckedRequest, granted: CheckedRequest): void {
    for (const metric of requested.read) {
      this.known[metric] = granted.read.indexOf(metric) >= 0 ? 'granted' : 'denied'
    }
    for (const metric of requested.daily) {
      this.known[DAILY_PERMISSIONS[metric]] =
        granted.daily.indexOf(metric) >= 0 ? 'granted' : 'denied'
    }
  }

  status(): HealthPermissionStatus {
    const status = {} as HealthPermissionStatus
    for (const permission of HEALTH_PERMISSIONS) {
      status[permission] = this.known[permission] ?? 'prompt'
    }
    return status
  }
}

/**
 * Heart rate and workouts, from HealthKit (`HKAnchoredObjectQuery` /
 * `HKWorkoutSession`) on watchOS and Health Services (`MeasureClient` /
 * `ExerciseClient`) on Wear OS, normalized to the same sample shape and units.
 */
export interface HealthPlugin {
  /**
   * The state of every {@link HealthPermission}, without asking. Wear OS
   * checks each permission: `granted` when held, `denied` when asked for
   * before and not held, `prompt` otherwise. HealthKit does not tell an app
   * whether read access was granted, so on watchOS this reports what
   * `requestPermissions` resolved in this run, and `prompt` for the rest.
   */
  checkPermissions(): Promise<HealthPermissionStatus>
  /**
   * Request read access to the given metrics (`read`) and daily totals
   * (`daily`). Resolves with the state of every permission and never rejects
   * on denial: a requested one is `granted` or `denied`, one not asked about
   * is `prompt`. On watchOS HealthKit does not reveal a refused read, so the
   * requested metrics come back `granted` once the prompt is answered, and a
   * refused one later reads as no data.
   */
  requestPermissions(options?: HealthPermissionRequest): Promise<HealthPermissionStatus>
  /**
   * The latest heart rate. watchOS returns the newest sample the watch stored
   * (it measures on its own schedule; there is no on-demand reading outside a
   * workout); Wear OS reads the sensor with the app in front, which can take
   * a few seconds. With a stream or a workout running, the live value.
   * Resolves `null` when there is none, or none newer than `maxAgeMs`.
   */
  readHeartRate(options?: { maxAgeMs?: number }): Promise<HeartRateReading | null>
  /**
   * Today's totals for the given metrics. watchOS sums the Health store;
   * Wear OS returns the latest values the platform delivered, which arrive
   * in batches once the app has asked (a first call may come back without
   * values). Needs `daily` permission for each metric.
   */
  getDailyTotals(options: { metrics: DailyMetric[] }): Promise<DailyTotals>
  /** Begin streaming `sample` events for a metric. Requires prior permission. */
  startUpdates(options: { metric: HealthMetric }): Promise<void>
  /** Stop streaming a metric started with {@link startUpdates}. */
  stopUpdates(options: { metric: HealthMetric }): Promise<void>
  /**
   * Start a workout session. On watchOS this raises heart-rate sampling to
   * workout frequency; on Wear OS it starts an `ExerciseClient` session.
   * Rejects when a workout already runs.
   */
  startWorkout(options: { activity: WorkoutActivity }): Promise<void>
  /**
   * End the active workout session. `save` (default `true`) keeps the
   * finished workout in Apple Health on watchOS; `false` discards it. Wear OS
   * has no workout store in Health Services, so `save` has no effect there.
   * Rejects when no workout runs.
   */
  endWorkout(options?: { save?: boolean }): Promise<void>
  /**
   * Pause the running workout. Resolves once the platform reports the
   * workout paused (watchOS: the session's state; Wear OS: the state of the
   * exercise update), and at once when it is paused already. Rejects when
   * no workout runs, while one is starting, ending or resuming, and when the
   * platform refuses.
   */
  pauseWorkout(): Promise<void>
  /**
   * Resume a paused workout. Resolves once the platform reports the workout
   * running again, and at once when it is running already. Rejects when no
   * workout runs, while one is starting, ending or pausing, and when the
   * platform refuses.
   */
  resumeWorkout(): Promise<void>
  /**
   * The workout as the platform knows it now: `{ active: false }`, or
   * `{ active: true, activity, paused }`. A workout outlives the app's
   * process, so call it when the app starts: after a relaunch it answers
   * once the shell has asked the platform for a workout of this app
   * (watchOS: the recovery requests in flight; Wear OS: the current exercise
   * and its first update).
   */
  getWorkout(): Promise<WorkoutState>
  /** Subscribe to a health event; await the handle and call `remove()` to stop. */
  addListener<E extends HealthEvent>(
    event: E,
    listener: (data: HealthEvents[E]) => void,
  ): Promise<PluginListenerHandle>
}

/** Watch implementation: bridge calls and events handled by the shell. */
class BridgeHealth implements HealthPlugin {
  private native = createBridgePlugin('Health')
  private permissions = new PermissionMemo()

  async checkPermissions(): Promise<HealthPermissionStatus> {
    // HealthKit does not tell an app whether read access was granted, so the
    // watchOS shell has no check call.
    if (getPlatform() !== 'wearos') return this.permissions.status()
    let result: Partial<HealthPermissionStatus> | undefined
    try {
      // The Wear OS shell answers one state per permission.
      result = await this.native.call<Partial<HealthPermissionStatus>>('checkPermissions')
    } catch (error) {
      // An app-owned shell without the method: report what requestPermissions
      // resolved in this run, else `prompt`.
      if ((error as { code?: unknown } | null)?.code !== 'NOT_IMPLEMENTED') throw error
      return this.permissions.status()
    }
    const status = {} as HealthPermissionStatus
    for (const permission of HEALTH_PERMISSIONS) {
      status[permission] = result?.[permission] ?? 'prompt'
    }
    return status
  }

  async requestPermissions(options?: HealthPermissionRequest): Promise<HealthPermissionStatus> {
    const request = permissionRequest(options)
    const result = await this.native.call<{
      granted?: HealthMetric[]
      daily: DailyMetric[]
    }>('requestPermissions', request)
    this.permissions.record(request, { read: result?.granted ?? [], daily: result.daily })
    return this.permissions.status()
  }

  async readHeartRate(options?: { maxAgeMs?: number }): Promise<HeartRateReading | null> {
    const maxAgeMs = options?.maxAgeMs
    if (maxAgeMs !== undefined && (typeof maxAgeMs !== 'number' || !(maxAgeMs > 0))) {
      invalidArgument('Health.readHeartRate maxAgeMs must be a positive number of milliseconds')
    }
    const { reading } = await this.native.call<{ reading: HeartRateReading | null }>(
      'readHeartRate',
      maxAgeMs === undefined ? {} : { maxAgeMs },
    )
    return reading ?? null
  }

  async getDailyTotals(options: { metrics: DailyMetric[] }): Promise<DailyTotals> {
    const metrics = checkDailyMetrics(options?.metrics)
    return this.native.call<DailyTotals>('getDailyTotals', { metrics })
  }

  async startUpdates(options: { metric: HealthMetric }): Promise<void> {
    await this.native.call('startUpdates', options)
  }

  async stopUpdates(options: { metric: HealthMetric }): Promise<void> {
    await this.native.call('stopUpdates', options)
  }

  async startWorkout(options: { activity: WorkoutActivity }): Promise<void> {
    await this.native.call('startWorkout', options)
  }

  async endWorkout(options?: { save?: boolean }): Promise<void> {
    await this.native.call('endWorkout', options ?? {})
  }

  async pauseWorkout(): Promise<void> {
    await this.native.call('pauseWorkout', {})
  }

  async resumeWorkout(): Promise<void> {
    await this.native.call('resumeWorkout', {})
  }

  async getWorkout(): Promise<WorkoutState> {
    return workoutState(await this.native.call<WorkoutState>('getWorkout', {}))
  }

  async addListener<E extends HealthEvent>(
    event: E,
    listener: (data: HealthEvents[E]) => void,
  ): Promise<PluginListenerHandle> {
    return this.native.on(event, data =>
      listener((event === 'workout' ? workoutState(data) : (data ?? {})) as HealthEvents[E]),
    )
  }
}

/**
 * Dev fallback so app code and tests run without a sensor. Permissions
 * behave as on a watch: `requestPermissions` answers each requested `prompt`
 * with {@link DevHealth.answer} and leaves a decided one as it is, and
 * `checkPermissions` reports {@link DevHealth.permissions}, which tests can
 * set. Calls are recorded, and {@link DevHealth.emit} lets tests and desktop
 * dev simulate samples and workout state. A pause or a resume takes effect
 * at once, and a simulated `workout` event becomes the state `getWorkout`
 * answers, as a change made by the system's pause control does on a watch.
 */
export class DevHealth implements HealthPlugin {
  /** The state of every permission; set it to start from any state. */
  permissions: HealthPermissionStatus = {
    heartRate: 'prompt',
    steps: 'prompt',
    activeEnergy: 'prompt',
    dailySteps: 'prompt',
    dailyDistance: 'prompt',
    dailyEnergy: 'prompt',
  }
  /** What the user picks when asked; set `'denied'` to simulate a refusal. */
  answer: 'granted' | 'denied' = 'granted'
  streaming = new Set<HealthMetric>()
  workout: WorkoutState = { active: false }
  /** Whether the last `endWorkout` asked to keep the workout (default true). */
  lastWorkoutSaved: boolean | undefined
  private events = new EventEmitter()

  /** What `getDailyTotals` reports; set it in tests. */
  dailyTotals: Omit<DailyTotals, 'from' | 'updatedAt'> = {}
  /** What `readHeartRate` reports; set it in tests. */
  heartRate: HeartRateReading | null = null

  async checkPermissions(): Promise<HealthPermissionStatus> {
    return { ...this.permissions }
  }

  async requestPermissions(options?: HealthPermissionRequest): Promise<HealthPermissionStatus> {
    const request = permissionRequest(options)
    const asked: HealthPermission[] = [
      ...request.read,
      ...request.daily.map(metric => DAILY_PERMISSIONS[metric]),
    ]
    for (const permission of asked) {
      if (this.permissions[permission] === 'prompt') this.permissions[permission] = this.answer
    }
    return { ...this.permissions }
  }

  async readHeartRate(options?: { maxAgeMs?: number }): Promise<HeartRateReading | null> {
    const reading = this.heartRate
    if (!reading) return null
    if (options?.maxAgeMs !== undefined && Date.now() - reading.timestamp > options.maxAgeMs) {
      return null
    }
    return reading
  }

  async getDailyTotals(options: { metrics: DailyMetric[] }): Promise<DailyTotals> {
    const metrics = checkDailyMetrics(options?.metrics)
    const midnight = new Date()
    midnight.setHours(0, 0, 0, 0)
    const totals: DailyTotals = { from: midnight.getTime(), updatedAt: Date.now() }
    for (const metric of metrics) {
      const value = this.dailyTotals[metric]
      if (value !== undefined) totals[metric] = value
    }
    return totals
  }

  async startUpdates(options: { metric: HealthMetric }): Promise<void> {
    this.streaming.add(options.metric)
  }

  async stopUpdates(options: { metric: HealthMetric }): Promise<void> {
    this.streaming.delete(options.metric)
  }

  async startWorkout(options: { activity: WorkoutActivity }): Promise<void> {
    this.setWorkout({ active: true, activity: options.activity, paused: false })
  }

  async endWorkout(options?: { save?: boolean }): Promise<void> {
    this.lastWorkoutSaved = options?.save ?? true
    this.setWorkout({ active: false })
  }

  async pauseWorkout(): Promise<void> {
    if (!this.workout.active) throw FALLBACK_FAILURES.error('pauseNoWorkout')
    if (!this.workout.paused) this.setWorkout({ ...this.workout, paused: true })
  }

  async resumeWorkout(): Promise<void> {
    if (!this.workout.active) throw FALLBACK_FAILURES.error('resumeNoWorkout')
    if (this.workout.paused) this.setWorkout({ ...this.workout, paused: false })
  }

  async getWorkout(): Promise<WorkoutState> {
    return { ...this.workout }
  }

  private setWorkout(state: WorkoutState): void {
    this.workout = workoutState(state)
    this.events.emit('workout', { ...this.workout })
  }

  async addListener<E extends HealthEvent>(
    event: E,
    listener: (data: HealthEvents[E]) => void,
  ): Promise<PluginListenerHandle> {
    return this.events.addListener(event, listener as (data: unknown) => void)
  }

  /** Simulate a health event in dev/tests; a `workout` event also sets {@link DevHealth.workout}. */
  emit<E extends HealthEvent>(event: E, data: HealthEvents[E]): void {
    if (event === 'workout') this.setWorkout(data as WorkoutState)
    else this.events.emit(event, data)
  }
}

export { BridgeHealth }

/** Defined by the CLI: `true` in development bundles, `false` in release bundles. */
declare const __WEAR_DEV__: unknown

/** The `Health` plugin: {@link BridgeHealth} on watchOS and Wear OS, {@link DevHealth} in development. */
export const Health = registerPlugin<HealthPlugin>('Health', {
  watchos: () => new BridgeHealth(),
  wearos: () => new BridgeHealth(),
  // A release bundle defines `__WEAR_DEV__` false and leaves the fallback out.
  dev:
    typeof __WEAR_DEV__ === 'undefined' || __WEAR_DEV__ !== false
      ? () => {
          const health = new DevHealth()
          // Events the developer tools send reach the fallback as native events reach a watch.
          onDevPluginEvent('Health', (event, data) =>
            health.emit(event as HealthEvent, data as HealthEvents[HealthEvent]),
          )
          return health
        }
      : undefined,
})

// A development build describes the plugin to the developer tools, which can
// then answer its calls as a shell would; a release bundle leaves this out.
if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
  describePlugin({
    failures: HEALTH_FAILURES,
    capability: 'health',
    denials: {
      // The watchOS shell does not report a refused HealthKit read, so only the
      // Wear OS shell answers a request with every permission denied.
      requestPermissions: {
        platforms: ['wearos'],
        bridge: () => ({ granted: [], daily: [] }),
        preview: (fallback, options) => {
          const request = permissionRequest(options as HealthPermissionRequest | undefined)
          const status: HealthPermissionStatus =
            fallback instanceof DevHealth ? fallback.permissions : new DevHealth().permissions
          for (const metric of request.read) status[metric] = 'denied'
          for (const metric of request.daily) status[DAILY_PERMISSIONS[metric]] = 'denied'
          return { ...status }
        },
      },
    },
  })
}

export { HEALTH_FAILURES }
