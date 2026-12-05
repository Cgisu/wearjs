import * as fs from 'fs'
import * as path from 'path'
import { BUILTIN_PACKAGES, pluginSlug } from '../src/plugins/builtin'
import { readPluginPackage } from '../src/plugins/discover'
import type { ResolvedPlugin } from '../src/plugins/resolved'

/** The plugin packages of the repository. */
export const PLUGINS_DIR = path.join(__dirname, '..', '..', 'plugins')

let read: readonly ResolvedPlugin[] | undefined

/**
 * Every built-in plugin, read from its package in the repository the way
 * discovery reads an installed one: the platform context of a project that
 * has all of them in its dependencies. Specs that call a generator directly
 * pass these.
 */
export const workspacePlugins = (): readonly ResolvedPlugin[] => {
  read ??= BUILTIN_PACKAGES.map(name => {
    const plugin = readPluginPackage(path.join(PLUGINS_DIR, pluginSlug({ package: name })), {
      firstParty: true,
    })
    if (plugin === undefined) throw new Error(`${name} names no wear-plugin.json`)
    return plugin
  })
  return read
}

/** The built-in plugins of the given packages only, in table order. */
export const workspacePluginsOf = (...names: string[]): readonly ResolvedPlugin[] =>
  workspacePlugins().filter(plugin => names.includes(plugin.package))

/**
 * Installs built-in plugin packages of the repository into a project, as a
 * package manager would: each name in the `dependencies` of its package.json
 * (written when missing) at the package's version, and a link to the package
 * folder in its node_modules. Without names, every built-in package.
 */
export function installWorkspacePlugins(projectDir: string, ...names: string[]): void {
  const file = path.join(projectDir, 'package.json')
  const manifest = (
    fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { name: 'app', private: true }
  ) as { dependencies?: Record<string, string> }
  for (const name of names.length > 0 ? names : BUILTIN_PACKAGES) {
    const source = path.join(PLUGINS_DIR, pluginSlug({ package: name }))
    const version = (
      JSON.parse(fs.readFileSync(path.join(source, 'package.json'), 'utf8')) as { version: string }
    ).version
    manifest.dependencies = { ...manifest.dependencies, [name]: version }
    const target = path.join(projectDir, 'node_modules', ...name.split('/'))
    if (!fs.existsSync(target)) {
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.symlinkSync(source, target, 'dir')
    }
  }
  fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`)
}
