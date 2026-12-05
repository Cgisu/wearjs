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
import type { ResolvedPlugin } from '../plugins/resolved'
import { disabledPlugins, type ShellCapabilities } from './capabilities'

/** The values the constants file of every shell holds. */
export interface ShellConstants {
  /** `BRIDGE_ERROR_CODES` of `@wearjs/core`, in order. */
  readonly errorCodes: readonly BridgeErrorCode[]
  /** `WEAR_VERSIONS` of `@wearjs/core`. */
  readonly versions: { readonly bridge: number; readonly schema: number; readonly devtools: number }
  /** `network.allow` of wear.config.json, normalised. Empty allows any HTTPS host. */
  readonly networkAllow: readonly string[]
  /**
   * The project's plugins that are off, each with the setting that enables it
   * as the DISABLED message quotes it, in the order of the project's plugins.
   */
  readonly disabledPlugins: readonly (readonly [plugin: string, setting: string])[]
  /**
   * Values of the enabled plugins, by plugin name: one section per plugin.
   * Until the plugin descriptors declare them, they are taken from the
   * configuration here (`SignIn.appleEnabled`: `watchos.signInWithApple`).
   */
  readonly plugins: Readonly<Record<string, Readonly<Record<string, boolean>>>>
}

/** The setting that turns a built-in plugin's capability on, as a message quotes it. */
export const capabilitySetting = (key: string): string => `"capabilities": { "${key}": true }`

/** What the constants depend on in a project's configuration. */
export interface ShellConstantsInput {
  /** `network.allow` of wear.config.json. */
  readonly allowedHosts?: readonly string[]
  /** `watchos.signInWithApple` of wear.config.json. */
  readonly signInWithApple?: boolean
}

export const shellConstants = (
  capabilities: ShellCapabilities,
  plugins: readonly Pick<ResolvedPlugin, 'descriptor'>[],
  input: ShellConstantsInput = {},
): ShellConstants => ({
  errorCodes: [...BRIDGE_ERROR_CODES],
  versions: { ...WEAR_VERSIONS },
  networkAllow: normalizeAllowList(input.allowedHosts ?? []),
  disabledPlugins: disabledPlugins(capabilities, plugins).map(
    ([plugin, key]) => [plugin, capabilitySetting(key)] as const,
  ),
  plugins: capabilities.signIn ? { SignIn: { appleEnabled: input.signInWithApple === true } } : {},
})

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
          .map(([name, value]) => `    static let ${name} = ${String(value)}`)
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
          .map(([name, value]) => `    const val ${name} = ${String(value)}`)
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
   * Plugins the project could enable and has not, each with the setting that
   * enables it, as the DISABLED message quotes it.
   */
  val DISABLED_PLUGINS: Map<String, String> = mapOf(${disabled})
${plugins === '' ? '' : `\n  // Values of the enabled plugins, one object per plugin.${plugins}\n`}}
`
}
