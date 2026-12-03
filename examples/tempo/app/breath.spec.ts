import {
  breathAt,
  breathRateText,
  breathSeconds,
  BREATH_PATTERNS,
  patternOf,
  PHASE_LABELS,
} from './breath'

describe('breathing patterns', () => {
  it('finds a pattern by id, and falls back to Calm', () => {
    expect(patternOf('sleep').label).toBe('Sleep')
    expect(patternOf('nope').id).toBe('calm')
    expect(BREATH_PATTERNS.map(pattern => pattern.label)).toEqual(['Calm', 'Focus', 'Sleep'])
  })

  it('states the breaths a minute', () => {
    expect(breathSeconds(patternOf('calm'))).toBe(10)
    expect(breathRateText(patternOf('calm'))).toBe('6 breaths a minute')
    expect(breathRateText(patternOf('focus'))).toBe('5 breaths a minute')
    expect(breathRateText(patternOf('sleep'))).toBe('3.2 breaths a minute')
    expect(breathRateText({ id: 'calm', label: 'Slow', in: 30, hold: 0, out: 30 })).toBe(
      '1 breath a minute',
    )
  })

  it('labels the phases', () => {
    expect([PHASE_LABELS.in, PHASE_LABELS.hold, PHASE_LABELS.out]).toEqual(['In', 'Hold', 'Out'])
  })
})

describe('breathAt', () => {
  const calm = patternOf('calm')
  const focus = patternOf('focus')

  it('fills the ring while breathing in and empties it while breathing out', () => {
    expect(breathAt(calm, 0)).toEqual({ phase: 'in', count: 0, ring: 0 })
    expect(breathAt(calm, 2000).ring).toBeCloseTo(0.5)
    expect(breathAt(calm, 4000)).toEqual({ phase: 'out', count: 1, ring: 1 })
    expect(breathAt(calm, 7000).ring).toBeCloseTo(0.5)
  })

  it('skips a phase of no seconds, and counts on into the next breath', () => {
    expect(breathAt(calm, 9999).phase).toBe('out')
    expect(breathAt(calm, 10000)).toEqual({ phase: 'in', count: 2, ring: 0 })
    expect(breathAt(calm, 34000)).toEqual({ phase: 'out', count: 7, ring: 1 })
  })

  it('keeps the ring full while holding', () => {
    expect(breathAt(focus, 4000)).toEqual({ phase: 'hold', count: 1, ring: 1 })
    expect(breathAt(focus, 7999).phase).toBe('hold')
    expect(breathAt(focus, 8000)).toEqual({ phase: 'out', count: 2, ring: 1 })
    expect(breathAt(focus, 12000).count).toBe(3)
  })

  it('treats a negative time as the start', () => {
    expect(breathAt(focus, -500)).toEqual({ phase: 'in', count: 0, ring: 0 })
  })
})
