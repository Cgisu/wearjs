import * as vm from 'vm'
import { WEAR_VERSIONS } from '@wearjs/core'
import { DEFAULT_CAPABILITIES } from './platforms/capabilities'
import { makeBootstrapJs } from './platforms/shell-bootstrap'
import { shellConstants, wearGeneratedKt, wearGeneratedSwift } from './platforms/shell-constants'
import { wearBridgeTypesSwift } from './platforms/watchos-policy'
import {
  renderModelSwift,
  renderTreeSwift,
  renderTreeViewSwift,
  wearRuntimeSwift,
} from './platforms/watchos-swift'
import {
  renderModelKt,
  renderTreeScreenKt,
  wearBridgeTypesKt,
  wearRuntimeKt,
} from './platforms/wearos-kotlin'
import { renderTreeParseTestKt } from './platforms/wearos-kotlin-tests'
import { workspacePlugins } from '../test/workspace-plugins'

const PKG = 'com.example.shell'

describe('watchOS shell protocol', () => {
  it('decodes renderId and echoes it with every action', () => {
    // Required: a payload without it does not decode.
    expect(renderTreeSwift).toContain('  let renderId: Int\n')
    expect(renderTreeSwift).not.toContain('let renderId: Int?')
    expect(renderModelSwift).toContain(
      'func send(handlerId: String, value: String? = nil, renderId: Int? = nil, echoes: Bool? = nil)',
    )
    expect(wearRuntimeSwift()).toContain('action["renderId"] = renderId')
    // Every action site passes the renderId the view was drawn with.
    expect(renderTreeViewSwift).toContain('renderId: payload.renderId')
    expect(renderTreeViewSwift).toContain(
      'model.send(handlerId: onSelect, value: item.id, renderId: renderId)',
    )
    expect(renderTreeViewSwift).toContain('model.send(handlerId: onTap, renderId: renderId)')
    expect(renderTreeViewSwift).toContain('value: String($0), renderId: renderId')
    expect(renderTreeViewSwift).not.toMatch(/model\.send\(handlerId: onTap\)/)
  })

  it('draws only a payload of its own schema version and shows the mismatch screen otherwise', () => {
    // The number is the generated constant, which is WEAR_VERSIONS.schema.
    expect(wearGeneratedSwift(shellConstants(DEFAULT_CAPABILITIES, workspacePlugins()))).toContain(
      `static let schemaVersion = ${WEAR_VERSIONS.schema}\n`,
    )
    // Equality, not "newer than": an older version is a mismatch as well.
    expect(renderTreeSwift).toContain(
      'var matchesSchema: Bool { version == WearGenerated.schemaVersion }',
    )
    expect(renderTreeSwift).toContain('probe.version != WearGenerated.schemaVersion')
    expect(renderTreeSwift).not.toContain('supportedSchemaVersion')
    expect(renderTreeSwift).not.toMatch(/version [<>]=? /)
    expect(renderTreeViewSwift).not.toContain('newer wear.js')
    // The runtime decodes the payload and stops on another schema version.
    const render = wearRuntimeSwift().slice(
      wearRuntimeSwift().indexOf('registerPlugin("Ui")'),
      wearRuntimeSwift().indexOf('private func saveSnapshot('),
    )
    expect(render).toContain('let payload = try RenderPayload.decode(from: data)')
    expect(render.indexOf('guard payload.matchesSchema else {')).toBeLessThan(
      render.indexOf('self.model.apply(payload)'),
    )
    expect(render).toContain(
      'self?.handleIncompatible(protocol: "schema", scriptVersion: String(payload.version))',
    )
    // The model keeps its own guard for a payload that reaches it another way.
    const apply = renderModelSwift.slice(
      renderModelSwift.indexOf('func apply('),
      renderModelSwift.indexOf('func userSetPath('),
    )
    expect(apply).toContain('guard incompatibleProtocol == nil else { return }')
    expect(apply).toContain('guard incoming.matchesSchema else {')
    expect(renderTreeViewSwift).toContain('MismatchScreen(text: model.mismatchText)')
  })

  it('tints the primary button and toggle with the themed accent', () => {
    expect(renderTreeViewSwift).toContain('role == "primary"\n          ? style(for: "accent")')
    expect(renderTreeViewSwift).toContain('.tint(style(for: "accent"))')
    expect(renderTreeViewSwift).not.toMatch(/\.tint\([^)]*brandGreen/)
  })
})

describe('the answer to a bridge call', () => {
  // What error-codes.spec pinned in the runtimes: a failure is answered with
  // its code and its message as the third and fourth arguments, a success
  // with the data alone. Both are now built in one place per shell.
  it('passes the code and the message of a failure unchanged, and no code for a success', () => {
    expect(wearBridgeTypesSwift).toContain(
      'case let .success(json):\n    return [.string(callbackId), json.map(WearArg.string) ?? .undefined]',
    )
    expect(wearBridgeTypesSwift).toContain(
      'case let .failure(failure):\n    return [.string(callbackId), .undefined, .string(failure.code.rawValue), .string(failure.message)]',
    )
    const kotlin = wearBridgeTypesKt()
    expect(kotlin).toContain(
      'is WearResult.Success -> listOf(WearArg.Str(callbackId), result.json?.let { WearArg.Str(it) } ?: WearArg.Undefined)',
    )
    expect(kotlin).toMatch(
      /is WearResult\.Failure -> listOf\(\s+WearArg\.Str\(callbackId\),\s+WearArg\.Undefined,\s+WearArg\.Str\(result\.failure\.code\.name\),\s+WearArg\.Str\(result\.failure\.message\),\s+\)/,
    )
  })

  it('answers every call through that one function', () => {
    const swift = wearRuntimeSwift()
    expect(swift.match(/"__wearNativeResponse"/g)).toHaveLength(1)
    expect(swift).toContain(
      'callGlobal("__wearNativeResponse", wearResponseArgs(callbackId: callbackId, result: result), generation: generation)',
    )
    const kotlin = wearRuntimeKt(PKG)
    expect(kotlin.match(/"__wearNativeResponse"/g)).toHaveLength(1)
    expect(kotlin).toContain(
      'callGlobal("__wearNativeResponse", wearResponseArgs(callbackId, result), owner)',
    )
  })
})

describe('Wear OS shell protocol', () => {
  const model = renderModelKt(PKG)
  const screen = renderTreeScreenKt(PKG)

  it('parses renderId and sends it with every action', () => {
    // Required: a payload without it does not parse.
    expect(model).toContain('  val renderId: Int,\n')
    expect(model).not.toContain('val renderId: Int?')
    expect(model).toContain('root.getInt("renderId"),')
    expect(model).not.toContain('root.has("renderId")')
    expect(model).toContain(
      'fun send(handlerId: String, value: String? = null, renderId: Int? = null, echoes: Boolean = value != null)',
    )
    expect(wearRuntimeKt(PKG)).toContain('action.put("renderId", renderId)')
    expect(screen).toContain('model.send(node.onTap, null, renderId)')
    expect(screen).toContain('model.send(it, entry.id, renderId)')
    expect(screen).toContain('model.send(node.onChange, it.toString(), renderId)')
    expect(screen).toContain('renderId: Int?,')
  })

  it('draws only a payload of its own schema version and shows the mismatch screen otherwise', () => {
    expect(wearGeneratedKt(shellConstants(DEFAULT_CAPABILITIES, workspacePlugins()))).toContain(
      `const val SCHEMA_VERSION = ${WEAR_VERSIONS.schema}\n`,
    )
    // Equality, not "newer than": an older version is a mismatch as well.
    expect(model).toContain(
      'val matchesSchema: Boolean get() = version == WearGenerated.SCHEMA_VERSION',
    )
    expect(model).toContain('version != null && version != WearGenerated.SCHEMA_VERSION')
    expect(model).not.toContain('SUPPORTED_VERSION')
    expect(screen).not.toContain('SUPPORTED_VERSION')
    expect(screen).not.toContain('newer wear.js')
    // The runtime stops on another schema version before the model draws anything.
    const runtime = wearRuntimeKt(PKG)
    const render = runtime.slice(
      runtime.indexOf('"render" -> {'),
      runtime.indexOf('"saveSnapshot" ->'),
    )
    expect(render).toContain('if (payload != null && !payload.matchesSchema) {')
    expect(render).toContain('handleIncompatible("schema", payload.version.toString())')
    expect(render.indexOf('handleIncompatible(')).toBeLessThan(
      render.indexOf('model.update(payload)'),
    )
    // The model keeps its own guard for a payload that reaches it another way.
    const update = model.slice(model.indexOf('fun update('), model.indexOf('fun send('))
    expect(update).toContain('if (incompatibleProtocol.value != null) return')
    expect(update).toContain('if (!next.matchesSchema) {')
    expect(screen).toContain(
      'MismatchScreen(RenderModel.mismatchText(debuggable, model.incompatibleLine))',
    )
  })

  it('maps text roles to type styles and honours button roles', () => {
    expect(screen).toContain('"title" -> MaterialTheme.typography.titleMedium')
    expect(screen).toContain('"caption" -> MaterialTheme.typography.bodyMedium')
    expect(screen).toContain('else -> MaterialTheme.typography.bodyLarge')
    expect(screen).toContain(
      'is BodyNode.Button -> ButtonNode(node, model, theme, renderId, place)',
    )
    // A full-width button outside a row, unless the button is drawn as its glyph alone.
    expect(screen).toContain('  val press = { model.send(node.onTap, null, renderId) }')
    expect(screen).toContain('    else -> Button(\n      onClick = press,')
    expect(screen).toContain('"primary" -> ButtonDefaults.buttonColors()')
    expect(screen).toContain('containerColor = glanceColor("critical", theme)')
    expect(screen).toContain('import androidx.wear.compose.material3.ButtonDefaults')
    expect(screen).not.toContain('import androidx.wear.compose.material.')
  })

  it('covers renderId and the version fallback in the parser tests', () => {
    const tests = renderTreeParseTestKt(PKG)
    expect(tests).toContain('fun parsesRenderIdAndDepth()')
    expect(tests).toContain('fun aPayloadWithoutRenderIdOrDepthDoesNotDecode()')
    expect(tests).toContain('fun newerVersionThatCannotBeParsedStillReportsItsVersion()')
    expect(tests).toContain('fun onlyTheShellsSchemaVersionMatches()')
  })
})

describe('shell bootstrap console', () => {
  const run = (platform: 'watchos' | 'wearos', script: string): string[] => {
    const lines: string[] = []
    const context: Record<string, unknown> = {
      __wearHost: (op: string, payload: string) => {
        if (op === 'console') {
          lines.push(payload)
        }
      },
    }
    context.globalThis = context
    vm.createContext(context)
    vm.runInContext(makeBootstrapJs(platform), context)
    vm.runInContext(script, context)
    return lines
  }

  it.each(['watchos', 'wearos'] as const)(
    'prints an Error as name, message and stack (%s)',
    platform => {
      const [line] = run(platform, "console.error(new TypeError('bad input'))")
      expect(line).toMatch(/^error: TypeError: bad input\n/)
      expect(line).toContain('at ')
      expect(line).not.toBe('error: {}')
    },
  )

  it.each(['watchos', 'wearos'] as const)(
    'defines each console method the developer tools give a level, with that level (%s)',
    platform => {
      const lines = run(
        platform,
        "console.debug('d', 1); console.log('l'); console.info('i'); console.warn('w'); console.error('e')",
      )
      // The levels of the inspector's log events: debug, info, info, warn, error.
      expect(lines).toEqual(['debug: d 1', 'l', 'i', 'warn: w', 'error: e'])
    },
  )

  it('prints an Error without a stack as just name and message, next to other args', () => {
    const [line] = run(
      'watchos',
      "var e = new RangeError('r'); e.stack = ''; console.log('ctx', e, {a: 1})",
    )
    expect(line).toBe('ctx RangeError: r {"a":1}')
  })
})
