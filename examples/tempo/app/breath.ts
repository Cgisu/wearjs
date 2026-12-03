// Breathing patterns and where a session is in its breath. Pure functions of
// the pattern and the time since the session began.

export type BreathPatternId = 'calm' | 'focus' | 'sleep'

export type BreathPhase = 'in' | 'hold' | 'out'

export interface BreathPattern {
  id: BreathPatternId
  label: string
  /** Seconds of each phase; a phase of 0 seconds is left out. */
  in: number
  hold: number
  out: number
}

export const BREATH_PATTERNS: BreathPattern[] = [
  { id: 'calm', label: 'Calm', in: 4, hold: 0, out: 6 },
  { id: 'focus', label: 'Focus', in: 4, hold: 4, out: 4 },
  { id: 'sleep', label: 'Sleep', in: 4, hold: 7, out: 8 },
]

export const PHASE_LABELS: Record<BreathPhase, string> = { in: 'In', hold: 'Hold', out: 'Out' }

/** The pattern with that id, or Calm. */
export const patternOf = (id: string): BreathPattern =>
  BREATH_PATTERNS.filter(pattern => pattern.id === id)[0] ?? BREATH_PATTERNS[0]

/** Seconds of one breath. */
export const breathSeconds = (pattern: BreathPattern): number =>
  pattern.in + pattern.hold + pattern.out

/** `6 breaths a minute`; one decimal when the breaths do not divide a minute. */
export function breathRateText(pattern: BreathPattern): string {
  const rate = Math.round((60 / breathSeconds(pattern)) * 10) / 10
  return `${rate} ${rate === 1 ? 'breath' : 'breaths'} a minute`
}

/** Where a session is in its breath. */
export interface BreathPosition {
  phase: BreathPhase
  /** Counts every phase since the session began, from 0; it changes exactly when the phase does. */
  count: number
  /** How full the ring is: rising while breathing in, full while holding, falling while breathing out. */
  ring: number
}

export function breathAt(pattern: BreathPattern, elapsedMs: number): BreathPosition {
  const phases: { phase: BreathPhase; ms: number }[] = [
    { phase: 'in' as BreathPhase, ms: pattern.in * 1000 },
    { phase: 'hold' as BreathPhase, ms: pattern.hold * 1000 },
    { phase: 'out' as BreathPhase, ms: pattern.out * 1000 },
  ].filter(entry => entry.ms > 0)
  const cycleMs = breathSeconds(pattern) * 1000
  const elapsed = Math.max(0, elapsedMs)
  const cycle = Math.floor(elapsed / cycleMs)
  let into = elapsed - cycle * cycleMs
  for (let i = 0; i < phases.length; i++) {
    const { phase, ms } = phases[i]
    if (into < ms || i === phases.length - 1) {
      const share = Math.min(1, into / ms)
      const ring = phase === 'in' ? share : phase === 'hold' ? 1 : 1 - share
      return { phase, count: cycle * phases.length + i, ring }
    }
    into -= ms
  }
  // Not reached: the last phase returns above.
  return { phase: 'in', count: 0, ring: 0 }
}
