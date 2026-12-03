// Training plans: a run is a sequence of timed steps, or open-ended.

export type PlanId = 'easy' | 'intervals' | 'free'

export type StepKind = 'warmup' | 'run' | 'walk' | 'cooldown'

export interface PlanStep {
  kind: StepKind
  seconds: number
}

export interface Plan {
  id: PlanId
  label: string
  steps: PlanStep[]
}

export const STEP_LABELS: Record<StepKind, string> = {
  warmup: 'Warm-up walk',
  run: 'Run',
  walk: 'Walk',
  cooldown: 'Cool-down walk',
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
      { kind: 'run', seconds: minutes(20) },
      { kind: 'cooldown', seconds: minutes(5) },
    ],
  },
  {
    id: 'intervals',
    label: 'Intervals',
    steps: [
      { kind: 'warmup', seconds: minutes(5) },
      ...repeat(4, [
        { kind: 'run', seconds: minutes(3) },
        { kind: 'walk', seconds: 90 },
      ]),
      { kind: 'cooldown', seconds: minutes(5) },
    ],
  },
  { id: 'free', label: 'Free run', steps: [] },
]

export const planById = (id: string): Plan | undefined => PLANS.filter(plan => plan.id === id)[0]

/** The plan with that id, or the open-ended one. */
export const planOrFree = (id: string): Plan => planById(id) ?? PLANS[PLANS.length - 1]

export const planSeconds = (plan: Plan): number =>
  plan.steps.reduce((total, step) => total + step.seconds, 0)

/** Where a run is in its plan. */
export interface IntervalPosition {
  /** Index of the current step; `steps.length` once the plan is complete. */
  index: number
  step: PlanStep | undefined
  /** Time left in the current step, 0 once the plan is complete. */
  remainingMs: number
  /** How much of the current step is done, from 0 to 1. */
  fraction: number
}

export function intervalAt(plan: Plan, elapsedMs: number): IntervalPosition {
  let start = 0
  const elapsed = Math.max(0, elapsedMs)
  for (let index = 0; index < plan.steps.length; index++) {
    const step = plan.steps[index]
    const end = start + step.seconds * 1000
    if (elapsed < end) {
      return {
        index,
        step,
        remainingMs: end - elapsed,
        fraction: (elapsed - start) / (step.seconds * 1000),
      }
    }
    start = end
  }
  return { index: plan.steps.length, step: undefined, remainingMs: 0, fraction: 1 }
}

/** One line for the plan list: its length, or that it has none. */
export function describePlan(plan: Plan): string {
  if (plan.steps.length === 0) return 'No set length'
  const total = Math.round(planSeconds(plan) / 60)
  const runs = plan.steps.filter(step => step.kind === 'run').length
  return runs > 1 ? `${runs} runs · ${total} min` : `${total} min`
}
