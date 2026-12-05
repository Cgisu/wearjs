import * as fs from 'fs'
import * as path from 'path'
import { BRIDGE_ERROR_CODES, WEAR_VERSIONS } from '@wearjs/core'
import type { WearConfig } from './config'
import { getPlatformDefinition, PLATFORM_NAMES, type GeneratedFile } from './platforms'
import { DEFAULT_CAPABILITIES, resolveCapabilities } from './platforms/capabilities'
import { readNativeFile } from './platforms/native-files'
import {
  capabilitySetting,
  kotlinString,
  pluginSetting,
  shellConstants,
  swiftCaseName,
  swiftString,
  wearGeneratedKt,
  wearGeneratedSwift,
} from './platforms/shell-constants'
import { workspacePlugins, workspacePluginsOf } from '../test/workspace-plugins'

const FIXTURE = path.join(__dirname, '..', '..', '..', '.github', 'fixtures', 'all-capabilities')
const fixtureConfig = (): WearConfig =>
  JSON.parse(fs.readFileSync(path.join(FIXTURE, 'wear.config.json'), 'utf8')) as WearConfig

const base: WearConfig = { appId: 'com.example.constants', appName: 'Constants', appDir: 'app' }

const generate = (platform: string, config: WearConfig): GeneratedFile[] =>
  getPlatformDefinition(platform).generate({
    plugins: workspacePlugins(),
    projectDir: FIXTURE,
    platformDir: path.join(FIXTURE, 'platforms', platform),
    config,
  })

const text = (files: GeneratedFile[], suffix: string): string => {
  const file = files.find(item => item.path.endsWith(suffix))
  if (!file) throw new Error(`missing ${suffix}`)
  return file.content.toString()
}

const CONFIGURATIONS: [string, WearConfig][] = [
  ['default', base],
  ['all capabilities', fixtureConfig()],
]

const CONSTANTS_FILE = { watchos: 'Sources/WearGenerated.swift', wearos: '/WearGenerated.kt' }

describe('the constants of a configuration', () => {
  it('carries the code list and the protocol versions of @wearjs/core', () => {
    const constants = shellConstants(DEFAULT_CAPABILITIES, workspacePlugins())
    expect(constants.errorCodes).toEqual([...BRIDGE_ERROR_CODES])
    expect(constants.versions).toEqual({ ...WEAR_VERSIONS })
  })

  it('normalises the allow list and names each plugin the project could still enable', () => {
    const constants = shellConstants(
      resolveCapabilities({ capabilities: { motion: true } }, workspacePlugins()),
      workspacePlugins(),
      {
        allowedHosts: [' API.Example.com ', 'api.example.com', '*.example.org'],
      },
    )
    expect(constants.networkAllow).toEqual(['api.example.com', '*.example.org'])
    expect(constants.disabledPlugins).toContainEqual(['Health', capabilitySetting('health')])
    expect(constants.disabledPlugins.map(([plugin]) => plugin)).not.toContain('Motion')
    expect(capabilitySetting('health')).toBe('"capabilities": { "health": true }')
    expect(constants.plugins).toEqual({})
  })

  it('has a section for sign-in only with the capability, from watchos.signInWithApple', () => {
    const on = resolveCapabilities({ capabilities: { signIn: true } }, workspacePlugins())
    const config = { ...base, watchos: { signInWithApple: true } }
    expect(shellConstants(on, workspacePlugins(), { config }).plugins).toEqual({
      SignIn: { appleEnabled: true },
    })
    expect(shellConstants(on, workspacePlugins()).plugins).toEqual({
      SignIn: { appleEnabled: false },
    })
  })

  it('writes the constants a descriptor declares, of each type, as Swift and Kotlin literals', () => {
    const [signIn] = workspacePluginsOf('@wearjs/plugin-sign-in')
    const plugin = {
      ...signIn,
      descriptor: {
        ...signIn.descriptor,
        config: [
          ...(signIn.descriptor.config ?? []),
          { path: 'watchos.greeting', type: 'string' as const, description: 'A text.' },
          { path: 'watchos.count', type: 'integer' as const, description: 'A number.' },
        ],
        constants: [
          ...(signIn.descriptor.constants ?? []),
          { name: 'greeting', type: 'string' as const, from: { config: 'watchos.greeting' } },
          {
            name: 'count',
            type: 'integer' as const,
            from: { config: 'watchos.count' },
            default: 3,
          },
        ],
      },
    }
    const on = resolveCapabilities({ capabilities: { signIn: true } }, [plugin])
    const config = { ...base, watchos: { greeting: 'Price: $5 "now"' } } as unknown as WearConfig
    const constants = shellConstants(on, [plugin], { config })
    expect(constants.plugins).toEqual({
      SignIn: { appleEnabled: false, greeting: 'Price: $5 "now"', count: 3 },
    })
    expect(wearGeneratedSwift(constants)).toContain(
      '    static let greeting = "Price: $5 \\"now\\""',
    )
    expect(wearGeneratedKt(constants)).toContain('    const val greeting = "Price: \\$5 \\"now\\""')
    expect(wearGeneratedKt(constants)).toContain('    const val count = 3')
    expect(() =>
      shellConstants(on, [plugin], {
        config: { ...base, watchos: { greeting: 'a\u0007b' } } as unknown as WearConfig,
      }),
    ).toThrow('watchos.greeting holds a control character or a lone surrogate')
  })

  it('names the setting of a plugin from another package that is off', () => {
    const [haptics] = workspacePluginsOf('@wearjs/plugin-haptics')
    const other = {
      ...haptics,
      package: 'wear-plugin-echo',
      firstParty: false,
      descriptor: {
        ...haptics.descriptor,
        name: 'Echo',
        capabilities: [{ key: 'wear-plugin-echo', description: 'Answers with its text.' }],
      },
    }
    const constants = shellConstants(DEFAULT_CAPABILITIES, [other])
    expect(constants.disabledPlugins).toEqual([
      ['Echo', '"plugins": { "wear-plugin-echo": { "enabled": true } }'],
    ])
    expect(pluginSetting('wear-plugin-echo')).toBe(
      '"plugins": { "wear-plugin-echo": { "enabled": true } }',
    )
  })
})

describe('the generated constants files', () => {
  for (const [name, config] of CONFIGURATIONS) {
    describe(name, () => {
      const swift = text(generate('watchos', config), CONSTANTS_FILE.watchos)
      const kotlin = text(generate('wearos', config), CONSTANTS_FILE.wearos)

      it('hold the three protocol numbers of WEAR_VERSIONS', () => {
        expect(swift).toContain(`static let bridgeVersion = ${WEAR_VERSIONS.bridge}\n`)
        expect(swift).toContain(`static let schemaVersion = ${WEAR_VERSIONS.schema}\n`)
        expect(swift).toContain(`static let devtoolsVersion = ${WEAR_VERSIONS.devtools}\n`)
        expect(kotlin).toContain(`const val BRIDGE_VERSION = ${WEAR_VERSIONS.bridge}\n`)
        expect(kotlin).toContain(`const val SCHEMA_VERSION = ${WEAR_VERSIONS.schema}\n`)
        expect(kotlin).toContain(`const val DEVTOOLS_VERSION = ${WEAR_VERSIONS.devtools}\n`)
      })

      it('declare one error code per BRIDGE_ERROR_CODES entry, in order, with its raw value', () => {
        const cases = Array.from(swift.matchAll(/^ {2}case (\w+) = "([A-Z_]+)"$/gm), m => [
          m[1],
          m[2],
        ])
        expect(cases).toEqual(BRIDGE_ERROR_CODES.map(code => [swiftCaseName(code), code]))
        expect(swift).toContain('enum WearErrorCode: String, CaseIterable {')
        expect(kotlin).toContain(`enum class WearErrorCode { ${BRIDGE_ERROR_CODES.join(', ')} }`)
      })

      it('are plain Foundation and plain JVM sources', () => {
        expect(swift.match(/^import \w+$/gm)).toEqual(['import Foundation'])
        expect(kotlin).not.toMatch(/^import /m)
        expect(kotlin).toMatch(/^(\/\/.*\n)?package wearjs\.shell\n/)
      })
    })
  }

  it('quote every value as a string literal of its language', () => {
    const hostile = [
      'a"b.example.com',
      'c\\d.example.com',
      'e$f.example.com',
      'g\u0001h.example.com',
    ]
    const constants = {
      ...shellConstants(DEFAULT_CAPABILITIES, workspacePlugins()),
      networkAllow: hostile,
    }
    const swift = wearGeneratedSwift(constants)
    const kotlin = wearGeneratedKt(constants)
    expect(swift).toContain(
      `static let networkAllow: [String] = [${hostile.map(swiftString).join(', ')}]`,
    )
    expect(swiftString('a"b\\c\u0001')).toBe('"a\\"b\\\\c\\u{1}"')
    expect(kotlin).toContain(
      `val NETWORK_ALLOW: List<String> = listOf(${hostile.map(kotlinString).join(', ')})`,
    )
    expect(kotlinString('e$f"\\')).toBe('"e\\$f\\"\\\\"')
    // Kotlin has no \f escape; a backslash before an f is not one.
    expect(kotlinString('a\fb')).toBe('"a\\u000cb"')
    expect(kotlinString('a\\fb')).toBe('"a\\\\fb"')
    expect(kotlinString('a\b\t\r\u0001')).toBe('"a\\b\\t\\r\\u0001"')
  })
})

describe('protocol numbers in generated sources', () => {
  // A protocol number written as a literal: the patterns of the design, with
  // the Kotlin spellings and the developer-tools number added.
  const LITERALS = [
    /(bridge|schema|protocol|devtools)Version\s*=\s*\d/i,
    /(BRIDGE|SCHEMA|DEVTOOLS|PROTOCOL)_VERSION\s*=\s*\d/,
    /SUPPORTED_VERSION\s*=\s*\d/,
    /supportedSchemaVersion\s*=\s*\d/,
    /"(protocolVersion|schemaVersion|bridgeVersion)"\s*[:,]\s*\d/,
    /__wearBridgeVersion/,
  ]
  const constantsFile = (file: string): boolean =>
    file === CONSTANTS_FILE.watchos || file.endsWith(CONSTANTS_FILE.wearos)

  for (const platform of PLATFORM_NAMES) {
    for (const [name, config] of CONFIGURATIONS) {
      it(`appear only in the constants file and bootstrap.js (${platform}, ${name})`, () => {
        const files = generate(platform, config).filter(
          file => /\.(swift|kt|js|c|h)$/.test(file.path) && !file.path.startsWith('Vendor/'),
        )
        expect(files.filter(file => constantsFile(file.path))).toHaveLength(1)
        const found: string[] = []
        for (const file of files) {
          if (constantsFile(file.path)) continue
          const content = file.content.toString()
          for (const pattern of LITERALS) {
            const match = pattern.exec(content)
            if (match) found.push(`${file.path}: ${match[0]}`)
          }
        }
        expect(found).toEqual([])
        // bootstrap.js has the bridge number from WEAR_VERSIONS, through its token.
        const bootstrap = text(files, 'bootstrap.js')
        expect(bootstrap.match(/^ {4}version: (\d+),$/m)?.[1]).toBe(String(WEAR_VERSIONS.bridge))
        expect(readNativeFile('shared/bootstrap.js')).toContain(
          'version: __WEAR_TOKEN_BRIDGE_VERSION__,',
        )
      })
    }
  }

  it('the renderers read the schema version from the constants', () => {
    const swift = generate('watchos', base)
    const kotlin = generate('wearos', base)
    // The decoders compare with the constant, and the reload-failure payloads
    // the shells build themselves carry it.
    const swiftDecoder = text(swift, 'Sources/RenderTree.swift')
    expect(swiftDecoder).toContain('version == WearGenerated.schemaVersion')
    expect(swiftDecoder).toContain('probe.version != WearGenerated.schemaVersion')
    expect(text(swift, 'Sources/RenderModel.swift')).toContain(
      '{"version":\\#(WearGenerated.schemaVersion),',
    )
    const kotlinModel = text(kotlin, '/RenderModel.kt')
    expect(kotlinModel).toContain('version == WearGenerated.SCHEMA_VERSION')
    expect(kotlinModel).toContain('version != WearGenerated.SCHEMA_VERSION')
    expect(text(kotlin, '/debug/java/wearjs/shell/WearDevChannel.kt')).toContain(
      '{"version":${WearGenerated.SCHEMA_VERSION},',
    )
  })
})
