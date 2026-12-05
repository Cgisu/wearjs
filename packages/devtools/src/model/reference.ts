import { COMMON_NODE_PROPS, NODE_SPECS } from '@wearjs/ui/schema'
import type { NodeSpec, PropSpec } from '@wearjs/ui/schema'
import type { NodeReference, PlatformDifference, PlatformSupport, PropReference } from './types'

/** The row type the outline uses for an entry of a list's `items`. */
export const LIST_ITEM_TYPE = 'listItem'

/** The row type the outline uses for an entry of a picker's `options`. */
export const PICKER_OPTION_TYPE = 'pickerOption'

const SPECS: Readonly<Record<string, NodeSpec>> = NODE_SPECS

const PLATFORMS: readonly Pick<PlatformSupport, 'platform' | 'title'>[] = [
  { platform: 'watchos', title: 'watchOS (SwiftUI)' },
  { platform: 'wearos', title: 'Wear OS (Compose)' },
]

/**
 * The schema carries no per-platform flags: it is the single contract the
 * native renderers implement, so every schema type is supported on each and
 * anything else is not. A renderer that drops out of parity changes this
 * function, not the callers.
 */
export function platformSupport(type: string): readonly PlatformSupport[] {
  const supported =
    Object.prototype.hasOwnProperty.call(SPECS, type) ||
    type === LIST_ITEM_TYPE ||
    type === PICKER_OPTION_TYPE
  return PLATFORMS.map(platform => ({ ...platform, supported }))
}

/** The differences the schema records for a node type, in the order of the platforms. */
export function platformDifferences(type: string): readonly PlatformDifference[] {
  const differences: Readonly<Record<string, string | undefined>> =
    (Object.prototype.hasOwnProperty.call(SPECS, type) ? SPECS[type].differences : undefined) ?? {}
  return PLATFORMS.filter(platform => differences[platform.platform] !== undefined).map(
    platform => ({ ...platform, text: differences[platform.platform] as string }),
  )
}

export const isKnownNodeType = (type: string): boolean =>
  Object.prototype.hasOwnProperty.call(SPECS, type)

/** `watchOS (SwiftUI)` → `watchOS` */
const platformName = (title: string): string => title.replace(/\s*\(.*\)$/, '')

const propReference = (name: string, spec: PropSpec): PropReference => {
  const honoured = spec.platforms
  return {
    name,
    kind: spec.kind,
    required: spec.required,
    doc: spec.doc,
    values: spec.values,
    range: spec.range,
    handler: spec.kind === 'handler',
    ...(honoured
      ? {
          platforms: PLATFORMS.filter(item => honoured.includes(item.platform)).map(item =>
            platformName(item.title),
          ),
        }
      : {}),
  }
}

const propReferences = (props: Readonly<Record<string, PropSpec>>): PropReference[] =>
  Object.keys(props).map(name => propReference(name, props[name]))

/** Names of the handler props of a node type, derived from the schema. */
export function handlerProps(type: string): string[] {
  const spec = SPECS[type]
  return spec ? Object.keys(spec.props).filter(name => spec.props[name].kind === 'handler') : []
}

/** Reference data for a node type from the schema; undefined for a type it does not know. */
export function nodeReference(type: string): NodeReference | undefined {
  if (type === LIST_ITEM_TYPE) {
    const items = SPECS.list?.props.items
    return {
      type,
      summary: 'One row of a list.',
      interactive: SPECS.list?.interactive ?? false,
      container: false,
      props: propReferences(items?.itemProps ?? {}),
      support: platformSupport(type),
      differences: [],
    }
  }
  if (type === PICKER_OPTION_TYPE) {
    return {
      type,
      summary: 'One option of a picker; it sends its id when it is chosen.',
      interactive: true,
      container: false,
      props: propReferences(SPECS.picker?.props.options?.itemProps ?? {}),
      support: platformSupport(type),
      differences: [],
    }
  }
  if (!isKnownNodeType(type)) {
    return undefined
  }
  const spec = SPECS[type]
  return {
    type,
    summary: spec.summary,
    component: spec.component,
    interactive: spec.interactive,
    container: spec.container,
    // A body node also takes the props every node may carry (`key`), after its own.
    props:
      type === 'screen'
        ? propReferences(spec.props)
        : [...propReferences(spec.props), ...propReferences(COMMON_NODE_PROPS)],
    support: platformSupport(type),
    differences: platformDifferences(type),
  }
}
