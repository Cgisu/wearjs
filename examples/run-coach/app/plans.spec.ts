import { describePlan, intervalAt, planById, planOrFree, planSeconds, PLANS } from './plans'

describe('plans', () => {
  it('finds a plan by id, and falls back to the free run', () => {
    expect(planById('easy')?.label).toBe('Easy run')
    expect(planById('nope')).toBeUndefined()
    expect(planOrFree('nope').id).toBe('free')
  })

  it('has unique ids', () => {
    const ids = PLANS.map(plan => plan.id)
    expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([])
  })

  it('adds up the length of a plan', () => {
    expect(planSeconds(planOrFree('easy'))).toBe(30 * 60)
    expect(planSeconds(planOrFree('intervals'))).toBe(10 * 60 + 4 * (3 * 60 + 90))
    expect(planSeconds(planOrFree('free'))).toBe(0)
  })

  it('describes a plan in one line', () => {
    expect(describePlan(planOrFree('easy'))).toBe('30 min')
    expect(describePlan(planOrFree('intervals'))).toBe('4 runs · 28 min')
    expect(describePlan(planOrFree('free'))).toBe('No set length')
  })
})

describe('intervalAt', () => {
  const plan = planOrFree('intervals')

  it('starts in the first step', () => {
    expect(intervalAt(plan, 0)).toEqual({
      index: 0,
      step: plan.steps[0],
      remainingMs: 5 * 60 * 1000,
      fraction: 0,
    })
  })

  it('moves to the next step at the boundary', () => {
    const warmup = 5 * 60 * 1000
    expect(intervalAt(plan, warmup - 1).index).toBe(0)
    const first = intervalAt(plan, warmup)
    expect(first.index).toBe(1)
    expect(first.step?.kind).toBe('run')
    expect(first.remainingMs).toBe(3 * 60 * 1000)
    expect(intervalAt(plan, warmup + 90 * 1000).fraction).toBeCloseTo(0.5)
  })

  it('reports the plan complete after its last step', () => {
    const end = planSeconds(plan) * 1000
    expect(intervalAt(plan, end)).toEqual({
      index: plan.steps.length,
      step: undefined,
      remainingMs: 0,
      fraction: 1,
    })
  })

  it('is complete at once for an open-ended plan, and clamps negative time', () => {
    expect(intervalAt(planOrFree('free'), 1000).index).toBe(0)
    expect(intervalAt(planOrFree('free'), 1000).step).toBeUndefined()
    expect(intervalAt(plan, -1000).index).toBe(0)
  })
})
