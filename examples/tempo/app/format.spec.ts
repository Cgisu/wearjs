import {
  formatCount,
  formatCountdown,
  formatDuration,
  formatKm,
  formatLapPace,
  formatMeters,
  formatPace,
  formatPercent,
  formatStart,
  formatStep,
  formatWeekGoal,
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

  it('rounds a countdown up, so it shows the full step at its start', () => {
    expect(formatCountdown(8 * 60 * 1000)).toBe('8:00')
    expect(formatCountdown(263400)).toBe('4:24')
    expect(formatCountdown(1)).toBe('0:01')
    expect(formatCountdown(0)).toBe('0:00')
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

  it('writes the pace of a lap from its distance and time', () => {
    expect(formatLapPace({ index: 1, endT: 338000, durationMs: 338000, meters: 1000 })).toBe(
      '5:38 /km',
    )
    expect(formatLapPace({ index: 2, endT: 340000, durationMs: 2000, meters: 3 })).toBe('--:-- /km')
  })
})

describe('distances', () => {
  it('writes kilometers with two decimals', () => {
    expect(formatKm(0)).toBe('0.00')
    expect(formatKm(1234)).toBe('1.23')
    expect(formatKm(3420)).toBe('3.42')
    expect(formatKm(-3)).toBe('0.00')
  })

  it('names a distance in meters or kilometers', () => {
    expect(formatMeters(400)).toBe('400 m')
    expect(formatMeters(250.4)).toBe('250 m')
    expect(formatMeters(1000)).toBe('1 km')
  })

  it('writes the length of a plan step', () => {
    expect(formatStep({ kind: 'run', seconds: 480 })).toBe('8:00')
    expect(formatStep({ kind: 'run', meters: 400 })).toBe('400 m')
  })
})

describe('the week goal', () => {
  it('writes the kilometers done with one decimal, rounded down', () => {
    expect(formatWeekGoal(3100, 5000)).toBe('Week goal · 3.1\u00a0of\u00a05\u00a0km')
    expect(formatWeekGoal(3199, 5000)).toBe('Week goal · 3.1\u00a0of\u00a05\u00a0km')
    expect(formatWeekGoal(0, 5000)).toBe('Week goal · 0.0\u00a0of\u00a05\u00a0km')
  })

  it('writes a share as a whole percentage, between 0 and 100', () => {
    expect(formatPercent(0.62)).toBe('62%')
    expect(formatPercent(1.4)).toBe('100%')
    expect(formatPercent(-1)).toBe('0%')
  })
})

describe('formatStart and formatCount', () => {
  it('writes the weekday and the local time', () => {
    expect(formatStart(new Date(2026, 11, 3, 7, 5).getTime())).toBe('Thu 07:05')
    expect(formatStart(new Date(2026, 11, 6, 18, 40).getTime())).toBe('Sun 18:40')
  })

  it('writes a count with its noun', () => {
    expect(formatCount(1, 'run')).toBe('1 run')
    expect(formatCount(12, 'run')).toBe('12 runs')
    expect(formatCount(0, 'run')).toBe('0 runs')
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
    expect(lapAnnouncement({ index: 2, endT: 0, durationMs: 331000, meters: 1000 })).toBe(
      'Lap 2, 5 minutes 31 seconds.',
    )
  })

  it('adds the pace per kilometer to a lap of another length', () => {
    expect(lapAnnouncement({ index: 1, endT: 0, durationMs: 120000, meters: 400 })).toBe(
      'Lap 1, 2 minutes. Pace 5 minutes per kilometer.',
    )
  })

  it('leaves the pace out of a lap too short to have one', () => {
    expect(lapAnnouncement({ index: 3, endT: 0, durationMs: 4000, meters: 2 })).toBe(
      'Lap 3, 4 seconds.',
    )
  })

  it('announces each step of a plan, and its end', () => {
    const intervals = planOrFree('intervals')
    expect(stepAnnouncement(intervals, 0)).toBe('Warm-up walk for 5 minutes.')
    expect(stepAnnouncement(intervals, 1)).toBe('Run for 400 meters.')
    expect(stepAnnouncement(intervals, 2)).toBe('Walk for 1 minute 30 seconds.')
    expect(stepAnnouncement(planOrFree('easy'), 4)).toBe('Cool-down for 2 minutes.')
    expect(stepAnnouncement(intervals, intervals.steps.length)).toBe(
      'Plan complete. Keep going, or end the run.',
    )
    expect(stepAnnouncement(planOrFree('free'), 0)).toBe('Free run. Laps are announced as you go.')
  })
})
