/**
 * The number rules of `slider` and `stepper` as the preview needs them: which
 * step index a value is at, which values the buttons and arrow keys send, and
 * how a number is written. A copy of the functions in `@wearjs/ui` (`stepping.ts`),
 * kept here so the browser bundle needs nothing from the runtime barrel; a test
 * runs both on the same table. Values are `anchor + k * step`, rounded to the
 * decimals of anchor and step (at most 9) and written as plain decimal text,
 * the way the native shells send them.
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

/** The whole part of a decimal text padded with zeros to `minDigits` digits, after the sign. */
export const padDigits = (text: string, minDigits?: number): string => {
  if (minDigits === undefined) return text
  const negative = text.charAt(0) === '-'
  const unsigned = negative ? text.slice(1) : text
  const dot = unsigned.indexOf('.')
  const whole = dot < 0 ? unsigned.length : dot
  let zeros = ''
  for (let i = whole; i < minDigits; i++) zeros += '0'
  return `${negative ? '-' : ''}${zeros}${unsigned}`
}

/** The most values the range form of a picker draws, as in the shells. */
export const PICKER_MAX_VALUES = 1000

const PLAIN_DECIMAL = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/

/**
 * The values of a picker, the same as each shell's `PickerColumn` (the table
 * `pickerColumns` of the CLI's render-tree cases runs against all three): the
 * options in order, or the grid from `min` by `step` (1 when omitted) to the
 * last grid value at or below `max` (`min` alone when `max` is below it), at
 * most 1000 of them. A value is sent as the option id or the decimal text of
 * the grid value, and shown as the option label or that text with its whole
 * part padded to `minDigits` and the unit after it.
 */
export interface PickerColumn {
  readonly count: number
  /** What a choice of the value at index `k` sends. */
  value(k: number): string
  /** What the picker shows for the value at index `k`. */
  text(k: number): string
  /** The index of a payload value, or undefined when it is not found. */
  indexOf(value: unknown): number | undefined
  /** What a choice sends when the picker rests at index `k`, or undefined when that is the payload's value. */
  sends(k: number, payload: unknown): string | undefined
}

export const pickerColumn = (n: {
  options?: unknown
  min?: unknown
  max?: unknown
  step?: unknown
  minDigits?: unknown
  unit?: unknown
}): PickerColumn => {
  const minDigits = typeof n.minDigits === 'number' ? n.minDigits : undefined
  const unit = typeof n.unit === 'string' ? n.unit : undefined
  let count: number
  let value: (k: number) => string
  let text: (k: number) => string
  let indexOf: (payload: unknown) => number | undefined
  if (Array.isArray(n.options)) {
    const options = n.options.map(option => ({
      id: String((option as { id?: unknown } | null)?.id ?? ''),
      label: String((option as { label?: unknown } | null)?.label ?? ''),
    }))
    count = options.length
    value = k => options[k].id
    text = k => options[k].label
    indexOf = payload => {
      for (let i = 0; i < options.length; i++) if (options[i].id === payload) return i
      return undefined
    }
  } else {
    const low = finite(n.min) ? n.min : 0
    const high = finite(n.max) && n.max > low ? n.max : low
    const step = finite(n.step) && n.step > 0 ? n.step : 1
    const grid = build(low, step, low, high)
    count = Math.min((grid.highest ?? 0) + 1, PICKER_MAX_VALUES)
    value = k => textAtIndex(grid, k)
    text = k => {
      const padded = padDigits(value(k), minDigits)
      return unit === undefined ? padded : `${padded} ${unit}`
    }
    indexOf = payload =>
      typeof payload === 'string' && PLAIN_DECIMAL.test(payload)
        ? Math.min(indexOfValue(grid, parseFloat(payload)), count - 1)
        : undefined
  }
  return {
    count,
    value,
    text,
    indexOf,
    sends: (k, payload) => (indexOf(payload) === k ? undefined : value(k)),
  }
}
