/**
 * The number rules of `slider` and `stepper` as the preview needs them: which
 * step index a value is at, which values the buttons and arrow keys send, and
 * how a number is written. A copy of the functions in `@wearjs/ui` (`stepping.ts`),
 * kept here so the browser bundle needs nothing from the runtime barrel; a test
 * runs both on the same table. Values are `anchor + k * step`, rounded to the
 * decimals of anchor and step (at most 9) and written as plain decimal text,
 * the way both native shells send them.
 */

const TOLERANCE = 1e-9
const MAX_DECIMALS = 9

export interface Grid {
  anchor: number
  step: number
  /** Index of the lowest value, 0 when there is a lower bound. */
  lowest?: number
  /** Index of the highest value, when there is an upper bound. */
  highest?: number
}

const finite = (value: unknown): value is number => typeof value === 'number' && isFinite(value)

const decimalPlaces = (value: number): number => {
  const match = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(String(Math.abs(value)))
  if (!match) return 0
  return Math.max(0, (match[2] ? match[2].length : 0) - (match[3] ? parseInt(match[3], 10) : 0))
}

/** Plain decimal text of a number: at most 9 decimals, no trailing zeros, no exponent, no "-0". */
export const formatNumber = (value: number): string => {
  const text = value.toFixed(MAX_DECIMALS).replace(/\.?0+$/, '')
  return text === '-0' || text === '' ? '0' : text
}

const build = (anchor: number, step: number, min?: number, max?: number): Grid => ({
  anchor,
  step,
  lowest: min === undefined ? undefined : 0,
  highest:
    max === undefined ? undefined : Math.max(0, Math.floor((max - anchor) / step + TOLERANCE)),
})

/** The grid of a slider node, or undefined when its range cannot be used. */
export const sliderGrid = (n: {
  min?: unknown
  max?: unknown
  step?: unknown
}): Grid | undefined => {
  const min = n.min === undefined ? 0 : n.min
  const max = n.max === undefined ? 1 : n.max
  if (!finite(min) || !finite(max) || !(max > min)) return undefined
  const step = n.step === undefined ? (max - min) / 10 : n.step
  return finite(step) && step > 0 ? build(min, step, min, max) : undefined
}

/** The grid of a stepper node, or undefined when its step cannot be used. */
export const stepperGrid = (n: {
  value: number
  min?: unknown
  max?: unknown
  step?: unknown
}): Grid | undefined => {
  const min = finite(n.min) ? n.min : undefined
  const max = finite(n.max) ? n.max : undefined
  const step = n.step === undefined ? 1 : n.step
  if (!finite(step) || step <= 0) return undefined
  return build(min === undefined ? n.value : min, step, min, max)
}

/** The index nearest to a value, kept inside the bounds. */
export const indexOfValue = (grid: Grid, value: number): number => {
  let k = Math.floor((value - grid.anchor) / grid.step + 0.5)
  if (grid.highest !== undefined && k > grid.highest) k = grid.highest
  if (grid.lowest !== undefined && k < grid.lowest) k = grid.lowest
  return k
}

/** The decimal text a renderer sends for index `k`. */
export const textAtIndex = (grid: Grid, k: number): string => {
  const places = Math.min(
    MAX_DECIMALS,
    Math.max(decimalPlaces(grid.anchor), decimalPlaces(grid.step)),
  )
  return formatNumber(parseFloat((grid.anchor + k * grid.step).toFixed(places)))
}
