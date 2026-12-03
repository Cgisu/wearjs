import {
  EventEmitter,
  getBridge,
  getPlatform,
  onDevPluginEvent,
  registerPlugin,
  type PluginListenerHandle,
} from '@wearjs/core'

/**
 * - `high` — the best fix the watch can give (GPS where the watch has it)
 * - `balanced` — about 100 m, for less battery
 */
export type LocationAccuracy = 'high' | 'balanced'

export const LOCATION_ACCURACIES: readonly LocationAccuracy[] = ['high', 'balanced']

export interface Position {
  /** Degrees, WGS 84. */
  latitude: number
  longitude: number
  /** Radius of uncertainty in meters. */
  accuracy: number
  /** Meters above sea level, when the fix has one. */
  altitude?: number
  altitudeAccuracy?: number
  /** Meters per second, when the fix has one. */
  speed?: number
  /** Degrees clockwise from true north, when the fix has one. */
  heading?: number
  /** Epoch milliseconds of the fix. */
  timestamp: number
}

export type LocationPermissionState = 'granted' | 'denied' | 'prompt'

/**
 * `precise` is true only when location is granted at full accuracy; with an
 * approximate grant, positions come with an accuracy of a few kilometers.
 */
export interface LocationPermissionStatus {
  location: LocationPermissionState
  precise: boolean
}

export interface CurrentPositionOptions {
  accuracy?: LocationAccuracy
  /** Give up after this long. Default {@link DEFAULT_TIMEOUT_MS}, at most {@link MAX_TIMEOUT_MS}. */
  timeoutMs?: number
  /** Accept a position the watch already has when it is at most this old. Default 0. */
  maxAgeMs?: number
}

export interface UpdatesOptions {
  accuracy?: LocationAccuracy
  /** Meters the watch must move before the next `position` event. Default 0. */
  distanceFilter?: number
}

export const DEFAULT_TIMEOUT_MS = 30_000
export const MAX_TIMEOUT_MS = 120_000
export const MAX_AGE_MS = 24 * 60 * 60 * 1000
export const MAX_DISTANCE_FILTER = 10_000

const checkAccuracy = (method: string, accuracy: unknown): LocationAccuracy => {
  if (accuracy === undefined) return 'balanced'
  if (LOCATION_ACCURACIES.indexOf(accuracy as LocationAccuracy) < 0) {
    throw new Error(`Location.${method} accuracy must be one of ${LOCATION_ACCURACIES.join(', ')}`)
  }
  return accuracy as LocationAccuracy
}

const checkRange = (
  label: string,
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number => {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !isFinite(value) || value < min || value > max) {
    throw new Error(`${label} must be from ${min} to ${max}`)
  }
  return value
}

const currentArgs = (options?: CurrentPositionOptions) => ({
  accuracy: checkAccuracy('getCurrentPosition', options?.accuracy),
  timeoutMs: checkRange(
    'Location.getCurrentPosition timeoutMs',
    options?.timeoutMs,
    DEFAULT_TIMEOUT_MS,
    1000,
    MAX_TIMEOUT_MS,
  ),
  maxAgeMs: checkRange('Location.getCurrentPosition maxAgeMs', options?.maxAgeMs, 0, 0, MAX_AGE_MS),
})

const updatesArgs = (options?: UpdatesOptions) => ({
  accuracy: checkAccuracy('startUpdates', options?.accuracy),
  distanceFilter: checkRange(
    'Location.startUpdates distanceFilter',
    options?.distanceFilter,
    0,
    0,
    MAX_DISTANCE_FILTER,
  ),
})

export type LocationEvent = 'position' | 'availability'

/** What the `availability` event carries: whether positions can be had right now. */
export interface LocationAvailability {
  available: boolean
}

const checkEvent = (event: unknown): LocationEvent => {
  if (event !== 'position' && event !== 'availability') {
    throw new Error('Location.addListener needs position or availability')
  }
  return event
}

/**
 * The watch's position with one shape on every watch: Core Location on
 * watchOS and the fused location provider on Wear OS (which uses the phone's
 * location when that costs less). Only while the app is in front: the shell
 * pauses updates when the app leaves the front and resumes them when it
 * returns. Location in the background belongs to a workout session.
 */
export interface LocationPlugin {
  checkPermissions(): Promise<LocationPermissionStatus>
  /** Ask for when-in-use location. Never rejects on denial. */
  requestPermissions(): Promise<LocationPermissionStatus>
  /**
   * One position. Rejects when permission is missing, when location is off,
   * or when no fix comes within `timeoutMs`.
   */
  getCurrentPosition(options?: CurrentPositionOptions): Promise<Position>
  /** Start `position` events. A second call replaces the options. */
  startUpdates(options?: UpdatesOptions): Promise<void>
  stopUpdates(): Promise<void>
  /**
   * `position` delivers a {@link Position}; `availability` delivers
   * `{ available }` when the watch loses or regains a fix during updates.
   */
  addListener(
    event: 'position',
    listener: (position: Position) => void,
  ): Promise<PluginListenerHandle>
  addListener(
    event: 'availability',
    listener: (data: LocationAvailability) => void,
  ): Promise<PluginListenerHandle>
}

/** Watch implementation: bridge calls and events handled by the shell natively. */
class BridgeLocation implements LocationPlugin {
  checkPermissions(): Promise<LocationPermissionStatus> {
    return getBridge(getPlatform()).call('Location', 'checkPermissions')
  }

  requestPermissions(): Promise<LocationPermissionStatus> {
    return getBridge(getPlatform()).call('Location', 'requestPermissions')
  }

  async getCurrentPosition(options?: CurrentPositionOptions): Promise<Position> {
    const args = currentArgs(options)
    return getBridge(getPlatform()).call<Position>('Location', 'getCurrentPosition', args)
  }

  async startUpdates(options?: UpdatesOptions): Promise<void> {
    const args = updatesArgs(options)
    await getBridge(getPlatform()).call('Location', 'startUpdates', args)
  }

  async stopUpdates(): Promise<void> {
    await getBridge(getPlatform()).call('Location', 'stopUpdates')
  }

  async addListener(
    event: LocationEvent,
    listener: ((position: Position) => void) | ((data: LocationAvailability) => void),
  ): Promise<PluginListenerHandle> {
    return getBridge(getPlatform()).addListener(
      'Location',
      checkEvent(event),
      listener as (data: unknown) => void,
    )
  }
}

/**
 * Dev fallback: permission granted on request, a fixed position, and
 * {@link DevLocation.emit} to deliver events.
 */
export class DevLocation implements LocationPlugin {
  permission: LocationPermissionStatus = { location: 'prompt', precise: false }
  position: Position = {
    latitude: 0,
    longitude: 0,
    accuracy: 10,
    timestamp: 0,
  }
  /** Options of the running updates, or undefined when stopped. */
  updates: { accuracy: LocationAccuracy; distanceFilter: number } | undefined
  private events = new EventEmitter()

  async checkPermissions(): Promise<LocationPermissionStatus> {
    return { ...this.permission }
  }

  async requestPermissions(): Promise<LocationPermissionStatus> {
    if (this.permission.location === 'prompt')
      this.permission = { location: 'granted', precise: true }
    return { ...this.permission }
  }

  private requireGranted(method: string): void {
    if (this.permission.location !== 'granted') {
      throw new Error(`Location.${method} failed: call requestPermissions first`)
    }
  }

  async getCurrentPosition(options?: CurrentPositionOptions): Promise<Position> {
    currentArgs(options)
    this.requireGranted('getCurrentPosition')
    return { ...this.position, timestamp: this.position.timestamp || Date.now() }
  }

  async startUpdates(options?: UpdatesOptions): Promise<void> {
    const args = updatesArgs(options)
    this.requireGranted('startUpdates')
    this.updates = args
  }

  async stopUpdates(): Promise<void> {
    this.updates = undefined
  }

  async addListener(
    event: LocationEvent,
    listener: ((position: Position) => void) | ((data: LocationAvailability) => void),
  ): Promise<PluginListenerHandle> {
    return this.events.addListener(checkEvent(event), listener as (data: unknown) => void)
  }

  /** Simulate an event in dev/tests. */
  emit(event: 'position', position: Position): void
  emit(event: 'availability', data: LocationAvailability): void
  emit(event: LocationEvent, data: unknown): void {
    if (event === 'position') this.position = data as Position
    this.events.emit(event, data)
  }
}

export { BridgeLocation }

/** The `Location` plugin: {@link BridgeLocation} on watchOS and Wear OS, {@link DevLocation} in development. */
export const Location = registerPlugin<LocationPlugin>('Location', {
  watchos: () => new BridgeLocation(),
  wearos: () => new BridgeLocation(),
  dev: () => {
    const location = new DevLocation()
    // Events the developer tools send reach the fallback as native events reach a watch.
    onDevPluginEvent('Location', (event, data) =>
      location.emit(event as 'position', data as Position),
    )
    return location
  },
})
