import { NODE_KEY_MAX_LENGTH, NODE_SPECS, containmentProblems } from '@wearjs/ui/schema'
import type { NodeSpec, NodeTypeName } from '@wearjs/ui/schema'
import {
  LIST_ITEM_TYPE,
  PICKER_OPTION_TYPE,
  handlerProps,
  isKnownNodeType,
  nodeReference,
  platformSupport,
} from './reference'
import type { DispatchActionCommand } from '@wearjs/core/devtools'
import type { ParseResult } from './input'
import { nodeWarnings, structureWarning } from './warnings'
import type {
  NodeAction,
  NodeDetails,
  NodeWarning,
  NumberInput,
  PropDetail,
  TreeNode,
} from './types'

const SPECS: Readonly<Record<string, NodeSpec>> = NODE_SPECS
const LABEL_LIMIT = 80

type Props = Readonly<Record<string, unknown>>

const text = (value: unknown): string =>
  value === undefined || value === null ? '' : String(value)

const clip = (value: string): string =>
  value.length > LABEL_LIMIT ? `${value.slice(0, LABEL_LIMIT - 1)}…` : value

const count = (value: unknown, singular: string, plural = `${singular}s`): string => {
  const n = Array.isArray(value) ? value.length : 0
  return `${n} ${n === 1 ? singular : plural}`
}

/** A number as it is written on the wire: at most 9 decimals, no trailing zeros or exponent. */
export const numberText = (value: unknown): string => {
  const n = typeof value === 'number' && isFinite(value) ? value : 0
  const written = n.toFixed(9).replace(/\.?0+$/, '')
  return written === '-0' || written === '' ? '0' : written
}

const finite = (value: unknown): number | undefined =>
  typeof value === 'number' && isFinite(value) ? value : undefined

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** What a number control accepts, from its props; the registry applies the same bounds. */
export function numberInputFor(type: string, props: Props): NumberInput | undefined {
  if (type === 'picker') {
    return Array.isArray(props.options)
      ? undefined
      : { min: finite(props.min), max: finite(props.max), step: finite(props.step) ?? 1 }
  }
  if (type !== 'slider' && type !== 'stepper') {
    return undefined
  }
  const slider = type === 'slider'
  const min = finite(props.min) ?? (slider ? 0 : undefined)
  const max = finite(props.max) ?? (slider ? 1 : undefined)
  const step = finite(props.step) ?? (slider ? ((max as number) - (min as number)) / 10 : 1)
  return { min, max, step }
}

/**
 * The command that sends a typed number through a slider or stepper handler.
 * The text must be a plain decimal inside the bounds; it is sent as written,
 * because the app's registry parses and snaps it to the step grid itself.
 */
export function numberCommand(
  action: NodeAction,
  text: string,
): ParseResult<DispatchActionCommand> {
  const input = action.input
  const typed = text.trim()
  if (!input) {
    return { ok: false, message: 'This node does not take a number.' }
  }
  if (!/^-?(0|[1-9]\d*)(\.\d+)?$/.test(typed) || !isFinite(Number(typed))) {
    return { ok: false, message: 'Enter a plain number, such as 12, -0.5 or 0.25.' }
  }
  const value = Number(typed)
  if (
    (input.min !== undefined && value < input.min) ||
    (input.max !== undefined && value > input.max)
  ) {
    const low = input.min === undefined ? 'no lower limit' : numberText(input.min)
    const high = input.max === undefined ? 'no upper limit' : numberText(input.max)
    return { ok: false, message: `Enter a number from ${low} to ${high}.` }
  }
  return { ok: true, value: { ...action.command, value: typed } }
}

/**
 * One rule per node type, typed so that a type added to the schema without a
 * rule does not compile. The row type of a list is not a schema type and has
 * its own rule.
 */
export const LABEL_RULES: Record<
  NodeTypeName | typeof LIST_ITEM_TYPE | typeof PICKER_OPTION_TYPE,
  (props: Props) => string
> = {
  screen: p => text(p.title),
  text: p => text(p.value),
  metric: p =>
    `${text(p.label)}: ${text(p.value)}${p.unit === undefined ? '' : ` ${text(p.unit)}`}`,
  list: p => count(p.items, 'row'),
  button: p => text(p.label),
  progressRing: p => {
    const percent = `${Math.round((Number(p.value) || 0) * 100)}%`
    return p.label === undefined ? percent : `${text(p.label)} ${percent}`
  },
  spacer: () => '',
  toggle: p => `${text(p.label)} (${p.value ? 'on' : 'off'})`,
  card: p => count(p.body, 'child', 'children'),
  stack: p => count(p.body, 'child', 'children'),
  row: p => count(p.body, 'child', 'children'),
  sectionHeader: p => text(p.label),
  divider: () => '',
  icon: p => text(p.name),
  slider: p =>
    p.label === undefined ? numberText(p.value) : `${text(p.label)} ${numberText(p.value)}`,
  stepper: p => `${numberText(p.value)}${p.unit === undefined ? '' : ` ${text(p.unit)}`}`,
  chip: p => `${text(p.label)}${p.selected === true ? ' (selected)' : ''}`,
  picker: p => `${text(p.label)}: ${pickerValueText(p)}`,
  pickerGroup: p => `${text(p.label)}: ${count(p.body, 'picker')}`,
  input: p => {
    const shown = text(p.value) || text(p.placeholder)
    return p.label === undefined ? shown : `${text(p.label)}: ${shown}`
  },
  image: p => text(p.alt) || text(p.src).slice(text(p.src).lastIndexOf('/') + 1),
  listItem: p => (p.detail === undefined ? text(p.label) : `${text(p.label)} · ${text(p.detail)}`),
  pickerOption: p => text(p.label),
}

/** The value of a picker as it is shown: the option's label, or the number with its unit. */
function pickerValueText(props: Props): string {
  if (Array.isArray(props.options)) {
    const option = props.options.find(item => isRecord(item) && item.id === props.value)
    return isRecord(option) ? text(option.label) : text(props.value)
  }
  return `${text(props.value)}${props.unit === undefined ? '' : ` ${text(props.unit)}`}`
}

/** Label of a node: its rule's summary, empty for a type without a rule. */
export function labelFor(type: string, props: Props): string {
  const rule = (LABEL_RULES as Record<string, ((props: Props) => string) | undefined>)[type]
  return rule && Object.prototype.hasOwnProperty.call(LABEL_RULES, type) ? clip(rule(props)) : ''
}

type ActionValue = (props: Props, row?: Props) => string | undefined

/**
 * The value a handler receives when its node is activated, per node type. A
 * type with a handler prop in the schema needs an entry; a test checks it.
 */
export const ACTION_VALUES: Readonly<Record<string, ActionValue>> = {
  button: () => undefined,
  toggle: props => String(!props.value),
  // A starting point for the Change control: one step up, or one step down at the top.
  slider: props => stepSuggestion('slider', props),
  stepper: props => stepSuggestion('stepper', props),
  chip: () => undefined,
  list: (_props, row) => text(row?.id),
  // An option sends its id; a range takes a typed number, starting one step up.
  picker: (props, row) =>
    row ? text(row.id) : stepSuggestion('picker', { ...props, value: Number(props.value) }),
  // The Change control takes typed text, starting at the value the input holds.
  input: props => text(props.value),
}

function stepSuggestion(type: string, props: Props): string {
  const input = numberInputFor(type, props) as NumberInput
  const value = finite(props.value) ?? input.min ?? 0
  const up = value + input.step
  return numberText(input.max !== undefined && up > input.max ? value - input.step : up)
}

const verbOf = (prop: string): string => prop.replace(/^on(?=[A-Z])/, '')

const actionFor = (
  type: string,
  props: Props,
  renderId: number | undefined,
  row?: Props,
): NodeAction | undefined => {
  const prop = handlerProps(type)[0]
  const handlerId = prop === undefined ? undefined : props[prop]
  if (prop === undefined || typeof handlerId !== 'string' || handlerId === '') {
    return undefined
  }
  const value = ACTION_VALUES[type]?.(props, row)
  const input = row ? undefined : numberInputFor(type, props)
  return {
    verb: verbOf(prop),
    prop,
    handlerId,
    value,
    ...(input ? { input } : {}),
    ...(type === 'input' && !row ? { text: true } : {}),
    command: {
      type: 'dispatchAction',
      handlerId,
      ...(value === undefined ? {} : { value }),
      ...(renderId === undefined ? {} : { renderId }),
    },
  }
}

const childPath = (path: string, prop: string, segment: string): string =>
  `${path === 'screen' ? '' : `${path}.`}${prop}.${segment}`

/**
 * The path segment of each node of a body: `k:<key>` for the first node with
 * a given key (a string of 1 to 64 characters), its index otherwise, so a
 * keyed node keeps its path, and with it the selection, when siblings are
 * inserted or moved. `%`, `.`, `-` and white space in the key are
 * percent-encoded. The preview (`@wearjs/preview`, `bodySegments`) emits the
 * same paths as `data-wear-path`.
 */
export function bodySegments(nodes: readonly unknown[]): string[] {
  const seen = new Set<string>()
  return nodes.map((child, i) => {
    const key = isRecord(child) ? child.key : undefined
    if (
      typeof key !== 'string' ||
      key.length === 0 ||
      key.length > NODE_KEY_MAX_LENGTH ||
      seen.has(key)
    ) {
      return String(i)
    }
    seen.add(key)
    const escaped = key.replace(/[%.\-\s]/g, c =>
      c === '.' ? '%2E' : c === '-' ? '%2D' : encodeURIComponent(c),
    )
    return `k:${escaped}`
  })
}

/**
 * One node of the outline. `inRow` is true below a row, and `structure` holds
 * the containment rules the node breaks where it sits.
 */
function build(
  value: unknown,
  path: string,
  renderId: number | undefined,
  inRow = false,
  structure: readonly NodeWarning[] = [],
): TreeNode {
  const raw = isRecord(value) ? value : {}
  const type = typeof raw.type === 'string' ? raw.type : 'unknown'
  const spec = isKnownNodeType(type) ? SPECS[type] : undefined
  const props: Record<string, unknown> = {}
  const children: TreeNode[] = []
  for (const key of Object.keys(raw)) {
    if (key !== 'type' && spec?.props[key]?.kind !== 'nodes') {
      props[key] = raw[key]
    }
  }
  let rowsCarryAction = false
  const own: NodeWarning[] = []
  if (spec) {
    for (const name of Object.keys(spec.props)) {
      const kind = spec.props[name].kind
      const list = raw[name]
      if (kind === 'nodes' && Array.isArray(list)) {
        const segments = bodySegments(list)
        const problems = containmentProblems(type, list, inRow)
        own.push(...problems.filter(p => p.index === undefined).map(structureWarning))
        list.forEach((child, i) =>
          children.push(
            build(
              child,
              childPath(path, name, segments[i]),
              renderId,
              inRow || type === 'row',
              problems.filter(p => p.index === i).map(structureWarning),
            ),
          ),
        )
      } else if (kind === 'items' && Array.isArray(list)) {
        rowsCarryAction = true
        list.forEach((item, i) => {
          const row = isRecord(item) ? item : {}
          const rowAction = actionFor(type, raw, renderId, row)
          const rowType = type === 'picker' ? PICKER_OPTION_TYPE : LIST_ITEM_TYPE
          children.push({
            path: childPath(path, name, String(i)),
            type: rowType,
            label: labelFor(rowType, row),
            props: row,
            children: [],
            ...(rowAction ? { action: rowAction } : {}),
          })
        })
      }
    }
  }
  const action = rowsCarryAction ? undefined : actionFor(type, raw, renderId)
  const broken = [...structure, ...own]
  return {
    path,
    type,
    label: labelFor(type, raw),
    props,
    children,
    ...(action ? { action } : {}),
    ...(broken.length > 0 ? { structure: broken } : {}),
  }
}

/**
 * Turn a render payload into an outline. Never throws: a malformed payload
 * yields what can be read of it, or null when there is no screen.
 */
export function buildTree(payload: unknown, renderId?: number): TreeNode | null {
  if (!isRecord(payload) || !isRecord(payload.screen)) {
    return null
  }
  const id = renderId ?? (typeof payload.renderId === 'number' ? payload.renderId : undefined)
  return build(payload.screen, 'screen', id)
}

export function countNodes(tree: TreeNode | null): number {
  return tree ? 1 + tree.children.reduce((sum, child) => sum + countNodes(child), 0) : 0
}

/** The node at a path, if any. */
export function findNode(tree: TreeNode | null, path: string): TreeNode | undefined {
  return pathTo(tree, path).pop()
}

/** The nodes from the root down to the node at `path`; empty when there is none. */
export function pathTo(tree: TreeNode | null, path: string): TreeNode[] {
  if (!tree) {
    return []
  }
  if (tree.path === path) {
    return [tree]
  }
  for (const child of tree.children) {
    const found = pathTo(child, path)
    if (found.length > 0) {
      return [tree, ...found]
    }
  }
  return []
}

/**
 * Keep a selection across renders: the same path stays selected only while it
 * still holds a node of the same type.
 */
export function resolveSelection(
  tree: TreeNode | null,
  previous: { path: string; type: string } | null,
): string | null {
  if (!previous) {
    return null
  }
  const node = findNode(tree, previous.path)
  return node && node.type === previous.type ? node.path : null
}

export interface VisibleNode {
  readonly node: TreeNode
  readonly depth: number
  readonly expandable: boolean
  readonly expanded: boolean
  /** False for an ancestor shown only because a descendant matches the filter. */
  readonly match: boolean
}

/** The outcome of a filter: the matching nodes and every node shown for them. */
export interface TreeFilterResult {
  /** Paths of the nodes that match. */
  readonly matches: ReadonlySet<string>
  /** Paths of the matches and of their ancestors. */
  readonly shown: ReadonlySet<string>
}

export interface TreeFilterOptions {
  /** Keep only the nodes this returns true for (combined with the text). */
  readonly only?: (node: TreeNode) => boolean
}

/** The text a filter is matched against: type, label and the plain prop values, handler ids left out. */
const searchText = (node: TreeNode): string => {
  const handlers = new Set(node.action ? [node.action.prop] : [])
  for (const name of Object.keys(node.props)) {
    if (/^on[A-Z]/.test(name)) {
      handlers.add(name)
    }
  }
  const values = Object.keys(node.props)
    .filter(name => !handlers.has(name))
    .map(name => node.props[name])
    .filter(value => ['string', 'number', 'boolean'].includes(typeof value))
    .map(String)
  return [node.type, node.label, ...values].join('\n').toLowerCase()
}

/**
 * Filter an outline by text: a node matches when its type, label or a plain
 * prop value contains every word of `query` (case is ignored). Ancestors of a
 * match stay shown. Returns null when there is nothing to filter by.
 */
export function filterTree(
  tree: TreeNode | null,
  query: string,
  options: TreeFilterOptions = {},
): TreeFilterResult | null {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0 && !options.only) {
    return null
  }
  const matches = new Set<string>()
  const shown = new Set<string>()
  const walk = (node: TreeNode, ancestors: readonly string[]): void => {
    const text = words.length > 0 ? searchText(node) : ''
    if (words.every(word => text.includes(word)) && (options.only?.(node) ?? true)) {
      matches.add(node.path)
      shown.add(node.path)
      ancestors.forEach(path => shown.add(path))
    }
    node.children.forEach(child => walk(child, [...ancestors, node.path]))
  }
  if (tree) {
    walk(tree, [])
  }
  return { matches, shown }
}

/**
 * The rows of an outline in display order, skipping the descendants of
 * collapsed paths. With a filter, only the shown nodes are rows, and the
 * ancestors of a match are open even when they were collapsed.
 */
export function visibleNodes(
  tree: TreeNode | null,
  collapsed: ReadonlySet<string>,
  filter: TreeFilterResult | null = null,
): VisibleNode[] {
  const rows: VisibleNode[] = []
  const walk = (node: TreeNode, depth: number): void => {
    const children = filter
      ? node.children.filter(child => filter.shown.has(child.path))
      : node.children
    const expandable = children.length > 0
    const expanded = expandable && (filter !== null || !collapsed.has(node.path))
    rows.push({ node, depth, expandable, expanded, match: filter?.matches.has(node.path) ?? true })
    if (expanded) {
      children.forEach(child => walk(child, depth + 1))
    }
  }
  if (tree && (!filter || filter.shown.has(tree.path))) {
    walk(tree, 0)
  }
  return rows
}

/** Everything the UI shows beside a selected node. */
export function describeNode(node: TreeNode): NodeDetails {
  const reference = nodeReference(node.type)
  const known = reference !== undefined
  const specs = new Map(reference?.props.map(prop => [prop.name, prop]))
  const props: PropDetail[] = []
  for (const prop of reference?.props ?? []) {
    if (prop.kind !== 'nodes' && Object.prototype.hasOwnProperty.call(node.props, prop.name)) {
      props.push({
        name: prop.name,
        value: node.props[prop.name],
        kind: prop.kind,
        doc: prop.doc,
        required: prop.required,
        handler: prop.handler,
        unknown: false,
        ...(prop.platforms ? { platforms: prop.platforms } : {}),
      })
    }
  }
  for (const name of Object.keys(node.props)) {
    if (!specs.has(name)) {
      props.push({ name, value: node.props[name], handler: false, unknown: true })
    }
  }
  const missing = (reference?.props ?? [])
    .filter(
      prop =>
        prop.required &&
        prop.kind !== 'nodes' &&
        !Object.prototype.hasOwnProperty.call(node.props, prop.name),
    )
    .map(prop => prop.name)
  return {
    path: node.path,
    type: node.type,
    label: node.label,
    known,
    reference,
    props,
    missing,
    action: node.action,
    support: platformSupport(node.type),
    warnings: nodeWarnings(node),
  }
}
