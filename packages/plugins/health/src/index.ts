import {
  EventEmitter,
  getBridge,
  getPlatform,
  onDevPluginEvent,
  registerPlugin,
  type PluginListenerHandle,
} from '@wearjs/core'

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

export interface WorkoutState {
  active: boolean
  activity?: WorkoutActivity
}

/**
 * Totals for the current day (from local midnight):
 * - `steps` — step count
 * - `distance` — meters walked or run
 * - `energy` — kilocalories burned in all, resting energy included (active
 *   plus basal on watchOS; the platform's daily calories on Wear OS)
 */
export type DailyMetric = 'steps' | 'distance' | 'energy'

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
 * Events pushed from native:
 * - `sample`: a new {@link HealthSample} for a metric with live updates
 * - `workout`: the workout session changed state ({@link WorkoutState})
 * - `dailyTotals`: new {@link DailyTotals} while the app is in front (Wear OS
 *   delivers them in batches; watchOS when the store changes)
 */
export type HealthEvent = 'sample' | 'workout' | 'dailyTotals'

/** Checks the `metrics` of `getDailyTotals`: a non-empty list of known names. */
export const checkDailyMetrics = (metrics: unknown): DailyMetric[] => {
  if (
    !Array.isArray(metrics) ||
    metrics.length === 0 ||
    metrics.some(metric => DAILY_METRICS.indexOf(metric as DailyMetric) < 0)
  ) {
    throw new Error(
      `Health.getDailyTotals needs metrics from ${DAILY_METRICS.join(', ')}, e.g. { metrics: ['steps'] }`,
    )
  }
  return metrics as DailyMetric[]
}

/**
 * One heart-rate and workout API for every watch. Two native sources sit
 * behind it — HealthKit (`HKAnchoredObjectQuery` / `HKWorkoutSession`) on
 * watchOS and Health Services (`MeasureClient` / `ExerciseClient`) on
 * Wear OS — normalized to the same sample shape and units here.
 */
export interface HealthPlugin {
  /**
   * Request read access to the given metrics (`read`) and daily totals
   * (`daily`). Resolves with what the user granted (never rejects on denial
   * — check `granted` and `daily`). On watchOS HealthKit does not reveal a
   * refused read, so the requested metrics come back once the prompt is
   * answered, and a refused one later reads as no data.
   */
  requestPermissions(options: {
    read?: HealthMetric[]
    daily?: DailyMetric[]
  }): Promise<{ granted: HealthMetric[]; daily: DailyMetric[] }>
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
  /** Subscribe to a health event; await the handle and call `remove()` to stop. */
  addListener(
    event: HealthEvent,
    listener: (data: HealthSample & WorkoutState & DailyTotals) => void,
  ): Promise<PluginListenerHandle>
}

/** Watch implementation: bridge calls and events handled by the shell natively. */
class BridgeHealth implements HealthPlugin {
  async requestPermissions(options: {
    read?: HealthMetric[]
    daily?: DailyMetric[]
  }): Promise<{ granted: HealthMetric[]; daily: DailyMetric[] }> {
    const daily = options?.daily ?? []
    if (daily.length > 0) checkDailyMetrics(daily)
    const result = await getBridge(getPlatform()).call<{
      granted?: HealthMetric[]
      daily?: DailyMetric[]
    }>('Health', 'requestPermissions', { read: options?.read ?? [], daily })
    return { granted: result?.granted ?? [], daily: result?.daily ?? [] }
  }

  async readHeartRate(options?: { maxAgeMs?: number }): Promise<HeartRateReading | null> {
    const maxAgeMs = options?.maxAgeMs
    if (maxAgeMs !== undefined && (typeof maxAgeMs !== 'number' || !(maxAgeMs > 0))) {
      throw new Error('Health.readHeartRate maxAgeMs must be a positive number of milliseconds')
    }
    const { reading } = await getBridge(getPlatform()).call<{ reading: HeartRateReading | null }>(
      'Health',
      'readHeartRate',
      maxAgeMs === undefined ? {} : { maxAgeMs },
    )
    return reading ?? null
  }

  async getDailyTotals(options: { metrics: DailyMetric[] }): Promise<DailyTotals> {
    const metrics = checkDailyMetrics(options?.metrics)
    return getBridge(getPlatform()).call<DailyTotals>('Health', 'getDailyTotals', { metrics })
  }

  async startUpdates(options: { metric: HealthMetric }): Promise<void> {
    await getBridge(getPlatform()).call('Health', 'startUpdates', options)
  }

  async stopUpdates(options: { metric: HealthMetric }): Promise<void> {
    await getBridge(getPlatform()).call('Health', 'stopUpdates', options)
  }

  async startWorkout(options: { activity: WorkoutActivity }): Promise<void> {
    await getBridge(getPlatform()).call('Health', 'startWorkout', options)
  }

  async endWorkout(options?: { save?: boolean }): Promise<void> {
    await getBridge(getPlatform()).call('Health', 'endWorkout', options ?? {})
  }

  async addListener(
    event: HealthEvent,
    listener: (data: HealthSample & WorkoutState & DailyTotals) => void,
  ): Promise<PluginListenerHandle> {
    return getBridge(getPlatform()).addListener('Health', event, data =>
      listener((data ?? {}) as HealthSample & WorkoutState & DailyTotals),
    )
  }
}

/**
 * Dev fallback so app code and tests run without a sensor. Permissions are
 * granted as requested (so app flow proceeds off-device), calls are
 * recorded, and {@link DevHealth.emit} lets tests and desktop dev simulate
 * samples and workout state.
 */
export class DevHealth implements HealthPlugin {
  granted = new Set<HealthMetric>()
  streaming = new Set<HealthMetric>()
  workout: WorkoutState = { active: false }
  /** Whether the last `endWorkout` asked to keep the workout (default true). */
  lastWorkoutSaved: boolean | undefined
  private events = new EventEmitter()

  /** Daily metrics granted; `requestPermissions` grants what it is asked. */
  grantedDaily = new Set<DailyMetric>()
  /** What `getDailyTotals` reports; set it in tests. */
  dailyTotals: Omit<DailyTotals, 'from' | 'updatedAt'> = {}
  /** What `readHeartRate` reports; set it in tests. */
  heartRate: HeartRateReading | null = null

  async requestPermissions(options: {
    read?: HealthMetric[]
    daily?: DailyMetric[]
  }): Promise<{ granted: HealthMetric[]; daily: DailyMetric[] }> {
    const daily = options?.daily ?? []
    if (daily.length > 0) checkDailyMetrics(daily)
    for (const metric of options?.read ?? []) this.granted.add(metric)
    for (const metric of daily) this.grantedDaily.add(metric)
    return { granted: [...this.granted], daily: [...this.grantedDaily] }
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
    this.workout = { active: true, activity: options.activity }
    this.events.emit('workout', this.workout)
  }

  async endWorkout(options?: { save?: boolean }): Promise<void> {
    this.lastWorkoutSaved = options?.save ?? true
    this.workout = { active: false }
    this.events.emit('workout', this.workout)
  }

  async addListener(
    event: HealthEvent,
    listener: (data: HealthSample & WorkoutState & DailyTotals) => void,
  ): Promise<PluginListenerHandle> {
    return this.events.addListener(event, listener as (data: unknown) => void)
  }

  /** Simulate a health event in dev/tests. */
  emit(event: HealthEvent, data: HealthSample | WorkoutState | DailyTotals): void {
    this.events.emit(event, data)
  }
}

export { BridgeHealth }

/** The `Health` plugin: {@link BridgeHealth} on watchOS and Wear OS, {@link DevHealth} in development. */
export const Health = registerPlugin<HealthPlugin>('Health', {
  watchos: () => new BridgeHealth(),
  wearos: () => new BridgeHealth(),
  dev: () => {
    const health = new DevHealth()
    // Events the developer tools send reach the fallback as native events reach a watch.
    onDevPluginEvent('Health', (event, data) =>
      health.emit(event as HealthEvent, data as HealthSample),
    )
    return health
  },
})
