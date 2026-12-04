/**
 * What the layout containers hold. A stack places its children top to bottom
 * as one group; it refuses the nodes that are groups or lists of their own. A
 * broken rule is reported by `validatePayload`, once per screen by the
 * serializer, and in the inspector's outline, and each renderer draws the
 * refused child as its `unsupported` placeholder; the render goes on.
 *
 * The serializer, which is part of an app's bundle, reads this module, so it
 * imports nothing and holds no documentation strings beyond its messages.
 * Each native renderer holds the same lists (`RenderTree.swift`,
 * `RenderModel.kt`), and the preview a copy (`layout.ts` of
 * `@wearjs/preview`); specs compare them with these.
 */

/** The node types a stack cannot hold: a stack, a card and a list. */
export const STACK_REFUSES: readonly string[] = ['stack', 'card', 'list']

/** One broken rule in the body of a container. */
export interface ContainmentProblem {
  /** The position of the child the problem is about; absent for the body as a whole. */
  readonly index?: number
  /** The prop the problem is about: `type` of the child, or `body` for the whole body. */
  readonly prop: string
  /** What is wrong, for example `a stack cannot hold "card"`. */
  readonly message: string
}

const typeOf = (node: unknown): string | undefined => {
  const type =
    typeof node === 'object' && node !== null ? (node as { type?: unknown }).type : undefined
  return typeof type === 'string' ? type : undefined
}

/**
 * The broken rules of a container's body, in the order of its children.
 * `container` is the type of the node that holds `body`; a container without
 * rules (a screen, a card) has none.
 */
export function containmentProblems(
  container: string,
  body: readonly unknown[],
): ContainmentProblem[] {
  const problems: ContainmentProblem[] = []
  if (container !== 'stack') {
    return problems
  }
  body.forEach((child, index) => {
    const type = typeOf(child)
    if (type !== undefined && STACK_REFUSES.indexOf(type) >= 0) {
      problems.push({ index, prop: 'type', message: `a stack cannot hold "${type}"` })
    }
  })
  return problems
}
