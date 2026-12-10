import { highestIndex, parseDecimal, pickerRange } from '../stepping'
import { containmentProblems } from './layout'
import { COMMON_NODE_PROPS, NODE_SPECS, PAYLOAD_SPEC } from './specs'
import type { EnvelopeProp, PropSpec } from './specs'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const describe = (value: unknown): string =>
  value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value

const hasSpec = (type: string): type is keyof typeof NODE_SPECS =>
  Object.prototype.hasOwnProperty.call(NODE_SPECS, type)

/**
 * `keyed` is true for the props of a node whose containers all have a key
 * (or that has none above it): a motion hint below it needs only keys from
 * there on.
 */
function checkProp(
  spec: PropSpec | EnvelopeProp,
  value: unknown,
  path: string,
  problems: string[],
  inRow = false,
  keyed = true,
): void {
  switch (spec.kind) {
    case 'string':
    case 'handler': {
      if (typeof value !== 'string') {
        problems.push(`${path}: expected string, got ${describe(value)}`)
        return
      }
      const pattern = 'pattern' in spec ? spec.pattern : undefined
      if (pattern !== undefined && !new RegExp(pattern).test(value)) {
        problems.push(`${path}: ${JSON.stringify(value)} does not match ${pattern}`)
      }
      return
    }
    case 'boolean':
      if (typeof value !== 'boolean')
        problems.push(`${path}: expected boolean, got ${describe(value)}`)
      return
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        problems.push(`${path}: expected number, got ${describe(value)}`)
        return
      }
      if ('integer' in spec && spec.integer && !Number.isInteger(value)) {
        problems.push(`${path}: expected a whole number, got ${value}`)
        return
      }
      const range = 'range' in spec ? spec.range : undefined
      if (range && (value < range[0] || value > range[1])) {
        problems.push(`${path}: ${value} is outside ${range[0]}..${range[1]}`)
      }
      return
    }
    case 'enum':
    case 'color': {
      const values = 'values' in spec ? (spec.values ?? []) : []
      if (typeof value !== 'string' || !values.includes(value)) {
        problems.push(`${path}: expected one of ${values.join(', ')}, got ${JSON.stringify(value)}`)
      }
      return
    }
    case 'nodes':
      if (!Array.isArray(value)) {
        problems.push(`${path}: expected array, got ${describe(value)}`)
        return
      }
      value.forEach((child, index) =>
        checkNode(child, `${path}[${index}]`, false, problems, inRow, keyed),
      )
      checkUnique(
        value.map(child => (isRecord(child) ? child.key : undefined)),
        index => `${path}[${index}].key`,
        problems,
      )
      return
    case 'items': {
      if (!Array.isArray(value)) {
        problems.push(`${path}: expected array, got ${describe(value)}`)
        return
      }
      const itemProps = 'itemProps' in spec ? (spec.itemProps ?? {}) : {}
      value.forEach((item, index) => {
        const itemPath = `${path}[${index}]`
        if (!isRecord(item)) {
          problems.push(`${itemPath}: expected object, got ${describe(item)}`)
          return
        }
        checkProps(itemProps, item, itemPath, problems)
      })
      // The id of a row is also its identity, so it is unique within its list.
      if ('id' in itemProps) {
        checkUnique(
          value.map(item => (isRecord(item) ? item.id : undefined)),
          index => `${path}[${index}].id`,
          problems,
        )
      }
      return
    }
    case 'object':
      if (!isRecord(value)) problems.push(`${path}: expected object, got ${describe(value)}`)
      return
  }
}

/** Report each string that repeats an earlier one of `values`, with both paths. */
function checkUnique(
  values: unknown[],
  pathOf: (index: number) => string,
  problems: string[],
): void {
  const first = new Map<string, number>()
  values.forEach((value, index) => {
    if (typeof value !== 'string') {
      return
    }
    const earlier = first.get(value)
    if (earlier === undefined) {
      first.set(value, index)
    } else {
      problems.push(`${pathOf(index)}: duplicate of ${pathOf(earlier)}`)
    }
  })
}

/** `inRow` is true for the props of a row and of the nodes below one; `keyed` as for `checkProp`. */
function checkProps(
  specs: Readonly<Record<string, PropSpec>>,
  source: Record<string, unknown>,
  path: string,
  problems: string[],
  inRow = false,
  keyed = true,
): void {
  for (const [name, spec] of Object.entries(specs)) {
    const value = source[name]
    const at = path ? `${path}.${name}` : name
    if (value === undefined || value === null) {
      if (spec.required) problems.push(`${at}: required`)
      continue
    }
    checkProp(spec, value, at, problems, inRow, keyed)
  }
}

/** The node types that take the motion hint `animate`. */
const ANIMATED_TYPES: readonly string[] = ['text', 'metric']

/**
 * `inRow` is true for a node below a row; `keyed` is true when every
 * container above the node has a key.
 */
function checkNode(
  node: unknown,
  path: string,
  isRoot: boolean,
  problems: string[],
  inRow = false,
  keyed = true,
): void {
  if (!isRecord(node)) {
    problems.push(`${path}: expected object, got ${describe(node)}`)
    return
  }
  const type = node.type
  if (typeof type !== 'string') {
    problems.push(`${path}.type: required`)
    return
  }
  // `screen` is the root only; it cannot be nested in a body.
  if (!hasSpec(type) || (type === 'screen') !== isRoot) {
    problems.push(`${path}.type: unknown node type ${JSON.stringify(type)}`)
    return
  }
  if (!isRoot) {
    checkProps(COMMON_NODE_PROPS, node, path, problems)
    if (node.dimmed === 'placeholder' && type !== 'text' && type !== 'metric') {
      problems.push(`${path}.dimmed: placeholder only on text and metric`)
    }
  }
  // A node is followed from one render to the next by its key and the keys
  // of the containers above it; the renderers draw a hint without them with no motion.
  const ownKey = isRoot || typeof node.key === 'string'
  if (!isRoot && node.animate !== undefined && node.animate !== null) {
    if (ANIMATED_TYPES.indexOf(type) < 0) {
      problems.push(`${path}.animate: only text and metric take it`)
    } else if (!keyed || !ownKey) {
      problems.push(`${path}.animate: needs a key on the node and on every container above it`)
    }
  }
  const before = problems.length
  checkProps(NODE_SPECS[type].props, node, path, problems, inRow || type === 'row', keyed && ownKey)
  // The cross-prop rules need every number to be valid on its own first.
  if (problems.length === before && (type === 'slider' || type === 'stepper')) {
    checkRange(type, node, path, problems)
  }
  if (problems.length === before && type === 'picker') {
    checkPicker(node, path, problems)
  }
  if (problems.length === before && type === 'input') {
    checkInput(node, path, problems)
  }
  if (type === 'button' && node.iconOnly === true && node.icon === undefined) {
    problems.push(`${path}.icon: required with iconOnly`)
  }
  if (Array.isArray(node.body)) {
    checkContainment(type, node.body, `${path}.body`, inRow, problems)
  }
}

/**
 * The rules of what a layout container holds (`layout.ts`). A child of an
 * unknown type is reported as unknown, not again as refused.
 */
function checkContainment(
  type: string,
  body: unknown[],
  path: string,
  inRow: boolean,
  problems: string[],
): void {
  for (const problem of containmentProblems(type, body, inRow)) {
    if (problem.index === undefined) {
      problems.push(`${path}: ${problem.message}`)
      continue
    }
    const child = body[problem.index]
    const type = isRecord(child) ? String(child.type) : ''
    if (problem.prop === 'type' && (!hasSpec(type) || type === 'screen')) {
      continue
    }
    problems.push(`${path}[${problem.index}].${problem.prop}: ${problem.message}`)
  }
}

/** Smallest step: the numbers of a control travel with at most 9 decimals. */
const MIN_STEP = 0.000001

/** The rules of `slider` and `stepper` that involve more than one prop. */
function checkRange(
  type: 'slider' | 'stepper',
  node: Record<string, unknown>,
  path: string,
  problems: string[],
): void {
  const value = node.value as number
  const slider = type === 'slider'
  const min = typeof node.min === 'number' ? node.min : slider ? 0 : undefined
  const max = typeof node.max === 'number' ? node.max : slider ? 1 : undefined
  if (min !== undefined && max !== undefined && !(min < max)) {
    problems.push(`${path}.min: ${min} is not below max ${max}`)
    return
  }
  const span = min !== undefined && max !== undefined ? max - min : undefined
  const step = typeof node.step === 'number' ? node.step : undefined
  if (step !== undefined) {
    if (!(step > 0)) {
      problems.push(`${path}.step: ${step} is not above 0`)
    } else if (step < MIN_STEP) {
      problems.push(`${path}.step: ${step} is below the smallest step ${MIN_STEP}`)
    } else if (span !== undefined && step > span) {
      problems.push(`${path}.step: ${step} is larger than the range ${span}`)
    }
  }
  if ((min !== undefined && value < min) || (max !== undefined && value > max)) {
    problems.push(
      `${path}.value: ${value} is outside ${min === undefined ? '-inf' : min}..${max === undefined ? 'inf' : max}`,
    )
  }
}

/** The most options a picker holds. */
export const PICKER_MAX_OPTIONS = 100
/** The most values the range form of a picker has. */
export const PICKER_MAX_VALUES = 1000

/** The props of the range form of a picker, which the options form does not take. */
const PICKER_RANGE_PROPS = ['min', 'max', 'step', 'minDigits', 'unit']

/** The rules of `picker` that involve more than one prop. */
function checkPicker(node: Record<string, unknown>, path: string, problems: string[]): void {
  const value = node.value as string
  if (Array.isArray(node.options)) {
    const extra = PICKER_RANGE_PROPS.filter(name => node[name] !== undefined && node[name] !== null)
    for (const name of extra) {
      problems.push(`${path}.${name}: not allowed beside options`)
    }
    const options = node.options as { id: string }[]
    if (options.length < 1 || options.length > PICKER_MAX_OPTIONS) {
      problems.push(
        `${path}.options: ${options.length} options; 1 to ${PICKER_MAX_OPTIONS} are allowed`,
      )
    } else if (!options.some(option => option.id === value)) {
      problems.push(`${path}.value: ${JSON.stringify(value)} matches no option id`)
    }
    return
  }
  const min = typeof node.min === 'number' ? node.min : undefined
  const max = typeof node.max === 'number' ? node.max : undefined
  if (min === undefined && max === undefined) {
    problems.push(`${path}: neither options nor min and max are set`)
    return
  }
  if (min === undefined || max === undefined) {
    problems.push(
      `${path}.${min === undefined ? 'min' : 'max'}: required with ${min === undefined ? 'max' : 'min'}`,
    )
    return
  }
  if (!(min < max)) {
    problems.push(`${path}.min: ${min} is not below max ${max}`)
    return
  }
  const range = pickerRange({
    min,
    max,
    step: typeof node.step === 'number' ? node.step : undefined,
  })
  const step = range.step
  if (!(step > 0)) {
    problems.push(`${path}.step: ${step} is not above 0`)
    return
  }
  if (step < MIN_STEP) {
    problems.push(`${path}.step: ${step} is below the smallest step ${MIN_STEP}`)
    return
  }
  if (step > max - min) {
    problems.push(`${path}.step: ${step} is larger than the range ${max - min}`)
    return
  }
  const values = (highestIndex(range) ?? 0) + 1
  if (values > PICKER_MAX_VALUES) {
    problems.push(
      `${path}.step: ${step} makes ${values} values; at most ${PICKER_MAX_VALUES} are allowed`,
    )
  }
  const number = parseDecimal(value)
  if (number === undefined) {
    problems.push(`${path}.value: ${JSON.stringify(value)} is not a plain decimal number`)
  } else if (number < min || number > max) {
    problems.push(`${path}.value: ${value} is outside ${min}..${max}`)
  }
}

/** The rules of `input` that involve more than one prop, or the text of its value. */
function checkInput(node: Record<string, unknown>, path: string, problems: string[]): void {
  const value = node.value as string
  if (/[\n\r\u2028\u2029]/.test(value)) {
    problems.push(`${path}.value: holds a line break; an input holds one line`)
  }
  if (typeof node.maxLength === 'number' && value.length > node.maxLength) {
    problems.push(
      `${path}.value: ${value.length} characters, more than maxLength ${node.maxLength}`,
    )
  }
}

/**
 * Check a render payload against the schema specs and return human-readable
 * problems, each prefixed with its path (for example
 * `screen.body[2].items[0].id: required`). An empty array means the payload is
 * valid. Unknown extra props are allowed so newer payloads stay readable.
 */
export function validatePayload(payload: unknown): string[] {
  const problems: string[] = []
  if (!isRecord(payload)) {
    return [`payload: expected object, got ${describe(payload)}`]
  }
  for (const [name, spec] of Object.entries(PAYLOAD_SPEC)) {
    const value = payload[name]
    if (value === undefined || value === null) {
      if (spec.required) problems.push(`${name}: required`)
      continue
    }
    if (name === 'screen') {
      checkNode(value, 'screen', true, problems)
    } else if (name === 'theme') {
      if (!isRecord(value)) {
        problems.push(`theme: expected object, got ${describe(value)}`)
      } else {
        for (const [key, color] of Object.entries(value)) {
          if (typeof color !== 'string') {
            problems.push(`theme.${key}: expected string, got ${describe(color)}`)
          }
        }
      }
    } else {
      checkProp(spec, value, name, problems)
    }
  }
  return problems
}
