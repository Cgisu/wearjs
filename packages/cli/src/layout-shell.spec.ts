import { NODE_SPECS, STACK_REFUSES } from '@wearjs/ui/schema'
import { renderTreeSwift, renderTreeViewSwift } from './platforms/watchos-swift'
import { renderModelKt, renderTreeScreenKt } from './platforms/wearos-kotlin'

/**
 * The layout containers in the native renderers. The decoder tests run the
 * containment function of each shell on the shared cases; this spec pins its
 * lists to the schema's (`layout.ts` of @wearjs/ui) and the way each view
 * draws a container.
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

describe('containment in the native renderers', () => {
  it('refuses in a stack the node types the schema refuses', () => {
    expect(swiftSet('stackRefuses')).toEqual([...STACK_REFUSES].sort())
    expect(kotlinSet('STACK_REFUSES')).toEqual([...STACK_REFUSES].sort())
  })

  it('draws a refused child as an unknown node named after its type and its container', () => {
    expect(swiftTree).toContain('.unknown(type: type + " in stack")')
    expect(kotlinModel).toContain('BodyNode.Unknown("$type in stack")')
  })

  it('draws the children of a stack through the containment function', () => {
    expect(swiftView).toContain('nodes: layoutChildren("stack", identified(children))')
    expect(kotlinScreen).toContain('RenderNodes(layoutChildren("stack", identified(node.body))')
  })
})

describe('the stack in the native renderers', () => {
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
    expect(swiftGaps).toContain('default: return 8')
    expect(kotlinGaps).toContain('else -> 8.dp')
    expect(swiftView).toContain('VStack(alignment: .center, spacing: 8)')
  })

  it('places the children by the align token, the lines of their texts too', () => {
    const swiftStack = between(swiftView, 'private struct StackGroup', '\n}\n')
    expect(swiftStack).toContain('VStack(alignment: alignment, spacing: gapPoints(gap))')
    expect(swiftStack).toContain('WearPlace(align: alignment, textAlignment: textAlignment(align))')
    expect(swiftView).toContain('.multilineTextAlignment(place.textAlignment)')
    const kotlinStack = between(kotlinScreen, 'private fun StackGroup(', '\n}\n')
    expect(kotlinStack).toContain('horizontalAlignment = horizontalOf(place.align)')
    expect(kotlinStack).toContain('verticalArrangement = Arrangement.spacedBy(gapDp(node.gap))')
    expect(kotlinScreen).toContain('textAlign = textAlignOf(place.align)')
  })

  it('is one accessibility element unless it holds a control', () => {
    const swiftStack = between(swiftView, 'private struct StackGroup', '\n}\n')
    expect(swiftStack).toContain(
      '.accessibilityElement(children: children.contains { sendsActions($0.node) } ? .contain : .combine)',
    )
    const kotlinStack = between(kotlinScreen, 'private fun StackGroup(', '\n}\n')
    expect(kotlinStack).toContain(
      'if (sendsActions(node)) Modifier else Modifier.semantics(mergeDescendants = true) {}',
    )
  })

  it('finds the primary action inside a stack on Wear OS', () => {
    expect(kotlinModel).toContain(
      'is BodyNode.Stack -> primaryActionOf(node.body)?.let { return it }',
    )
  })
})
