import type { BodyNode, RenderPayload, ScreenNode } from './schema/nodes'
import { SCHEMA_VERSION } from './schema/nodes'
import type { AuthoredBodyNode, AuthoredScreen, SelectHandler, TapHandler } from './builders'

/** A handler stored in the registry; native may pass a string value back. */
type ValueHandler = (value?: string) => void
import { currentTheme } from './theme'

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

  dispatch(handlerId: string, value?: string): boolean {
    const handler = this.handlers.get(handlerId)
    if (!handler) {
      return false
    }
    handler(value)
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
    case 'card':
      // Recurse so nested children register their handlers too.
      return { ...node, body: node.body.map(child => serializeNode(child, registry)) }
    default:
      return node
  }
}

/**
 * Turn an authored screen into a JSON-safe schema screen, registering its
 * interaction handlers into `registry`.
 */
export function serializeScreen(authored: AuthoredScreen, registry: HandlerRegistry): ScreenNode {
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
