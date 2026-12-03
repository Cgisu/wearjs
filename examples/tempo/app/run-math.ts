// Distance, pace, laps and the week's distance. Pure functions of the
// samples a run collects and of the runs kept on the watch.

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
  /** Meters covered in the lap. */
  meters: number
}

/** Below this distance a pace says nothing useful. */
export const MIN_PACE_DISTANCE = 10

/**
 * Distance estimated from the step count and the stride length. The watch
 * reports steps during a workout on both platforms.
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
 * The distance covered at time `t`, interpolated between the two points
 * around it. The track starts at { t: 0, d: 0 }; after its last point the
 * distance stays where it was.
 */
export function distanceAt(track: TrackPoint[], t: number): number {
  let previous: TrackPoint = { t: 0, d: 0 }
  for (let i = 0; i < track.length; i++) {
    const point = track[i]
    if (t <= point.t) {
      if (point.t === previous.t) return point.d
      const share = Math.max(0, t - previous.t) / (point.t - previous.t)
      return previous.d + share * (point.d - previous.d)
    }
    previous = point
  }
  return previous.d
}

/** The moment the track reached `d` meters, interpolated; undefined while it has not. */
export function timeAt(track: TrackPoint[], d: number): number | undefined {
  if (d <= 0) return 0
  let previous: TrackPoint = { t: 0, d: 0 }
  for (let i = 0; i < track.length; i++) {
    const point = track[i]
    if (point.d >= d) {
      const share = (d - previous.d) / (point.d - previous.d)
      return previous.t + share * (point.t - previous.t)
    }
    previous = point
  }
  return undefined
}

/**
 * Split a run into laps: one each time the track crosses a multiple of
 * `lapMeters`, and one at each moment in `marks` (the Lap button, in
 * milliseconds since the start). The moment a distance lap ends is
 * interpolated between the two points around the boundary, so laps do not
 * depend on how often the watch reports. Marks at or before the end of the
 * previous lap are ignored.
 */
export function splitLaps(track: TrackPoint[], lapMeters: number, marks: number[] = []): Lap[] {
  const ends: number[] = []
  if (lapMeters > 0) {
    let crossed = 1
    let end = timeAt(track, lapMeters)
    while (end !== undefined) {
      ends.push(end)
      crossed++
      end = timeAt(track, lapMeters * crossed)
    }
  }
  const all = ends.concat(marks).sort((a, b) => a - b)
  const laps: Lap[] = []
  let lastEnd = 0
  let lastD = 0
  all.forEach(endT => {
    if (!(endT > lastEnd)) return
    const d = distanceAt(track, endT)
    laps.push({ index: laps.length + 1, endT, durationMs: endT - lastEnd, meters: d - lastD })
    lastEnd = endT
    lastD = d
  })
  return laps
}

/** The mean of a running sum, or undefined without values. */
export const average = (sum: number, count: number): number | undefined =>
  count > 0 ? sum / count : undefined

/** Local midnight of the Monday that starts the week of `now`. */
export function weekStart(now: number): number {
  const date = new Date(now)
  date.setHours(0, 0, 0, 0)
  const sinceMonday = (date.getDay() + 6) % 7
  date.setDate(date.getDate() - sinceMonday)
  return date.getTime()
}

/** The meters of the runs that started this week, and the share of the goal. */
export function weekProgress(
  runs: { startedAt: number; distance: number }[],
  now: number,
  goalMeters: number,
): { meters: number; fraction: number } {
  const from = weekStart(now)
  const meters = runs
    .filter(run => run.startedAt >= from && run.startedAt <= now)
    .reduce((total, run) => total + Math.max(0, run.distance), 0)
  return { meters, fraction: goalMeters > 0 ? Math.min(1, meters / goalMeters) : 0 }
}
