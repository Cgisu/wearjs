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
import { MOTION_FAILURES } from './failures'

/**
 * - `accelerometer` — acceleration in m/s², gravity included
 * - `gyroscope` — rotation rate in rad/s
 * - `steps` — steps counted since `startUpdates`
 * - `altitude` — meters relative to the first reading since `startUpdates`, with the air pressure
 */
export type MotionSensor = 'accelerometer' | 'gyroscope' | 'steps' | 'altitude'

/**
 * Every {@link MotionSensor}. `startUpdates`, `stopUpdates` and the listeners
 * reject any other name with `INVALID_ARGUMENT`.
 */
export const MOTION_SENSORS: readonly MotionSensor[] = [
  'accelerometer',
  'gyroscope',
  'steps',
  'altitude',
]

/** One three-axis reading; `t` is epoch milliseconds. */
export interface AxisSample {
  x: number
  y: number
  z: number
  t: number
}

/** Readings of `accelerometer` or `gyroscope`, delivered in batches to keep the bridge light. */
export interface AxisBatch {
  samples: AxisSample[]
}

/** One `steps` reading; `t` is epoch milliseconds. */
export interface StepsReading {
  /** Steps since `startUpdates`. */
  steps: number
  t: number
}

/** One `altitude` reading; `t` is epoch milliseconds. */
export interface AltitudeReading {
  /** Meters relative to the first reading since `startUpdates`. */
  relativeAltitude: number
  /** Air pressure in kilopascals. */
  pressure: number
  t: number
}

export type MotionAvailability = Record<MotionSensor, boolean>

/** What each sensor's event delivers; the event names are the {@link MotionSensor} names. */
export interface MotionEvents {
  accelerometer: AxisBatch
  gyroscope: AxisBatch
  steps: StepsReading
  altitude: AltitudeReading
}

/** The name of a {@link MotionEvents} event: a {@link MotionSensor}. */
export type MotionEvent = keyof MotionEvents

/**
 * `motion`: what steps and altitude need (Core Motion's motion permission on
 * watchOS; activity recognition on Wear OS). The axis sensors need none.
 */
export interface MotionPermissionStatus {
  motion: PermissionState
}

/**
 * The sampling rate, per second, that `startUpdates` requests for an axis
 * sensor when `hz` is left out. A rate above 0 and up to {@link MAX_RATE_HZ}
 * is accepted; any other is rejected with `INVALID_ARGUMENT`.
 */
export const DEFAULT_RATE_HZ = 10
/** The highest `hz` that `startUpdates` accepts, per second. */
export const MAX_RATE_HZ = 50

/** Standard gravity: watchOS reports acceleration in g. */
export const STANDARD_GRAVITY = 9.80665

const checkSensor = (method: string, sensor: unknown): MotionSensor => {
  if (MOTION_SENSORS.indexOf(sensor as MotionSensor) < 0) {
    invalidArgument(`Motion.${method} needs a sensor from ${MOTION_SENSORS.join(', ')}`)
  }
  return sensor as MotionSensor
}

const checkRate = (hz: unknown): number => {
  if (hz === undefined) return DEFAULT_RATE_HZ
  if (typeof hz !== 'number' || !isFinite(hz) || hz <= 0 || hz > MAX_RATE_HZ) {
    invalidArgument(`Motion.startUpdates hz must be above 0 and at most ${MAX_RATE_HZ}`)
  }
  return hz as number
}

/**
 * Motion sensors: Core Motion on watchOS
 * (CMMotionManager, CMPedometer, CMAltimeter) and SensorManager on Wear OS.
 * Updates run while the app is in front; the shell pauses them when the app
 * leaves the front and resumes them when it returns.
 */
export interface MotionPlugin {
  /** Which sensors this watch has. */
  getAvailability(): Promise<MotionAvailability>
  /**
   * Whether steps and altitude may be read, without asking: the motion
   * authorization on watchOS, the activity-recognition permission on Wear OS
   * (`denied` once the app has asked and it is not held).
   */
  checkPermissions(): Promise<MotionPermissionStatus>
  /**
   * Ask for what steps and altitude need (Core Motion's motion permission on
   * watchOS; activity recognition on Wear OS). The axis sensors need none.
   * Resolves `{ motion: 'granted' | 'denied' | 'prompt' }` and never rejects
   * on denial.
   */
  requestPermissions(): Promise<MotionPermissionStatus>
  /**
   * Start events for a sensor. `hz` (axis sensors only; default
   * {@link DEFAULT_RATE_HZ}, at most {@link MAX_RATE_HZ}) is a request: the
   * platform decides the real rate. Rejects when the watch lacks the sensor.
   */
  startUpdates(options: { sensor: MotionSensor; hz?: number }): Promise<void>
  stopUpdates(options: { sensor: MotionSensor }): Promise<void>
  /** Subscribe to a sensor's readings; await the handle and call `remove()` to stop. */
  addListener<E extends MotionEvent>(
    event: E,
    listener: (data: MotionEvents[E]) => void,
  ): Promise<PluginListenerHandle>
}

/** Watch implementation: bridge calls and events handled by the shell. */
class BridgeMotion implements MotionPlugin {
  private native = createBridgePlugin('Motion')
  private permission: PermissionState = 'prompt'

  getAvailability(): Promise<MotionAvailability> {
    return this.native.call<MotionAvailability>('getAvailability')
  }

  async checkPermissions(): Promise<MotionPermissionStatus> {
    try {
      // The shells answer `{ display }`.
      const result = await this.native.call<{ display?: PermissionState }>('checkPermissions')
      if (result?.display) this.permission = result.display
    } catch (error) {
      // An app-owned shell without the method: report what requestPermissions
      // resolved in this run, else `prompt`.
      if ((error as { code?: unknown } | null)?.code !== 'NOT_IMPLEMENTED') throw error
    }
    return { motion: this.permission }
  }

  async requestPermissions(): Promise<MotionPermissionStatus> {
    // The shells answer `{ display }`.
    const result = await this.native.call<{ display?: PermissionState }>('requestPermissions')
    if (result?.display) this.permission = result.display
    return { motion: this.permission }
  }

  async startUpdates(options: { sensor: MotionSensor; hz?: number }): Promise<void> {
    const sensor = checkSensor('startUpdates', options?.sensor)
    const hz = checkRate(options?.hz)
    await this.native.call(
      'startUpdates',
      sensor === 'accelerometer' || sensor === 'gyroscope' ? { sensor, hz } : { sensor },
    )
  }

  async stopUpdates(options: { sensor: MotionSensor }): Promise<void> {
    const sensor = checkSensor('stopUpdates', options?.sensor)
    await this.native.call('stopUpdates', { sensor })
  }

  async addListener<E extends MotionEvent>(
    event: E,
    listener: (data: MotionEvents[E]) => void,
  ): Promise<PluginListenerHandle> {
    checkSensor('addListener', event)
    // watchOS reports acceleration in g; every platform reads m/s².
    const scale = event === 'accelerometer' && getPlatform() === 'watchos' ? STANDARD_GRAVITY : 1
    const deliver = listener as (data: unknown) => void
    return this.native.on(event, raw => {
      const data = (raw ?? {}) as Partial<AxisBatch>
      if (scale !== 1 && Array.isArray(data.samples)) {
        // Every listener of the event gets the same object: build a new one
        // instead of writing the scaled samples back into it.
        deliver({
          ...data,
          samples: data.samples.map(sample => ({
            x: sample.x * scale,
            y: sample.y * scale,
            z: sample.z * scale,
            t: sample.t,
          })),
        })
        return
      }
      deliver(data)
    })
  }
}

/**
 * Dev fallback: every sensor available, started sensors recorded;
 * {@link DevMotion.emit} delivers readings. The permission behaves as on a
 * watch: `requestPermissions` answers a `prompt` with {@link DevMotion.answer}
 * and leaves a decided one as it is; set `permission` to start from any state.
 */
export class DevMotion implements MotionPlugin {
  available: MotionAvailability = {
    accelerometer: true,
    gyroscope: true,
    steps: true,
    altitude: true,
  }
  permission: PermissionState = 'prompt'
  /** What the user picks when asked; set `'denied'` to simulate a refusal. */
  answer: 'granted' | 'denied' = 'granted'
  running = new Map<MotionSensor, number | undefined>()
  private events = new EventEmitter()

  async getAvailability(): Promise<MotionAvailability> {
    return { ...this.available }
  }

  async checkPermissions(): Promise<MotionPermissionStatus> {
    return { motion: this.permission }
  }

  async requestPermissions(): Promise<MotionPermissionStatus> {
    if (this.permission === 'prompt') this.permission = this.answer
    return { motion: this.permission }
  }

  async startUpdates(options: { sensor: MotionSensor; hz?: number }): Promise<void> {
    const sensor = checkSensor('startUpdates', options?.sensor)
    const hz = checkRate(options?.hz)
    if (!this.available[sensor]) throw MOTION_FAILURES.error('noSensor', { sensor })
    this.running.set(sensor, sensor === 'accelerometer' || sensor === 'gyroscope' ? hz : undefined)
  }

  async stopUpdates(options: { sensor: MotionSensor }): Promise<void> {
    this.running.delete(checkSensor('stopUpdates', options?.sensor))
  }

  async addListener<E extends MotionEvent>(
    event: E,
    listener: (data: MotionEvents[E]) => void,
  ): Promise<PluginListenerHandle> {
    checkSensor('addListener', event)
    return this.events.addListener(event, listener as (data: unknown) => void)
  }

  /** Simulate readings in dev/tests (already in the plugin's units). */
  emit<E extends MotionEvent>(event: E, data: MotionEvents[E]): void {
    this.events.emit(event, data)
  }
}

export { BridgeMotion }

/** Defined by the CLI: `true` in development bundles, `false` in release bundles. */
declare const __WEAR_DEV__: unknown

/** The `Motion` plugin: {@link BridgeMotion} on watchOS and Wear OS, {@link DevMotion} in development. */
export const Motion = registerPlugin<MotionPlugin>('Motion', {
  watchos: () => new BridgeMotion(),
  wearos: () => new BridgeMotion(),
  // A release bundle defines `__WEAR_DEV__` false and leaves the fallback out.
  dev:
    typeof __WEAR_DEV__ === 'undefined' || __WEAR_DEV__ !== false
      ? () => {
          const motion = new DevMotion()
          // Events the developer tools send reach the fallback as native events reach a watch.
          onDevPluginEvent('Motion', (event, data) =>
            motion.emit(event as MotionEvent, data as MotionEvents[MotionEvent]),
          )
          return motion
        }
      : undefined,
})

// A development build describes the plugin to the developer tools, which can
// then answer its calls as a shell would; a release bundle leaves this out.
if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
  describePlugin({
    failures: MOTION_FAILURES,
    capability: 'motion',
    denials: {
      // The shells answer `{ display }`; the plugin reports it as `motion`.
      requestPermissions: {
        bridge: () => ({ display: 'denied' }),
        preview: fallback => {
          if (fallback instanceof DevMotion) fallback.permission = 'denied'
          return { motion: 'denied' }
        },
      },
    },
  })
}

export { MOTION_FAILURES }
