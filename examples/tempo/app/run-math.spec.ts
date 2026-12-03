import {
  addTrackPoint,
  average,
  distanceAt,
  distanceFromSteps,
  MIN_PACE_DISTANCE,
  paceSecondsPerKm,
  splitLaps,
  timeAt,
  trackDistance,
  weekProgress,
  weekStart,
  type TrackPoint,
} from './run-math'

describe('distanceFromSteps', () => {
  it('multiplies the steps by the stride', () => {
    expect(distanceFromSteps(1500, 0.8)).toBeCloseTo(1200)
  })

  it('never goes below zero', () => {
    expect(distanceFromSteps(-10, 1)).toBe(0)
    expect(distanceFromSteps(10, -1)).toBe(0)
  })
})

describe('paceSecondsPerKm', () => {
  it('is the time per kilometer', () => {
    expect(paceSecondsPerKm(2000, 11 * 60 * 1000)).toBe(330)
  })

  it('has no pace before the runner has gone anywhere', () => {
    expect(paceSecondsPerKm(0, 60000)).toBeUndefined()
    expect(paceSecondsPerKm(MIN_PACE_DISTANCE - 1, 60000)).toBeUndefined()
    expect(paceSecondsPerKm(500, 0)).toBeUndefined()
    expect(paceSecondsPerKm(NaN, 60000)).toBeUndefined()
  })
})

describe('addTrackPoint', () => {
  it('appends a point that adds distance', () => {
    const track = addTrackPoint([], { t: 1000, d: 3 })
    expect(addTrackPoint(track, { t: 2000, d: 5 })).toEqual([
      { t: 1000, d: 3 },
      { t: 2000, d: 5 },
    ])
  })

  it('drops a point without new distance, and one from the past', () => {
    const track: TrackPoint[] = [{ t: 2000, d: 5 }]
    expect(addTrackPoint(track, { t: 3000, d: 5 })).toBe(track)
    expect(addTrackPoint(track, { t: 1000, d: 9 })).toBe(track)
    expect(addTrackPoint([], { t: 1000, d: 0 })).toEqual([])
  })

  it('reports the distance of the last point', () => {
    expect(trackDistance([])).toBe(0)
    expect(
      trackDistance([
        { t: 1, d: 4 },
        { t: 2, d: 7 },
      ]),
    ).toBe(7)
  })
})

describe('distanceAt and timeAt', () => {
  const track: TrackPoint[] = [
    { t: 100000, d: 300 },
    { t: 200000, d: 500 },
  ]

  it('interpolates the distance at a moment, from a start at zero', () => {
    expect(distanceAt(track, 0)).toBe(0)
    expect(distanceAt(track, 50000)).toBeCloseTo(150)
    expect(distanceAt(track, 150000)).toBeCloseTo(400)
    expect(distanceAt(track, 900000)).toBe(500)
    expect(distanceAt([], 5000)).toBe(0)
  })

  it('interpolates the moment a distance was reached, and has none before', () => {
    expect(timeAt(track, 0)).toBe(0)
    expect(timeAt(track, 150)).toBeCloseTo(50000)
    expect(timeAt(track, 400)).toBeCloseTo(150000)
    expect(timeAt(track, 500)).toBe(200000)
    expect(timeAt(track, 501)).toBeUndefined()
  })
})

describe('splitLaps', () => {
  it('interpolates the moment each lap ends', () => {
    // 0 m at 0 s, 1500 m at 300 s: a steady 200 s per kilometer.
    const laps = splitLaps([{ t: 300000, d: 1500 }], 1000)
    expect(laps).toEqual([{ index: 1, endT: 200000, durationMs: 200000, meters: 1000 }])
  })

  it('finds several laps between two points', () => {
    const laps = splitLaps([{ t: 100000, d: 1000 }], 400)
    expect(laps.map(lap => lap.index)).toEqual([1, 2])
    expect(laps[0].endT).toBeCloseTo(40000)
    expect(laps[1].endT).toBeCloseTo(80000)
    expect(laps[1].durationMs).toBeCloseTo(40000)
    expect(laps[1].meters).toBeCloseTo(400)
  })

  it('times each lap from the end of the one before', () => {
    const track: TrackPoint[] = [
      { t: 250000, d: 1000 },
      { t: 550000, d: 2000 },
      { t: 600000, d: 2100 },
    ]
    expect(splitLaps(track, 1000)).toEqual([
      { index: 1, endT: 250000, durationMs: 250000, meters: 1000 },
      { index: 2, endT: 550000, durationMs: 300000, meters: 1000 },
    ])
  })

  it('adds a lap at each press of the Lap button, between the distance laps', () => {
    const track: TrackPoint[] = [{ t: 400000, d: 2000 }]
    const laps = splitLaps(track, 1000, [100000])
    expect(laps.map(lap => [lap.endT, lap.durationMs, Math.round(lap.meters)])).toEqual([
      [100000, 100000, 500],
      [200000, 100000, 500],
      [400000, 200000, 1000],
    ])
  })

  it('ignores a press at the moment a lap already ended', () => {
    const laps = splitLaps([{ t: 200000, d: 1000 }], 1000, [200000, 0])
    expect(laps).toEqual([{ index: 1, endT: 200000, durationMs: 200000, meters: 1000 }])
  })

  it('has no laps for a short run or a lap length that is not positive', () => {
    expect(splitLaps([{ t: 60000, d: 300 }], 400)).toEqual([])
    expect(splitLaps([{ t: 60000, d: 300 }], 0)).toEqual([])
    expect(splitLaps([], 1000)).toEqual([])
  })
})

describe('average', () => {
  it('divides the sum by the count, and has none without values', () => {
    expect(average(450, 3)).toBe(150)
    expect(average(0, 0)).toBeUndefined()
  })
})

describe('the week', () => {
  // Thursday 3 December 2026, 10:09 local time; the week began on Monday 30 November.
  const now = new Date(2026, 11, 3, 10, 9).getTime()
  const monday = new Date(2026, 10, 30).getTime()

  it('starts on Monday at local midnight', () => {
    expect(weekStart(now)).toBe(monday)
    expect(weekStart(monday)).toBe(monday)
    expect(weekStart(new Date(2026, 11, 6, 23, 59).getTime())).toBe(monday)
    expect(weekStart(new Date(2026, 11, 7, 0, 1).getTime())).toBe(new Date(2026, 11, 7).getTime())
  })

  it('adds up the runs of this week against the goal', () => {
    const runs = [
      { startedAt: now - 3600000, distance: 1800 },
      { startedAt: monday + 1000, distance: 1300 },
      { startedAt: monday - 1000, distance: 9000 },
    ]
    expect(weekProgress(runs, now, 5000)).toEqual({ meters: 3100, fraction: 0.62 })
    expect(weekProgress([{ startedAt: now, distance: 8000 }], now, 5000).fraction).toBe(1)
    expect(weekProgress([], now, 5000)).toEqual({ meters: 0, fraction: 0 })
  })
})
