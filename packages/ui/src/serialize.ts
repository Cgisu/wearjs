import type { BodyNode, RenderPayload, ScreenNode } from './schema/nodes'
import { SCHEMA_VERSION } from './schema/nodes'
import type { AuthoredBodyNode, AuthoredScreen, SelectHandler, TapHandler } from './builders'

/** A handler stored in the registry; native may pass a string value back. */
type ValueHandler = (value?: string) => void
import { currentTheme } from './theme'
import { reportRejection } from './rejections'
import { parseStepValue, sliderRange, stepperRange } from './stepping'
import type { StepRange } from './stepping'

/**
 * Handlers live in JS; the render tree carries stable string ids for them.
 * A registry is rebuilt on every render so stale handlers cannot leak
 * across renders.
 */
export class HandlerRegistry {
  private handlers = new Map<string, (value?: string) => void>()
  private nextId = 0

  register(handler: SelectHandler | TapHandler | ValueHandler): string {
    const id = `h${++this.nextId}`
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
  registerNumber(handler: (value: number) => void, range: StepRange, what: string): string {
    return this.register((value?: string) => {
      let parsed: number
      try {
        parsed = parseStepValue(value, range)
      } catch (error) {
        throw new Error(`${what} action dropped: ${(error as Error).message}`)
      }
      return handler(parsed)
    })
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

const serializeNode = (node: AuthoredBodyNode, registry: HandlerRegistry): BodyNode => {
  switch (node.type) {
    case 'list':
      return {
        ...node,
        onSelect: node.onSelect ? registry.register(node.onSelect) : undefined,
      }
    case 'button':
      return { ...node, onTap: registry.register(node.onTap) }
    case 'toggle':
      return {
        ...node,
        onChange: registry.register((value?: string) => node.onChange(value === 'true')),
      }
    case 'slider':
      return {
        ...node,
        onChange: registry.registerNumber(node.onChange, sliderRange(node), 'slider'),
      }
    case 'stepper':
      return {
        ...node,
        onChange: registry.registerNumber(node.onChange, stepperRange(node), 'stepper'),
      }
    case 'chip':
      return { ...node, onTap: registry.register(node.onTap) }
    case 'card':
      // Recurse so nested children register their handlers too.
      return { ...node, body: node.body.map(child => serializeNode(child, registry)) }
    default:
      return node
  }
}

const countPrimaryActions = (nodes: AuthoredBodyNode[]): number =>
  nodes.reduce(
    (count, node) =>
      count +
      (node.type === 'button' && node.primaryAction === true ? 1 : 0) +
      (node.type === 'card' ? countPrimaryActions(node.body) : 0),
    0,
  )

/**
 * Turn an authored screen into a JSON-safe schema screen, registering its
 * interaction handlers into `registry`. A screen has at most one primary
 * action: the platforms give the gesture or button to a single control.
 */
export function serializeScreen(authored: AuthoredScreen, registry: HandlerRegistry): ScreenNode {
  const primaryActions = countPrimaryActions(authored.body)
  if (primaryActions > 1) {
    const which = authored.title === undefined ? 'a screen' : `screen "${authored.title}"`
    throw new Error(
      `${which} has ${primaryActions} buttons with primaryAction; a screen has at most one`,
    )
  }
  return {
    type: 'screen',
    title: authored.title,
    body: authored.body.map(node => serializeNode(node, registry)) as ScreenNode['body'],
  }
}

export function renderPayload(
  screen: ScreenNode,
  canGoBack: boolean,
  renderId?: number,
  depth?: number,
): RenderPayload {
  const theme = currentTheme()
  return {
    version: SCHEMA_VERSION,
    screen,
    canGoBack,
    ...(theme ? { theme } : {}),
    ...(renderId === undefined ? {} : { renderId }),
    ...(depth === undefined ? {} : { depth }),
  }
}
