/**
 * What the layout containers hold. A row places its children side by side
 * and holds only nodes that have a width of their own; a stack places its
 * children top to bottom as one group and refuses the nodes that are groups
 * or lists of their own. A broken rule is reported by `validatePayload`, once
 * per screen by the serializer, and in the inspector's outline, and each
 * renderer draws the refused child as its `unsupported` placeholder; a row
 * of more than `ROW_MAX_NODES` nodes draws its first nodes and one
 * placeholder for the rest. The render goes on.
 *
 * The serializer, which is part of an app's bundle, reads this module, so it
 * imports nothing and holds no documentation strings beyond its messages.
 * Each native renderer holds the same lists and numbers (`RenderTree.swift`,
 * `RenderModel.kt`), and the preview a copy (`layout.ts` of
 * `@wearjs/preview`); specs compare them with these.
 */

/**
 * The node types a row holds. Below a row the deepest tree is stack, leaf:
 * a row never holds a row, at any depth.
 */
export const ROW_HOLDS: readonly string[] = [
  'text',
  'metric',
  'icon',
  'image',
  'progressRing',
  'button',
  'spacer',
  'stack',
]

/**
 * The most nodes a row holds, spacers not counted. A row of more draws these
 * and one `unsupported` placeholder that stands for the rest.
 */
export const ROW_MAX_NODES = 3

/**
 * The most buttons a row holds when one of them shows its label; three
 * buttons fit when each is drawn as its glyph alone (`iconOnly`).
 */
export const ROW_MAX_LABELLED_BUTTONS = 2

/** The node types a stack cannot hold: a stack, a card and a list. */
export const STACK_REFUSES: readonly string[] = ['stack', 'card', 'list']

/** The node types a stack inside a row holds. */
export const STACK_IN_ROW_HOLDS: readonly string[] = [
  'text',
  'metric',
  'icon',
  'image',
  'progressRing',
]

/** The node types a picker group holds: pickers. */
export const PICKER_GROUP_HOLDS: readonly string[] = ['picker']

/**
 * The most pickers a picker group holds. A group of more draws these and one
 * `unsupported` placeholder that stands for the rest.
 */
export const PICKER_GROUP_MAX_NODES = 3

/** One broken rule in the body of a container. */
export interface ContainmentProblem {
  /** The position of the child the problem is about; absent for the body as a whole. */
  readonly index?: number
  /** The prop the problem is about: `type` or `height` of the child, or `body` for the whole body. */
  readonly prop: string
  /** What is wrong, for example `a stack cannot hold "card"`. */
  readonly message: string
}

const propOf = (node: unknown, name: string): unknown =>
  typeof node === 'object' && node !== null ? (node as Record<string, unknown>)[name] : undefined

const typeOf = (node: unknown): string | undefined => {
  const type = propOf(node, 'type')
  return typeof type === 'string' ? type : undefined
}

/** A button drawn as its glyph alone: `iconOnly` with an `icon`. */
export const isGlyphButton = (node: unknown): boolean =>
  typeOf(node) === 'button' &&
  propOf(node, 'iconOnly') === true &&
  typeof propOf(node, 'icon') === 'string'

/** An image has a width of its own only with a height. */
const lacksHeight = (node: unknown, type: string): boolean =>
  type === 'image' && typeof propOf(node, 'height') !== 'number'

/**
 * The broken rules of a container's body, in the order of its children, then
 * those of the body as a whole. `container` is the type of the node that
 * holds `body`, and `inRow` is true for a stack inside a row. A picker group
 * holds pickers only, at most three. A container without rules (a screen, a
 * card) has none.
 */
export function containmentProblems(
  container: string,
  body: readonly unknown[],
  inRow = false,
): ContainmentProblem[] {
  const problems: ContainmentProblem[] = []
  if (container === 'pickerGroup') {
    body.forEach((child, index) => {
      const type = typeOf(child)
      if (type !== undefined && PICKER_GROUP_HOLDS.indexOf(type) < 0) {
        problems.push({ index, prop: 'type', message: `a picker group cannot hold "${type}"` })
      }
    })
    if (body.length > PICKER_GROUP_MAX_NODES) {
      problems.push({
        prop: 'body',
        message: `a picker group holds at most ${PICKER_GROUP_MAX_NODES} pickers, got ${body.length}`,
      })
    }
    return problems
  }
  const row = container === 'row'
  if (!row && container !== 'stack') {
    return problems
  }
  const name = row ? 'a row' : inRow ? 'a stack inside a row' : 'a stack'
  let nodes = 0
  let buttons = 0
  let labelled = false
  body.forEach((child, index) => {
    const type = typeOf(child)
    if (type === undefined) {
      return
    }
    const refused = row
      ? ROW_HOLDS.indexOf(type) < 0
      : inRow
        ? STACK_IN_ROW_HOLDS.indexOf(type) < 0
        : STACK_REFUSES.indexOf(type) >= 0
    if (refused) {
      problems.push({ index, prop: 'type', message: `${name} cannot hold "${type}"` })
    } else if ((row || inRow) && lacksHeight(child, type)) {
      problems.push({ index, prop: 'height', message: 'required for an image in a row' })
    }
    if (type !== 'spacer') nodes++
    if (type === 'button') {
      buttons++
      labelled = labelled || !isGlyphButton(child)
    }
  })
  if (row && nodes > ROW_MAX_NODES) {
    problems.push({
      prop: 'body',
      message: `a row holds at most ${ROW_MAX_NODES} nodes besides spacers, got ${nodes}`,
    })
  }
  if (row && labelled && buttons > ROW_MAX_LABELLED_BUTTONS) {
    problems.push({
      prop: 'body',
      message: `a row holds at most ${ROW_MAX_LABELLED_BUTTONS} buttons when one shows its label, got ${buttons}`,
    })
  }
  return problems
}
