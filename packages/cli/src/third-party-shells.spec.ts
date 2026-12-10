import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import type { WearConfig } from './config'
import { getPlatformDefinition, type GeneratedFile } from './platforms'
import { GENERATED_MARKER_TEXT } from './platforms/marker'
import { SHELL_ARTIFACTS } from './plugins/builtin/shell'
import { readPluginPackage } from './plugins/discover'
import type { ResolvedPlugin } from './plugins/resolved'
import { workspacePlugins } from '../test/workspace-plugins'

/**
 * A plugin package outside the built-in table in the generated shells: the
 * fixture of the CI lanes (`.github/fixtures/third-party-plugin`), one
 * handler per shell, one permission and one library.
 */

const FIXTURE = path.join(__dirname, '..', '..', '..', '.github', 'fixtures', 'third-party-plugin')
const echo = readPluginPackage(FIXTURE, { firstParty: false }) as ResolvedPlugin
const base: WearConfig = { appId: 'com.example.echo', appName: 'Echo', appDir: 'app' }
const on: WearConfig = { ...base, plugins: { 'wear-plugin-echo': { enabled: true } } }

const generate = (
  platform: 'watchos' | 'wearos',
  config: WearConfig,
  plugins: readonly ResolvedPlugin[] = [...workspacePlugins(), echo],
): GeneratedFile[] =>
  getPlatformDefinition(platform).generate({
    projectDir: '/p',
    platformDir: `/p/platforms/${platform}`,
    config,
    plugins,
  })

const text = (files: GeneratedFile[], file: string): string => {
  const found = files.find(candidate => candidate.path === file)
  if (found === undefined) throw new Error(`missing ${file}`)
  return found.content.toString()
}

const paths = (files: GeneratedFile[]): string[] => files.map(file => file.path)

describe('a plugin package outside the built-in table', () => {
  it('is read as third-party, with its one capability under its package name', () => {
    expect(echo.firstParty).toBe(false)
    expect(echo.descriptor.capabilities.map(capability => capability.key)).toEqual([
      'wear-plugin-echo',
    ])
  })

  it('adds its Swift handler, registered after the built-in ones, when its entry is enabled', () => {
    const files = generate('watchos', on)
    expect(paths(files)).toContain('Sources/EchoPlugin.swift')
    // Copied as it is, under the line that marks a generated file.
    expect(text(files, 'Sources/EchoPlugin.swift')).toBe(
      `// ${GENERATED_MARKER_TEXT}\n${fs.readFileSync(path.join(FIXTURE, 'native/watchos/EchoPlugin.swift'), 'utf8')}`,
    )
    const registry = text(files, 'Sources/WearPlugins.swift')
    expect(registry).toContain('  EchoPlugin.register(runtime)\n')
    expect(registry.indexOf('EchoPlugin.register')).toBeGreaterThan(
      registry.indexOf('WearStoragePlugin.register'),
    )
    expect(text(files, 'Sources/WearGenerated.swift')).not.toContain('"Echo"')
  })

  it('adds its Kotlin handler in its own package, its permission and its library on Wear OS', () => {
    // At target API 35 the shell itself declares no WAKE_LOCK, so the line is the plugin's.
    const files = generate('wearos', { ...on, wearos: { targetSdkVersion: 35 } })
    expect(paths(files)).toContain('app/src/main/java/com/example/wearecho/EchoPlugin.kt')
    expect(text(files, 'app/src/main/java/wearjs/shell/WearPlugins.kt')).toContain(
      '  com.example.wearecho.EchoPlugin.register(runtime)\n',
    )
    expect(text(files, 'app/src/main/AndroidManifest.xml')).toContain(
      '<uses-permission android:name="android.permission.WAKE_LOCK" />',
    )
    expect(text(files, 'app/build.gradle')).toContain(
      "  implementation 'androidx.collection:collection:1.4.4'\n",
    )
  })

  it('adds nothing but an entry of the disabled-plugin map while its entry is off or absent', () => {
    for (const config of [base, { ...base, plugins: { 'wear-plugin-echo': { enabled: false } } }]) {
      for (const platform of ['watchos', 'wearos'] as const) {
        const withIt = generate(platform, config)
        const without = generate(platform, base, workspacePlugins())
        const constants =
          platform === 'watchos'
            ? 'Sources/WearGenerated.swift'
            : 'app/src/main/java/wearjs/shell/WearGenerated.kt'
        expect(text(withIt, constants)).toContain(
          JSON.stringify('"plugins": { "wear-plugin-echo": { "enabled": true } }').replace(
            /\$/g,
            '\\$',
          ),
        )
        const differ = withIt
          .filter(file => {
            const other = without.find(candidate => candidate.path === file.path)
            return other === undefined || other.content.toString() !== file.content.toString()
          })
          .map(file => file.path)
        expect(differ.filter(file => !/WearGenerated|WearShellFingerprint/.test(file))).toEqual([])
        expect(paths(withIt)).toEqual(paths(without))
      }
    }
  })

  it('checks its settings against its descriptor and needs its package when enabled', () => {
    expect(() =>
      generate('wearos', {
        ...base,
        plugins: { 'wear-plugin-echo': { enabled: true, greeting: 'Hi' } },
      }),
    ).toThrow('plugins["wear-plugin-echo"].greeting is not a setting of wear-plugin-echo')
    expect(() => generate('watchos', on, workspacePlugins())).toThrow(
      'plugins["wear-plugin-echo"] is enabled, but no plugin package of that name is in the project\'s dependencies',
    )
  })

  it('reads its settings, its repositories and its conditions from its own entry', () => {
    const configured: ResolvedPlugin = {
      ...echo,
      descriptor: {
        ...echo.descriptor,
        config: [
          { path: 'usageDescription', type: 'string', description: 'Why the app reads tags.' },
          {
            path: 'mode',
            type: 'string',
            enum: ['fast', 'slow'],
            description: 'How it reads them.',
            requiredWhen: { capability: 'wear-plugin-echo' },
          },
        ],
        watchos: {
          ...echo.descriptor.watchos,
          infoPlist: [{ key: 'NFCReaderUsageDescription', value: { config: 'usageDescription' } }],
        },
        wearos: {
          ...echo.descriptor.wearos,
          repositories: [{ url: 'https://maven.example.com/releases' }],
          permissions: [
            { name: 'android.permission.WAKE_LOCK' },
            { name: 'android.permission.NFC', when: { config: 'mode', equals: 'fast' } },
          ],
        },
      },
    }
    const plugins = [...workspacePlugins(), configured]
    const config: WearConfig = {
      ...base,
      plugins: {
        'wear-plugin-echo': { enabled: true, usageDescription: 'Reads tags.', mode: 'fast' },
      },
    }
    expect(text(generate('watchos', config, plugins), 'project.yml')).toContain(
      '        NFCReaderUsageDescription: "Reads tags."\n',
    )
    const wear = generate('wearos', config, plugins)
    expect(text(wear, 'settings.gradle')).toContain(
      "    mavenCentral()\n    maven { url 'https://maven.example.com/releases' }\n  }\n",
    )
    expect(text(wear, 'app/src/main/AndroidManifest.xml')).toContain('android.permission.NFC"')
    const slow = { ...config, plugins: { 'wear-plugin-echo': { enabled: true, mode: 'slow' } } }
    expect(
      text(generate('wearos', slow, plugins), 'app/src/main/AndroidManifest.xml'),
    ).not.toContain('android.permission.NFC"')
    expect(() =>
      generate(
        'wearos',
        { ...config, plugins: { 'wear-plugin-echo': { enabled: true } } },
        plugins,
      ),
    ).toThrow('plugins["wear-plugin-echo"].mode is required')
    expect(() =>
      generate(
        'wearos',
        { ...config, plugins: { 'wear-plugin-echo': { enabled: true, mode: 'other' } } },
        plugins,
      ),
    ).toThrow('plugins["wear-plugin-echo"].mode must be one of fast, slow')
  })

  it('stops when two parts of a project would write one file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-third-'))
    fs.cpSync(FIXTURE, dir, { recursive: true })
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ ...manifest, name: 'wear-plugin-echo-two' }),
    )
    const descriptor = JSON.parse(fs.readFileSync(path.join(dir, 'wear-plugin.json'), 'utf8'))
    descriptor.capabilities[0].key = 'wear-plugin-echo-two'
    descriptor.name = 'EchoTwo'
    fs.writeFileSync(path.join(dir, 'wear-plugin.json'), JSON.stringify(descriptor))
    const two = readPluginPackage(dir, { firstParty: false }) as ResolvedPlugin
    const config: WearConfig = {
      ...base,
      plugins: { 'wear-plugin-echo': { enabled: true }, 'wear-plugin-echo-two': { enabled: true } },
    }
    expect(() => generate('watchos', config, [...workspacePlugins(), echo, two])).toThrow(
      'Two parts of the watchos project write Sources/EchoPlugin.swift',
    )
  })

  it('stops when its watchOS sources need a later target than the project', () => {
    const later: ResolvedPlugin = {
      ...echo,
      descriptor: {
        ...echo.descriptor,
        watchos: { ...echo.descriptor.watchos, minimumDeploymentTarget: '10.2' },
      },
    }
    const plugins = [...workspacePlugins(), later]
    expect(() => generate('watchos', on, plugins)).toThrow(
      'wear-plugin-echo needs watchos.deploymentTarget 10.2 or later, and it is 9.0',
    )
    expect(() =>
      generate('watchos', { ...on, watchos: { deploymentTarget: '10.2' } }, plugins),
    ).not.toThrow()
  })

  it('keeps a bridge name once in the disabled-plugin map, and out of it when a plugin that is on has it', () => {
    const twin = (name: string): ResolvedPlugin => ({
      ...echo,
      package: name,
      descriptor: {
        ...echo.descriptor,
        capabilities: [{ key: name, description: 'Answers with its text.' }],
      },
    })
    const plugins = [...workspacePlugins(), twin('wear-plugin-echo-a'), twin('wear-plugin-echo-b')]
    const swift = text(generate('watchos', base, plugins), 'Sources/WearGenerated.swift')
    expect(swift.match(/"Echo":/g)).toHaveLength(1)
    const config: WearConfig = { ...base, plugins: { 'wear-plugin-echo-b': { enabled: true } } }
    const kotlin = text(
      generate('wearos', config, plugins),
      'app/src/main/java/wearjs/shell/WearGenerated.kt',
    )
    expect(kotlin).not.toContain('"Echo" to')
  })
})

describe("the shell's own libraries", () => {
  it('are exactly the ones its Gradle script declares, which a plugin package cannot declare again', () => {
    const declaredBy = (config: WearConfig): string[] => {
      const gradle = text(generate('wearos', config, []), 'app/build.gradle')
      const declared = [
        ...gradle.matchAll(
          /^\s*(?:implementation|testImplementation|androidTestImplementation|debugImplementation) (?:platform\()?'([^':]+:[^':]+)/gm,
        ),
      ].map(match => match[1])
      return [...new Set(declared)].sort()
    }
    // A Rhino project declares every one of them; a QuickJS project, the default, has no Rhino.
    expect(declaredBy({ ...base, wearos: { engine: 'rhino' } })).toEqual(
      [...SHELL_ARTIFACTS].sort(),
    )
    expect(declaredBy(base)).toEqual(
      SHELL_ARTIFACTS.filter(name => name !== 'org.mozilla:rhino').sort(),
    )
  })
})
