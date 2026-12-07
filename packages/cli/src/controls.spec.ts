import { renderTreeSwift, renderTreeViewSwift } from './platforms/watchos-swift'
import { renderModelKt, renderTreeScreenKt } from './platforms/wearos-kotlin'
import { renderTreeCasesKt, renderTreeParseTestKt } from './platforms/wearos-kotlin-tests'

/**
 * The slider, stepper and chip nodes in the native shells. The generated text is
 * asserted because neither shell can be built here; the Swift sources are
 * type-checked and the Kotlin ones compiled by the platform verification steps.
 */

const swiftModel = renderTreeSwift
const swiftView = renderTreeViewSwift
const kotlinModel = renderModelKt('com.example.app')
const kotlinView = renderTreeScreenKt('com.example.app')
/** The parser tests with the payloads they read. */
const kotlinTests = renderTreeParseTestKt('com.example.app') + renderTreeCasesKt('com.example.app')

describe('watchOS controls', () => {
  it('decodes the three nodes with every prop', () => {
    for (const type of ['slider', 'stepper', 'chip']) {
      expect(swiftModel).toContain(`case "${type}":`)
    }
    expect(swiftModel).toContain('case slider(')
    expect(swiftModel).toContain('case stepper(')
    expect(swiftModel).toContain(
      'case chip(label: String, selected: Bool?, icon: String?, onTap: String)',
    )
    for (const prop of ['min', 'max', 'step']) {
      expect(swiftModel).toContain(
        `${prop}: try container.decodeIfPresent(Double.self, forKey: .${prop})`,
      )
    }
    expect(swiftModel).toContain(
      'selected: try container.decodeIfPresent(Bool.self, forKey: .selected)',
    )
    expect(swiftModel).toContain('unit: try container.decodeIfPresent(String.self, forKey: .unit)')
  })

  it('binds the pattern names lower and upper so the global min and max stay callable', () => {
    expect(swiftView).toContain(
      'case let .slider(value, lower, upper, step, label, color, onChange):',
    )
    expect(swiftView).toContain(
      'case let .stepper(value, lower, upper, step, label, unit, onChange):',
    )
    expect(swiftModel).toContain('Swift.max(')
    expect(swiftModel).toContain('Swift.min(')
  })

  it('uses the system Slider and Stepper and sends step-index values', () => {
    expect(swiftView).toContain('Slider(')
    expect(swiftView).toContain('in: 0...Double(highest),')
    expect(swiftView).toContain('send(grid.text(at: next))')
    expect(swiftView).toContain('Stepper(')
    expect(swiftView).toContain('send(grid.text(at: k + 1))')
    expect(swiftView).toContain('send(grid.text(at: k - 1))')
    expect(swiftView).toContain('.tint(tint)')
    // The value text is built from index and step, never from a floating-point sum alone.
    expect(swiftModel).toContain('anchor + Double(k) * step')
    expect(swiftModel).toContain('String(format: "%.9f", value)')
    // Interpolations survive the template: they are written \\( in the generator.
    expect(swiftModel).toContain('String(format: "%.\\(places)f"')
    expect(swiftModel).toContain('var text = "\\(abs(value))"')
  })

  it('does not attach a crown handler and says so', () => {
    expect(swiftView).not.toContain('digitalCrownRotation')
    expect(swiftView).not.toContain('focusable')
    expect(swiftView).toContain('no crown handler is attached here')
  })

  it('groups consecutive chips into one horizontally scrolling row with explicit button styles', () => {
    expect(swiftView).toContain('case chips([IdentifiedNode])')
    // Each chip of the run keeps its identity.
    expect(swiftView).toContain('ForEach(chips, id: \\.identity) { chip in')
    expect(swiftView).toContain('ScrollView(.horizontal, showsIndicators: false)')
    expect(swiftView).toContain('.buttonStyle(.plain)')
    expect(swiftView).toContain('.accessibilityAddTraits(selected == true ? .isSelected : [])')
    expect(swiftView).toContain('model.send(handlerId: onTap, renderId: renderId)')
  })

  it('tints a destructive button with the theme critical colour', () => {
    expect(swiftView).toContain('role == "destructive" ? style(for: "critical") : nil')
  })

  it('fills the selected chip with the theme accent when the app sets one', () => {
    expect(swiftView).toContain('model.payload?.theme?["accent"]')
    expect(swiftView).toContain('selected == true ? accent : Color.white.opacity(0.12)')
    expect(swiftView).not.toContain('selected == true ? brandGreen')
  })

  it('names the controls for UI tests', () => {
    expect(swiftView).toContain('.accessibilityIdentifier("wear-slider:" + name)')
    expect(swiftView).toContain('.accessibilityIdentifier("wear-stepper:" + name)')
    expect(swiftView).toContain('.accessibilityIdentifier("wear-chip:" + label)')
  })
})

describe('Wear OS controls', () => {
  it('parses the three nodes, keeping a missing bound null', () => {
    for (const type of ['slider', 'stepper', 'chip']) {
      expect(kotlinModel).toContain(`"${type}" -> BodyNode.`)
    }
    expect(kotlinModel).toContain(
      'if (node.has("min") && !node.isNull("min")) node.getDouble("min") else null',
    )
    expect(kotlinModel).toContain('node.optBoolean("selected", false)')
    expect(kotlinModel).toContain('node.optString("unit", null)')
  })

  it('draws the sliders and chips with Wear Material controls that exist in 1.4.0', () => {
    expect(kotlinView).toContain('import androidx.wear.compose.material.InlineSlider\n')
    expect(kotlinView).toContain('import androidx.wear.compose.material.InlineSliderDefaults\n')
    expect(kotlinView).toContain('import androidx.wear.compose.material.CompactChip\n')
    expect(kotlinView).toContain('valueProgression = 0..highest,')
    expect(kotlinView).toContain('model.send(node.onChange, grid.text(k), renderId)')
    expect(kotlinView).toContain('model.send(node.onChange, grid.text(k - 1), renderId)')
    expect(kotlinView).toContain('model.send(node.onChange, grid.text(k + 1), renderId)')
    expect(kotlinView).toContain('model.send(chip.onTap, null, renderId)')
    expect(kotlinView).toContain('selectedBarColor =')
    expect(kotlinView).toContain('enabled = canDecrease')
    expect(kotlinView).toContain('enabled = canIncrease')
  })

  it('does not use the whole-screen Stepper', () => {
    expect(kotlinView).not.toMatch(/import androidx\.wear\.compose\.material\.Stepper\b/)
    expect(kotlinView).not.toMatch(/^\s*Stepper\(/m)
  })

  it('wraps consecutive chips and names the controls for UI tests', () => {
    expect(kotlinView).toContain('FlowRow(')
    expect(kotlinView).toContain('chipRuns(')
    expect(kotlinView).toContain('.testTag("wear-chip:" + chip.label)')
    expect(kotlinView).toContain('.testTag("wear-slider:" + name)')
    expect(kotlinView).toContain('testTag("wear-stepper-decrease:" + name)')
    expect(kotlinView).toContain('testTag("wear-stepper-increase:" + name)')
    expect(kotlinView).toContain('semantics { selected = chip.selected }')
  })

  it('builds the sent text from exact decimal arithmetic without a locale', () => {
    expect(kotlinModel).toContain(
      'BigDecimal.valueOf(anchor).add(BigDecimal.valueOf(step).multiply(BigDecimal(k)))',
    )
    expect(kotlinModel).not.toContain('String.format')
    expect(kotlinModel).toContain('toPlainString()')
  })

  it('has JVM tests of the parser and the grid', () => {
    expect(kotlinTests).toContain('"type": "slider"')
    expect(kotlinTests).toContain('"type": "stepper"')
    expect(kotlinTests).toContain('"type": "chip"')
    expect(kotlinTests).toContain('assertEquals(14, payload.body.size)')
    expect(kotlinTests).toContain('fun gridValuesAreSentWithoutDrift()')
    expect(kotlinTests).toContain('fun sliderGridCountsStepsWithTolerance()')
    expect(kotlinTests).toContain('fun stepperGridAnchorsAtMinOrAtTheValue()')
    expect(kotlinTests).toContain('assertEquals("0.3", tenths.text(3))')
  })
})

describe('accessibility of the static nodes', () => {
  it('marks section headers as headings on each platform', () => {
    expect(swiftView).toContain('.accessibilityAddTraits(.isHeader)')
    expect(kotlinView).toContain('.padding(top = 10.dp, bottom = 2.dp).semantics { heading() }')
  })

  it('reads a metric as one item on each platform', () => {
    expect(swiftView).toContain('.accessibilityElement(children: .combine)')
    expect(kotlinView).toContain('.semantics(mergeDescendants = true) {}')
  })

  it('gives the Wear OS progress ring its value and the screen title the heading role', () => {
    expect(kotlinView).toContain('progressBarRangeInfo = ProgressBarRangeInfo(')
    expect(kotlinView).toContain(
      '.padding(start = titleMargin, end = titleMargin, bottom = 6.dp)\n                .semantics { heading() }',
    )
  })

  it('shows a progress indicator on Wear OS until the first render, as on watchOS', () => {
    expect(kotlinView).toContain('if (payload == null) {')
    expect(swiftView).toContain('ProgressView')
  })
})

describe('Wear OS list layout', () => {
  it('gives each entry of a top-level list its own lazy item, counted for scroll restore', () => {
    expect(kotlinModel).toContain(
      'list.items.forEachIndexed { index, entry ->\n' +
        '        rows.add(ScreenRow.Entry(first.identity + "/" + entries[index], list, entry, first.dimmed))\n' +
        '      }',
    )
    expect(kotlinView).toContain(
      'is ScreenRow.Entry -> ListEntryChip(\n' +
        '              row.list,\n' +
        '              row.entry,\n' +
        '              model,\n' +
        '              renderId,\n' +
        '              Modifier.hiddenWhileDimmed(row.dimmed, dimmed),\n' +
        '            )',
    )
    // The count the saved position is checked against is the number of lazy items drawn.
    expect(kotlinView).toContain(
      'private fun listItemCount(payload: RenderPayload): Int = screenRows(payload).size',
    )
    expect(kotlinView).toContain('val rows = remember(payload) { screenRows(payload) }')
  })
})
