import type { ContainmentProblem } from '@wearjs/ui/schema'
import { nodeReference, platformSupport } from './reference'
import type { NodeReference, NodeWarning, PlatformSupport, TreeNode } from './types'

/** `watchOS (SwiftUI)` → `watchOS` */
const platformName = (support: PlatformSupport): string => support.title.replace(/\s*\(.*\)$/, '')

const joinNames = (names: readonly string[]): string =>
  names.length <= 1
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`

const blank = (value: unknown): boolean => typeof value !== 'string' || value.trim() === ''

/**
 * A broken containment rule as a warning: the rule's sentence and what the
 * renderers draw instead. A problem of a child is shown on the child, one of
 * the body as a whole on its container.
 */
export function structureWarning(problem: ContainmentProblem): NodeWarning {
  const sentence = problem.message.charAt(0).toUpperCase() + problem.message.slice(1)
  const drawn =
    problem.prop === 'height'
      ? 'An image in a row needs a height; the renderers draw it as unsupported.'
      : problem.prop === 'type'
        ? `${sentence}; the renderers draw it as unsupported.`
        : problem.message.indexOf('buttons') >= 0
          ? `${sentence}; the renderers draw the buttons after the second as unsupported.`
          : `${sentence}; the renderers draw the first three and one unsupported placeholder for the rest.`
  return {
    kind: 'structure',
    ...(problem.prop === 'body' ? {} : { prop: problem.prop }),
    message: drawn,
  }
}

/**
 * The props a node sets that the renderers of some platforms do not honour,
 * as the schema records them (`platforms` of a prop spec): one warning per
 * prop, naming the platforms that ignore it.
 */
export function platformPropWarnings(
  reference: NodeReference,
  props: Readonly<Record<string, unknown>>,
): NodeWarning[] {
  const all = platformSupport(reference.type).map(platformName)
  const warnings: NodeWarning[] = []
  for (const prop of reference.props) {
    const value = props[prop.name]
    if (!prop.platforms || value === undefined || value === null || value === false) {
      continue
    }
    const ignoring = all.filter(name => prop.platforms?.indexOf(name) === -1)
    if (ignoring.length === 0) {
      continue
    }
    warnings.push({
      kind: 'platform',
      prop: prop.name,
      message: `"${prop.name}" is honoured on ${joinNames(prop.platforms)} only; ${joinNames(ignoring)} ${
        ignoring.length === 1 ? 'ignores' : 'ignore'
      } it.`,
    })
  }
  return warnings
}

/**
 * What a node's renderers will not draw as authored, and controls without an
 * accessible name. Derived from the schema only: the per-platform support of
 * the type (`platformSupport`), the props and allowed values of its spec, and
 * whether it is interactive and has a `label` prop. An image without `alt` is
 * not reported: the schema defines that as a decorative image.
 */
export function nodeWarnings(node: TreeNode): NodeWarning[] {
  const warnings: NodeWarning[] = []
  const support = platformSupport(node.type)
  const missing = support.filter(item => !item.supported).map(platformName)
  const drawing = support.filter(item => item.supported).map(platformName)
  const reference = nodeReference(node.type)
  if (!reference || missing.length > 0) {
    warnings.push({
      kind: 'platform',
      message: `"${node.type}" is not in the render-tree schema: ${joinNames(missing)} ${
        missing.length === 1 ? 'does' : 'do'
      } not draw it.`,
    })
  }
  if (!reference) {
    return warnings
  }
  const specs = new Map(reference.props.map(prop => [prop.name, prop]))
  const renderers = drawing.length > 0 ? joinNames(drawing) : 'The renderers'
  for (const name of Object.keys(node.props)) {
    const spec = specs.get(name)
    if (!spec) {
      warnings.push({
        kind: 'platform',
        prop: name,
        message: `"${name}" is not a prop of ${node.type} in the schema; ${renderers} ignore it.`,
      })
      continue
    }
    const value = node.props[name]
    if (
      spec.values &&
      value !== undefined &&
      value !== null &&
      !spec.values.includes(value as string)
    ) {
      warnings.push({
        kind: 'platform',
        prop: name,
        message: `${JSON.stringify(value)} is not a known value of "${name}"; ${renderers} fall back to a default or a placeholder.`,
      })
    }
  }
  warnings.push(...platformPropWarnings(reference, node.props))
  if (node.type === 'picker' && Array.isArray(node.props.options)) {
    const ids = node.props.options.map(option =>
      typeof option === 'object' && option !== null ? (option as { id?: unknown }).id : undefined,
    )
    if (ids.length > 0 && ids.indexOf(node.props.value) < 0) {
      warnings.push({
        kind: 'platform',
        prop: 'value',
        message: `${JSON.stringify(node.props.value)} matches no option id; ${renderers} show the first option.`,
      })
    }
  }
  const label = specs.get('label')
  // An input without a label is named by its placeholder.
  const named = node.type === 'input' && !blank(node.props.placeholder)
  if (reference.interactive && label?.kind === 'string' && blank(node.props.label) && !named) {
    warnings.push({
      kind: 'accessibility',
      prop: 'label',
      message: `No label: VoiceOver and TalkBack have no name to read for this ${
        node.type === 'listItem' ? 'row' : node.type === 'pickerOption' ? 'option' : node.type
      }.`,
    })
  }
  return [...warnings, ...(node.structure ?? [])]
}

/** The warnings of every node that has any, by path. */
export function treeWarnings(tree: TreeNode | null): ReadonlyMap<string, readonly NodeWarning[]> {
  const found = new Map<string, readonly NodeWarning[]>()
  const walk = (node: TreeNode): void => {
    const warnings = nodeWarnings(node)
    if (warnings.length > 0) {
      found.set(node.path, warnings)
    }
    node.children.forEach(walk)
  }
  if (tree) {
    walk(tree)
  }
  return found
}

/** A short text for a mark and its tooltip: the count and the messages. */
export function warningSummary(warnings: readonly NodeWarning[]): string {
  const count = `${warnings.length} warning${warnings.length === 1 ? '' : 's'}`
  return `${count}: ${warnings.map(warning => warning.message).join(' ')}`
}
