import { KEEP_RUNS, parseRuns, recordOf, run, type RunRecord } from './stores'

const kept: RunRecord = {
  id: 'run-1767225600000',
  planId: 'easy',
  startedAt: 1767225600000,
  durationMs: 1500000,
  distance: 4200,
  laps: [{ index: 1, endT: 355000, durationMs: 355000, meters: 1000 }],
  sync: 'sent',
}

describe('the record of a run', () => {
  it('has no heart rate, whatever the watch measured', () => {
    run.actions.start({ runId: 'run-1', planId: 'free', startedAt: 1000 })
    run.actions.heartRate(150)
    expect(run.getState().heartRate).toBe(150)
    run.actions.finish(61000)
    expect(recordOf(run.getState())).toEqual({
      id: 'run-1',
      planId: 'free',
      startedAt: 1000,
      durationMs: 60000,
      distance: 0,
      laps: [],
      sync: 'local',
    })
  })
})

describe('runs read back from storage', () => {
  it('keeps every run and drops the average heart rate an earlier version saved', () => {
    expect(parseRuns([{ ...kept, averageHeartRate: 148 }, kept])).toEqual([kept, kept])
    expect(JSON.stringify(parseRuns([{ ...kept, averageHeartRate: 148 }]))).not.toContain('eart')
  })

  it('drops an entry that is not a run and keeps the ones around it', () => {
    const broken = [null, 7, 'run', {}, { ...kept, id: 3 }, { ...kept, distance: 'far' }]
    expect(parseRuns([kept, ...broken, kept])).toEqual([kept, kept])
  })

  it('reads a run with an unknown plan, state or lap', () => {
    const { laps, ...rest } = kept
    expect(parseRuns([{ ...rest, planId: 'gone', sync: 'lost' }])).toEqual([
      { ...rest, planId: 'free', sync: 'local', laps: [] },
    ])
    expect(parseRuns([{ ...rest, laps: [null, { index: 2 }, ...laps] }])[0].laps).toEqual(laps)
  })

  it('keeps no more runs than the history does', () => {
    expect(parseRuns(Array.from({ length: KEEP_RUNS + 5 }, () => kept))).toHaveLength(KEEP_RUNS)
    expect(parseRuns([])).toEqual([])
  })
})
