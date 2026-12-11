import { INPUT_MAX_LENGTH, inputText } from '@wearjs/ui'
import { NODE_SPECS } from '@wearjs/ui/schema'
import { RENDER_TREE_CASES } from './platforms/render-tree-cases'
import { renderTreeSwift, renderTreeViewSwift } from './platforms/watchos-swift'
import { renderTreeDecodeTestsSwift } from './platforms/watchos-swift-tests'
import { renderShellTestKt, renderTreeParseTestKt } from './platforms/wearos-kotlin-tests'
import { renderModelKt, renderTreeScreenKt } from './platforms/wearos-kotlin'

/**
 * The input node in the native renderers. The decoder tests of each shell
 * run its `inputText` on the shared table (`inputTexts`); this spec runs the
 * one of @wearjs/ui, which the serializer and the preview use, on the same
 * table, and pins how each view opens the system's text input. This spec does
 * not compile the shells; the Swift and Gradle builds of a generated project do.
 */

const PKG = 'com.example.input'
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

interface TextCase {
  name: string
  text: string
  maxLength: number | null
  sends: string
}

describe('the text an input sends', () => {
  const cases = JSON.parse(RENDER_TREE_CASES.inputTexts) as TextCase[]

  it.each(cases.map(entry => [entry.name, entry] as const))(
    'inputText of @wearjs/ui follows the shared table: %s',
    (_name, entry) => {
      expect(inputText(entry.text, entry.maxLength ?? undefined)).toBe(entry.sends)
    },
  )

  it('is run on the same table by the decoder tests of each shell', () => {
    expect(renderTreeDecodeTestsSwift).toContain('func testInputTextsFollowTheSharedTable()')
    expect(renderTreeDecodeTestsSwift).toContain(
      'XCTAssertEqual(inputText(entry.text, maxLength: entry.maxLength), entry.sends, entry.name)',
    )
    expect(renderTreeParseTestKt(PKG)).toContain('fun inputTextsFollowTheSharedTable()')
  })

  it('limits maxLength as the schema does', () => {
    expect(NODE_SPECS.input.props.maxLength.range).toEqual([1, INPUT_MAX_LENGTH])
  })
})

describe('the input on watchOS', () => {
  const field = between(swiftView, 'private struct InputField: View {', '\n}\n')

  it('decodes every prop', () => {
    const branch = between(swiftTree, 'case "input":', 'default:')
    for (const prop of ['value', 'onChange']) {
      expect(branch).toContain(`try container.decode(String.self, forKey: .${prop})`)
    }
    for (const prop of ['placeholder', 'label']) {
      expect(branch).toContain(`try container.decodeIfPresent(String.self, forKey: .${prop})`)
    }
    expect(branch).toContain('try container.decodeIfPresent(Int.self, forKey: .maxLength)')
  })

  it("opens the system's text input with TextFieldLink and sends the confirmed text once", () => {
    expect(field).toContain('TextFieldLink(prompt: placeholder.map { Text($0) }) {')
    expect(field).toContain('} onSubmit: { text in')
    expect(field).toContain('.accessibilityLabel(label ?? placeholder ?? "")')
    expect(field).toContain('.accessibilityValue(value)')
    expect(swiftView).toContain(
      'send: { model.send(handlerId: onChange, value: inputText($0, maxLength: maxLength), renderId: renderId) })',
    )
  })

  it('offers no secure field', () => {
    expect(swiftView).not.toContain('SecureField')
  })
})

describe('the input on Wear OS', () => {
  const field = between(kotlinScreen, 'private fun InputField(', '/**')
  const entry = between(kotlinScreen, 'internal object TextEntry {', '\n}\n')

  it('parses every prop', () => {
    const branch = between(kotlinModel, '"input" -> BodyNode.Input(', 'else ->')
    expect(branch).toContain('node.getString("value")')
    expect(branch).toContain('node.optString("placeholder", null)')
    expect(branch).toContain('node.optString("label", null)')
    expect(branch).toContain('node.getInt("maxLength")')
    expect(branch).toContain('node.getString("onChange")')
  })

  it("opens the system's remote input from one launcher of the screen", () => {
    expect(kotlinScreen).toContain(
      'rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult())',
    )
    expect(kotlinScreen).toContain(
      'model.finishInput(if (it.resultCode == Activity.RESULT_OK) TextEntry.resultText(it.data) else null, saved)',
    )
    expect(kotlinScreen).toContain('} catch (e: ActivityNotFoundException) {')
    expect(entry).toContain('RemoteInputIntentHelper.createActionRemoteInputIntent()')
    expect(entry).toContain(
      'RemoteInputIntentHelper.putRemoteInputsExtra(intent, listOf(remoteInput))',
    )
    expect(entry).toContain('setInputActionType(EditorInfo.IME_ACTION_DONE)')
    expect(field).toContain('onClick = { open(path, node) },')
    expect(field).toContain(
      'val colors = buttonColorsFor(ButtonDefaults.filledTonalButtonColors(), null)',
    )
    // While dimmed the button colours draw the secondary label in the content
    // colour; the placeholder keeps the dimmed theme's secondary colour.
    expect(field).toContain(
      'if (LocalDimmed.current == null) colors.secondaryContentColor else MaterialTheme.colorScheme.onSurfaceVariant',
    )
    expect(field).toContain('color = if (empty) placeholderColor else colors.contentColor,')
  })

  it('sends the text with the handler and render of the latest payload, and nothing after a cancel', () => {
    const finish = between(
      kotlinModel,
      'fun finishInput(text: String?, saved: OpenSurface? = null) {',
      '\n  }\n',
    )
    expect(finish).toContain('if (text == null) return')
    expect(finish).toContain('sendInput(open, text, shown)')
    const send = between(kotlinModel, 'private fun sendInput(', '\n  }\n')
    expect(send).toContain('if (shown.level != open.depth) return')
    expect(send).toContain('send(node.onChange, inputText(text, node.maxLength), shown.renderId)')
  })

  it('keeps the open input in saved state, by level and identity path', () => {
    expect(kotlinScreen).toContain(
      'val pendingInput = rememberSaveable(stateSaver = OpenInputSaver) { mutableStateOf<OpenSurface?>(null) }',
    )
    expect(kotlinScreen).toContain('pendingInput.value = model.beginInput(path)')
    const show = between(kotlinModel, 'private fun show(next: RenderPayload) {', '\n  }\n')
    expect(show).toContain('sendInput(open, text, next)')
  })

  it('has an on-device test that answers the input with a result of its own', () => {
    const test = renderShellTestKt(PKG)
    expect(test).toContain('class InputFieldShellTest {')
    expect(test).toContain('LocalActivityResultRegistryOwner provides owner')
    expect(test).toContain('fun aCancelSendsNothing()')
    expect(test).toContain('fun aResultReachesTheFieldAfterTheActivityIsRecreated()')
  })
})
