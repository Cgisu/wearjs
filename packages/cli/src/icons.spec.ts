import { ICONS, ICON_NAMES } from '@wearjs/ui/schema'
import {
  NATIVE_ICONS,
  kotlinIconImports,
  materialAccessor,
  materialImport,
} from './platforms/icon-table'
import { getPlatformDefinition } from './platforms'
import { renderModelSwift, renderTreeViewSwift } from './platforms/watchos-swift'
import { renderModelKt, renderTreeScreenKt } from './platforms/wearos-kotlin'
import { renderTreeParseTestKt } from './platforms/wearos-kotlin-tests'

/**
 * The icon set in both native shells. The schema table is the source; the CLI
 * keeps a copy (it does not depend on @wearjs/ui) and every generated shell
 * must map every name of the table, so a name added to the schema without a
 * native mapping fails here.
 */

const swift = renderTreeViewSwift
const kotlin = renderTreeScreenKt('com.example.app')

describe('native icon table', () => {
  it('is the schema table, name for name and glyph for glyph', () => {
    expect(NATIVE_ICONS.map(([name, sf, material]) => [name, { sf, material }])).toEqual(
      ICON_NAMES.map(name => [name, ICONS[name]]),
    )
  })
})

describe('watchOS icon renderer', () => {
  it.each(ICON_NAMES)('maps %s to its SF Symbol', name => {
    expect(swift).toContain(`case "${name}": return "${ICONS[name].sf}"`)
  })

  it('maps no name outside the table', () => {
    const names = [...swift.matchAll(/^ {4}case "([a-z-]+)": return "[a-z0-9.]+"$/gm)].map(
      m => m[1],
    )
    expect(names).toEqual([...ICON_NAMES])
  })

  it('decodes the icon node and the icon prop of buttons and rows', () => {
    expect(renderModelSwift).toContain('case "icon":')
    expect(renderModelSwift).toContain('case icon(name: String, color: String?, size: String?)')
    expect(renderModelSwift).toContain(
      'icon: try container.decodeIfPresent(String.self, forKey: .icon)',
    )
    expect(renderModelSwift).toMatch(/struct ListItem[^}]*let icon: String\?/)
  })

  it('draws SF Symbols at a size per step, colored, labelled, and degrades for unknown names', () => {
    expect(swift).toContain('Image(systemName: symbol)')
    expect(swift).toContain('.font(.system(size: pointSize))')
    for (const [size, points] of [
      ['small', 16],
      ['large', 36],
    ] as const) {
      expect(swift).toContain(`case "${size}": return ${points}`)
    }
    expect(swift).toContain('default: return 24')
    expect(swift).toContain('.foregroundStyle(style(for: color))')
    expect(swift).toContain('.accessibilityLabel(name.replacingOccurrences(of: "-", with: " "))')
    expect(swift).toContain('"unsupported: icon \\(name)"')
    expect(swift).toContain('.accessibilityHidden(true)')
  })

  it('draws the glyph before the label of a button and of a list row', () => {
    expect(swift).toContain('if let name = icon, let symbol = symbolName(for: name)')
    expect(swift).toContain('if let name = item.icon, let symbol = symbolName(for: name)')
  })
})

describe('Wear OS icon renderer', () => {
  it.each(ICON_NAMES)('maps %s to its Material icon and imports it', name => {
    const { material } = ICONS[name]
    expect(kotlin).toContain(`"${name}" -> Icons.${materialAccessor(material)}\n`)
    expect(kotlin).toContain(`import ${materialImport(material)}\n`)
  })

  it('maps no name outside the table', () => {
    const names = [...kotlin.matchAll(/^ {4}"([a-z-]+)" -> Icons\./gm)].map(m => m[1])
    expect(names).toEqual([...ICON_NAMES])
    expect(kotlinIconImports).toContain('import androidx.compose.material.icons.Icons\n')
  })

  it('imports only core icons: no extended-set package and no Icons.Default', () => {
    expect(kotlin).not.toMatch(/icons\.extended|Icons\.Default/)
    const groups = new Set(ICON_NAMES.map(name => ICONS[name].material.replace(/\.[A-Za-z]+$/, '')))
    expect([...groups].sort()).toEqual(['AutoMirrored.Filled', 'Filled', 'Outlined'])
  })

  it('imports no simple name twice, aliasing icons that share one', () => {
    const imported = [
      ...kotlin.matchAll(/^import androidx\.compose\.material\.icons\.\S+?(?: as (\w+))?$/gm),
    ].map(m => m[0].split(/\.| as /).pop() as string)
    expect(new Set(imported).size).toBe(imported.length)
    expect(kotlin).toContain('import androidx.compose.material.icons.outlined.Star as OutlinedStar')
    expect(kotlin).toContain('"star-outline" -> Icons.Outlined.OutlinedStar')
  })

  it('parses the icon node and the icon prop of buttons and rows', () => {
    const model = renderModelKt('com.example.app')
    expect(model).toContain('"icon" -> BodyNode.Icon(')
    expect(model).toContain(
      'data class Icon(val name: String, val color: String?, val size: String?)',
    )
    expect(model).toContain('item.optString("icon", null)')
    expect(model).toContain('node.optString("icon", null)')
  })

  it('draws Icon with a content description, a tint and a dp size per step', () => {
    expect(kotlin).toContain('Icon(imageVector = vector, contentDescription = description')
    expect(kotlin).toContain('tint = tint,')
    expect(kotlin).toContain(
      'GlyphIcon(vector, node.name, glanceColor(node.color, theme), iconSize(node.size))',
    )
    for (const [size, dp] of [
      ['small', 16],
      ['large', 36],
    ] as const) {
      expect(kotlin).toContain(`"${size}" -> ${dp}.dp`)
    }
    expect(kotlin).toContain('else -> 24.dp')
    expect(kotlin).toContain('"unsupported: icon " + node.name')
  })

  it('draws the glyph before the label of a button and in the chip of a list row', () => {
    expect(kotlin).toContain('icon = iconVector(entry.icon)?.let { vector ->')
    expect(kotlin).toContain(
      'GlyphIcon(vector, node.icon ?: "", null, InlineIconSize, decorative = true)',
    )
  })

  it('generates JVM parser tests for the node and both props', () => {
    const tests = renderTreeParseTestKt('com.example.app')
    expect(tests).toContain(
      '{"type": "icon", "name": "heart", "color": "critical", "size": "large"}',
    )
    expect(tests).toContain('"icon": "home"')
    expect(tests).toContain('"icon": "play"')
    expect(tests).toContain('fun iconPropsAreOptionalAndAnUnknownNameStillParses()')
    expect(tests).toContain('assertEquals(10, payload.body.size)')
  })
})

describe('generated projects', () => {
  const ctx = (platform: string) => ({
    projectDir: '/project',
    platformDir: `/project/platforms/${platform}`,
    config: { appId: 'com.example.mywatch', appName: 'My Watch App', appDir: 'app' },
  })
  const file = (platform: 'watchos' | 'wearos', path: string): string =>
    getPlatformDefinition(platform)
      .generate(ctx(platform))
      .find(f => f.path === path)!.content as string

  it('ships every name in the generated Swift and Kotlin renderers', () => {
    const view = file('watchos', 'Sources/RenderTreeView.swift')
    const screen = file('wearos', 'app/src/main/java/wearjs/shell/RenderTreeScreen.kt')
    for (const name of ICON_NAMES) {
      expect(view).toContain(`case "${name}": return "${ICONS[name].sf}"`)
      expect(screen).toContain(`"${name}" -> Icons.${materialAccessor(ICONS[name].material)}\n`)
    }
  })

  it('declares the core icon artifact at the version compose-material resolves, never the extended set', () => {
    const gradle = file('wearos', 'app/build.gradle')
    expect(gradle).toContain("implementation 'androidx.compose.material:material-icons-core:1.7.0'")
    expect(gradle).not.toContain('material-icons-extended')
  })
})
