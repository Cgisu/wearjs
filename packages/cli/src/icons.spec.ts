import { ICONS, ICON_NAMES } from '@wearjs/ui/schema'
import {
  NATIVE_ICONS,
  kotlinIconImports,
  pathIconProperty,
  pathIcons,
  materialAccessor,
  materialImport,
  flippedByModifierNames,
  mirroredIconNames,
  wearIconTableKt,
  wearIconTableSwift,
} from './platforms/icon-table'
import { getPlatformDefinition } from './platforms'
import { renderTreeSwift, renderTreeViewSwift } from './platforms/watchos-swift'
import { renderModelKt, renderTreeScreenKt, renderWearIconsKt } from './platforms/wearos-kotlin'
import {
  renderTreeCasesKt,
  renderTreeParseTestKt,
  wearIconsTestKt,
} from './platforms/wearos-kotlin-tests'
import { workspacePlugins } from '../test/workspace-plugins'

/**
 * The icon set in the native shells. The schema table is the source; the CLI
 * keeps a copy (it does not depend on @wearjs/ui) and every generated shell
 * must map every name of the table, so a name added to the schema without a
 * native mapping fails here.
 */

const swift = renderTreeViewSwift
const kotlin = renderTreeScreenKt('com.example.app')
/** The generated icon tables the renderers draw from. */
const swiftTable = wearIconTableSwift()
const kotlinTable = wearIconTableKt('com.example.app')

describe('native icon table', () => {
  it('is the schema table, name for name and glyph for glyph', () => {
    expect(NATIVE_ICONS.map(({ name, ...glyph }) => [name, glyph])).toEqual(
      ICON_NAMES.map(name => [name, ICONS[name]]),
    )
  })

  it('has unique names, and exactly one of material and path per name', () => {
    const names = NATIVE_ICONS.map(icon => icon.name)
    expect(new Set(names).size).toBe(names.length)
    for (const icon of NATIVE_ICONS) {
      expect([icon.material, icon.path].filter(value => value !== undefined)).toHaveLength(1)
    }
    expect(pathIcons.length).toBe(17)
  })
})

describe('watchOS icon renderer', () => {
  it.each(ICON_NAMES)('maps %s to its SF Symbol', name => {
    expect(swiftTable).toContain(`case "${name}": return "${ICONS[name].sf}"`)
  })

  it('maps no name outside the table', () => {
    const names = [...swiftTable.matchAll(/^ {4}case "([a-z-]+)": return "[a-z0-9.]+"$/gm)].map(
      m => m[1],
    )
    expect(names).toEqual([...ICON_NAMES])
  })

  it('decodes the icon node and the icon prop of buttons and rows', () => {
    expect(renderTreeSwift).toContain('case "icon":')
    expect(renderTreeSwift).toContain('case icon(name: String, color: String?, size: String?)')
    expect(renderTreeSwift).toContain(
      'icon: try container.decodeIfPresent(String.self, forKey: .icon)',
    )
    expect(renderTreeSwift).toMatch(/struct ListItem[^}]*let icon: String\?/)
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

  it('flips exactly the glyphs that Wear OS mirrors in a right-to-left layout', () => {
    const autoMirrored = ICON_NAMES.filter(name => {
      const icon = ICONS[name]
      return 'material' in icon && icon.material.startsWith('AutoMirrored.')
    })
    expect(autoMirrored.length).toBeGreaterThan(0)
    expect(mirroredIconNames).toEqual(autoMirrored)
    const lookup = wearIconTableSwift().match(/func mirrorsInRightToLeft[\s\S]*$/)?.[0] ?? ''
    const byModifier = [...lookup.matchAll(/"([a-z-]+)"/g)].map(match => match[1])
    expect(byModifier).toEqual(flippedByModifierNames)
    // A glyph flips by a `.forward` or `.backward` symbol or by the modifier, once, and no other does.
    const flipped = ICON_NAMES.filter(
      name => /\.(forward|backward)(\.|$)/.test(ICONS[name].sf) || byModifier.includes(name),
    )
    expect(flipped).toEqual(autoMirrored)
    expect(ICONS['chevron-left'].sf).toBe('chevron.backward')
    expect(ICONS['chevron-right'].sf).toBe('chevron.forward')
    expect(byModifier).toEqual(['send', 'list'])
    expect(swift).toContain('.flipsForRightToLeftLayoutDirection(mirrorsInRightToLeft(name))')
  })

  it('draws the glyph before the label of a button and of a list row', () => {
    expect(swift).toContain('if let name = icon, let symbol = symbolName(for: name)')
    expect(swift).toContain('if let name = item.icon, let symbol = symbolName(for: name)')
  })
})

describe('Wear OS icon renderer', () => {
  const materialNames = ICON_NAMES.filter(name => 'material' in ICONS[name])
  const pathNames = ICON_NAMES.filter(name => 'path' in ICONS[name])

  it.each(materialNames)('maps %s to its Material icon and imports it', name => {
    const { material } = ICONS[name] as { material: string }
    expect(kotlinTable).toContain(`"${name}" -> Icons.${materialAccessor(material)}\n`)
    expect(kotlinTable).toContain(`import ${materialImport(material)}\n`)
  })

  it.each(pathNames)('maps %s to its own vector', name => {
    expect(kotlinTable).toContain(`"${name}" -> WearIcons.${pathIconProperty(name)}\n`)
  })

  it('maps no name outside the table', () => {
    const names = [...kotlinTable.matchAll(/^ {4}"([a-z-]+)" -> (?:Icons|WearIcons)\./gm)].map(
      m => m[1],
    )
    expect(names).toEqual([...ICON_NAMES])
    expect(kotlinIconImports).toContain('import androidx.compose.material.icons.Icons\n')
  })

  it('imports only core icons: no extended-set package and no Icons.Default', () => {
    expect(kotlinTable).not.toMatch(/icons\.extended|Icons\.Default/)
    const groups = new Set(
      materialNames.map(name =>
        (ICONS[name] as { material: string }).material.replace(/\.[A-Za-z]+$/, ''),
      ),
    )
    expect([...groups].sort()).toEqual(['AutoMirrored.Filled', 'Filled', 'Outlined'])
  })

  it('imports no simple name twice, aliasing icons that share one', () => {
    const imported = [
      ...kotlinTable.matchAll(/^import androidx\.compose\.material\.icons\.\S+?(?: as (\w+))?$/gm),
    ].map(m => m[0].split(/\.| as /).pop() as string)
    expect(new Set(imported).size).toBe(imported.length)
    expect(kotlinTable).toContain(
      'import androidx.compose.material.icons.outlined.Star as OutlinedStar',
    )
    expect(kotlinTable).toContain('"star-outline" -> Icons.Outlined.OutlinedStar')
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
    const tests = renderTreeParseTestKt('com.example.app') + renderTreeCasesKt('com.example.app')
    expect(tests).toContain(
      '{"type": "icon", "name": "heart", "color": "critical", "size": "large"}',
    )
    expect(tests).toContain('"icon": "home"')
    expect(tests).toContain('"icon": "play"')
    expect(tests).toContain('fun iconPropsAreOptionalAndAnUnknownNameStillParses()')
    expect(tests).toContain('assertEquals(15, payload.body.size)')
  })
})

describe('Wear OS custom vectors', () => {
  const vectors = renderWearIconsKt('com.example.app')

  it('builds one lazy vector per path name, from its own path data', () => {
    expect(pathIcons.map(icon => icon.name)).toEqual(
      ICON_NAMES.filter(name => 'path' in ICONS[name]),
    )
    for (const { name, path, fillRule } of pathIcons) {
      const property = pathIconProperty(name)
      expect(vectors).toContain(
        `val ${property}: ImageVector by lazy {\n    build("${name}", "${path}", ${fillRule === 'evenodd'})`,
      )
      expect(vectors).toContain(`"${name}" to { ${property} },`)
    }
    expect([...vectors.matchAll(/ by lazy \{/g)]).toHaveLength(pathIcons.length)
  })

  it('uses a 24 dp icon on a 24 unit view box with a solid fill the Icon composable tints', () => {
    expect(vectors).toContain('defaultWidth = 24.dp,')
    expect(vectors).toContain('defaultHeight = 24.dp,')
    expect(vectors).toContain('viewportWidth = 24f,')
    expect(vectors).toContain('viewportHeight = 24f,')
    expect(vectors).toContain('addPathNodes(pathData)')
    expect(vectors).toContain('fill = SolidColor(Color.Black),')
    expect(vectors).toContain('PathFillType.EvenOdd')
    expect(vectors).not.toMatch(/stroke/i)
  })

  it('generates a JVM test that builds every vector', () => {
    const tests = wearIconsTestKt('com.example.app')
    expect(tests).toContain('class WearIconsTest')
    expect(tests).toContain(
      `val expected = listOf(${pathIcons.map(i => `"${i.name}"`).join(', ')})`,
    )
    expect(tests).toContain('for ((name, vector) in WearIcons.all)')
    expect(tests).toContain('val built = vector()')
  })

  it('declares the vectors in the same package as the renderer', () => {
    expect(vectors).toMatch(/^package com\.example\.app\n/)
    expect(kotlin).toMatch(/^package com\.example\.app\n/)
  })
})

describe('generated projects', () => {
  const ctx = (platform: string) => ({
    projectDir: '/project',
    platformDir: `/project/platforms/${platform}`,
    config: { appId: 'com.example.mywatch', appName: 'My Watch App', appDir: 'app' },
    plugins: workspacePlugins(),
  })
  const file = (platform: 'watchos' | 'wearos', path: string): string =>
    getPlatformDefinition(platform)
      .generate(ctx(platform))
      .find(f => f.path === path)!.content as string

  it('ships every name in the generated Swift and Kotlin icon tables', () => {
    const view = file('watchos', 'Sources/WearIconTable.swift')
    const screen = file('wearos', 'app/src/main/java/wearjs/shell/WearIconTable.kt')
    for (const name of ICON_NAMES) {
      expect(view).toContain(`case "${name}": return "${ICONS[name].sf}"`)
      const glyph = ICONS[name]
      expect(screen).toContain(
        'material' in glyph
          ? `"${name}" -> Icons.${materialAccessor(glyph.material)}\n`
          : `"${name}" -> WearIcons.${pathIconProperty(name)}\n`,
      )
    }
  })

  it('generates the vector object and its JVM test into the Wear OS project, and no extended artifact', () => {
    const files = getPlatformDefinition('wearos').generate(ctx('wearos'))
    const paths = files.map(f => f.path)
    expect(paths).toContain('app/src/main/java/wearjs/shell/WearIcons.kt')
    expect(paths).toContain('app/src/test/java/wearjs/shell/WearIconsTest.kt')
    for (const f of files) {
      expect(String(f.content)).not.toContain('material-icons-extended')
      expect(String(f.content)).not.toContain('icons.extended')
    }
  })

  it('declares the core icon artifact at the version compose-material3 resolves, never the extended set', () => {
    const gradle = file('wearos', 'app/build.gradle')
    expect(gradle).toContain("implementation 'androidx.compose.material:material-icons-core:1.7.8'")
    expect(gradle).not.toContain('material-icons-extended')
  })
})
