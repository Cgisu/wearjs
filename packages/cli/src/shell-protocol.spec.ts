import * as vm from 'vm'
import { makeBootstrapJs } from './platforms/shell-bootstrap'
import {
  renderModelSwift,
  renderTreeSwift,
  renderTreeViewSwift,
  wearRuntimeSwift,
} from './platforms/watchos-swift'
import { renderModelKt, renderTreeScreenKt, wearRuntimeKt } from './platforms/wearos-kotlin'
import { renderTreeParseTestKt } from './platforms/wearos-kotlin-tests'

const PKG = 'com.example.shell'

describe('watchOS shell protocol', () => {
  it('decodes renderId and echoes it with every action', () => {
    expect(renderTreeSwift).toContain('let renderId: Int?')
    expect(renderModelSwift).toContain(
      'func send(handlerId: String, value: String? = nil, renderId: Int? = nil)',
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

  it('declares the supported schema version and shows a message above it', () => {
    expect(renderTreeSwift).toContain('let supportedSchemaVersion = 1')
    expect(renderTreeViewSwift).toContain('payload.version > supportedSchemaVersion')
    expect(renderTreeViewSwift).toContain('wear sync')
    expect(renderTreeSwift).toContain('probe.version > supportedSchemaVersion')
    expect(wearRuntimeSwift()).toContain('let payload = try RenderPayload.decode(from: data)')
  })

  it('tints the primary button and toggle with the themed accent', () => {
    expect(renderTreeViewSwift).toContain('role == "primary"\n          ? style(for: "accent")')
    expect(renderTreeViewSwift).toContain('.tint(style(for: "accent"))')
    expect(renderTreeViewSwift).not.toMatch(/\.tint\([^)]*brandGreen/)
  })
})

describe('Wear OS shell protocol', () => {
  const model = renderModelKt(PKG)
  const screen = renderTreeScreenKt(PKG)

  it('parses renderId and sends it with every action', () => {
    expect(model).toContain('val renderId: Int? = null')
    expect(model).toContain('root.getInt("renderId")')
    expect(model).toContain(
      'fun send(handlerId: String, value: String? = null, renderId: Int? = null)',
    )
    expect(wearRuntimeKt(PKG)).toContain('action.put("renderId", renderId)')
    expect(screen).toContain('model.send(node.onTap, null, renderId)')
    expect(screen).toContain('model.send(it, entry.id, renderId)')
    expect(screen).toContain('model.send(node.onChange, it.toString(), renderId)')
    expect(screen).toContain('renderId: Int?,')
  })

  it('declares the supported schema version and shows a message above it', () => {
    expect(model).toContain('const val SUPPORTED_VERSION = 1')
    expect(screen).toContain('payload.version > RenderPayload.SUPPORTED_VERSION')
    expect(screen).toContain('wear sync')
  })

  it('maps text roles to type styles and honours button roles', () => {
    expect(screen).toContain('"title" -> MaterialTheme.typography.title3')
    expect(screen).toContain('"caption" -> MaterialTheme.typography.caption1')
    expect(screen).toContain('else -> MaterialTheme.typography.body1')
    expect(screen).toContain('is BodyNode.Button -> Chip(')
    expect(screen).toContain('"primary" -> ChipDefaults.primaryChipColors()')
    expect(screen).toContain('backgroundColor = glanceColor("critical", theme)')
    expect(screen).toContain('import androidx.wear.compose.material.ButtonDefaults')
  })

  it('covers renderId and the version fallback in the parser tests', () => {
    const tests = renderTreeParseTestKt(PKG)
    expect(tests).toContain('parsesRenderIdWhenPresentAndNullWhenAbsent')
    expect(tests).toContain('newerVersionThatCannotBeParsedStillReportsItsVersion')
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

  it('prints an Error without a stack as just name and message, next to other args', () => {
    const [line] = run(
      'watchos',
      "var e = new RangeError('r'); e.stack = ''; console.log('ctx', e, {a: 1})",
    )
    expect(line).toBe('ctx RangeError: r {"a":1}')
  })
})
