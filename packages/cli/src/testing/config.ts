import { loadConfig } from '../config'
import { resolveCapabilities } from '../platforms/capabilities'
import { capabilitySetting, pluginSetting } from '../platforms/shell-constants'
import { ownCapability } from '../plugins/contributions'
import { discoverPlugins } from '../plugins/discover'

/** A plugin of the project, as the scripted shell of a run knows it. */
export interface TestPlugin {
  /** The name on the bridge (`Health`). */
  name: string
  /** The capability of `wear.config.json` that turns it on (`health`, or the package name). */
  capability: string
  /** Whether the project turns it on. */
  on: boolean
  /** The setting a shell's DISABLED message quotes. */
  setting: string
  /** The npm package it comes from. */
  package: string
}

/** What the scripted shell knows of the project: `__conformanceConfig`'s argument. */
export interface TestRunConfig {
  plugins: TestPlugin[]
}

/**
 * The project's plugins as the shells see them: on or off by the
 * configuration, with the setting their DISABLED message quotes. A plugin
 * that is on has a handler on a watch, so a scenario answers its calls; one
 * that is off is answered as a shell answers it.
 */
export function testRunConfig(projectDir: string): TestRunConfig {
  const config = loadConfig(projectDir)
  const plugins = discoverPlugins(projectDir)
  const capabilities = resolveCapabilities(config, plugins)
  return {
    plugins: plugins.map(plugin => {
      const capability = ownCapability(plugin)
      return {
        name: plugin.descriptor.name,
        capability,
        on: capabilities[capability] === true,
        setting: plugin.firstParty ? capabilitySetting(capability) : pluginSetting(plugin.package),
        package: plugin.package,
      }
    }),
  }
}

/** The setup file that hands the configuration to the scripted shell. */
export const configScript = (config: TestRunConfig): string =>
  `__conformanceConfig(${JSON.stringify(config)})\n`
