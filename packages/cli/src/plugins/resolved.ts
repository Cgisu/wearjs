import * as fs from 'fs'
import * as path from 'path'
import { applyDirectives, applyTokens, TOKEN_PATTERN } from '../platforms/native-files'
import type { WearPluginDescriptor } from './descriptor'

/**
 * A plugin of a project as the CLI found it: the package, the folder its
 * files are read from, and its descriptor. The generators take the plugins
 * from the platform context and read every plugin file through this module,
 * so `generate` stays a function of the context alone.
 */
export interface ResolvedPlugin {
  /** The npm package name. */
  readonly package: string
  /** The version the package declares. */
  readonly version: string
  /** The folder the descriptor's `from` paths are read from. */
  readonly dir: string
  /**
   * A plugin of the CLI's built-in table at the CLI's version. Only such a
   * plugin's files may carry the CLI's line directives and tokens.
   */
  readonly firstParty: boolean
  readonly descriptor: WearPluginDescriptor
}

/**
 * The file a descriptor names (`native/watchos/WearHealth.swift`). The
 * built-in plugins' files are in the CLI's `native/plugins/<folder>/`, which
 * holds what a package's `native/` folder holds.
 */
export const pluginFilePath = (plugin: ResolvedPlugin, from: string): string => {
  if (!from.startsWith('native/')) {
    throw new Error(`${plugin.package}: "${from}" is not under the plugin's native/ folder`)
  }
  return path.join(plugin.dir, ...from.slice('native/'.length).split('/'))
}

const cache = new Map<string, string>()

/** A plugin file as stored, with the line ends a template literal had. */
export const readPluginFile = (plugin: ResolvedPlugin, from: string): string => {
  const file = pluginFilePath(plugin, from)
  let text = cache.get(file)
  if (text === undefined) {
    text = fs.readFileSync(file, 'utf8').replace(/\r\n?/g, '\n')
    cache.set(file, text)
  }
  return text
}

/**
 * Values of the tokens a built-in plugin's sources may hold: text of another
 * file of the same plugin. The phone link's watch source embeds the codec it
 * shares with the iPhone side.
 */
const PLUGIN_TOKENS: Readonly<Record<string, string>> = {
  PHONE_LINK_CODEC: 'native/watchos/WearPhoneLinkCodec.swift',
}

/**
 * A plugin source or test as it goes into a project: the line directives
 * applied with the plugin's own capabilities (`flags`), and the tokens
 * replaced.
 */
export const renderPluginFile = (
  plugin: ResolvedPlugin,
  from: string,
  flags: Readonly<Record<string, boolean>>,
): string => {
  const text = readPluginFile(plugin, from)
  const tokens = Object.fromEntries(
    [...text.matchAll(TOKEN_PATTERN)]
      .map(match => match[1])
      .filter(name => PLUGIN_TOKENS[name] !== undefined)
      .map(name => [name, readPluginFile(plugin, PLUGIN_TOKENS[name])]),
  )
  return applyTokens(from, applyDirectives(from, text, flags), tokens)
}
