// Training plans: a run is a sequence of steps, each timed or measured in
// meters, or it is open-ended.
import { distanceAt, timeAt, type TrackPoint } from './run-math'

export type PlanId = 'easy' | 'intervals' | 'free'

export type StepKind = 'warmup' | 'run' | 'walk' | 'cooldown'

/** A step lasts a time or a distance, never both. */
export type PlanStep =
  | { kind: StepKind; seconds: number; meters?: undefined }
  | { kind: StepKind; meters: number; seconds?: undefined }

export interface Plan {
  id: PlanId
  label: string
  steps: PlanStep[]
}

export const STEP_LABELS: Record<StepKind, string> = {
  warmup: 'Warm-up walk',
  run: 'Run',
  walk: 'Walk',
  cooldown: 'Cool-down',
}

const minutes = (n: number): number => n * 60

const repeat = (times: number, steps: PlanStep[]): PlanStep[] => {
  let all: PlanStep[] = []
  for (let i = 0; i < times; i++) all = all.concat(steps)
  return all
}

export const PLANS: Plan[] = [
  {
    id: 'easy',
    label: 'Easy run',
    steps: [
      { kind: 'warmup', seconds: minutes(5) },
      { kind: 'run', seconds: minutes(8) },
      { kind: 'walk', seconds: minutes(2) },
      { kind: 'run', seconds: minutes(8) },
      { kind: 'cooldown', seconds: minutes(2) },
    ],
  },
  {
    id: 'intervals',
    label: 'Intervals',
    steps: [
      { kind: 'warmup', seconds: minutes(5) },
      ...repeat(6, [
        { kind: 'run', meters: 400 },
        { kind: 'walk', seconds: 90 },
      ]),
      { kind: 'cooldown', seconds: minutes(5) },
    ],
  },
  { id: 'free', label: 'Free run', steps: [] },
]

/** The plans Today offers; the open-ended one is only the fallback for an unknown id. */
export const OFFERED_PLANS: Plan[] = PLANS.filter(plan => plan.steps.length > 0)

export const planById = (id: string): Plan | undefined => PLANS.filter(plan => plan.id === id)[0]

/** The plan with that id, or the open-ended one. */
export const planOrFree = (id: string): Plan => planById(id) ?? PLANS[PLANS.length - 1]

/** Whether every step of the plan is timed. */
export const isTimed = (plan: Plan): boolean => plan.steps.every(step => step.seconds !== undefined)

/** Whether a step of the plan is measured in meters. */
export const hasMeasuredSteps = (plan: Plan): boolean =>
  plan.steps.some(step => step.meters !== undefined)

/** The seconds of the timed steps. */
export const planSeconds = (plan: Plan): number =>
  plan.steps.reduce((total, step) => total + (step.seconds ?? 0), 0)

/** Where a run is in its plan. */
export interface IntervalPosition {
  /** Index of the current step; `steps.length` once the plan is complete. */
  index: number
  step: PlanStep | undefined
  /** Time left in a timed step; 0 in a measured step and once the plan is complete. */
  remainingMs: number
  /** Distance left in a measured step; 0 otherwise. */
  remainingMeters: number
  /** How much of the current step is done, from 0 to 1. */
  fraction: number
}

/**
 * Where a run is in its plan after `elapsedMs`, with `track` the distance
 * covered so far and `marks` the presses of the Lap button (milliseconds
 * since the start). A timed step ends after its seconds; a measured step ends
 * when the track has covered its meters from where the step began, or at the
 * first press of Lap during it, so a run without a step count can go on.
 */
export function intervalAt(
  plan: Plan,
  elapsedMs: number,
  track: TrackPoint[] = [],
  marks: number[] = [],
): IntervalPosition {
  const elapsed = Math.max(0, elapsedMs)
  let startT = 0
  let startD = 0
  for (let index = 0; index < plan.steps.length; index++) {
    const step = plan.steps[index]
    if (step.seconds !== undefined) {
      const end = startT + step.seconds * 1000
      if (elapsed < end) {
        return {
          index,
          step,
          remainingMs: end - elapsed,
          remainingMeters: 0,
          fraction: (elapsed - startT) / (step.seconds * 1000),
        }
      }
      startT = end
      startD = distanceAt(track, end)
    } else {
      const endD = startD + step.meters
      const covered = timeAt(track, endD)
      const from = startT
      const pressed = marks.filter(mark => mark > from).sort((a, b) => a - b)[0]
      const coveredFirst = covered !== undefined && (pressed === undefined || covered <= pressed)
      const endT = coveredFirst ? covered : pressed
      if (endT === undefined || endT > elapsed) {
        const done = Math.min(step.meters, Math.max(0, distanceAt(track, elapsed) - startD))
        return {
          index,
          step,
          remainingMs: 0,
          remainingMeters: step.meters - done,
          fraction: done / step.meters,
        }
      }
      startT = Math.max(startT, endT)
      startD = coveredFirst ? endD : distanceAt(track, endT)
    }
  }
  return {
    index: plan.steps.length,
    step: undefined,
    remainingMs: 0,
    remainingMeters: 0,
    fraction: 1,
  }
}

/**
 * One line for the list on Today: `25 min · walk-run` for a timed plan with
 * walks, `6 × 400 m` for repeats over one distance.
 */
export function describePlan(plan: Plan): string {
  if (plan.steps.length === 0) return 'No set length'
  const measured = plan.steps.filter(step => step.meters !== undefined && step.kind === 'run')
  if (measured.length > 0) {
    const meters = measured[0].meters
    const same = measured.every(step => step.meters === meters)
    return same ? `${measured.length} × ${meters} m` : `${measured.length} runs`
  }
  const total = Math.round(planSeconds(plan) / 60)
  const walks = plan.steps.some(step => step.kind === 'walk')
  return walks ? `${total} min · walk-run` : `${total} min`
}

/** The caption of the plan screen: `25 min · 5 steps`, `6 × 400 m · 14 steps`. */
export function planCaption(plan: Plan): string {
  if (plan.steps.length === 0) return 'No set length'
  const length = isTimed(plan) ? `${Math.round(planSeconds(plan) / 60)} min` : describePlan(plan)
  return `${length} · ${plan.steps.length} steps`
}

/**
 * The caption under the step ring: `Step 2 of 5 · next: walk`, the last
 * step, or the plan complete.
 */
export function stepCaption(plan: Plan, index: number): string {
  if (plan.steps.length === 0) return 'Free run'
  if (index >= plan.steps.length) return 'Plan complete · keep going'
  const where = `Step ${index + 1} of ${plan.steps.length}`
  const next = plan.steps[index + 1]
  return next ? `${where} · next: ${STEP_LABELS[next.kind].toLowerCase()}` : `${where} · last step`
}
