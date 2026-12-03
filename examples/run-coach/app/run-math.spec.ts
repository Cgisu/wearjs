import {
  addTrackPoint,
  average,
  distanceFromSteps,
  MIN_PACE_DISTANCE,
  paceSecondsPerKm,
  splitLaps,
  trackDistance,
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

describe('splitLaps', () => {
  it('interpolates the moment each lap ends', () => {
    // 0 m at 0 s, 1500 m at 300 s: a steady 200 s per kilometer.
    const laps = splitLaps([{ t: 300000, d: 1500 }], 1000)
    expect(laps).toEqual([{ index: 1, endT: 200000, durationMs: 200000 }])
  })

  it('finds several laps between two points', () => {
    const laps = splitLaps([{ t: 100000, d: 1000 }], 400)
    expect(laps.map(lap => lap.index)).toEqual([1, 2])
    expect(laps[0].endT).toBeCloseTo(40000)
    expect(laps[1].endT).toBeCloseTo(80000)
    expect(laps[1].durationMs).toBeCloseTo(40000)
  })

  it('times each lap from the end of the one before', () => {
    const track: TrackPoint[] = [
      { t: 250000, d: 1000 },
      { t: 550000, d: 2000 },
      { t: 600000, d: 2100 },
    ]
    expect(splitLaps(track, 1000)).toEqual([
      { index: 1, endT: 250000, durationMs: 250000 },
      { index: 2, endT: 550000, durationMs: 300000 },
    ])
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
