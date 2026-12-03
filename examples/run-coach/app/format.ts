// Text for the screen and for the voice. Only ES5 library calls: the watch
// engines run the bundle lowered to ES5 and add no newer functions.
import type { Lap } from './run-math'
import { STEP_LABELS, type Plan } from './plans'

const pad2 = (n: number): string => (n < 10 ? `0${n}` : String(n))

/** `m:ss`, or `h:mm:ss` from an hour on. */
export function formatDuration(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / 1000)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  return hours > 0 ? `${hours}:${pad2(minutes)}:${pad2(seconds)}` : `${minutes}:${pad2(seconds)}`
}

/** Slower than this is standing still, not a pace. */
const MAX_PACE_SECONDS = 60 * 60

/** `m:ss` per kilometer, or `--:--` when there is no pace to show. */
export function formatPace(secondsPerKm: number | undefined): string {
  if (secondsPerKm === undefined || !isFinite(secondsPerKm) || secondsPerKm <= 0) return '--:--'
  const rounded = Math.round(secondsPerKm)
  if (rounded >= MAX_PACE_SECONDS) return '--:--'
  return `${Math.floor(rounded / 60)}:${pad2(rounded % 60)}`
}

/** Kilometers with two decimals. */
export const formatKm = (meters: number): string => (Math.max(0, meters) / 1000).toFixed(2)

/** A lap length for a label: `400 m`, `1 km`. */
export const formatLapLength = (meters: number): string =>
  meters >= 1000 ? `${meters / 1000} km` : `${meters} m`

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** Weekday and local time, `Thu 07:05`. */
export function formatStart(epochMs: number): string {
  const date = new Date(epochMs)
  return `${DAYS[date.getDay()]} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`

/** A duration as it is spoken: `5 minutes 31 seconds`. */
export function spokenDuration(ms: number): string {
  const total = Math.round(Math.max(0, ms) / 1000)
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  if (minutes === 0) return plural(seconds, 'second')
  if (seconds === 0) return plural(minutes, 'minute')
  return `${plural(minutes, 'minute')} ${plural(seconds, 'second')}`
}

/** What the coach says at a lap: its number, its time, and the pace for 1 km. */
export function lapAnnouncement(lap: Lap, lapMeters: number): string {
  const lapTime = `Lap ${lap.index}, ${spokenDuration(lap.durationMs)}.`
  if (lapMeters === 1000) return lapTime
  const perKm = (lap.durationMs * 1000) / lapMeters
  return `${lapTime} Pace ${spokenDuration(perKm)} per kilometer.`
}

/** What the coach says when the plan moves to step `index`. */
export function stepAnnouncement(plan: Plan, index: number): string {
  if (plan.steps.length === 0) return 'Free run. Laps are announced as you go.'
  if (index >= plan.steps.length) return 'Plan complete. Keep going, or end the run.'
  const step = plan.steps[index]
  return `${STEP_LABELS[step.kind]} for ${spokenDuration(step.seconds * 1000)}.`
}
