import * as fs from 'fs'
import * as path from 'path'
import { parseVersion } from '../commands/shell'
import { cliVersion } from '../version'
import { BUILTIN_PACKAGES } from './builtin'
import type { NativeFile } from './descriptor'
import { pluginFilePath, type ResolvedPlugin } from './resolved'
import { hasNodeModules, resolvePackage } from './resolve-package'
import { artifactOf, thirdPartyConflicts, thirdPartyProblems } from './third-party'
import { checkDescriptor, DescriptorError } from './validate'

/**
 * Discovery of a project's plugins. Only the project's own `dependencies` are
 * looked at, and only files are read: the CLI never loads or runs code of a
 * dependency. A package is a plugin when its package.json names a descriptor
 * (`"wearjs": { "plugin": "./wear-plugin.json" }`); the descriptor and every
 * file it names must lie inside the package.
 *
 * A package of the CLI's built-in table must be of the CLI's release and is
 * first-party; any other plugin package is third-party: its descriptor may
 * not use the fields reserved to the built-in plugins, and the rules of
 * third-party.ts apply. Discovery reads every plugin package among the
 * dependencies; which of them a project turns on is the configuration's
 * word (`capabilities`, `plugins`).
 */

/**
 * A plugin package the project lists that is not installed, or not of the
 * CLI's release: the package manager's work, which `wear doctor` reports
 * through its version findings.
 */
export class InstallError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InstallError'
  }
}

/** The largest descriptor file the CLI reads. */
export const MAX_DESCRIPTOR_BYTES = 256 * 1024

/** The names in the `dependencies` of the project's package.json, sorted; none without the file. */
export function projectDependencies(projectDir: string): string[] {
  let pkg: unknown
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(projectDir, 'package.json'), 'utf8'))
  } catch {
    return []
  }
  const dependencies =
    typeof pkg === 'object' && pkg !== null
      ? (pkg as { dependencies?: unknown }).dependencies
      : undefined
  return typeof dependencies === 'object' && dependencies !== null && !Array.isArray(dependencies)
    ? Object.keys(dependencies).sort()
    : []
}

/**
 * Whether a package of version `version` belongs to the release of the CLI
 * (`cli`): the same version before 1.0, the same major and minor from 1.0 on.
 */
export function sameRelease(version: string, cli: string): boolean {
  if (version === cli) return true
  const a = parseVersion(version)
  const b = parseVersion(cli)
  return (
    a !== undefined &&
    b !== undefined &&
    b.core[0] >= 1 &&
    a.core[0] === b.core[0] &&
    a.core[1] === b.core[1]
  )
}

/** `child` is `parent` or lies inside it (both real paths). */
const inside = (parent: string, child: string): boolean => {
  const relative = path.relative(parent, child)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

/** Every file a descriptor names, with the field that names it. */
const namedFiles = (
  plugin: Pick<ResolvedPlugin, 'descriptor'>,
): { field: string; from: string }[] => {
  const { watchos, wearos } = plugin.descriptor
  const files = (field: string, list: readonly NativeFile[] | undefined) =>
    (list ?? []).map(file => ({ field, from: file.from }))
  return [
    ...files('watchos.sources', watchos?.sources),
    ...files('watchos.testable', watchos?.testable),
    ...files('watchos.tests', watchos?.tests),
    ...files('wearos.sources', wearos?.sources),
    ...files('wearos.tests', wearos?.tests),
    ...files('wearos.resources', wearos?.resources),
  ]
}

/**
 * The plugin of one installed package, read from its folder: its
 * package.json, its descriptor, checked, and the files the descriptor names.
 * Undefined when the package names no descriptor.
 */
export function readPluginPackage(
  packageDir: string,
  { firstParty }: { firstParty: boolean },
): ResolvedPlugin | undefined {
  const dir = fs.realpathSync(packageDir)
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as {
    name?: unknown
    version?: unknown
    wearjs?: { plugin?: unknown }
  }
  const name = typeof manifest.name === 'string' ? manifest.name : path.basename(dir)
  const declared = manifest.wearjs?.plugin
  if (declared === undefined) return undefined
  if (typeof declared !== 'string') {
    throw new Error(
      `${name}: "wearjs.plugin" in its package.json must be the path of its wear-plugin.json`,
    )
  }
  const file = path.resolve(dir, declared)
  if (!fs.existsSync(file)) {
    throw new Error(`${name}: its package.json names ${declared}, which does not exist`)
  }
  const real = fs.realpathSync(file)
  if (!inside(dir, real)) {
    throw new Error(`${name}: its descriptor ${declared} lies outside the package`)
  }
  if (fs.statSync(real).size > MAX_DESCRIPTOR_BYTES) {
    throw new Error(`${name}: ${declared} is larger than ${MAX_DESCRIPTOR_BYTES / 1024} kB`)
  }
  let raw: unknown
  try {
    raw = JSON.parse(fs.readFileSync(real, 'utf8'))
  } catch (error) {
    throw new Error(`${name}: ${declared} is not JSON: ${(error as Error).message}`)
  }
  const descriptor = checkDescriptor(raw, {
    source: `${name}/${declared.replace(/^\.\//, '')}`,
    firstParty,
  })
  const plugin: ResolvedPlugin = {
    package: name,
    version: typeof manifest.version === 'string' ? manifest.version : '',
    dir,
    firstParty,
    descriptor,
  }
  for (const { field, from } of namedFiles(plugin)) {
    const target = pluginFilePath(plugin, from)
    if (!fs.existsSync(target)) {
      throw new Error(`${name}: ${field} names ${from}, which is not in the package`)
    }
    if (!inside(dir, fs.realpathSync(target))) {
      throw new Error(`${name}: ${field} names ${from}, which lies outside the package`)
    }
  }
  return plugin
}

/**
 * The project's plugins: the built-in packages among its `dependencies` in
 * the order of the built-in table, each of the CLI's release, then the other
 * plugin packages among them by name. A listed built-in package that is not
 * installed, or of another release, stops here with what to install; so does
 * a plugin package whose descriptor or files break a rule.
 */
export function discoverPlugins(
  projectDir: string,
  version: string = cliVersion(),
): ResolvedPlugin[] {
  const dependencies = projectDependencies(projectDir)
  const builtin = BUILTIN_PACKAGES.filter(name => dependencies.includes(name))
  const others = dependencies.filter(
    name => !(BUILTIN_PACKAGES as readonly string[]).includes(name),
  )
  if (builtin.length > 0 && !hasNodeModules(projectDir)) {
    throw new InstallError(
      `The project's dependencies are not installed in a node_modules folder, so the plugins ${builtin.join(', ')} cannot be read. Run the package manager's install; an install without node_modules (Plug'n'Play) is not supported.`,
    )
  }
  const firstParty = builtin.map(name => {
    const found = resolvePackage(name, projectDir)
    if (found === undefined) {
      throw new InstallError(
        `${name} is in package.json but not installed. Run the package manager's install.`,
      )
    }
    const installed = typeof found.manifest.version === 'string' ? found.manifest.version : '?'
    if (!sameRelease(installed, version)) {
      throw new InstallError(
        `${name}@${installed} is installed, and this CLI is ${version}: the plugin's native code and the shell would not match. Install one version of every @wearjs package: npm install ${name}@${version}`,
      )
    }
    const plugin = readPluginPackage(found.dir, { firstParty: true })
    if (plugin === undefined) {
      throw new Error(`${name}@${installed} names no wear-plugin.json in its package.json.`)
    }
    return plugin
  })
  const taken = new Set(
    firstParty.flatMap(plugin =>
      (plugin.descriptor.wearos.dependencies ?? []).map(dependency =>
        artifactOf(dependency.notation),
      ),
    ),
  )
  const thirdParty = others.flatMap(name => {
    const found = resolvePackage(name, projectDir)
    if (found === undefined) return []
    const plugin = readPluginPackage(found.dir, { firstParty: false })
    if (plugin === undefined) return []
    const problems = thirdPartyProblems(plugin, taken)
    if (problems.length > 0) throw new DescriptorError(`${name}/wear-plugin.json`, problems)
    return [plugin]
  })
  const conflicts = thirdPartyConflicts(thirdParty)
  if (conflicts.length > 0) {
    throw new Error(
      `The plugin packages do not fit together:\n${conflicts.map(line => `  ${line}`).join('\n')}`,
    )
  }
  return [...firstParty, ...thirdParty]
}
