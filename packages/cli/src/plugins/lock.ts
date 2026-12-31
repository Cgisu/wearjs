import { createHash } from 'crypto'
import * as fs from 'fs'
import * as path from 'path'
import { loadConfig } from '../config'
import { resolveCapabilities } from '../platforms/capabilities'
import { ownCapability } from './contributions'
import { discoverPlugins } from './discover'
import { pluginFilePath, type ResolvedPlugin } from './resolved'

/**
 * `wear-plugins.lock.json`: what the enabled plugins from packages outside
 * the built-in table can add to the project, a file to commit. `wear sync`
 * writes it and prints each line it adds or removes, `wear sync --check`
 * reports a difference, `wear build --release` stops when it would change or
 * git does not track it, and `wear doctor` reports both. A project with
 * built-in plugins only has none.
 */

export const LOCK_FILE = 'wear-plugins.lock.json'

export interface LockedFile {
  readonly path: string
  readonly sha256: string
}

/** One enabled plugin: every entry its descriptor declares, whatever its condition. */
export interface LockedPlugin {
  readonly package: string
  readonly version: string
  readonly capability: string
  /**
   * The SHA-256 of the descriptor's JSON, so that a change of a field the
   * lists below do not show (an intent filter, a service type) shows too.
   */
  readonly descriptor: string
  readonly watchos: {
    readonly plugin: string
    readonly infoPlist: readonly string[]
    readonly backgroundModes: readonly string[]
    readonly entitlements: readonly string[]
    readonly privacy: readonly string[]
    readonly files: readonly LockedFile[]
  }
  readonly wearos: {
    readonly plugin: string
    readonly permissions: readonly string[]
    readonly features: readonly string[]
    readonly queries: readonly string[]
    readonly components: readonly string[]
    readonly dependencies: readonly string[]
    readonly repositories: readonly string[]
    readonly files: readonly LockedFile[]
  }
}

export interface PluginLock {
  readonly lock: 1
  readonly plugins: readonly LockedPlugin[]
}

const sha256 = (file: string): string =>
  createHash('sha256').update(fs.readFileSync(file)).digest('hex')

const lockedFiles = (
  plugin: ResolvedPlugin,
  files: readonly { readonly from: string }[],
): LockedFile[] =>
  files.map(file => ({ path: file.from, sha256: sha256(pluginFilePath(plugin, file.from)) }))

/** A value of a descriptor entry as one line of the lock. */
const shown = (value: unknown): string =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && 'config' in value
    ? `setting ${String((value as { config: unknown }).config)}`
    : JSON.stringify(value)

export const lockedPlugin = (plugin: ResolvedPlugin): LockedPlugin => {
  const { watchos, wearos } = plugin.descriptor
  return {
    package: plugin.package,
    version: plugin.version,
    capability: ownCapability(plugin),
    descriptor: createHash('sha256').update(JSON.stringify(plugin.descriptor)).digest('hex'),
    watchos: {
      plugin: watchos.plugin,
      infoPlist: (watchos.infoPlist ?? []).map(entry => `${entry.key} = ${shown(entry.value)}`),
      backgroundModes: (watchos.backgroundModes ?? []).map(entry =>
        typeof entry.mode === 'string' ? entry.mode : shown(entry.mode),
      ),
      entitlements: (watchos.entitlements ?? []).map(
        entry => `${entry.key} = ${shown(entry.value)}`,
      ),
      privacy: (watchos.privacy ?? []).map(entry => `${entry.category} ${entry.reasons.join(' ')}`),
      files: lockedFiles(plugin, [
        ...watchos.sources,
        ...(watchos.testable ?? []),
        ...(watchos.tests ?? []),
      ]),
    },
    wearos: {
      plugin: wearos.plugin,
      permissions: (wearos.permissions ?? []).map(entry =>
        entry.maxSdkVersion === undefined
          ? entry.name
          : `${entry.name} maxSdkVersion=${entry.maxSdkVersion}`,
      ),
      features: (wearos.features ?? []).map(
        entry => `${entry.name}${entry.required ? '' : ' required=false'}`,
      ),
      queries: (wearos.queries ?? []).map(entry => entry.intentAction),
      components: (wearos.components ?? []).map(
        entry => `${entry.kind} ${entry.name} exported=${entry.exported}`,
      ),
      dependencies: (wearos.dependencies ?? []).map(entry =>
        entry.platform === true ? `platform ${entry.notation}` : entry.notation,
      ),
      repositories: (wearos.repositories ?? []).map(entry => entry.url),
      files: lockedFiles(plugin, [
        ...wearos.sources,
        ...(wearos.tests ?? []),
        ...(wearos.resources ?? []),
      ]),
    },
  }
}

/**
 * The lock of a project's plugins: one entry per enabled plugin from a
 * package outside the built-in table, by package name; undefined when there
 * is none.
 */
export const pluginLock = (
  plugins: readonly ResolvedPlugin[],
  capabilities: Readonly<Record<string, boolean>>,
): PluginLock | undefined => {
  const locked = plugins
    .filter(plugin => !plugin.firstParty && capabilities[ownCapability(plugin)])
    .map(lockedPlugin)
  return locked.length === 0 ? undefined : { lock: 1, plugins: locked }
}

/** The lock as its file holds it. */
export const lockText = (lock: PluginLock): string => `${JSON.stringify(lock, null, 2)}\n`

/** Each line a lock adds or removes, as `+ <line> (<package> <version>)`. */
const lines = (lock: PluginLock | undefined): string[] =>
  (lock?.plugins ?? []).flatMap(plugin => {
    const of = ` (${plugin.package} ${plugin.version})`
    const list = (name: string, values: readonly string[]): string[] =>
      values.map(value => `${name} ${value}${of}`)
    return [
      `plugin ${plugin.capability}${of}`,
      // A lock file written before the field existed has none.
      ...(plugin.descriptor === undefined
        ? []
        : [`descriptor ${plugin.descriptor.slice(0, 12)}${of}`]),
      `watchos plugin ${plugin.watchos.plugin}${of}`,
      ...list('watchos Info.plist', plugin.watchos.infoPlist),
      ...list('watchos background mode', plugin.watchos.backgroundModes),
      ...list('watchos entitlement', plugin.watchos.entitlements),
      ...list('watchos privacy', plugin.watchos.privacy),
      ...plugin.watchos.files.map(
        file => `watchos file ${file.path} ${file.sha256.slice(0, 12)}${of}`,
      ),
      `wearos plugin ${plugin.wearos.plugin}${of}`,
      ...plugin.wearos.permissions.map(value => `${value}${of}`),
      ...list('wearos feature', plugin.wearos.features),
      ...list('wearos query', plugin.wearos.queries),
      ...list('wearos', plugin.wearos.components),
      ...list('wearos dependency', plugin.wearos.dependencies),
      ...list('wearos repository', plugin.wearos.repositories),
      ...plugin.wearos.files.map(
        file => `wearos file ${file.path} ${file.sha256.slice(0, 12)}${of}`,
      ),
    ]
  })

/** The lines one lock adds (`+ …`) and removes (`- …`) compared with another. */
export const lockChanges = (
  previous: PluginLock | undefined,
  next: PluginLock | undefined,
): string[] => {
  const before = lines(previous)
  const after = lines(next)
  return [
    ...before.filter(line => !after.includes(line)).map(line => `- ${line}`),
    ...after.filter(line => !before.includes(line)).map(line => `+ ${line}`),
  ]
}

/** The lock file of a project, as written, or undefined when there is none or it cannot be read. */
export const readLock = (projectDir: string): PluginLock | undefined => {
  try {
    return JSON.parse(fs.readFileSync(path.join(projectDir, LOCK_FILE), 'utf8')) as PluginLock
  } catch {
    return undefined
  }
}

/** The lock the project's configuration and installed plugins call for. */
export const expectedLock = (projectDir: string): PluginLock | undefined => {
  const plugins = discoverPlugins(projectDir)
  return pluginLock(plugins, resolveCapabilities(loadConfig(projectDir), plugins))
}

/** Whether the project's lock file differs from the one it calls for (a missing file counts). */
export const lockIsStale = (projectDir: string): boolean => {
  const file = path.join(projectDir, LOCK_FILE)
  const expected = expectedLock(projectDir)
  const exists = fs.existsSync(file)
  if (expected === undefined) return exists
  return !exists || fs.readFileSync(file, 'utf8') !== lockText(expected)
}

/**
 * Writes the lock the project calls for, or removes the file when it calls
 * for none, and returns the lines that changed.
 */
export const updateLock = (projectDir: string): string[] => {
  const file = path.join(projectDir, LOCK_FILE)
  const expected = expectedLock(projectDir)
  const changes = lockChanges(readLock(projectDir), expected)
  if (expected === undefined) {
    if (fs.existsSync(file)) fs.rmSync(file)
  } else if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== lockText(expected)) {
    fs.writeFileSync(file, lockText(expected))
  }
  return changes
}
