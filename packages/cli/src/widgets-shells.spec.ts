import * as path from 'path'
import { getPlatformDefinition } from './platforms'
import type { WearConfig } from './config'
import { workspacePlugins } from '../test/workspace-plugins'

// Its app folder declares four widgets (app/widgets.ts).
const FIXTURE = path.join(__dirname, '..', '..', '..', '.github', 'fixtures', 'all-capabilities')

const generate = (platform: 'watchos' | 'wearos', config: Partial<WearConfig> = {}) => {
  const files = getPlatformDefinition(platform).generate({
    plugins: workspacePlugins(),
    projectDir: FIXTURE,
    platformDir: path.join(FIXTURE, 'platforms', platform),
    config: {
      appId: 'com.example.Water',
      appName: 'Water "Log"',
      appDir: 'app',
      capabilities: { widgets: true },
      ...config,
    },
  })
  return (suffix: string): string => {
    const file = files.find(item => item.path === suffix || item.path.endsWith(`/${suffix}`))
    if (!file) throw new Error(`missing ${suffix}`)
    return file.content.toString()
  }
}

const count = (text: string, part: string): number => text.split(part).length - 1

describe('the widgets of a generated watchOS project', () => {
  const file = generate('watchos', {
    version: '1.2.0',
    build: 7,
    watchos: { teamId: 'ABCDE12345' },
  })
  const yml = file('project.yml')
  const target = yml.slice(yml.indexOf('  WaterLogWidgets:\n'), yml.indexOf('  WaterLogUITests:\n'))

  it('embeds an extension target in the watch app', () => {
    expect(yml).toContain(
      '    dependencies:\n      - target: WaterLogWidgets\n    preBuildScripts:',
    )
    expect(target).toContain('    type: app-extension\n    platform: watchOS\n')
    expect(target).toContain('PRODUCT_BUNDLE_IDENTIFIER: com.example.water.watchkitapp.widgets\n')
    expect(target).toContain('NSExtensionPointIdentifier: com.apple.widgetkit-extension\n')
  })

  it('gives the extension the version, the build and the team of the app', () => {
    expect(target).toContain('MARKETING_VERSION: "1.2.0"\n')
    expect(target).toContain('CURRENT_PROJECT_VERSION: "7"\n')
    expect(target).toContain('DEVELOPMENT_TEAM: ABCDE12345\n')
    expect(target).toContain('CFBundleShortVersionString: $(MARKETING_VERSION)\n')
    expect(target).toContain('CFBundleVersion: $(CURRENT_PROJECT_VERSION)\n')
  })

  it('puts the app and the extension in one app group, the one the code names', () => {
    expect(count(yml, 'com.apple.security.application-groups: [group.com.example.water]\n')).toBe(2)
    expect(target).toContain('com.apple.security.application-groups: [group.com.example.water]\n')
    expect(file('WearWidgetsTable.swift')).toContain(
      'static let group = "group.com.example.water"\n',
    )
  })

  it('compiles the store and the table into both, and the store into the unit tests', () => {
    expect(target).toContain(
      '    sources:\n      - Widgets\n      - Sources/WearWidgetsStore.swift\n      - Sources/WearWidgetsTable.swift\n',
    )
    const tests = yml.slice(yml.indexOf('  WaterLogUnitTests:\n'))
    expect(tests).toContain('      - Sources/WearWidgetsStore.swift\n')
  })

  it('makes a widget of each declaration, in its order', () => {
    const bundle = file('WearWidgetBundle.swift')
    expect(bundle).toContain(
      '    WearWidgetWater()\n    WearWidgetSteps()\n    WearWidgetTea()\n    WearWidgetPace()\n',
    )
    expect(count(bundle, ': Widget {')).toBe(4)
    expect(bundle).toContain('wearWidgetConfiguration(WearWidgetsTable.entries[3])')
  })

  it('writes the texts as Swift literals', () => {
    const table = file('WearWidgetsTable.swift')
    expect(table).toContain('name: "Tom & \\"Jerry\'s\\" <$teps>"')
    expect(table).toContain('symbol: "drop.fill",\n      tint: 0x4DDC8C, sensitive: false,')
    expect(table).toContain('symbol: nil,\n      tint: 0xFFB340, sensitive: true,')
    expect(table).toContain('params: "{\\"offset\\":-1,\\"note\\":\\"\\\\\\"$a\\\\\\"\\\\\\\\\\"}"')
    expect(table).toContain('WearWidgetContent(label: "Green", endsAt: 0, done: "Ready")')
  })

  it('has no trace of them with the capability off', () => {
    const off = generate('watchos', { capabilities: {} })
    expect(off('project.yml')).not.toMatch(/Widget|application-groups/)
    expect(() => off('WearWidgetsTable.swift')).toThrow('missing')
  })
})

describe('the widgets of a generated Wear OS project', () => {
  const file = generate('wearos')
  const manifest = file('AndroidManifest.xml')
  const service = (name: string): string => {
    const start = manifest.indexOf(`android:name="wearjs.shell.widgets.${name}"`)
    return start < 0 ? '' : manifest.slice(start, manifest.indexOf('</service>', start))
  }

  it('declares a complication for each widget and a tile for each that asks for one', () => {
    expect(
      ['Water', 'Steps', 'Tea', 'Pace'].map(id => service(`${id}Complication`) !== ''),
    ).toEqual([true, true, true, true])
    expect(['Water', 'Steps', 'Tea', 'Pace'].map(id => service(`${id}Tile`) !== '')).toEqual([
      true,
      true,
      true,
      false,
    ])
    const services = file('WearWidgetServices.kt')
    expect(services).toContain('package wearjs.shell.widgets\n')
    expect(services).toContain('class WaterTile : WearWidgetTile("water")\n')
    expect(services).toContain('class PaceComplication : WearWidgetComplication("pace")\n')
    expect(services).not.toContain('PaceTile')
  })

  it('lets only the system bind them', () => {
    for (const name of ['WaterComplication', 'PaceComplication']) {
      expect(service(name)).toContain(
        'android:permission="com.google.android.wearable.permission.BIND_COMPLICATION_PROVIDER"',
      )
    }
    expect(service('WaterTile')).toContain(
      'android:permission="com.google.android.wearable.permission.BIND_TILE_PROVIDER"',
    )
  })

  it('names the types of each template and a picture for each tile', () => {
    expect(service('WaterComplication')).toContain(
      'android:value="RANGED_VALUE,SHORT_TEXT,LONG_TEXT"',
    )
    expect(service('TeaComplication')).toContain('android:value="SHORT_TEXT,LONG_TEXT"')
    expect(service('WaterTile')).toContain('android:resource="@drawable/wear_widget_water_preview"')
    expect(file('drawable/wear_widget_water_preview.xml')).toContain('android:viewportWidth="400"')
    expect(() => file('drawable/wear_widget_pace_preview.xml')).toThrow('missing')
  })

  it('takes the icon of the widget, or the app icon', () => {
    expect(service('WaterTile')).toContain('android:icon="@drawable/wear_widget_drop"')
    expect(service('StepsTile')).toContain('android:icon="@mipmap/ic_launcher"')
    expect(file('drawable/wear_widget_drop.xml')).toContain('android:pathData="M')
  })

  it('writes the texts as Kotlin literals and as string resources', () => {
    const table = file('WearWidgetsTable.kt')
    expect(table).toContain('name = "Tom & \\"Jerry\'s\\" <\\$teps>"')
    expect(table).toContain(
      'placeholder = WearWidgetContent(text = "0 of 8", label = "Water", progress = 0.0)',
    )
    expect(table).toContain(
      'placeholder = WearWidgetContent(endsAt = 0L, label = "Green", done = "Ready")',
    )
    expect(file('values/wear_widgets.xml')).toContain(
      '<string name="wear_widget_steps_name">"Tom &amp; \\"Jerry\\\'s\\" &lt;$teps&gt;"</string>',
    )
  })

  it('has no trace of them with the capability off', () => {
    const off = generate('wearos', { capabilities: {} })
    expect(off('AndroidManifest.xml')).not.toMatch(/widget/i)
    expect(off('app/build.gradle')).not.toMatch(/tiles|complications/)
    expect(() => off('WearWidgetsTable.kt')).toThrow('missing')
  })
})
