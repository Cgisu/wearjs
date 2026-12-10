import {
  EventEmitter,
  createBridgePlugin,
  describePlugin,
  invalidArgument,
  onDevPluginEvent,
  registerPlugin,
  type PermissionState,
  type PluginListenerHandle,
} from '@wearjs/core'
import { LOCATION_FAILURES } from './failures'

/**
 * - `high` — the best fix the watch can give (GPS where the watch has it)
 * - `balanced` — about 100 m, for less battery
 */
export type LocationAccuracy = 'high' | 'balanced'

/**
 * Every {@link LocationAccuracy}. `getCurrentPosition` and `startUpdates`
 * reject any other `accuracy` with `INVALID_ARGUMENT`; without one the plugin
 * uses `balanced`.
 */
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

/** The state of the location permission; the same as `PermissionState` of @wearjs/core. */
export type LocationPermissionState = PermissionState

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
/**
 * The largest `maxAgeMs` of `getCurrentPosition`, 24 hours in milliseconds. A
 * value outside 0 to this limit is rejected with `INVALID_ARGUMENT`.
 */
export const MAX_AGE_MS = 24 * 60 * 60 * 1000
export const MAX_DISTANCE_FILTER = 10_000

const checkAccuracy = (method: string, accuracy: unknown): LocationAccuracy => {
  if (accuracy === undefined) return 'balanced'
  if (LOCATION_ACCURACIES.indexOf(accuracy as LocationAccuracy) < 0) {
    invalidArgument(`Location.${method} accuracy must be one of ${LOCATION_ACCURACIES.join(', ')}`)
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
    invalidArgument(`${label} must be from ${min} to ${max}`)
  }
  return value as number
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

/** What the `availability` event carries: whether positions can be had right now. */
export interface LocationAvailability {
  available: boolean
}

/**
 * Events, with what each delivers: `position` a {@link Position};
 * `availability` `{ available }` when the watch loses or regains a fix during
 * updates.
 */
export interface LocationEvents {
  position: Position
  availability: LocationAvailability
}

/** The name of a {@link LocationEvents} event. */
export type LocationEvent = keyof LocationEvents

const checkEvent = (event: unknown): LocationEvent => {
  if (event !== 'position' && event !== 'availability') {
    invalidArgument('Location.addListener needs position or availability')
  }
  return event as LocationEvent
}

/**
 * The watch's position: Core Location on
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
  /** Subscribe to a location event; await the handle and call `remove()` to stop. */
  addListener<E extends LocationEvent>(
    event: E,
    listener: (data: LocationEvents[E]) => void,
  ): Promise<PluginListenerHandle>
}

/** Watch implementation: bridge calls and events handled by the shell. */
class BridgeLocation implements LocationPlugin {
  private native = createBridgePlugin('Location')

  checkPermissions(): Promise<LocationPermissionStatus> {
    return this.native.call('checkPermissions')
  }

  requestPermissions(): Promise<LocationPermissionStatus> {
    return this.native.call('requestPermissions')
  }

  async getCurrentPosition(options?: CurrentPositionOptions): Promise<Position> {
    const args = currentArgs(options)
    return this.native.call<Position>('getCurrentPosition', args)
  }

  async startUpdates(options?: UpdatesOptions): Promise<void> {
    const args = updatesArgs(options)
    await this.native.call('startUpdates', args)
  }

  async stopUpdates(): Promise<void> {
    await this.native.call('stopUpdates')
  }

  async addListener<E extends LocationEvent>(
    event: E,
    listener: (data: LocationEvents[E]) => void,
  ): Promise<PluginListenerHandle> {
    return this.native.on(checkEvent(event), listener as (data: unknown) => void)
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
      throw LOCATION_FAILURES.error('noPermission', { method })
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

  async addListener<E extends LocationEvent>(
    event: E,
    listener: (data: LocationEvents[E]) => void,
  ): Promise<PluginListenerHandle> {
    return this.events.addListener(checkEvent(event), listener as (data: unknown) => void)
  }

  /** Simulate an event in dev/tests. */
  emit<E extends LocationEvent>(event: E, data: LocationEvents[E]): void {
    if (event === 'position') this.position = data as Position
    this.events.emit(event, data)
  }
}

export { BridgeLocation }

/** Defined by the CLI: `true` in development bundles, `false` in release bundles. */
declare const __WEAR_DEV__: unknown

/** The `Location` plugin: {@link BridgeLocation} on watchOS and Wear OS, {@link DevLocation} in development. */
export const Location = registerPlugin<LocationPlugin>('Location', {
  watchos: () => new BridgeLocation(),
  wearos: () => new BridgeLocation(),
  // A release bundle defines `__WEAR_DEV__` false and leaves the fallback out.
  dev:
    typeof __WEAR_DEV__ === 'undefined' || __WEAR_DEV__ !== false
      ? () => {
          const location = new DevLocation()
          // Events the developer tools send reach the fallback as native events reach a watch.
          onDevPluginEvent('Location', (event, data) =>
            location.emit(event as LocationEvent, data as LocationEvents[LocationEvent]),
          )
          return location
        }
      : undefined,
})

// A development build describes the plugin to the developer tools, which can
// then answer its calls as a shell would; a release bundle leaves this out.
if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
  describePlugin({
    failures: LOCATION_FAILURES,
    capability: 'location',
    denials: {
      requestPermissions: {
        bridge: () => ({ location: 'denied', precise: false }),
        preview: fallback => {
          const status: LocationPermissionStatus = { location: 'denied', precise: false }
          if (fallback instanceof DevLocation) fallback.permission = { ...status }
          return status
        },
      },
    },
  })
}

export { LOCATION_FAILURES }
