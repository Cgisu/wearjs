/**
 * The number rules of `slider`, `stepper` and the range form of `picker`.
 * Renderers send a number as a decimal string (actions carry strings); this
 * module is the one place the JS side turns that string back into a number,
 * and the formulas the shells and the preview implement are written here so
 * a test can pin each copy to them.
 *
 * Grid. A control has an anchor and a step; its values are `anchor + k * step`
 * for whole `k`.
 * - slider: the anchor is `min` (default 0), `max` defaults to 1 and `step`
 *   to one tenth of the range. `k` runs from 0 to `highest`, the number of
 *   whole steps that fit in the range, counted with a tolerance of 1e-9 so
 *   that 0..1 by 0.1 has ten steps although 1 / 0.1 is 9.999999999999998.
 *   When the step does not divide the range, the last value is the last grid
 *   value below `max` (0..1 by 0.3 ends at 0.9); `max` itself is not
 *   reachable. The Wear Compose slider does the same:
 *   developer.android.com/reference/kotlin/androidx/wear/compose/material/InlineSlider.composable
 * - stepper: the anchor is `min` when there is one, otherwise the `value` of
 *   the render. A missing bound leaves that side unbounded.
 * - picker: the anchor is `min`, the step 1 by default, and the values run
 *   from `min` to the last grid value at or below `max`, as for a slider.
 *
 * Drift. `3 * 0.1` is 0.30000000000000004, so a grid value is rounded to the
 * decimals of the anchor and the step (at most 9) before it is used or sent.
 * A renderer writes the value as plain decimal text with at most 9 decimals
 * and no trailing zeros, in the same way.
 *
 * Only ES5 built-ins are used: the module runs in the watch engines.
 */

/** Relative tolerance for comparing against a bound and for counting steps. */
const TOLERANCE = 1e-9
/** Most decimals a number travels with. */
export const MAX_DECIMALS = 9

export interface StepRange {
  /** Grid origin. */
  anchor: number
  step: number
  /** The bound below, when there is one; it is the anchor. */
  min?: number
  max?: number
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && isFinite(value)

/** Decimals needed to write `value` as plain text, from its shortest form. */
export function decimalPlaces(value: number): number {
  const match = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(String(Math.abs(value)))
  if (!match) return 0
  const fraction = match[2] ? match[2].length : 0
  const exponent = match[3] ? parseInt(match[3], 10) : 0
  return Math.max(0, fraction - exponent)
}

/** Round to `places` decimals (0 to 9). */
export function roundDecimals(value: number, places: number): number {
  return parseFloat(value.toFixed(Math.min(MAX_DECIMALS, Math.max(0, places))))
}

/** Plain decimal text of a number: at most 9 decimals, no trailing zeros, no exponent, no "-0". */
export function formatNumber(value: number): string {
  let text = value.toFixed(MAX_DECIMALS)
  text = text.replace(/\.?0+$/, '')
  return text === '-0' || text === '' ? '0' : text
}

/** Strict decimal parse: optional minus, whole digits, optional fraction; nothing else. */
export function parseDecimal(text: unknown): number | undefined {
  if (typeof text !== 'string' || !/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(text)) return undefined
  const value = parseFloat(text)
  return isFinite(value) ? (value === 0 ? 0 : value) : undefined
}

/** Defaults and anchor of a slider: min 0, max 1, step a tenth of the range. */
export function sliderRange(node: { min?: number; max?: number; step?: number }): StepRange {
  const min = node.min === undefined ? 0 : node.min
  const max = node.max === undefined ? 1 : node.max
  return { anchor: min, min, max, step: node.step === undefined ? (max - min) / 10 : node.step }
}

/** Anchor and defaults of a stepper: step 1, anchored at `min`, else at the current value. */
export function stepperRange(node: {
  value: number
  min?: number
  max?: number
  step?: number
}): StepRange {
  return {
    anchor: node.min === undefined ? node.value : node.min,
    min: node.min,
    max: node.max,
    step: node.step === undefined ? 1 : node.step,
  }
}

/**
 * The grid of the range form of a picker: anchored at `min`, from `min` to
 * `max`, with a step of 1 when none is given.
 */
export function pickerRange(node: { min: number; max: number; step?: number }): StepRange {
  return {
    anchor: node.min,
    min: node.min,
    max: node.max,
    step: node.step === undefined ? 1 : node.step,
  }
}

/** True when the range can be used: finite, positive step, bounds in order. */
export function isUsableRange(range: StepRange): boolean {
  return (
    isNumber(range.anchor) &&
    isNumber(range.step) &&
    range.step > 0 &&
    (range.min === undefined || isNumber(range.min)) &&
    (range.max === undefined || (isNumber(range.max) && range.max >= range.anchor))
  )
}

/** Index of the last grid value, or undefined when there is no upper bound. */
export function highestIndex(range: StepRange): number | undefined {
  return range.max === undefined
    ? undefined
    : Math.max(0, Math.floor((range.max - range.anchor) / range.step + TOLERANCE))
}

/** The grid value at index `k`. */
export function valueAtIndex(range: StepRange, k: number): number {
  const places = Math.max(decimalPlaces(range.anchor), decimalPlaces(range.step))
  return roundDecimals(range.anchor + k * range.step, places)
}

/** The index nearest to `value`, kept inside the bounds. */
export function indexOfValue(range: StepRange, value: number): number {
  // Half up, the same in every layer (Math.round would give -0 below zero).
  let k = Math.floor((value - range.anchor) / range.step + 0.5)
  const highest = highestIndex(range)
  if (highest !== undefined && k > highest) k = highest
  if (range.min !== undefined && k < 0) k = 0
  return k
}

/**
 * Parse the string a renderer sent for a control with this range. Throws when
 * the text is not a plain decimal, or the number lies outside the bounds
 * (beyond a tolerance of 1e-9, relative); otherwise returns the nearest grid
 * value, so `"0.30000000000000004"` on a 0.1 grid is 0.3.
 */
export function parseStepValue(text: unknown, range: StepRange): number {
  if (!isUsableRange(range)) throw new Error('the control has no usable range')
  const parsed = parseDecimal(text)
  if (parsed === undefined) {
    throw new Error(`${JSON.stringify(text)} is not a plain decimal number`)
  }
  const slack = TOLERANCE * Math.max(1, Math.abs(parsed))
  if (
    (range.min !== undefined && parsed < range.min - slack) ||
    (range.max !== undefined && parsed > range.max + slack)
  ) {
    throw new Error(`${text} is outside the range of the control`)
  }
  return valueAtIndex(range, indexOfValue(range, parsed))
}
