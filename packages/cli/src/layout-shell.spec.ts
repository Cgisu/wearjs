import { rowPlan } from '@wearjs/preview'
import {
  NODE_SPECS,
  ROW_HOLDS,
  ROW_MAX_LABELLED_BUTTONS,
  ROW_MAX_NODES,
  STACK_IN_ROW_HOLDS,
  STACK_REFUSES,
} from '@wearjs/ui/schema'
import { RENDER_TREE_CASES } from './platforms/render-tree-cases'
import { renderTreeSwift, renderTreeViewSwift } from './platforms/watchos-swift'
import { renderTreeDecodeTestsSwift } from './platforms/watchos-swift-tests'
import { renderModelKt, renderTreeScreenKt } from './platforms/wearos-kotlin'
import { renderTreeParseTestKt } from './platforms/wearos-kotlin-tests'

/**
 * The layout containers in the native renderers. The decoder tests run the
 * containment function and the row plan of each shell on the shared cases;
 * this spec pins their lists and numbers to the schema's (`layout.ts` of
 * @wearjs/ui), the shared row plan table to the preview's `rowPlan`, and the
 * way each view draws a container and the compact forms.
 */

const PKG = 'com.example.layout'
const swiftTree = renderTreeSwift
const swiftView = renderTreeViewSwift
const kotlinModel = renderModelKt(PKG)
const kotlinScreen = renderTreeScreenKt(PKG)

const between = (text: string, start: string, end: string): string => {
  const from = text.indexOf(start)
  const to = text.indexOf(end, from + start.length)
  if (from < 0 || to < 0) throw new Error(`not found: ${start} … ${end}`)
  return text.slice(from, to)
}

const quoted = (list: string): string[] => [...list.matchAll(/"([^"]*)"/g)].map(m => m[1]).sort()

/** The strings of a Swift `static let <name>: Set<String> = [...]`. */
const swiftSet = (name: string): string[] => {
  const match = swiftTree.match(new RegExp(`static let ${name}: Set<String> = \\[([^\\]]*)\\]`))
  if (!match) throw new Error(`Swift set ${name} not found`)
  return quoted(match[1])
}

/** The strings of a Kotlin `val <NAME> = setOf(...)`. */
const kotlinSet = (name: string): string[] => {
  const match = kotlinModel.match(new RegExp(`val ${name} = setOf\\(([^)]*)\\)`))
  if (!match) throw new Error(`Kotlin set ${name} not found`)
  return quoted(match[1])
}

const sorted = (list: readonly string[]): string[] => [...list].sort()

interface PlanCase {
  name: string
  width: number
  gap: number
  arrange: string
  children: { width?: number; spacer?: boolean }[]
  slots: [number, number][] | null
}

describe('containment in the native renderers', () => {
  it('holds and refuses the node types the schema names', () => {
    expect(swiftSet('rowHolds')).toEqual(sorted(ROW_HOLDS))
    expect(kotlinSet('ROW_HOLDS')).toEqual(sorted(ROW_HOLDS))
    expect(swiftSet('stackRefuses')).toEqual(sorted(STACK_REFUSES))
    expect(kotlinSet('STACK_REFUSES')).toEqual(sorted(STACK_REFUSES))
    expect(swiftSet('stackInRowHolds')).toEqual(sorted(STACK_IN_ROW_HOLDS))
    expect(kotlinSet('STACK_IN_ROW_HOLDS')).toEqual(sorted(STACK_IN_ROW_HOLDS))
  })

  it('counts the nodes and the buttons of a row as the schema does', () => {
    expect(swiftTree).toContain(`static let rowMaxNodes = ${ROW_MAX_NODES}`)
    expect(kotlinModel).toContain(`const val ROW_MAX_NODES = ${ROW_MAX_NODES}`)
    expect(swiftTree).toContain(`static let rowMaxLabelledButtons = ${ROW_MAX_LABELLED_BUTTONS}`)
    expect(kotlinModel).toContain(
      `const val ROW_MAX_LABELLED_BUTTONS = ${ROW_MAX_LABELLED_BUTTONS}`,
    )
    expect(swiftTree).toContain('return iconOnly && icon != nil')
    expect(kotlinModel).toContain('node is BodyNode.Button && node.iconOnly && node.icon != null')
  })

  it('draws a refused child as an unknown node named after its type and its container', () => {
    expect(swiftTree).toContain('.unknown(type: type + " in " + container)')
    expect(kotlinModel).toContain('BodyNode.Unknown("$type in $container")')
  })

  it('draws one placeholder for the nodes of a row after the third', () => {
    expect(swiftTree).toContain(
      'let named = "\\(rest) more \\(rest == 1 ? "node" : "nodes") in row"',
    )
    expect(kotlinModel).toContain(
      'val named = "$rest more " + (if (rest == 1) "node" else "nodes") + " in row"',
    )
  })

  it('draws the children of a row and a stack through the containment function', () => {
    expect(swiftView).toContain(
      'ForEach(layoutChildren("row", identified(children)), id: \\.identity)',
    )
    expect(swiftView).toContain(
      'nodes: layoutChildren("stack", identified(children), inRow: place.inRow)',
    )
    expect(kotlinScreen).toContain('val children = layoutChildren("row", identified(node.body))')
    expect(kotlinScreen).toContain(
      'RenderNodes(layoutChildren("stack", identified(node.body), inRow)',
    )
  })

  it('finds the primary action inside a stack or a row on Wear OS', () => {
    expect(kotlinModel).toContain(
      'is BodyNode.Stack -> primaryActionOf(node.body)?.let { return it }',
    )
    expect(kotlinModel).toContain(
      'is BodyNode.Row -> primaryActionOf(node.body)?.let { return it }',
    )
  })
})

describe('the row plan', () => {
  const cases = JSON.parse(RENDER_TREE_CASES.rowPlans) as PlanCase[]

  it.each(cases.map(entry => [entry.name, entry] as const))('%s', (_name, entry) => {
    const plan = rowPlan(
      entry.width,
      entry.gap,
      entry.arrange,
      entry.children.map(child => ({ width: child.width ?? 0, spacer: child.spacer === true })),
    )
    expect(plan === undefined ? null : plan.map(slot => [slot.x, slot.width])).toEqual(entry.slots)
  })

  it('is run on the table by the decoder tests of each shell', () => {
    expect(renderTreeDecodeTestsSwift).toContain('RenderTreeCases.rowPlans')
    expect(renderTreeParseTestKt(PKG)).toContain('RenderTreeCases.rowPlans')
  })

  it('has the same tolerance in each renderer', () => {
    expect(swiftTree).toContain('let tolerance = 0.5')
    expect(kotlinModel).toContain('val tolerance = 0.5')
  })

  it('lays each row out with the ideal or maximum intrinsic width of its children', () => {
    const swiftLayout = between(swiftView, 'private struct RowLayout', '\n}\n')
    expect(swiftLayout).toContain('subviews[index].sizeThatFits(.unspecified).width')
    expect(swiftLayout).toContain(
      'rowPlan(width: Double(width), gap: Double(gap), arrange: arrange, children: children)',
    )
    expect(swiftLayout).toContain('$0[RowSpacerKey.self]')
    const kotlinRow = between(kotlinScreen, 'private fun RowGroup(', '\n}\n')
    expect(kotlinRow).toContain('child.maxIntrinsicWidth(Constraints.Infinity)')
    expect(kotlinRow).toContain('val slots = rowPlan(')
    expect(kotlinRow).toContain('it.layoutId == ROW_SPACER')
    expect(kotlinRow).toContain('placeAtScale(')
    expect(kotlinRow).not.toContain('.place(')
    const kotlinPlace = between(
      kotlinScreen,
      'private fun Placeable.PlacementScope.placeAtScale(',
      '\n}\n',
    )
    expect(kotlinPlace).toContain('placeable.placeRelative(')
    expect(kotlinPlace).toContain('placeable.placeRelativeWithLayer(')
  })

  it('fits a Wear OS row into the width a round screen leaves at its place, after the plan', () => {
    const kotlinRow = between(kotlinScreen, 'private fun RowGroup(', '\n}\n')
    expect(kotlinRow).toContain('LocalConfiguration.current.isScreenRound')
    expect(kotlinRow).toContain('Modifier.onGloballyPositioned { drawn = DrawnPosition.of(it) }')
    // The plan gets the row\'s whole width; only the placement reads the position.
    expect(kotlinRow.indexOf('val slots = rowPlan(')).toBeLessThan(
      kotlinRow.indexOf('drawn?.room('),
    )
    expect(kotlinRow).toContain('fitLine(pieces, gap.toDouble(), room)')
    expect(kotlinRow).toContain('fitLine(piece, 0.0, room)')
    expect(kotlinModel).toContain('const val LIST_SIDE_MARGIN = 0.052')
    expect(kotlinScreen).toContain(
      'contentPadding = PaddingValues(horizontal = sideMargin, vertical = ListTopPadding)',
    )
    expect(kotlinScreen).toContain('private val ListTopPadding = 26.dp')
  })

  it('fits a section header and a text at a side of a stack into the round edge as a row line', () => {
    const edgeLine = between(kotlinScreen, 'private fun EdgeLine(', '\n}\n')
    expect(edgeLine).toContain('LocalConfiguration.current.isScreenRound')
    expect(edgeLine).toContain('fitLine(piece, 0.0, room)')
    expect(between(kotlinScreen, 'is BodyNode.SectionHeader -> ', '\n    }\n')).toContain(
      'EdgeLine(',
    )
    expect(kotlinScreen).toContain('EdgeLine(place.align, padding) { text(Modifier) }')
  })

  it('aligns a text to the start or the end of the layout direction on Wear OS', () => {
    // A side, never TextAlign.Start, which follows the text's own direction.
    const align = between(kotlinScreen, 'private fun textAlignOf(', '\n}\n')
    expect(align).toContain('"left" -> TextAlign.Left')
    expect(align).toContain('"right" -> TextAlign.Right')
    expect(align).not.toContain('TextAlign.Start')
    expect(kotlinScreen).toContain(
      'val layout = if (LocalLayoutDirection.current == LayoutDirection.Rtl) "rtl" else "ltr"',
    )
  })
})

interface ParagraphCase {
  name: string
  text: string
  direction: 'ltr' | 'rtl' | null
  align: string
  layout: 'ltr' | 'rtl'
  lines: number
  side: 'left' | 'right' | 'center'
}

/** The rule of the table, as each shell implements it: the first letter, or a directional mark, decides. */
const RIGHT_TO_LEFT_BLOCKS: [number, number][] = [
  [0x0590, 0x08ff],
  [0xfb1d, 0xfdff],
  [0xfe70, 0xfeff],
  [0x10800, 0x10fff],
  [0x1e800, 0x1efff],
]
const ownDirection = (text: string): 'ltr' | 'rtl' | null => {
  for (const character of text) {
    const point = character.codePointAt(0) ?? 0
    if (point === 0x200f || point === 0x061c) return 'rtl'
    if (point === 0x200e) return 'ltr'
    if (/\p{L}/u.test(character)) {
      return RIGHT_TO_LEFT_BLOCKS.some(([from, to]) => point >= from && point <= to) ? 'rtl' : 'ltr'
    }
  }
  return null
}
const lineAlign = (
  align: string,
  layout: string,
  own: string | null,
  lines: number,
): 'left' | 'right' | 'center' => {
  if (align !== 'start' && align !== 'end') return 'center'
  if (lines >= 3 && own !== null && own !== layout) return own === 'rtl' ? 'right' : 'left'
  return (align === 'start') === (layout === 'rtl') ? 'right' : 'left'
}

describe('the lines of a text', () => {
  const cases = JSON.parse(RENDER_TREE_CASES.paragraphAligns) as ParagraphCase[]

  it.each(cases.map(entry => [entry.name, entry] as const))('%s', (_name, entry) => {
    expect(ownDirection(entry.text)).toBe(entry.direction)
    expect(lineAlign(entry.align, entry.layout, entry.direction, entry.lines)).toBe(entry.side)
  })

  it('covers each side, both layouts and the line counts around a paragraph', () => {
    expect(new Set(cases.map(entry => entry.side))).toEqual(new Set(['left', 'right', 'center']))
    expect(new Set(cases.map(entry => entry.layout))).toEqual(new Set(['ltr', 'rtl']))
    for (const lines of [1, 2, 3]) expect(cases.some(entry => entry.lines === lines)).toBe(true)
  })

  it('is run on the table by the decoder tests of each shell', () => {
    expect(renderTreeDecodeTestsSwift).toContain('RenderTreeCases.paragraphAligns')
    expect(renderTreeParseTestKt(PKG)).toContain('RenderTreeCases.paragraphAligns')
  })

  it('calls three lines a paragraph in each shell, as the guidance does', () => {
    expect(swiftTree).toContain('let paragraphLines = 3')
    expect(kotlinModel).toContain('const val PARAGRAPH_LINES = 3')
    expect(swiftTree).toContain('if lines >= paragraphLines, let own = own, own != layout {')
    expect(kotlinModel).toContain(
      'if (lines >= PARAGRAPH_LINES && own != null && own != layout) return if (own == "rtl") "right" else "left"',
    )
  })

  it('takes the direction from the first strong character, with the same blocks as this table', () => {
    expect(kotlinModel).toContain('when (Character.getDirectionality(point)) {')
    const blocks = between(swiftTree, 'private let rightToLeftBlocks', ']\n')
    for (const [from, to] of RIGHT_TO_LEFT_BLOCKS) {
      const hex = (n: number): string => `0x${n.toString(16).toUpperCase().padStart(4, '0')}`
      expect(blocks).toContain(`${hex(from)}...${hex(to)}`)
    }
  })

  it('counts lines only for a text that is not centred and reads the other way', () => {
    const text = between(kotlinScreen, 'is BodyNode.Text -> {', '\n    is BodyNode.Metric')
    expect(text).toContain('val counted = place.align != "center" && own != null && own != layout')
    expect(text).toContain(
      'textAlign = textAlignOf(lineAlign(place.align, layout, own, if (counted) lines else 1))',
    )
    expect(text).toContain(
      'onTextLayout = { if (counted && value == node.value) lines = it.lineCount }',
    )
    const swiftText = between(swiftView, 'private struct AlignedText<', '\n}\n')
    expect(swiftText).toContain('if align != "center", let own = own, own != layout {')
    expect(swiftText).toContain('ParagraphLayout(lines: ')
    expect(swiftText).toContain('.accessibilityElement(children: .ignore)')
    expect(swiftView).toContain('AlignedText(value: value) { alignment in')
  })

  it('decides a watchOS paragraph in the layout pass that sizes it', () => {
    const layout = between(swiftView, 'private struct ParagraphLayout: Layout', '\n}\n')
    expect(layout).toContain('subviews[chosen(proposal.width, subviews)].sizeThatFits(proposal)')
    expect(layout).toContain('let pick = chosen(proposal.width, subviews)')
    expect(layout).toContain('>= paragraphLines ? 1 : 0')
  })
})

describe('the containers in the native renderers', () => {
  it('maps every gap token to the same spacing in points and dp', () => {
    const swiftGaps = between(swiftView, 'private func gapPoints(', '\n}\n')
    const kotlinGaps = between(kotlinScreen, 'private fun gapDp(', '\n}\n')
    const expected: Record<string, number> = { none: 0, small: 4, large: 12 }
    for (const [gap, value] of Object.entries(expected)) {
      expect(swiftGaps).toContain(`case "${gap}": return ${value}`)
      expect(kotlinGaps).toContain(`"${gap}" -> ${value}.dp`)
    }
    // medium, the default, is the spacing between the children of a card.
    expect(NODE_SPECS.stack.props.gap.values).toEqual(['none', 'small', 'medium', 'large'])
    expect(NODE_SPECS.row.props.gap.values).toEqual(NODE_SPECS.stack.props.gap.values)
    expect(swiftGaps).toContain('default: return 8')
    expect(kotlinGaps).toContain('else -> 8.dp')
    expect(swiftView).toContain('VStack(alignment: .center, spacing: 8)')
  })

  it('places the children of a stack by the align token, the lines of their texts too', () => {
    const swiftStack = between(swiftView, 'private struct StackGroup', '\n}\n')
    expect(swiftStack).toContain('VStack(alignment: alignment, spacing: gapPoints(gap))')
    expect(swiftStack).toContain(
      'WearPlace(inRow: place.inRow, align: alignment, textAlignment: textAlignment(align))',
    )
    // The lines of a text follow the place, a paragraph aside ('the lines of a text' below).
    expect(between(swiftView, 'private struct AlignedText<', '\n}\n')).toContain(
      'content(place.textAlignment)',
    )
    expect(swiftView).toContain('.multilineTextAlignment(alignment)')
    const kotlinStack = between(kotlinScreen, 'private fun StackGroup(', '\n}\n')
    expect(kotlinStack).toContain('horizontalAlignment = horizontalOf(place.align)')
    expect(kotlinStack).toContain('verticalArrangement = Arrangement.spacedBy(gapDp(node.gap))')
    expect(kotlinScreen).toContain('textAlign = textAlignOf(lineAlign(place.align, layout, own, ')
  })

  it('makes a stack or a row one accessibility element unless it holds a control', () => {
    for (const name of ['StackGroup', 'RowGroup']) {
      const swift = between(swiftView, `private struct ${name}`, '\n}\n')
      expect(swift).toContain(
        '.accessibilityElement(children: children.contains { sendsActions($0.node) } ? .contain : .combine)',
      )
      const kotlin = between(kotlinScreen, `private fun ${name}(`, '\n}\n')
      expect(kotlin).toContain(
        'if (sendsActions(node)) Modifier else Modifier.semantics(mergeDescendants = true) {}',
      )
    }
  })
})

describe('the compact forms inside a row', () => {
  it('leave out the full width', () => {
    expect(swiftView).toContain('.environment(\\.wearPlace, WearPlace(inRow: true))')
    expect(swiftView).toContain(
      '.modifier(FullWidth(enabled: !place.inRow, alignment: place.align))',
    )
    expect(kotlinScreen).toContain(
      'private fun Modifier.fillWidthOutsideRow(place: NodePlace): Modifier =\n  if (place.inRow) this else fillMaxWidth()',
    )
    expect(kotlinScreen).toContain(
      'modifier = Modifier.fillWidthOutsideRow(place).padding(vertical = 6.dp)',
    )
  })

  it('draw a metric smaller: title2 on watchOS, displaySmall on Wear OS', () => {
    expect(swiftView).toContain(
      '.font(.system(place.inRow ? .title2 : .largeTitle, design: .rounded)',
    )
    expect(kotlinScreen).toContain(
      'val valueStyle = if (place.inRow) MaterialTheme.typography.displaySmall else MaterialTheme.typography.displayMedium',
    )
  })

  it("draw a metric's value and unit as one text on Wear OS, ordered by its words", () => {
    const tile = between(kotlinScreen, 'private fun MetricTile(', '\n}\n')
    expect(tile).toContain('text = buildAnnotatedString {')
    expect(tile).not.toMatch(/\bRow\(/)
  })

  it("draw a metric's value and unit as one text on watchOS, ordered by its words", () => {
    const metric = between(
      swiftView,
      'case let .metric(label, value, unit, color, _):',
      '    case let .list(',
    )
    expect(metric).toContain(
      'Text("\\(number) \\(Text(unit).font(.caption).foregroundColor(.secondary))")',
    )
    expect(metric).not.toMatch(/\bHStack\(/)
  })

  it('size an image by its picture at its height', () => {
    expect(swiftView).toContain(
      '.frame(width: boxHeight * image.size.width / image.size.height, height: boxHeight)',
    )
    expect(kotlinScreen).toContain(
      'Modifier.size((boxHeight * bitmap.width.toFloat() / bitmap.height).dp, boxHeight.dp)',
    )
  })

  it('draw a button as its glyph alone only with iconOnly, named by its label', () => {
    expect(swiftView).toContain(
      'if iconOnly, let name = icon, let symbol = symbolName(for: name) {',
    )
    expect(swiftView).toContain('.accessibilityLabel(label)')
    expect(swiftView).toContain('.modifier(CapsuleInRow(enabled: place.inRow))')
    const kotlinButton = between(kotlinScreen, 'private fun ButtonNode(', '\n}\n')
    expect(kotlinButton).toContain('node.iconOnly && vector != null -> IconButton(')
    expect(kotlinButton).toContain('.semantics { contentDescription = node.label }')
    expect(kotlinButton).toContain(
      'if (place.crowded) IconButtonDefaults.SmallButtonSize else IconButtonDefaults.DefaultButtonSize',
    )
    expect(kotlinButton).toContain('place.inRow -> CompactButton(')
  })
})
