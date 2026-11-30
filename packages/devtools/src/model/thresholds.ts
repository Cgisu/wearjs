/** Limits the Bridge and Performance panels measure against. Every field can be overridden. */
export interface Thresholds {
  /** A render payload larger than this many bytes is flagged. Default 8192 (8 kB). */
  readonly payloadBytes: number
  /** A render that took longer than this many milliseconds is flagged. Default 16. */
  readonly renderMs: number
  /** More renders than this within one second are flagged. Default 10. */
  readonly rendersPerSecond: number
  /** A bridge call that took longer than this many milliseconds is flagged. Default 1000. */
  readonly bridgeCallMs: number
  /** A call without a response for longer than this many milliseconds, measured against the newest event, is slow. Default 5000. */
  readonly slowPendingMs: number
}

export const DEFAULT_THRESHOLDS: Thresholds = {
  payloadBytes: 8 * 1024,
  renderMs: 16,
  rendersPerSecond: 10,
  bridgeCallMs: 1000,
  slowPendingMs: 5000,
}

export const resolveThresholds = (overrides?: Partial<Thresholds>): Thresholds => ({
  ...DEFAULT_THRESHOLDS,
  ...overrides,
})
