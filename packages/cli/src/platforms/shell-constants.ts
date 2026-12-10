/**
 * The generated constants file of a shell: the bridge error codes and the
 * protocol versions of `@wearjs/core`, and the values of the project's
 * configuration that the runtime reads. No other generated source holds a
 * protocol number or a configuration value of the runtime, so every other
 * runtime source is a static file.
 *
 * `shellConstants` computes the values once for a project; each platform
 * renders them in its own language (`wearGeneratedSwift`, `wearGeneratedKt`).
 */
import { BRIDGE_ERROR_CODES, WEAR_VERSIONS, type BridgeErrorCode } from '@wearjs/core'
import { normalizeAllowList } from '../network-policy'
import { ConfigError, type WearConfig } from '../config'
import { ownCapability, pluginConfigValue } from '../plugins/contributions'
import type { ConstantSpec } from '../plugins/descriptor'
import type { ResolvedPlugin } from '../plugins/resolved'
import type { ShellCapabilities } from './capabilities'

/** The values the constants file of every shell holds. */
export interface ShellConstants {
  /** `BRIDGE_ERROR_CODES` of `@wearjs/core`, in order. */
  readonly errorCodes: readonly BridgeErrorCode[]
  /** `WEAR_VERSIONS` of `@wearjs/core`. */
  readonly versions: { readonly bridge: number; readonly schema: number; readonly devtools: number }
  /** `network.allow` of wear.config.json, normalised. Empty allows any HTTPS host. */
  readonly networkAllow: readonly string[]
  /** Whether this platform's shell shows the app on the dimmed always-on screen (`display.alwaysOn`). */
  readonly alwaysOn: boolean
  /**
   * The project's plugins that are off, each with the setting that enables it
   * as the DISABLED message quotes it, in the order of the project's plugins.
   */
  readonly disabledPlugins: readonly (readonly [plugin: string, setting: string])[]
  /**
   * Values of the enabled plugins, by plugin name: one section per plugin
   * whose descriptor declares `constants` (`SignIn.appleEnabled`:
   * `watchos.signInWithApple`), in the order of the project's plugins.
   */
  readonly plugins: Readonly<Record<string, Readonly<Record<string, ConstantValue>>>>
}

/** A value of the constants file. */
export type ConstantValue = boolean | number | string

/** The setting that turns a built-in plugin's capability on, as a message quotes it. */
export const capabilitySetting = (key: string): string => `"capabilities": { "${key}": true }`

/** The setting that turns a plugin from another package on, as a message quotes it. */
export const pluginSetting = (pkg: string): string =>
  `"plugins": { ${JSON.stringify(pkg)}: { "enabled": true } }`

/** What the constants depend on in a project's configuration. */
export interface ShellConstantsInput {
  /** `network.allow` of wear.config.json. */
  readonly allowedHosts?: readonly string[]
  /** Whether the platform's shell shows the app on the dimmed screen; off when absent. */
  readonly alwaysOn?: boolean
  /** The configuration the enabled plugins' constants are read from. */
  readonly config?: WearConfig
}

/** A text without a character below U+0020 and without a lone surrogate. */
const carriable = (text: string): boolean => {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code < 0x20 || (code >= 0xdc00 && code <= 0xdfff)) return false
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1)
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false
      i += 1
    }
  }
  return true
}

/**
 * The value of one constant of a plugin: its configuration key, its default
 * when the key is absent. A string that holds a control character or a lone
 * surrogate stops the sync: no escape of it is the same in JSON, Swift and
 * Kotlin.
 */
const constantValue = (
  config: WearConfig | undefined,
  plugin: Pick<ResolvedPlugin, 'package' | 'firstParty' | 'descriptor'>,
  constant: ConstantSpec,
): ConstantValue => {
  const value =
    (config === undefined ? undefined : pluginConfigValue(config, plugin, constant.from.config)) ??
    constant.default
  const fits =
    constant.type === 'boolean'
      ? typeof value === 'boolean'
      : constant.type === 'integer'
        ? Number.isInteger(value)
        : typeof value === 'string'
  if (!fits) {
    throw new ConfigError(
      `${constant.from.config} must be ${constant.type === 'integer' ? 'an integer' : `a ${constant.type}`}: ${plugin.descriptor.name}.${constant.name} is read from it`,
    )
  }
  if (typeof value === 'string' && !carriable(value)) {
    throw new ConfigError(
      `${constant.from.config} holds a control character or a lone surrogate, which the shells cannot carry`,
    )
  }
  return value as ConstantValue
}

export const shellConstants = (
  capabilities: ShellCapabilities,
  plugins: readonly Pick<ResolvedPlugin, 'descriptor' | 'package' | 'firstParty'>[],
  input: ShellConstantsInput = {},
): ShellConstants => ({
  errorCodes: [...BRIDGE_ERROR_CODES],
  versions: { ...WEAR_VERSIONS },
  networkAllow: normalizeAllowList(input.allowedHosts ?? []),
  alwaysOn: input.alwaysOn ?? false,
  disabledPlugins: plugins
    .filter(plugin => !capabilities[ownCapability(plugin)])
    // One entry per bridge name, and none for a name a plugin that is on
    // registers: a Swift dictionary literal with a key twice traps.
    .filter(
      (plugin, index, off) =>
        !plugins.some(
          other =>
            capabilities[ownCapability(other)] && other.descriptor.name === plugin.descriptor.name,
        ) && off.findIndex(first => first.descriptor.name === plugin.descriptor.name) === index,
    )
    .map(
      plugin =>
        [
          plugin.descriptor.name,
          plugin.firstParty
            ? capabilitySetting(ownCapability(plugin))
            : pluginSetting(plugin.package),
        ] as const,
    ),
  plugins: Object.fromEntries(
    plugins
      .filter(plugin => capabilities[ownCapability(plugin)])
      .filter(plugin => (plugin.descriptor.constants ?? []).length > 0)
      .map(plugin => [
        plugin.descriptor.name,
        Object.fromEntries(
          (plugin.descriptor.constants ?? []).map(constant => [
            constant.name,
            constantValue(input.config, plugin, constant),
          ]),
        ),
      ]),
  ),
})

/** A constant as a Swift literal: a string as JSON writes it, which is a Swift literal too. */
const swiftConstant = (value: ConstantValue): string =>
  typeof value === 'string' ? JSON.stringify(value) : String(value)

/** A constant as a Kotlin literal: JSON's string, with `$` escaped so it opens no template. */
const kotlinConstant = (value: ConstantValue): string =>
  typeof value === 'string' ? JSON.stringify(value).replace(/\$/g, '\\$') : String(value)

/** The Swift case name of a code: `PERMISSION_DENIED` is `permissionDenied`. */
export const swiftCaseName = (code: string): string =>
  code.toLowerCase().replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase())

/** A Swift string literal of `text`. */
export const swiftString = (text: string): string =>
  `"${Array.from(text)
    .map(char => {
      const code = char.codePointAt(0) ?? 0
      if (char === '\\') return '\\\\'
      if (char === '"') return '\\"'
      if (code < 0x20 || code === 0x7f) return `\\u{${code.toString(16)}}`
      return char
    })
    .join('')}"`

/** `Sources/WearGenerated.swift`: Foundation only, also a source of the unit-test target. */
export const wearGeneratedSwift = (constants: ShellConstants): string => {
  const allow =
    constants.networkAllow.length === 0
      ? '[]'
      : `[${constants.networkAllow.map(swiftString).join(', ')}]`
  const disabled =
    constants.disabledPlugins.length === 0
      ? '[:]'
      : `[\n${constants.disabledPlugins
          .map(([plugin, setting]) => `    ${swiftString(plugin)}: ${swiftString(setting)},`)
          .join('\n')}\n  ]`
  const plugins = Object.entries(constants.plugins)
    .map(
      ([plugin, values]) =>
        `\n  enum ${plugin} {\n${Object.entries(values)
          .map(([name, value]) => `    static let ${name} = ${swiftConstant(value)}`)
          .join('\n')}\n  }`,
    )
    .join('')
  return `import Foundation

/// The codes a rejected bridge call carries (@wearjs/core BRIDGE_ERROR_CODES):
/// \`error.code\` in the script.
enum WearErrorCode: String, CaseIterable {
${constants.errorCodes.map(code => `  case ${swiftCaseName(code)} = "${code}"`).join('\n')}
}

/// Constants of this project and of the wear.js release that generated it.
enum WearGenerated {
  /// Protocol versions (@wearjs/core WEAR_VERSIONS). The script and the shell
  /// work together only when their numbers are equal.
  static let bridgeVersion = ${constants.versions.bridge}
  static let schemaVersion = ${constants.versions.schema}
  static let devtoolsVersion = ${constants.versions.devtools}
  /// wear.config.json network.allow, normalised. Empty allows any HTTPS host;
  /// "*.example.com" matches subdomains of example.com.
  static let networkAllow: [String] = ${allow}
  /// Whether the app is shown on the dimmed always-on screen (wear.config.json
  /// display.alwaysOn). Off: Info.plist turns Always On off for the app.
  static let alwaysOn = ${constants.alwaysOn}
  /// Plugins the project could enable and has not, each with the setting that
  /// enables it, as the DISABLED message quotes it.
  static let disabledPlugins: [String: String] = ${disabled}
${plugins === '' ? '' : `\n  /// Values of the enabled plugins, one enum per plugin.${plugins}\n`}}
`
}

/**
 * A Kotlin string literal of `text`: JSON quoting, with `$` escaped so it
 * starts no template, and a form feed written as `\u000c`, because Kotlin has
 * no `\f` escape.
 */
export const kotlinString = (text: string): string =>
  JSON.stringify(text)
    .replace(/\\(.)/g, (pair, escaped: string) => (escaped === 'f' ? '\\u000c' : pair))
    .replace(/\$/g, '\\$')

/** `app/src/main/java/wearjs/shell/WearGenerated.kt`: plain JVM, also compiled by the JVM tests. */
export const wearGeneratedKt = (constants: ShellConstants): string => {
  const allow = constants.networkAllow.map(kotlinString).join(', ')
  const disabled =
    constants.disabledPlugins.length === 0
      ? ''
      : `\n${constants.disabledPlugins
          .map(([plugin, setting]) => `    ${kotlinString(plugin)} to ${kotlinString(setting)},`)
          .join('\n')}\n  `
  const plugins = Object.entries(constants.plugins)
    .map(
      ([plugin, values]) =>
        `\n  object ${plugin} {\n${Object.entries(values)
          .map(([name, value]) => `    const val ${name} = ${kotlinConstant(value)}`)
          .join('\n')}\n  }`,
    )
    .join('')
  return `package wearjs.shell

/**
 * The codes a rejected bridge call carries (@wearjs/core BRIDGE_ERROR_CODES):
 * \`error.code\` in the script.
 */
enum class WearErrorCode { ${constants.errorCodes.join(', ')} }

/** Constants of this project and of the wear.js release that generated it. */
object WearGenerated {
  /**
   * Protocol versions (@wearjs/core WEAR_VERSIONS). The script and the shell
   * work together only when their numbers are equal.
   */
  const val BRIDGE_VERSION = ${constants.versions.bridge}
  const val SCHEMA_VERSION = ${constants.versions.schema}
  const val DEVTOOLS_VERSION = ${constants.versions.devtools}

  /**
   * wear.config.json network.allow, normalised. Empty allows any HTTPS host;
   * "*.example.com" matches subdomains of example.com.
   */
  val NETWORK_ALLOW: List<String> = listOf(${allow})

  /**
   * Whether the app is shown on the dimmed always-on screen (wear.config.json
   * display.alwaysOn). MainActivity observes ambient mode when it is, and on a
   * Wear OS 6 watch for an app that targets API 36 or higher
   * (wearObservesAmbient in WearPolicy.kt).
   */
  const val ALWAYS_ON = ${constants.alwaysOn}

  /**
   * Plugins the project could enable and has not, each with the setting that
   * enables it, as the DISABLED message quotes it.
   */
  val DISABLED_PLUGINS: Map<String, String> = mapOf(${disabled})
${plugins === '' ? '' : `\n  // Values of the enabled plugins, one object per plugin.${plugins}\n`}}
`
}
