import { NODE_KEY_MAX_LENGTH } from '@wearjs/ui/schema'
import { RENDER_TREE_CASES } from './platforms/render-tree-cases'
import {
  renderModelSwift,
  renderTreeSwift,
  renderTreeViewSwift,
  wearRuntimeSwift,
} from './platforms/watchos-swift'
import { renderTreeDecodeTestsSwift } from './platforms/watchos-swift-tests'
import { renderModelKt, renderTreeScreenKt, wearRuntimeKt } from './platforms/wearos-kotlin'
import { renderTreeParseTestKt } from './platforms/wearos-kotlin-tests'
import { wearPolicyKt } from './platforms/wearos-policy'

/**
 * Node identity and the version mismatch screen in the native renderers. The
 * decoder tests run the identity functions on the shared keyedNodes case; this
 * spec pins how the views use the identities and that the watchOS and Wear OS
 * shells follow the same rules and show the same texts.
 */

const PKG = 'com.example.identity'
const swiftView = renderTreeViewSwift
const swiftTree = renderTreeSwift
const kotlinModel = renderModelKt(PKG)
const kotlinScreen = renderTreeScreenKt(PKG)
const swiftRuntime = wearRuntimeSwift()
const kotlinRuntime = wearRuntimeKt(PKG)
const kotlinPolicy = wearPolicyKt(PKG)

const between = (text: string, start: string, end: string): string => {
  const from = text.indexOf(start)
  const to = text.indexOf(end, from + start.length)
  if (from < 0 || to < 0) throw new Error(`not found: ${start} … ${end}`)
  return text.slice(from, to)
}

/** Replaces each interpolation that starts at `open` with `<>`, counting brackets. */
const replaceInterpolations = (text: string, open: string, close: string): string => {
  let result = ''
  let index = 0
  while (index < text.length) {
    if (text.startsWith(open, index)) {
      let depth = 1
      let cursor = index + open.length
      while (cursor < text.length && depth > 0) {
        if (text[cursor] === open[open.length - 1]) depth++
        else if (text[cursor] === close) depth--
        cursor++
      }
      result += '<>'
      index = cursor
    } else {
      result += text[index]
      index++
    }
  }
  return result
}

/**
 * The mismatch sentence as a source writes it, from its first word to its
 * last: interpolations as `<>`, joined string literals as one, quotes unescaped.
 */
const sentence = (source: string): string => {
  const start = source.indexOf('"wear.js version mismatch:')
  const end = source.indexOf('build the app again."', start)
  if (start < 0 || end < 0) throw new Error('mismatch sentence not found')
  let text = source.slice(start + 1, end + 'build the app again.'.length)
  text = replaceInterpolations(text, '\\(', ')')
  text = replaceInterpolations(text, '${', '}')
  return text
    .replace(/\$[A-Za-z_]\w*/g, '<>')
    .replace(/"\s*\+\s*"/g, '')
    .replace(/\\"/g, '"')
}

const SENTENCE =
  'wear.js version mismatch: <> protocol, script <>, shell <>. ' +
  'Install one version of every @wearjs package, run "wear sync" and build the app again.'
const RELEASE_TEXT = 'This app cannot start. Update or reinstall it.'

describe('node identity in the watchOS view', () => {
  it('identifies the rows of a screen by identity, not by position', () => {
    expect(swiftView).not.toContain('id: \\.offset')
    expect(swiftView).not.toContain('ForEach(items)')
    expect(swiftView).not.toContain('enumerated()), id:')
    expect(swiftView).toContain('ForEach(rows, id: \\.identity) { row in')
    expect(swiftView).toContain('let identities = uniqueIdentities(rows.map { $0.identity })')
  })

  it('identifies chips, card children and list items in a card the same way', () => {
    expect(swiftView).toContain('ForEach(chips, id: \\.identity) { chip in')
    expect(swiftView).toContain('ForEach(nodeRuns(nodes), id: \\.identity) { run in')
    // A card draws its body through the one function every container uses.
    expect(swiftView).toContain(
      'BodyNodes(nodes: identified(children), model: model, renderId: renderId)',
    )
    expect(swiftView).toContain('ForEach(identifiedItems(items), id: \\.identity) { entry in')
  })

  it('restores the saved row index by scrolling to that row identity', () => {
    const restore = between(swiftView, 'private func restoreScroll(', 'private func rowContent')
    expect(restore).toContain('let identity = rows[row].identity')
    expect(restore).toContain('proxy.scrollTo(identity, anchor: .top)')
    // The index stays what scroll tracking counts.
    expect(swiftView).toContain('let index = row.index')
  })

  it('has no fallback screen and no back chevron of its own', () => {
    expect(swiftView).not.toContain('chevron.backward')
    expect(swiftView).not.toContain('singleScreen')
  })
})

describe('node identity in the Wear OS screen', () => {
  it('keys every lazy item', () => {
    expect(kotlinScreen).toContain('item(key = row.identity) {')
    expect(kotlinScreen).not.toMatch(/\bitem \{/)
    expect(kotlinScreen).not.toMatch(/\bitems\(/)
    expect(kotlinModel).toContain('val identities = uniqueIdentities(rows.map { it.identity })')
  })

  it('composes chips, card runs and list entries in a card under their identities', () => {
    const chipFlow = between(kotlinScreen, 'private fun ChipFlow(', 'private fun SliderRow(')
    expect(chipFlow).toContain('key(identity) {')
    const nodes = between(kotlinScreen, 'private fun RenderNodes(', 'private fun StackGroup(')
    expect(nodes).toContain('key(run.first().identity) {')
    expect(nodes).toContain('RenderRun(run, model, theme, renderId, place)')
    expect(kotlinScreen).toContain('RenderNodes(identified(node.body), model, theme, renderId)')
    expect(kotlinScreen).toContain(
      'key(identities[index]) { ListEntryChip(node, entry, model, renderId) }',
    )
  })

  it('draws the mismatch screen under a test tag', () => {
    expect(kotlinScreen).toContain('testTag("wear-mismatch")')
    expect(swiftView).toContain('.accessibilityIdentifier("wear-mismatch")')
  })

  // A list would centre its one item, which puts the first line of the long
  // development sentence above a round screen.
  it('starts the Wear OS mismatch text at the top of a scrolling column', () => {
    const screen = between(kotlinScreen, 'private fun MismatchScreen(', '/**')
    expect(screen).toContain('val scroll = rememberScrollState()')
    expect(screen).toContain('.verticalScroll(scroll)')
    expect(screen).toContain('.padding(horizontal = 24.dp, vertical = 36.dp)')
    expect(screen).toContain('verticalArrangement = Arrangement.Center')
    expect(screen).not.toContain('ScalingLazyColumn')
  })
})

describe('identity rules of the watchOS and Wear OS shells', () => {
  it('make "k:<key>" of the first node with a key and "i:<index>" of every other node', () => {
    expect(swiftTree).toContain('if let key = key, seen.insert(key).inserted { return "k:" + key }')
    expect(swiftTree).toContain('return "i:\\(index)"')
    expect(kotlinModel).toContain('if (key != null && seen.add(key)) "k:" + key else "i:" + index')
  })

  it('identify list items by their id, with the same rule', () => {
    expect(swiftTree).toContain('rowIdentities(items.map { $0.id })')
    expect(kotlinModel).toContain('rowIdentities(items.map { it.id })')
    expect(swiftView).toContain('run.identity + "/" + entry.identity')
    expect(kotlinModel).toContain('first.identity + "/" + entries[index]')
  })

  it('make a repeated row identity "r:<position>"', () => {
    expect(swiftTree).toContain('seen.insert(identity).inserted ? identity : "r:\\(index)"')
    expect(kotlinModel).toContain('if (seen.add(identity)) identity else "r:" + index')
  })

  it('accept a key of 1 to 64 UTF-16 units, as JavaScript counts it', () => {
    expect(NODE_KEY_MAX_LENGTH).toBe(64)
    expect(swiftTree).toContain(`$0.isEmpty || $0.utf16.count > ${NODE_KEY_MAX_LENGTH} ? nil : $0`)
    expect(swiftTree).toContain('try? container.decodeIfPresent(String.self, forKey: .key)')
    // Kotlin's String.length counts UTF-16 units.
    expect(kotlinModel).toContain(`const val MAX_KEY_LENGTH = ${NODE_KEY_MAX_LENGTH}`)
    expect(kotlinModel).toContain(
      '(json.opt("key") as? String)?.takeIf { it.length in 1..MAX_KEY_LENGTH }',
    )
  })

  it('draw a chip outside a run under the same identity', () => {
    expect(swiftView).toContain('identity: "i:0", node: .chip(')
    expect(kotlinScreen).toContain(
      'ChipFlow(listOf(IdentifiedNode("i:0", node)), model, renderId, place)',
    )
  })

  it('give the Wear OS title its own lazy item, counted in the row position', () => {
    // watchOS shows the title in the navigation bar; its rows start at the
    // body, so a position on Wear OS is one more when the screen has a title.
    expect(kotlinModel).toContain('const val TITLE_IDENTITY = "wear:title"')
    expect(kotlinModel).toContain(
      'payload.title?.let { rows.add(ScreenRow.Title(TITLE_IDENTITY, it)) }',
    )
    expect(swiftView).not.toContain('wear:title')
  })

  it('are tested with the same case and the same expected identities', () => {
    expect(RENDER_TREE_CASES.keyedNodes).toContain('"title": "Keys"')
    const swiftTests = renderTreeDecodeTestsSwift
    const kotlinTests = renderTreeParseTestKt(PKG)
    for (const expected of [
      '"k:start", "i:1", "i:2", "i:3", "i:4", "i:5", "k:runs", "k:settings", "k:" + longest,',
      '"k:" + runners, "i:10",',
      '"k:x", "k:y", "i:2"',
      '"k:volume", "i:1"',
    ]) {
      expect({ expected, swift: swiftTests.includes(expected) }).toEqual({ expected, swift: true })
      expect({ expected, kotlin: kotlinTests.includes(expected) }).toEqual({
        expected,
        kotlin: true,
      })
    }
  })
})

describe('the version mismatch in the watchOS and Wear OS shells', () => {
  it('compares the schema version for equality with the generated constant', () => {
    expect(swiftTree).toContain('probe.version != WearGenerated.schemaVersion')
    expect(swiftTree).toContain(
      'var matchesSchema: Bool { version == WearGenerated.schemaVersion }',
    )
    expect(kotlinModel).toContain('version != null && version != WearGenerated.SCHEMA_VERSION')
    expect(kotlinModel).toContain(
      'val matchesSchema: Boolean get() = version == WearGenerated.SCHEMA_VERSION',
    )
  })

  it('handles a render of another schema version as a protocol mismatch in the runtime', () => {
    expect(between(swiftRuntime, 'registerPlugin("Ui")', 'private func saveSnapshot(')).toContain(
      'self?.handleIncompatible(protocol: "schema", scriptVersion: String(payload.version))',
    )
    expect(between(kotlinRuntime, '"render" -> {', '"saveSnapshot" ->')).toContain(
      'handleIncompatible("schema", payload.version.toString())',
    )
    // Which drops every later bridge request of the script.
    expect(
      between(swiftRuntime, 'private func handleBridgeMessage(', 'guard let handler'),
    ).toContain('if incompatible { return }')
    expect(between(kotlinRuntime, 'private fun handleBridgeMessage(', 'val handler')).toContain(
      'if (incompatible) return',
    )
  })

  it('writes the same development sentence in every place that builds it', () => {
    expect(sentence(between(swiftTree, 'enum WearMismatch', 'struct ScreenNode'))).toBe(SENTENCE)
    // The watchOS runtime builds none of its own: it calls the one beside the decoder.
    expect(
      between(swiftRuntime, 'private func handleIncompatible(', 'incompatible = true'),
    ).toContain('let message = WearMismatch.debugText(')
    expect(swiftRuntime).not.toContain('version mismatch')
    expect(sentence(between(kotlinPolicy, 'fun mismatch(', 'fun incompatible('))).toBe(SENTENCE)
    expect(
      between(kotlinRuntime, 'private fun handleIncompatible(', 'incompatible = true'),
    ).toContain('WearLogPolicy.mismatch(protocol, scriptVersion, shellVersion)')
    expect(renderModelSwift).toContain('WearMismatch.debugText(')
    expect(kotlinModel).toContain(
      'WearLogPolicy.mismatch("schema", version.toString(), WearGenerated.SCHEMA_VERSION)',
    )
  })

  it('shows the same release text and logs the protocol alone in a release build', () => {
    expect(swiftTree).toContain(`static let releaseText = "${RELEASE_TEXT}"`)
    expect(kotlinModel).toContain(`const val CANNOT_START = "${RELEASE_TEXT}"`)
    expect(renderModelSwift).toContain('print("[wear] incompatible \\(protocolName) protocol")')
    expect(kotlinPolicy).toContain('if (debuggable) message else "incompatible $protocol protocol"')
  })

  it('records the first mismatch and logs it once', () => {
    const swiftRecord = between(renderModelSwift, 'func recordIncompatible(', 'func send(')
    expect(swiftRecord).toContain('guard incompatibleProtocol == nil else { return }')
    expect(swiftRecord.match(/print\(/g)).toHaveLength(2) // one per build configuration
    const kotlinRecord = between(
      kotlinModel,
      'fun recordIncompatible(',
      'private fun recordSchemaMismatch(',
    )
    expect(kotlinRecord).toContain('if (incompatibleProtocol.value != null) return')
    expect(kotlinRecord.match(/Log\.e\(/g)).toHaveLength(1)
    // The model's own guard records without a second log line.
    expect(
      between(kotlinModel, 'private fun recordSchemaMismatch(', 'fun runPrimaryAction('),
    ).not.toContain('Log.')
    expect(kotlinModel).not.toContain('logSchemaMismatch')
  })
})
