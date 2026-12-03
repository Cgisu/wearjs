import {
  describePlan,
  hasMeasuredSteps,
  intervalAt,
  isTimed,
  OFFERED_PLANS,
  planById,
  planCaption,
  planOrFree,
  planSeconds,
  PLANS,
  stepCaption,
} from './plans'
import type { TrackPoint } from './run-math'

describe('plans', () => {
  it('finds a plan by id, and falls back to the free run', () => {
    expect(planById('easy')?.label).toBe('Easy run')
    expect(planById('nope')).toBeUndefined()
    expect(planOrFree('nope').id).toBe('free')
  })

  it('has unique ids, and offers the plans that have steps', () => {
    const ids = PLANS.map(plan => plan.id)
    expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([])
    expect(OFFERED_PLANS.map(plan => plan.id)).toEqual(['easy', 'intervals'])
  })

  it('adds up the timed steps of a plan', () => {
    expect(planSeconds(planOrFree('easy'))).toBe(25 * 60)
    expect(isTimed(planOrFree('easy'))).toBe(true)
    expect(planSeconds(planOrFree('intervals'))).toBe(10 * 60 + 6 * 90)
    expect(isTimed(planOrFree('intervals'))).toBe(false)
    expect(planSeconds(planOrFree('free'))).toBe(0)
  })

  it('describes a plan in one line for Today', () => {
    expect(describePlan(planOrFree('easy'))).toBe('25 min · walk-run')
    expect(describePlan(planOrFree('intervals'))).toBe('6 × 400 m')
    expect(describePlan(planOrFree('free'))).toBe('No set length')
    expect(
      describePlan({ id: 'easy', label: 'Steady', steps: [{ kind: 'run', seconds: 1800 }] }),
    ).toBe('30 min')
  })

  it('captions the plan screen with its length and its steps', () => {
    expect(planCaption(planOrFree('easy'))).toBe('25 min · 5 steps')
    expect(planCaption(planOrFree('intervals'))).toBe('6 × 400 m · 14 steps')
  })

  it('captions the step ring with the step and the next one', () => {
    const easy = planOrFree('easy')
    expect(stepCaption(easy, 0)).toBe('Step 1 of 5 · next: run')
    expect(stepCaption(easy, 1)).toBe('Step 2 of 5 · next: walk')
    expect(stepCaption(easy, 3)).toBe('Step 4 of 5 · next: cool-down')
    expect(stepCaption(easy, 4)).toBe('Step 5 of 5 · last step')
    expect(stepCaption(easy, 5)).toBe('Plan complete · keep going')
    expect(stepCaption(planOrFree('free'), 0)).toBe('Free run')
  })
})

describe('intervalAt with timed steps', () => {
  const plan = planOrFree('easy')
  const minute = 60 * 1000

  it('starts in the first step', () => {
    expect(intervalAt(plan, 0)).toEqual({
      index: 0,
      step: plan.steps[0],
      remainingMs: 5 * minute,
      remainingMeters: 0,
      fraction: 0,
    })
  })

  it('moves to the next step at the boundary', () => {
    expect(intervalAt(plan, 5 * minute - 1).index).toBe(0)
    const first = intervalAt(plan, 5 * minute)
    expect(first.index).toBe(1)
    expect(first.step?.kind).toBe('run')
    expect(first.remainingMs).toBe(8 * minute)
  })

  it('counts down the step clock', () => {
    // 3:36 into the 8-minute run: 4:24 left, 45 % done.
    const position = intervalAt(plan, 5 * minute + 216000)
    expect(position.remainingMs).toBe(264000)
    expect(position.fraction).toBeCloseTo(0.45)
  })

  it('reports the plan complete after its last step', () => {
    expect(intervalAt(plan, planSeconds(plan) * 1000)).toEqual({
      index: plan.steps.length,
      step: undefined,
      remainingMs: 0,
      remainingMeters: 0,
      fraction: 1,
    })
  })

  it('is complete at once for an open-ended plan, and clamps negative time', () => {
    expect(intervalAt(planOrFree('free'), 1000).index).toBe(0)
    expect(intervalAt(planOrFree('free'), 1000).step).toBeUndefined()
    expect(intervalAt(plan, -1000).index).toBe(0)
  })
})

describe('intervalAt with measured steps', () => {
  const plan = planOrFree('intervals')
  const warmup = 5 * 60 * 1000

  it('waits in a measured step until the track covers its meters', () => {
    const position = intervalAt(plan, warmup + 60000, [])
    expect(position.index).toBe(1)
    expect(position.remainingMeters).toBe(400)
    expect(position.remainingMs).toBe(0)
    expect(position.fraction).toBe(0)
  })

  it('counts the meters from where the step began', () => {
    // 600 m during the warm-up walk, then 100 m more a minute into the run.
    const track: TrackPoint[] = [
      { t: warmup, d: 600 },
      { t: warmup + 60000, d: 700 },
    ]
    const position = intervalAt(plan, warmup + 60000, track)
    expect(position.index).toBe(1)
    expect(position.remainingMeters).toBeCloseTo(300)
    expect(position.fraction).toBeCloseTo(0.25)
  })

  it('times the walk after a measured step from the moment its meters were reached', () => {
    // 400 m of running reached 100 s after the warm-up: the walk of 90 s follows.
    const track: TrackPoint[] = [
      { t: warmup, d: 600 },
      { t: warmup + 100000, d: 1000 },
    ]
    const walk = intervalAt(plan, warmup + 130000, track)
    expect(walk.index).toBe(2)
    expect(walk.step?.kind).toBe('walk')
    expect(walk.remainingMs).toBe(60000)
    expect(intervalAt(plan, warmup + 190000, track).index).toBe(3)
  })

  it('ends a measured step at a press of Lap when the meters are not reached', () => {
    // No step count: Lap 2 minutes into the run ends it, and the walk follows.
    const marks = [warmup + 120000]
    expect(intervalAt(plan, warmup + 119000, [], marks).index).toBe(1)
    const walk = intervalAt(plan, warmup + 150000, [], marks)
    expect(walk.index).toBe(2)
    expect(walk.remainingMs).toBe(60000)
    // A press before the step began does not end it.
    expect(intervalAt(plan, warmup + 60000, [], [60000]).index).toBe(1)
  })

  it('ends a measured step at whichever comes first, the meters or Lap', () => {
    // 1 m by the end of the warm-up, then 400 m more 100 s into the run.
    const track: TrackPoint[] = [
      { t: warmup, d: 1 },
      { t: warmup + 100000, d: 401 },
    ]
    // The meters first: the walk starts at 100 s, and the later press is a lap only.
    const covered = intervalAt(plan, warmup + 101000, track, [warmup + 150000])
    expect(covered.index).toBe(2)
    expect(covered.remainingMs).toBe(89000)
    // Lap first, at 50 s: the walk starts at the press.
    const pressed = intervalAt(plan, warmup + 60000, track, [warmup + 50000])
    expect(pressed.index).toBe(2)
    expect(pressed.remainingMs).toBe(80000)
  })

  it('knows which plans have measured steps', () => {
    expect(hasMeasuredSteps(planOrFree('intervals'))).toBe(true)
    expect(hasMeasuredSteps(planOrFree('easy'))).toBe(false)
  })
})
