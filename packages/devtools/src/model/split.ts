/*
 * The arithmetic of a divider between two panes: positions are percentages of
 * the first pane, so a layout keeps its proportions when the window changes.
 */

export interface SplitLimits {
  /** The room both panes share, in pixels. */
  readonly total: number
  /** The least size of the first and of the second pane, in pixels. */
  readonly min: readonly [number, number]
}

const HALF = 50

/**
 * A position the panes can take: neither pane under its least size. With too
 * little room for both, the panes share it in the ratio of those sizes.
 */
export function clampSplit(percent: number, { total, min }: SplitLimits): number {
  const wanted = Number.isFinite(percent) ? percent : HALF
  if (!(total > 0)) {
    return Math.min(100, Math.max(0, wanted))
  }
  const [first, second] = min
  if (first + second >= total) {
    return first + second === 0 ? HALF : (first / (first + second)) * 100
  }
  const low = (first / total) * 100
  const high = 100 - (second / total) * 100
  return Math.min(high, Math.max(low, wanted))
}

const STEP = 2
const PAGE = 10

/** Where a key moves the divider; undefined for a key it does not take. */
export function splitKey(key: string, percent: number): number | undefined {
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowUp':
      return percent - STEP
    case 'ArrowRight':
    case 'ArrowDown':
      return percent + STEP
    case 'PageUp':
      return percent - PAGE
    case 'PageDown':
      return percent + PAGE
    case 'Home':
      return 0
    case 'End':
      return 100
    default:
      return undefined
  }
}

/** A remembered position, or `fallback` when none was stored or it is not one. */
export function storedSplit(text: string | null | undefined, fallback: number): number {
  const value = text === null || text === undefined || text === '' ? NaN : Number(text)
  return Number.isFinite(value) && value >= 0 && value <= 100 ? value : fallback
}
