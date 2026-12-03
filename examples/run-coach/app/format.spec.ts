import {
  formatDuration,
  formatKm,
  formatLapLength,
  formatPace,
  formatStart,
  lapAnnouncement,
  spokenDuration,
  stepAnnouncement,
} from './format'
import { planOrFree } from './plans'

describe('formatDuration', () => {
  it('writes minutes and seconds, and hours from an hour on', () => {
    expect(formatDuration(0)).toBe('0:00')
    expect(formatDuration(65 * 1000)).toBe('1:05')
    expect(formatDuration(59 * 60 * 1000 + 59999)).toBe('59:59')
    expect(formatDuration(3600 * 1000 + 61 * 1000)).toBe('1:01:01')
  })

  it('treats a negative time as zero', () => {
    expect(formatDuration(-5000)).toBe('0:00')
  })
})

describe('formatPace', () => {
  it('writes minutes and seconds per kilometer', () => {
    expect(formatPace(330)).toBe('5:30')
    expect(formatPace(299.6)).toBe('5:00')
  })

  it('shows dashes when there is no pace', () => {
    expect(formatPace(undefined)).toBe('--:--')
    expect(formatPace(0)).toBe('--:--')
    expect(formatPace(Infinity)).toBe('--:--')
    expect(formatPace(3600)).toBe('--:--')
  })
})

describe('distances', () => {
  it('writes kilometers with two decimals', () => {
    expect(formatKm(0)).toBe('0.00')
    expect(formatKm(1234)).toBe('1.23')
    expect(formatKm(-3)).toBe('0.00')
  })

  it('names a lap length in meters or kilometers', () => {
    expect(formatLapLength(400)).toBe('400 m')
    expect(formatLapLength(1000)).toBe('1 km')
  })
})

describe('formatStart', () => {
  it('writes the weekday and the local time', () => {
    expect(formatStart(new Date(2026, 11, 3, 7, 5).getTime())).toBe('Thu 07:05')
    expect(formatStart(new Date(2026, 11, 6, 18, 40).getTime())).toBe('Sun 18:40')
  })
})

describe('spoken text', () => {
  it('speaks durations in words', () => {
    expect(spokenDuration(1000)).toBe('1 second')
    expect(spokenDuration(45 * 1000)).toBe('45 seconds')
    expect(spokenDuration(60 * 1000)).toBe('1 minute')
    expect(spokenDuration(331 * 1000)).toBe('5 minutes 31 seconds')
  })

  it('announces a kilometer lap by its time', () => {
    expect(lapAnnouncement({ index: 2, endT: 0, durationMs: 331000 }, 1000)).toBe(
      'Lap 2, 5 minutes 31 seconds.',
    )
  })

  it('adds the pace per kilometer to a shorter lap', () => {
    expect(lapAnnouncement({ index: 1, endT: 0, durationMs: 120000 }, 400)).toBe(
      'Lap 1, 2 minutes. Pace 5 minutes per kilometer.',
    )
  })

  it('announces each step of a plan, and its end', () => {
    const intervals = planOrFree('intervals')
    expect(stepAnnouncement(intervals, 0)).toBe('Warm-up walk for 5 minutes.')
    expect(stepAnnouncement(intervals, 1)).toBe('Run for 3 minutes.')
    expect(stepAnnouncement(intervals, 2)).toBe('Walk for 1 minute 30 seconds.')
    expect(stepAnnouncement(intervals, intervals.steps.length)).toBe(
      'Plan complete. Keep going, or end the run.',
    )
    expect(stepAnnouncement(planOrFree('free'), 0)).toBe('Free run. Laps are announced as you go.')
  })
})
