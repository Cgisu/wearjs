import { NODE_SPECS } from '@wearjs/ui/schema'
import type { NodeSpec, NodeTypeName } from '@wearjs/ui/schema'
import {
  LIST_ITEM_TYPE,
  handlerProps,
  isKnownNodeType,
  nodeReference,
  platformSupport,
} from './reference'
import type { NodeAction, NodeDetails, PropDetail, TreeNode } from './types'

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

/**
 * One rule per node type, typed so that a type added to the schema without a
 * rule does not compile. The row type of a list is not a schema type and has
 * its own rule.
 */
export const LABEL_RULES: Record<NodeTypeName | typeof LIST_ITEM_TYPE, (props: Props) => string> = {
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
  sectionHeader: p => text(p.label),
  divider: () => '',
  icon: p => text(p.name),
  image: p => text(p.alt) || text(p.src).slice(text(p.src).lastIndexOf('/') + 1),
  listItem: p => (p.detail === undefined ? text(p.label) : `${text(p.label)} · ${text(p.detail)}`),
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
  list: (_props, row) => text(row?.id),
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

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
  return {
    verb: verbOf(prop),
    prop,
    handlerId,
    value,
    command: {
      type: 'dispatchAction',
      handlerId,
      ...(value === undefined ? {} : { value }),
      ...(renderId === undefined ? {} : { renderId }),
    },
  }
}

const childPath = (path: string, prop: string, index: number): string =>
  `${path === 'screen' ? '' : `${path}.`}${prop}.${index}`

function build(value: unknown, path: string, renderId: number | undefined): TreeNode {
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
  if (spec) {
    for (const name of Object.keys(spec.props)) {
      const kind = spec.props[name].kind
      const list = raw[name]
      if (kind === 'nodes' && Array.isArray(list)) {
        list.forEach((child, i) => children.push(build(child, childPath(path, name, i), renderId)))
      } else if (kind === 'items' && Array.isArray(list)) {
        rowsCarryAction = true
        list.forEach((item, i) => {
          const row = isRecord(item) ? item : {}
          const rowAction = actionFor(type, raw, renderId, row)
          children.push({
            path: `${path}.${name}.${i}`,
            type: LIST_ITEM_TYPE,
            label: labelFor(LIST_ITEM_TYPE, row),
            props: row,
            children: [],
            ...(rowAction ? { action: rowAction } : {}),
          })
        })
      }
    }
  }
  const action = rowsCarryAction ? undefined : actionFor(type, raw, renderId)
  return {
    path,
    type,
    label: labelFor(type, raw),
    props,
    children,
    ...(action ? { action } : {}),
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
}

/** The rows of an outline in display order, skipping the descendants of collapsed paths. */
export function visibleNodes(tree: TreeNode | null, collapsed: ReadonlySet<string>): VisibleNode[] {
  const rows: VisibleNode[] = []
  const walk = (node: TreeNode, depth: number): void => {
    const expandable = node.children.length > 0
    const expanded = expandable && !collapsed.has(node.path)
    rows.push({ node, depth, expandable, expanded })
    if (expanded) {
      node.children.forEach(child => walk(child, depth + 1))
    }
  }
  if (tree) {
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
  }
}
