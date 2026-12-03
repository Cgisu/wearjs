import {
  EventEmitter,
  getBridge,
  getPlatform,
  onDevPluginEvent,
  registerPlugin,
  type PluginListenerHandle,
} from '@wearjs/core'

/**
 * - `accelerometer` — acceleration in m/s², gravity included
 * - `gyroscope` — rotation rate in rad/s
 * - `steps` — steps counted since `startUpdates`
 * - `altitude` — meters relative to the first reading since `startUpdates`, with the air pressure
 */
export type MotionSensor = 'accelerometer' | 'gyroscope' | 'steps' | 'altitude'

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

export interface StepsReading {
  /** Steps since `startUpdates`. */
  steps: number
  t: number
}

export interface AltitudeReading {
  /** Meters relative to the first reading since `startUpdates`. */
  relativeAltitude: number
  /** Air pressure in kilopascals. */
  pressure: number
  t: number
}

export type MotionAvailability = Record<MotionSensor, boolean>

/** The default and the highest sampling rate of the axis sensors, per second. */
export const DEFAULT_RATE_HZ = 10
export const MAX_RATE_HZ = 50

/** Standard gravity: watchOS reports acceleration in g. */
export const STANDARD_GRAVITY = 9.80665

const checkSensor = (method: string, sensor: unknown): MotionSensor => {
  if (MOTION_SENSORS.indexOf(sensor as MotionSensor) < 0) {
    throw new Error(`Motion.${method} needs a sensor from ${MOTION_SENSORS.join(', ')}`)
  }
  return sensor as MotionSensor
}

const checkRate = (hz: unknown): number => {
  if (hz === undefined) return DEFAULT_RATE_HZ
  if (typeof hz !== 'number' || !isFinite(hz) || hz <= 0 || hz > MAX_RATE_HZ) {
    throw new Error(`Motion.startUpdates hz must be above 0 and at most ${MAX_RATE_HZ}`)
  }
  return hz
}

/**
 * Motion sensors with one shape on every watch: Core Motion on watchOS
 * (CMMotionManager, CMPedometer, CMAltimeter) and SensorManager on Wear OS.
 * Updates run while the app is in front; the shell pauses them when the app
 * leaves the front and resumes them when it returns.
 */
export interface MotionPlugin {
  /** Which sensors this watch has. */
  getAvailability(): Promise<MotionAvailability>
  /**
   * Ask for what steps and altitude need (Core Motion's motion permission on
   * watchOS; activity recognition on Wear OS). The axis sensors need none.
   * Resolves `{ display: 'granted' | 'denied' | 'prompt' }` and never rejects
   * on denial.
   */
  requestPermissions(): Promise<{ display: 'granted' | 'denied' | 'prompt' }>
  /**
   * Start events for a sensor. `hz` (axis sensors only; default
   * {@link DEFAULT_RATE_HZ}, at most {@link MAX_RATE_HZ}) is a request: the
   * platform decides the real rate. Rejects when the watch lacks the sensor.
   */
  startUpdates(options: { sensor: MotionSensor; hz?: number }): Promise<void>
  stopUpdates(options: { sensor: MotionSensor }): Promise<void>
  addListener(
    event: MotionSensor,
    listener: (data: AxisBatch & StepsReading & AltitudeReading) => void,
  ): Promise<PluginListenerHandle>
}

type MotionData = AxisBatch & StepsReading & AltitudeReading

/** Watch implementation: bridge calls and events handled by the shell natively. */
class BridgeMotion implements MotionPlugin {
  getAvailability(): Promise<MotionAvailability> {
    return getBridge(getPlatform()).call<MotionAvailability>('Motion', 'getAvailability')
  }

  requestPermissions(): Promise<{ display: 'granted' | 'denied' | 'prompt' }> {
    return getBridge(getPlatform()).call('Motion', 'requestPermissions')
  }

  async startUpdates(options: { sensor: MotionSensor; hz?: number }): Promise<void> {
    const sensor = checkSensor('startUpdates', options?.sensor)
    const hz = checkRate(options?.hz)
    await getBridge(getPlatform()).call(
      'Motion',
      'startUpdates',
      sensor === 'accelerometer' || sensor === 'gyroscope' ? { sensor, hz } : { sensor },
    )
  }

  async stopUpdates(options: { sensor: MotionSensor }): Promise<void> {
    const sensor = checkSensor('stopUpdates', options?.sensor)
    await getBridge(getPlatform()).call('Motion', 'stopUpdates', { sensor })
  }

  async addListener(
    event: MotionSensor,
    listener: (data: MotionData) => void,
  ): Promise<PluginListenerHandle> {
    checkSensor('addListener', event)
    // watchOS reports acceleration in g; every platform reads m/s².
    const scale = event === 'accelerometer' && getPlatform() === 'watchos' ? STANDARD_GRAVITY : 1
    return getBridge(getPlatform()).addListener('Motion', event, raw => {
      const data = (raw ?? {}) as MotionData
      if (scale !== 1 && Array.isArray(data.samples)) {
        // Every listener of the event gets the same object: build a new one
        // instead of writing the scaled samples back into it.
        listener({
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
      listener(data)
    })
  }
}

/**
 * Dev fallback: every sensor available, permission granted on request,
 * started sensors recorded; {@link DevMotion.emit} delivers readings.
 */
export class DevMotion implements MotionPlugin {
  available: MotionAvailability = {
    accelerometer: true,
    gyroscope: true,
    steps: true,
    altitude: true,
  }
  permission: 'granted' | 'denied' | 'prompt' = 'prompt'
  running = new Map<MotionSensor, number | undefined>()
  private events = new EventEmitter()

  async getAvailability(): Promise<MotionAvailability> {
    return { ...this.available }
  }

  async requestPermissions(): Promise<{ display: 'granted' | 'denied' | 'prompt' }> {
    if (this.permission === 'prompt') this.permission = 'granted'
    return { display: this.permission }
  }

  async startUpdates(options: { sensor: MotionSensor; hz?: number }): Promise<void> {
    const sensor = checkSensor('startUpdates', options?.sensor)
    const hz = checkRate(options?.hz)
    if (!this.available[sensor])
      throw new Error(`Motion.startUpdates failed: this watch has no ${sensor} sensor`)
    this.running.set(sensor, sensor === 'accelerometer' || sensor === 'gyroscope' ? hz : undefined)
  }

  async stopUpdates(options: { sensor: MotionSensor }): Promise<void> {
    this.running.delete(checkSensor('stopUpdates', options?.sensor))
  }

  async addListener(
    event: MotionSensor,
    listener: (data: MotionData) => void,
  ): Promise<PluginListenerHandle> {
    checkSensor('addListener', event)
    return this.events.addListener(event, listener as (data: unknown) => void)
  }

  /** Simulate readings in dev/tests (already in the plugin's units). */
  emit(event: MotionSensor, data: AxisBatch | StepsReading | AltitudeReading): void {
    this.events.emit(event, data)
  }
}

export { BridgeMotion }

/** The `Motion` plugin: {@link BridgeMotion} on watchOS and Wear OS, {@link DevMotion} in development. */
export const Motion = registerPlugin<MotionPlugin>('Motion', {
  watchos: () => new BridgeMotion(),
  wearos: () => new BridgeMotion(),
  dev: () => {
    const motion = new DevMotion()
    // Events the developer tools send reach the fallback as native events reach a watch.
    onDevPluginEvent('Motion', (event, data) =>
      motion.emit(event as MotionSensor, data as StepsReading),
    )
    return motion
  },
})
