/**
 * The layout rules the preview draws by. The containment lists are a copy of
 * `layout.ts` in `@wearjs/ui`, kept literal so the browser bundle needs
 * nothing from the schema modules; a test pins them to the schema's. The row
 * plan is the rule each native renderer implements as well; the shells'
 * tests and the CLI's run the same table against each.
 */

/** The node types a row holds. */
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

/** The most nodes a row draws, spacers not counted. */
export const ROW_MAX_NODES = 3

/** The most buttons a row draws when one of them shows its label. */
export const ROW_MAX_LABELLED_BUTTONS = 2

/** The node types a stack cannot hold. */
export const STACK_REFUSES: readonly string[] = ['stack', 'card', 'list']

/** The node types a stack inside a row holds. */
export const STACK_IN_ROW_HOLDS: readonly string[] = [
  'text',
  'metric',
  'icon',
  'image',
  'progressRing',
]

/** The node types a picker group holds. */
export const PICKER_GROUP_HOLDS: readonly string[] = ['picker']

/** The most pickers a picker group draws. */
export const PICKER_GROUP_MAX_NODES = 3

const propOf = (node: unknown, name: string): unknown =>
  typeof node === 'object' && node !== null ? (node as Record<string, unknown>)[name] : undefined

const typeOf = (node: unknown): string => String(propOf(node, 'type') ?? '')

/** A button drawn as its glyph alone: `iconOnly` with an `icon`. */
export const isGlyphButton = (node: unknown): boolean =>
  typeOf(node) === 'button' &&
  propOf(node, 'iconOnly') === true &&
  typeof propOf(node, 'icon') === 'string'

const lacksHeight = (node: unknown): boolean =>
  typeOf(node) === 'image' && typeof propOf(node, 'height') !== 'number'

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
 * after its type and the container (in a row: a type the row does not hold,
 * an image without a height, and a button after the second when one of the
 * row's buttons shows its label), and a row of more than three nodes
 * besides spacers draws the first three and, at the place of the fourth, one
 * placeholder that stands for the rest. `inRow` is true for a stack inside a
 * row. A picker group draws its pickers and, after its third child, one
 * placeholder for the rest. A container without rules (the screen, a card)
 * draws every child.
 */
export const layoutChildren = (
  container: string,
  nodes: readonly unknown[],
  inRow = false,
): LaidOutChild[] => {
  if (container === 'pickerGroup') {
    const out: LaidOutChild[] = []
    for (let index = 0; index < nodes.length; index++) {
      const node = nodes[index]
      if (index === PICKER_GROUP_MAX_NODES) {
        const rest = nodes.length - index
        out.push({
          index,
          node,
          refused: `${rest} more ${rest === 1 ? 'node' : 'nodes'} in pickerGroup`,
        })
        break
      }
      const type = typeOf(node)
      out.push(
        PICKER_GROUP_HOLDS.includes(type)
          ? { index, node }
          : { index, node, refused: `${type} in pickerGroup` },
      )
    }
    return out
  }
  const row = container === 'row'
  if (!row && container !== 'stack') {
    return nodes.map((node, index) => ({ index, node }))
  }
  const buttons = nodes.filter(node => typeOf(node) === 'button')
  const labelled =
    row && buttons.length > ROW_MAX_LABELLED_BUTTONS && buttons.some(node => !isGlyphButton(node))
  const out: LaidOutChild[] = []
  let count = 0
  let buttonCount = 0
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index]
    const type = typeOf(node)
    if (row && type !== 'spacer' && ++count > ROW_MAX_NODES) {
      const rest = nodes.slice(index).filter(other => typeOf(other) !== 'spacer').length
      out.push({ index, node, refused: `${rest} more ${rest === 1 ? 'node' : 'nodes'} in row` })
      break
    }
    let refused = row
      ? !ROW_HOLDS.includes(type) || lacksHeight(node)
      : inRow
        ? !STACK_IN_ROW_HOLDS.includes(type) || lacksHeight(node)
        : STACK_REFUSES.includes(type)
    if (type === 'button' && labelled && ++buttonCount > ROW_MAX_LABELLED_BUTTONS) {
      refused = true
    }
    out.push(refused ? { index, node, refused: `${type} in ${container}` } : { index, node })
  }
  return out
}

/** A child of a row for its plan: its width on one line, or a spacer, which has none. */
export interface RowChild {
  readonly width: number
  readonly spacer?: boolean
}

/** Where a child of a row goes: its offset from the row's start edge and its width. */
export interface RowSlot {
  readonly x: number
  readonly width: number
}

/** Half a unit of excess still fits, so a measurement rounded up does not stack a row. */
const TOLERANCE = 0.5

/**
 * The row layout rule, the same in every renderer. `equal` (the default, and
 * any unknown value): the row fits when the widest child fits one share, the
 * width less the gaps divided among the children, spacers counted; each child
 * gets its share. `start`, `center`, `end`: the row fits when the natural
 * widths and one gap between each two nodes that are not spacers fit; each
 * child gets its own width, the spacers share what is left (a spacer adds no
 * gap of its own), and without a spacer the group sits at the start, the
 * centre or the end. Undefined when the row does not fit and is drawn top to
 * bottom.
 */
export const rowPlan = (
  width: number,
  gap: number,
  arrange: string | undefined,
  children: readonly RowChild[],
): RowSlot[] | undefined => {
  if (children.length === 0) {
    return []
  }
  const gaps = gap * (children.length - 1)
  if (arrange === 'start' || arrange === 'center' || arrange === 'end') {
    const nodes = children.filter(child => !child.spacer)
    const used =
      nodes.reduce((sum, child) => sum + child.width, 0) + gap * Math.max(nodes.length - 1, 0)
    if (used > width + TOLERANCE) {
      return undefined
    }
    const free = Math.max(0, width - used)
    const spacers = children.length - nodes.length
    let x = spacers > 0 ? 0 : arrange === 'center' ? free / 2 : arrange === 'end' ? free : 0
    let placed = false
    return children.map(child => {
      if (child.spacer) {
        const slot = { x, width: free / spacers }
        x += free / spacers
        return slot
      }
      if (placed) {
        x += gap
      }
      placed = true
      const slot = { x, width: child.width }
      x += child.width
      return slot
    })
  }
  const share = (width - gaps) / children.length
  const widest = Math.max(0, ...children.filter(child => !child.spacer).map(child => child.width))
  if (share < 0 || widest > share + TOLERANCE) {
    return undefined
  }
  return children.map((_child, index) => ({ x: index * (share + gap), width: share }))
}
