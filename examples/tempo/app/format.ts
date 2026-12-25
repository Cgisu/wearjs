// Text for the screen and for the voice. No Intl: the watch engine has none.
import { paceSecondsPerKm, type Lap } from './run-math'
import { STEP_LABELS, type Plan, type PlanStep } from './plans'

const pad2 = (n: number): string => (n < 10 ? `0${n}` : String(n))

/** `m:ss`, or `h:mm:ss` from an hour on. */
export function formatDuration(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / 1000)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  return hours > 0 ? `${hours}:${pad2(minutes)}:${pad2(seconds)}` : `${minutes}:${pad2(seconds)}`
}

/** A clock that counts down: like {@link formatDuration}, rounded up to the next second. */
export const formatCountdown = (ms: number): string =>
  formatDuration(Math.ceil(Math.max(0, ms) / 1000) * 1000)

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

/** A lap length or a step's distance: `400 m`, `1 km`. */
export const formatMeters = (meters: number): string =>
  meters >= 1000 ? `${meters / 1000} km` : `${Math.round(meters)} m`

/** The length of a plan step for its row: `8:00` or `400 m`. */
export const formatStep = (step: PlanStep): string =>
  step.seconds !== undefined ? formatDuration(step.seconds * 1000) : formatMeters(step.meters)

/** The pace of a lap for its row: `5:38 /km`. */
export const formatLapPace = (lap: Lap): string =>
  `${formatPace(paceSecondsPerKm(lap.meters, lap.durationMs))} /km`

/**
 * The caption under the week ring: `Week goal · 3.1 of 5 km`. The numbers,
 * "of" and "km" are joined with no-break spaces, so on a narrow screen the line
 * does not break between a number and its unit.
 */
export function formatWeekGoal(meters: number, goalMeters: number): string {
  const done = Math.floor(Math.max(0, meters) / 100) / 10
  return `Week goal · ${done.toFixed(1)}\u00a0of\u00a0${goalMeters / 1000}\u00a0km`
}

/** A share as a whole percentage: `62%`. */
export const formatPercent = (fraction: number): string =>
  `${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%`

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** Weekday and local time, `Thu 07:05`. */
export function formatStart(epochMs: number): string {
  const date = new Date(epochMs)
  return `${DAYS[date.getDay()]} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`

/** A count with its noun: `1 run`, `12 runs`. */
export const formatCount = plural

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
export function lapAnnouncement(lap: Lap): string {
  const lapTime = `Lap ${lap.index}, ${spokenDuration(lap.durationMs)}.`
  const perKm = paceSecondsPerKm(lap.meters, lap.durationMs)
  if (perKm === undefined || Math.round(lap.meters) === 1000) return lapTime
  return `${lapTime} Pace ${spokenDuration(perKm * 1000)} per kilometer.`
}

/** What the coach says when the plan moves to step `index`. */
export function stepAnnouncement(plan: Plan, index: number): string {
  if (plan.steps.length === 0) return 'Free run. Laps are announced as you go.'
  if (index >= plan.steps.length) return 'Plan complete. Keep going, or end the run.'
  const step = plan.steps[index]
  const length =
    step.seconds !== undefined ? spokenDuration(step.seconds * 1000) : `${step.meters} meters`
  return `${STEP_LABELS[step.kind]} for ${length}.`
}
