/**
 * The layout rules the preview draws by. The containment lists are a copy of
 * `layout.ts` in `@wearjs/ui`, kept literal so the browser bundle needs
 * nothing from the schema modules; a test pins them to the schema's.
 */

/** The node types a stack cannot hold. */
export const STACK_REFUSES: readonly string[] = ['stack', 'card', 'list']

const typeOf = (node: unknown): string => String((node as { type?: unknown } | null)?.type ?? '')

/** One child of a container as the preview draws it. */
export interface LaidOutChild {
  /** The position of the child in the payload's body. */
  readonly index: number
  readonly node: unknown
  /** Set when the container cannot hold the child: the placeholder text after `unsupported: `. */
  readonly refused?: string
}

/**
 * The children a container draws, in order, as the native renderers draw
 * them: a child the container cannot hold is drawn as unsupported, named
 * after its type and the container. A container without rules (the screen,
 * a card) draws every child.
 */
export const layoutChildren = (container: string, nodes: readonly unknown[]): LaidOutChild[] =>
  nodes.map((node, index) => {
    const type = typeOf(node)
    return container === 'stack' && STACK_REFUSES.includes(type)
      ? { index, node, refused: `${type} in stack` }
      : { index, node }
  })
