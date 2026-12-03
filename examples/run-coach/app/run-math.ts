// Distance, pace and laps. Pure functions of the samples a run collects.

/** A point of the run: time since the start and distance covered so far. */
export interface TrackPoint {
  /** Milliseconds since the run started. */
  t: number
  /** Meters since the run started. */
  d: number
}

export interface Lap {
  /** 1 for the first lap. */
  index: number
  /** Milliseconds since the run started at which the lap was completed. */
  endT: number
  durationMs: number
}

/** Below this distance a pace says nothing useful. */
export const MIN_PACE_DISTANCE = 10

/**
 * Distance estimated from the step count and the stride length. The watch
 * reports steps during a workout on both platforms; the stride is a setting.
 */
export const distanceFromSteps = (steps: number, strideMeters: number): number =>
  Math.max(0, steps) * Math.max(0, strideMeters)

/** Seconds per kilometer, or undefined while the distance is too short to tell. */
export function paceSecondsPerKm(distanceMeters: number, elapsedMs: number): number | undefined {
  if (!(distanceMeters >= MIN_PACE_DISTANCE) || !(elapsedMs > 0)) return undefined
  return elapsedMs / 1000 / (distanceMeters / 1000)
}

/**
 * Add a point to the track. Points that go back in time or add no distance
 * are dropped, so the track only grows.
 */
export function addTrackPoint(track: TrackPoint[], point: TrackPoint): TrackPoint[] {
  const last = track.length > 0 ? track[track.length - 1] : { t: 0, d: 0 }
  if (!(point.d > last.d) || point.t < last.t) return track
  return track.concat([point])
}

export const trackDistance = (track: TrackPoint[]): number =>
  track.length > 0 ? track[track.length - 1].d : 0

/**
 * Split a track into laps of `lapMeters`. The moment a lap ends is
 * interpolated between the two points around the boundary, so laps do not
 * depend on how often the watch reports. The track starts at { t: 0, d: 0 }.
 */
export function splitLaps(track: TrackPoint[], lapMeters: number): Lap[] {
  const laps: Lap[] = []
  if (!(lapMeters > 0)) return laps
  let previous: TrackPoint = { t: 0, d: 0 }
  let lastEnd = 0
  track.forEach(point => {
    while (point.d >= lapMeters * (laps.length + 1) && point.d > previous.d) {
      const boundary = lapMeters * (laps.length + 1)
      const share = (boundary - previous.d) / (point.d - previous.d)
      const endT = previous.t + share * (point.t - previous.t)
      laps.push({ index: laps.length + 1, endT, durationMs: endT - lastEnd })
      lastEnd = endT
    }
    previous = point
  })
  return laps
}

/** The mean of a running sum, or undefined without values. */
export const average = (sum: number, count: number): number | undefined =>
  count > 0 ? sum / count : undefined
