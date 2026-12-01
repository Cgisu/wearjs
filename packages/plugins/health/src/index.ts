import {
  EventEmitter,
  getBridge,
  getPlatform,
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
 * Events pushed from native:
 * - `sample`: a new {@link HealthSample} for a metric with live updates
 * - `workout`: the workout session changed state ({@link WorkoutState})
 */
export type HealthEvent = 'sample' | 'workout'

/**
 * One heart-rate and workout API for every watch. Two native sources sit
 * behind it — HealthKit (`HKAnchoredObjectQuery` / `HKWorkoutSession`) on
 * watchOS and Health Services (`MeasureClient` / `ExerciseClient`) on
 * Wear OS — normalized to the same sample shape and units here.
 */
export interface HealthPlugin {
  /**
   * Request read access to the given metrics. Resolves with the subset the
   * user actually granted (never rejects on denial — check `granted`).
   */
  requestPermissions(options: { read: HealthMetric[] }): Promise<{ granted: HealthMetric[] }>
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
    listener: (data: HealthSample & WorkoutState) => void,
  ): Promise<PluginListenerHandle>
}

/** Watch implementation: bridge calls and events handled by the shell natively. */
class BridgeHealth implements HealthPlugin {
  requestPermissions(options: { read: HealthMetric[] }): Promise<{ granted: HealthMetric[] }> {
    return getBridge(getPlatform()).call('Health', 'requestPermissions', options)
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
    listener: (data: HealthSample & WorkoutState) => void,
  ): Promise<PluginListenerHandle> {
    return getBridge(getPlatform()).addListener('Health', event, data =>
      listener((data ?? {}) as HealthSample & WorkoutState),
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

  async requestPermissions(options: {
    read: HealthMetric[]
  }): Promise<{ granted: HealthMetric[] }> {
    for (const metric of options.read) {
      this.granted.add(metric)
    }
    return { granted: [...this.granted] }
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
    listener: (data: HealthSample & WorkoutState) => void,
  ): Promise<PluginListenerHandle> {
    return this.events.addListener(event, listener as (data: unknown) => void)
  }

  /** Simulate a health event in dev/tests. */
  emit(event: HealthEvent, data: HealthSample | WorkoutState): void {
    this.events.emit(event, data)
  }
}

export { BridgeHealth }

export const Health = registerPlugin<HealthPlugin>('Health', {
  watchos: () => new BridgeHealth(),
  wearos: () => new BridgeHealth(),
  dev: () => new DevHealth(),
})
