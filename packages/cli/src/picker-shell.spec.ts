import { PICKER_MAX_VALUES as PREVIEW_MAX_VALUES, pickerColumn } from '@wearjs/preview'
import {
  NODE_SPECS,
  PICKER_GROUP_HOLDS,
  PICKER_GROUP_MAX_NODES,
  PICKER_MAX_VALUES,
} from '@wearjs/ui/schema'
import { RENDER_TREE_CASES } from './platforms/render-tree-cases'
import { renderTreeSwift, renderTreeViewSwift } from './platforms/watchos-swift'
import { renderInteractionUITestsSwift } from './platforms/watchos-swift-tests'
import { renderInteractionTestKt } from './platforms/wearos-kotlin-tests'
import { renderModelKt, renderTreeScreenKt } from './platforms/wearos-kotlin'

/**
 * The picker in the native renderers. The decoder tests of each shell run its
 * picker values on the shared table (`pickerColumns`); this spec runs the
 * preview's copy on the same table, pins the shells' limits to the schema's
 * and the preview's, and the way each view draws the picker.
 */

const PKG = 'com.example.picker'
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

interface ColumnCase {
  name: string
  picker: Record<string, unknown>
  count: number
  texts: [number, string][]
  values: [number, string][]
  indexOf: [string, number | null][]
  sends: [number, string, string | null][]
}

describe('the values of a picker', () => {
  const cases = JSON.parse(RENDER_TREE_CASES.pickerColumns) as ColumnCase[]

  it.each(cases.map(entry => [entry.name, entry] as const))(
    'the preview follows the shared table: %s',
    (_name, entry) => {
      const column = pickerColumn(entry.picker)
      expect(column.count).toBe(entry.count)
      for (const [k, text] of entry.texts) expect(column.text(k)).toBe(text)
      for (const [k, value] of entry.values) expect(column.value(k)).toBe(value)
      for (const [value, k] of entry.indexOf) expect(column.indexOf(value) ?? null).toBe(k)
      for (const [k, payload, sent] of entry.sends) {
        expect(column.sends(k, payload) ?? null).toBe(sent)
      }
    },
  )

  it('draws at most as many values as the schema allows, in every renderer', () => {
    expect(PREVIEW_MAX_VALUES).toBe(PICKER_MAX_VALUES)
    expect(swiftTree).toContain(`static let maxValues = ${PICKER_MAX_VALUES}`)
    expect(kotlinModel).toContain(`const val MAX_VALUES = ${PICKER_MAX_VALUES}`)
  })
})

describe('the picker group in the native renderers', () => {
  const quoted = (list: string): string[] => [...list.matchAll(/"([^"]*)"/g)].map(m => m[1]).sort()

  it('holds pickers, at most as many as the schema allows', () => {
    const swiftHolds = swiftTree.match(/static let pickerGroupHolds: Set<String> = \[([^\]]*)\]/)
    const kotlinHolds = kotlinModel.match(/val PICKER_GROUP_HOLDS = setOf\(([^)]*)\)/)
    expect(quoted(swiftHolds?.[1] ?? '')).toEqual([...PICKER_GROUP_HOLDS].sort())
    expect(quoted(kotlinHolds?.[1] ?? '')).toEqual([...PICKER_GROUP_HOLDS].sort())
    expect(swiftTree).toContain(`static let pickerGroupMaxNodes = ${PICKER_GROUP_MAX_NODES}`)
    expect(kotlinModel).toContain(`const val PICKER_GROUP_MAX_NODES = ${PICKER_GROUP_MAX_NODES}`)
  })

  it('draws the children a group cannot hold as unsupported on Wear OS, under its field', () => {
    const field = between(
      kotlinScreen,
      'private fun PickerGroupField(',
      'private fun PickerGroupSurface(',
    )
    expect(field).toContain('RenderModel.groupUnsupported(node).forEach { type ->')
    expect(field).toContain('Text(text = "unsupported: " + type')
    expect(field).toContain('RenderModel.groupFieldText(node)')
  })

  it('opens the pickers of a group together on watchOS, from one field', () => {
    const group = between(
      swiftView,
      'private struct PickerGroupField: View {',
      'private struct PickerSurface: View {',
    )
    expect(group).toContain('layoutChildren("pickerGroup", identified(children))')
    expect(group).toContain('shown: parts.shown.joined(separator: separator ?? " ")')
    expect(group).toContain('if column.count > 0 {')
    // The children a group cannot hold are drawn as unsupported, under its field.
    expect(group).toContain('ForEach(parts.others, id: \\.identity) { child in')
    const surface = between(
      swiftView,
      'private struct PickerSurface: View {',
      '/// A button inside a row',
    )
    expect(surface).toContain('Text(separator)')
    const test = renderInteractionUITestsSwift
    expect(test).toContain('func testATapGivesEachWheelOfAGroupTheCrown()')
    // Each wheel is tapped and turned in turn, away from the wheel turned before.
    expect(test).toContain('for i in ids.count == 3 ? [1, 2, 0, 1] : [1, 0, 1] {')
    expect(test).toContain('XCTAssertEqual(countNow(app), start + changed')
  })

  it('opens the Wear Material 3 PickerGroup on a surface, and confirm sends an action per changed picker', () => {
    const surface = between(kotlinScreen, 'private fun PickerGroupSurface(', '/**')
    expect(kotlinScreen).toContain('import androidx.wear.compose.material3.PickerGroup\n')
    expect(surface).toContain('PickerGroupItem(')
    // The group of Material 3 has no separator slot: the separator is a text
    // between two items of the row.
    expect(surface).toContain('if (index > 0 && separator != null) {')
    expect(surface).toContain('selected = index == chosen,')
    expect(surface).toContain('autoCenter = false,')
    expect(surface).toContain('.height(SurfacePickerHeight)')
    expect(surface).toContain(
      'columns[index].sends(states[index].selectedOptionIndex, picker.value)?.let {',
    )
    expect(kotlinScreen).toContain('is BodyNode.PickerGroup -> PickerGroupField(node, model)')
  })
})

describe('the picker on watchOS', () => {
  const field = between(swiftView, 'private struct PickerField: View {', '\n}\n')
  const surface = between(
    swiftView,
    'private struct PickerSurface: View {',
    '/// A button inside a row',
  )

  it('decodes every prop but wrap, which the schema records as Wear OS only', () => {
    expect(NODE_SPECS.picker.props.wrap.platforms).toEqual(['wearos'])
    const branch = between(swiftTree, 'case "picker":', 'default:')
    expect(branch).not.toContain('.wrap')
  })

  it('draws a field with the label and the value that opens the surface in a sheet', () => {
    expect(field).toContain('Text(label).font(.caption2)')
    expect(field).toContain('.disabled(wheels.isEmpty)')
    expect(field).toContain('.accessibilityIdentifier("wear-picker:" + label)')
    expect(field).toContain('.sheet(isPresented: $open) {')
    expect(swiftView).toContain('label: label, shown: pickerShown(column, value),')
  })

  it('draws the system wheel on the surface, with no focus handling and no crown handler', () => {
    expect(surface).toContain('.pickerStyle(.wheel)')
    expect(surface).toContain('.labelsHidden()')
    expect(surface).toContain('.accessibilityIdentifier("wear-picker-surface:" + wheel.label)')
    for (const call of [
      'digitalCrownRotation',
      'focusable',
      'focused(',
      'defaultFocus',
      'Gesture',
    ]) {
      expect(surface).not.toContain(call)
    }
    expect(swiftView).not.toContain('FocusState')
  })

  it('keeps the values from the opening on, and confirm sends one action per changed wheel', () => {
    expect(surface).toContain('_chosen = State(')
    expect(surface).toContain('wheel.column.index(of: chosen[wheel.identity] ?? wheel.value) ?? 0')
    expect(surface).toContain(
      'if let sent = wheel.column.sends(resting: resting(wheel), payload: wheel.value) {',
    )
    expect(surface).toContain('.accessibilityIdentifier("wear-picker-confirm")')
  })

  it('has a UI test that opens a surface, taps the wheel, turns the crown and confirms', () => {
    const test = renderInteractionUITestsSwift
    expect(test).toContain('func testALonePickerSendsOnConfirmOnly()')
    expect(test).toContain('XCUIDevice.shared.rotateDigitalCrown(delta: delta')
    expect(test).toContain('XCTSkipUnless(first.waitForExistence(timeout: 30)')
    // A turn waits until the sheet has settled.
    expect(test).toContain(
      'if confirm.exists && confirm.isHittable && !surfaceWheels(app).isEmpty {',
    )
    // The elements are sorted by frame.
    expect(test).toContain('return abs(a.minY - b.minY) > 4 ? a.minY < b.minY : a.minX < b.minX')
    // A field outside the screen is looked for down the screen, then up.
    expect(test).toContain('for towardTop in [false, true] {')
    // The count text can leave the tree while the screen is scrolled.
    expect(test).toContain('XCTAssertEqual(countNow(app), start + 1')
    expect(test).toContain('"closing the surface sent an action"')
  })

  it('keeps a stack or a row that holds a picker as separate elements for VoiceOver', () => {
    expect(swiftView).toContain(
      'case .list, .button, .toggle, .slider, .stepper, .chip, .picker, .input:',
    )
  })
})

describe('the picker on Wear OS', () => {
  const field = between(kotlinScreen, 'private fun PickerField(', 'private fun PickerSurface(')
  const surface = between(kotlinScreen, 'private fun PickerSurface(', '/**')

  it('draws a field that opens the surface of the picker at its identity path', () => {
    expect(field).toContain('Button(')
    expect(field).toContain('onClick = { model.openSurface(path) }')
    expect(field).toContain('val path = LocalNodePath.current')
    expect(field).toContain('.testTag("wear-picker:" + node.label)')
    expect(kotlinScreen).toContain('is BodyNode.Picker -> PickerField(node, model)')
  })

  it('lays the surface out so that no option is drawn behind the confirm button', () => {
    expect(surface).toContain('verticalArrangement = Arrangement.Center')
    expect(surface).toContain('.height(SurfacePickerHeight)')
    expect(surface).toContain('.clipToBounds()')
    expect(surface).not.toContain('weight(1f)')
    expect(kotlinScreen).toContain('private val SurfacePickerHeight = 92.dp')
  })

  it('draws the Wear Material 3 Picker on the surface, repeating its values with wrap', () => {
    expect(kotlinScreen).toContain('import androidx.wear.compose.material3.Picker\n')
    const state = between(kotlinScreen, 'private fun rememberSurfacePickerState(', '/**')
    expect(surface).toContain('val state = rememberSurfacePickerState(open, node, column)')
    expect(state).toContain('PickerState(column.count, column.indexOf(node.value) ?: 0, node.wrap)')
    expect(surface).toContain(
      'Picker(\n      state = state,\n      contentDescription = { node.label },',
    )
    // The state is the surface's own: a payload does not reset it.
    expect(state).toContain('remember(open, node.wrap)')
    expect(state).not.toContain('rememberSaveable')
  })

  it('sends one action on confirm, only for a changed value, and closes the surface', () => {
    expect(surface).toContain(
      'column.sends(state.selectedOptionIndex, node.value)?.let { model.send(node.onChange, it, renderId) }',
    )
    expect(surface).toContain('model.closeSurface()')
    expect(surface).toContain('.testTag("wear-picker-confirm")')
  })

  it('opens a surface only for a picker with values, or a group with such a picker', () => {
    expect(kotlinModel).toContain('is BodyNode.Picker -> PickerColumn.of(node).count > 0')
    expect(kotlinModel).toContain('is BodyNode.PickerGroup -> groupPickers(node).isNotEmpty()')
    expect(kotlinModel).toContain(
      'open?.takeIf { it.depth == next.level && opensSurface(nodeAt(next.body, it.path)) }',
    )
  })

  it('has an on-device test of the surface: confirm, the crown, back, the swipe and payloads', () => {
    const test = renderInteractionTestKt(PKG)
    for (const name of [
      'fun confirmSendsTheChosenValueOnce()',
      'fun confirmWithoutATurnSendsNothing()',
      'fun theCrownTurnsTheOpenPicker()',
      'fun backClosesTheSurfaceWithoutAnAction()',
      'fun theSwipeClosesTheSurfaceWithoutAnAction()',
      'fun aPayloadWithTheFieldKeepsTheSurfaceAndOneWithoutItClosesIt()',
    ]) {
      expect(test).toContain(name)
    }
    expect(test).toContain('performRotaryScrollInput')
  })

  it('keeps a stack or a row that holds a picker as separate elements for TalkBack', () => {
    expect(kotlinScreen).toContain(
      'is BodyNode.Stepper, is BodyNode.Chip, is BodyNode.Picker, is BodyNode.Input -> true',
    )
  })
})
