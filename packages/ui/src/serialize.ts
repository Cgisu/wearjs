import { reportError } from '@wearjs/core'
import type { BodyNode, RenderPayload, ScreenNode } from './schema/nodes'
import { SCHEMA_VERSION } from './schema/nodes'
import { containmentProblems } from './schema/layout'
import type { AuthoredBodyNode, AuthoredScreen, SelectHandler, TapHandler } from './builders'

/** A handler stored in the registry; native may pass a string value back. */
type ValueHandler = (value?: string) => void
import { currentTheme } from './theme'
import { reportRejection } from './rejections'
import { parseStepValue, pickerRange, sliderRange, stepperRange } from './stepping'
import { inputText } from './input-text'
import type { StepRange } from './stepping'

/**
 * Handlers live in JS; the render tree carries string ids for them. A
 * registry is rebuilt on every render so stale handlers cannot leak across
 * renders.
 */
export class HandlerRegistry {
  private handlers = new Map<string, (value?: string) => void>()
  private nextId = 0

  /**
   * Store a handler and return its id. With `stableId` (derived from node keys
   * by the serializer) the id is that string; without one, or when it is
   * already taken, it is the next positional `h<n>`. A stable id does not
   * advance the positional numbering.
   */
  register(handler: SelectHandler | TapHandler | ValueHandler, stableId?: string): string {
    const id =
      stableId !== undefined && !this.handlers.has(stableId) ? stableId : `h${++this.nextId}`
    this.handlers.set(id, handler as ValueHandler)
    return id
  }

  /**
   * Register a handler that receives a number. The renderer's string is parsed
   * and snapped to the step grid of `range`; a string that is not a plain
   * decimal, or a number outside the range, throws before the handler runs, so
   * a faulty renderer cannot put NaN or a stray number into app state. The
   * throw is reported the way any handler error is.
   */
  registerNumber(
    handler: (value: number) => void,
    range: StepRange,
    what: string,
    stableId?: string,
  ): string {
    return this.register((value?: string) => {
      let parsed: number
      try {
        parsed = parseStepValue(value, range)
      } catch (error) {
        throw new Error(`${what} action dropped: ${(error as Error).message}`)
      }
      return handler(parsed)
    }, stableId)
  }

  /**
   * Run a handler; false when the id is unknown. A synchronous throw reaches
   * the caller. When the handler is async, the rejection of its promise is
   * reported with `context` (`handler` when left out).
   */
  dispatch(handlerId: string, value?: string, context?: string): boolean {
    const handler = this.handlers.get(handlerId)
    if (!handler) {
      return false
    }
    const result: unknown = handler(value)
    reportRejection(result, context ?? 'handler')
    return true
  }

  size(): number {
    return this.handlers.size
  }
}

/** Longest accepted node key; `NODE_KEY_MAX_LENGTH` of the schema specs. */
const KEY_MAX_LENGTH = 64

/** Escape the two separators of a stable handler id, and the escape character itself. */
const escapeKey = (key: string): string =>
  key.replace(/%/g, '%25').replace(/\//g, '%2F').replace(/#/g, '%23')

/** State shared by every body of one serialized screen. */
interface Walk {
  registry: HandlerRegistry
  /** How the screen is named in a report: `screen "Title"` or `a screen`. */
  which: string
  /** True once a rejected key was reported: one report per screen. */
  reported: boolean
  /** True once a broken containment rule was reported: one report per screen. */
  refused: boolean
  /** True once a misplaced motion hint was reported: one report per screen. */
  unmoved: boolean
}

/** One body: the key path of its enclosing bodies, and the keys taken in it. */
interface Scope {
  /**
   * `''` for the screen body; for the body of a keyed container in a keyed
   * scope, the container's path, its escaped key and `/`. Null below an
   * unkeyed container, where handler ids stay positional.
   */
  path: string | null
  seen: Map<string, true>
  /** True for the body of a row and of a stack inside a row. */
  inRow: boolean
}

const newScope = (path: string | null, inRow = false): Scope => ({
  path,
  seen: new Map<string, true>(),
  inRow,
})

/**
 * The key a node keeps: a string of 1 to 64 characters not yet taken in its
 * body. Undefined when the node has none or loses it; the first lost key of a
 * screen is reported, and the node is serialized as if it had no key.
 */
const acceptKey = (node: AuthoredBodyNode, scope: Scope, walk: Walk): string | undefined => {
  const key: unknown = node.key
  if (key === undefined || key === null) {
    return undefined
  }
  const valid = typeof key === 'string' && key.length > 0 && key.length <= KEY_MAX_LENGTH
  if (valid && !scope.seen.has(key)) {
    scope.seen.set(key, true)
    return key
  }
  if (!walk.reported) {
    walk.reported = true
    reportError(
      new Error(
        valid
          ? `duplicate key "${key}" in ${walk.which}`
          : `key ${JSON.stringify(key)} in ${walk.which} is not a string of 1 to 64 characters`,
      ),
      'render',
    )
  }
  return undefined
}

const serializeNode = (authored: AuthoredBodyNode, scope: Scope, walk: Walk): BodyNode => {
  const key = acceptKey(authored, scope, walk)
  reportMotion(authored, key !== undefined && scope.path !== null, walk)
  let node = authored
  if (key === undefined && 'key' in node) {
    // A rejected (or null) key is left out of the payload.
    node = { ...node }
    delete node.key
  }
  const registry = walk.registry
  // A keyed node in a keyed scope gets handler ids from its key path, so a
  // node inserted before it does not change them.
  const stable = (prop: string): string | undefined =>
    key !== undefined && scope.path !== null
      ? `k:${scope.path}${escapeKey(key)}#${prop}`
      : undefined
  switch (node.type) {
    case 'list':
      return {
        ...node,
        onSelect: node.onSelect ? registry.register(node.onSelect, stable('onSelect')) : undefined,
      }
    case 'button':
      return { ...node, onTap: registry.register(node.onTap, stable('onTap')) }
    case 'toggle': {
      const onChange = node.onChange
      return {
        ...node,
        onChange: registry.register(
          (value?: string) => onChange(value === 'true'),
          stable('onChange'),
        ),
      }
    }
    case 'slider':
      return {
        ...node,
        onChange: registry.registerNumber(
          node.onChange,
          sliderRange(node),
          'slider',
          stable('onChange'),
        ),
      }
    case 'stepper':
      return {
        ...node,
        onChange: registry.registerNumber(
          node.onChange,
          stepperRange(node),
          'stepper',
          stable('onChange'),
        ),
      }
    case 'chip':
      return { ...node, onTap: registry.register(node.onTap, stable('onTap')) }
    case 'picker': {
      if (Array.isArray(node.options)) {
        const onOption = node.onChange as (id: string) => void
        const ids = node.options.map(option => (option ? option.id : undefined))
        return {
          ...node,
          // Only the id of an option of this render reaches the handler.
          onChange: registry.register((value?: string) => {
            if (value === undefined || ids.indexOf(value) < 0) {
              throw new Error(
                `picker action dropped: ${JSON.stringify(value)} matches no option id`,
              )
            }
            return onOption(value)
          }, stable('onChange')),
        }
      }
      return {
        ...node,
        onChange: registry.registerNumber(
          node.onChange as (value: number) => void,
          pickerRange({ min: node.min as number, max: node.max as number, step: node.step }),
          'picker',
          stable('onChange'),
        ),
      }
    }
    case 'input': {
      const onText = node.onChange
      const maxLength = node.maxLength
      return {
        ...node,
        // The handler receives one line, cut to maxLength, whatever the renderer sent.
        onChange: registry.register(
          (value?: string) => onText(inputText(value ?? '', maxLength)),
          stable('onChange'),
        ),
      }
    }
    default: {
      if (!isContainer(node)) {
        return node
      }
      reportContainment(node, scope.inRow, walk)
      // Recurse so nested children register their handlers too.
      const inner = newScope(
        key !== undefined && scope.path !== null ? `${scope.path}${escapeKey(key)}/` : null,
        scope.inRow || node.type === 'row',
      )
      return { ...node, body: node.body.map(child => serializeNode(child, inner, walk)) }
    }
  }
}

/** The authored nodes that hold a body of child nodes. */
type AuthoredContainer = Extract<AuthoredBodyNode, { body: AuthoredBodyNode[] }>

/** The node types that hold a body of child nodes. */
const CONTAINER_TYPES: readonly string[] = ['card', 'stack', 'row', 'pickerGroup']

const isContainer = (node: AuthoredBodyNode): node is AuthoredContainer =>
  CONTAINER_TYPES.indexOf(node.type) >= 0

/**
 * Reports the first broken containment rule of a screen (a row that holds a
 * toggle, for example). `inRow` is true for the containers below a row. The node is sent as it is; each renderer draws the
 * refused child as its placeholder.
 */
const reportContainment = (node: AuthoredContainer, inRow: boolean, walk: Walk): void => {
  if (walk.refused) {
    return
  }
  const problems = containmentProblems(node.type, Array.isArray(node.body) ? node.body : [], inRow)
  if (problems.length > 0) {
    walk.refused = true
    reportError(new Error(`in ${walk.which}, ${problems[0].message}`), 'render')
  }
}

/**
 * Reports the first misplaced motion hint of a screen: `animate` on a node
 * that does not take it, or on a text or a metric that the renderers cannot
 * follow from one render to the next, because it or a container above it
 * has no key (`keyed` is false). The node is sent as it is; each renderer
 * draws it without motion.
 */
const reportMotion = (node: AuthoredBodyNode, keyed: boolean, walk: Walk): void => {
  const hint = (node as { animate?: unknown }).animate
  if (walk.unmoved || hint === undefined || hint === null) {
    return
  }
  const takes = node.type === 'text' || node.type === 'metric'
  if (takes && keyed) {
    return
  }
  walk.unmoved = true
  reportError(
    new Error(
      takes
        ? `in ${walk.which}, a ${node.type} with animate needs a key, and a key on every container above it; it is drawn without motion`
        : `in ${walk.which}, a ${node.type} does not take animate; only text and metric do`,
    ),
    'render',
  )
}

const countPrimaryActions = (nodes: AuthoredBodyNode[]): number =>
  nodes.reduce(
    (count, node) =>
      count +
      (node.type === 'button' && node.primaryAction === true ? 1 : 0) +
      (isContainer(node) ? countPrimaryActions(node.body) : 0),
    0,
  )

/**
 * Turn an authored screen into a JSON-safe schema screen, registering its
 * interaction handlers into `registry`. A screen has at most one primary
 * action: the platforms give the gesture or button to a single control.
 *
 * A node's `key` is kept when it is a string of 1 to 64 characters that no
 * earlier sibling took; otherwise the node is sent without it and the first
 * such key of the screen is reported. A keyed handler node whose enclosing
 * containers are all keyed gets the handler id `k:<container keys>/<key>#<prop>`;
 * every other handler gets the next positional id `h<n>`.
 *
 * A container that holds a node it cannot hold (see `schema/layout.ts`) is
 * sent as it is, and the first such node of the screen is reported.
 */
export function serializeScreen(authored: AuthoredScreen, registry: HandlerRegistry): ScreenNode {
  const which = authored.title === undefined ? 'a screen' : `screen "${authored.title}"`
  const primaryActions = countPrimaryActions(authored.body)
  if (primaryActions > 1) {
    throw new Error(
      `${which} has ${primaryActions} buttons with primaryAction; a screen has at most one`,
    )
  }
  const walk: Walk = { registry, which, reported: false, refused: false, unmoved: false }
  const scope = newScope('')
  return {
    type: 'screen',
    title: authored.title,
    body: authored.body.map(node => serializeNode(node, scope, walk)) as ScreenNode['body'],
  }
}

/** The payload of one render; every payload carries its render id and stack depth. */
export function renderPayload(
  screen: ScreenNode,
  canGoBack: boolean,
  renderId: number,
  depth: number,
): RenderPayload {
  const theme = currentTheme()
  return {
    version: SCHEMA_VERSION,
    screen,
    canGoBack,
    ...(theme ? { theme } : {}),
    renderId,
    depth,
  }
}
