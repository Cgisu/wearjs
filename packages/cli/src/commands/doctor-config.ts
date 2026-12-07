import { execFileSync } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { colors } from '../log'
import { CONFIG_FILE, ConfigError, loadConfig, USAGE_PLACEHOLDERS, WearConfig } from '../config'
import type { UsageDescriptionKey } from '../config'
import type { ConfigEdit, ConfigKeyPath } from '../config'
import { describeUnknownKey, unknownConfigKeys } from '../config-spec'
import type { CommandChecker } from '../exec'
import { missingPluginMessage, resolveCapabilities } from '../platforms/capabilities'
import {
  BUILTIN_CAPABILITIES,
  BUILTIN_PLUGINS,
  pluginCapability,
  pluginSlug,
} from '../plugins/builtin'
import type { EmbeddedDescriptor } from '../plugins/builtin'
import { GOOGLE_SERVICES_TARGET } from '../platforms/wearos-push'
import { QUICKJS_CMAKE_VERSION, QUICKJS_NDK_VERSION } from '../platforms/wearos-quickjs'
import { wearosEngine } from '../engine-facts'
import { hasNodeModules, resolvePackage } from '../plugins/resolve-package'
import { holds, ownCapability } from '../plugins/contributions'
import { discoverPlugins, InstallError } from '../plugins/discover'
import { LOCK_FILE, lockIsStale } from '../plugins/lock'
import type { ResolvedPlugin } from '../plugins/resolved'
import { cliVersion as runningCliVersion } from '../version'
import { firstPartyRange } from './init'
import { parseVersion } from './shell'
import { doctor, DoctorReport, type DoctorCheck } from './vendor'

/**
 * The configuration review of `wear doctor`: findings about the project's own
 * settings that matter for security and store review. `reviewConfig` is a pure
 * function of `ReviewInput`; `gatherReviewInput` reads that input from disk
 * and from git.
 */

export type FindingLevel = 'problem' | 'warning' | 'note'

export interface Finding {
  /** Stable, kebab-case. Several findings can share an id (one per unknown key). */
  id: string
  /** `problem` will fail or leak; `warning` is to be decided before release; `note` informs. */
  level: FindingLevel
  /** What was found, one sentence. */
  message: string
  /** What to do, one sentence naming the key or command. */
  fix: string
  /**
   * The key the finding is about, from the top of `wear.config.json`, e.g.
   * `['capabilities', 'sessions']`; the key may be absent from the file. Left
   * out when the subject is not a key (a dependency, a tracked file).
   */
  path?: ConfigKeyPath
  /**
   * The changes to `wear.config.json` that carry out `fix`, in order, when the
   * fix is mechanical and has one possible outcome. Left out otherwise (a fix
   * with alternatives, or one that needs the developer's words or a command).
   */
  edits?: ConfigEdit[]
  /**
   * The alternatives, when `fix` can be carried out mechanically in more than
   * one way: each has a title and its own edits, and the developer picks one.
   * A finding has `edits` or `fixes`, never both.
   */
  fixes?: FindingFix[]
}

export type { ConfigEdit }

/** Files other than `wear.config.json` that an edit of a fix may change. */
export type FixEditFile = 'package.json'

/** A change one alternative fix makes; `file` names the file when it is not `wear.config.json`. */
export type FixEdit = ConfigEdit & { file?: FixEditFile }

/** One way to carry out a finding's fix. */
export interface FindingFix {
  /** What the alternative does, an imperative phrase without a final period. */
  title: string
  /** The changes, in order. */
  edits: FixEdit[]
}

/** An unknown key with its path, for a finding that can point at it. */
export interface UnknownKeyInput {
  /** `describeUnknownKey` text. */
  message: string
  path: ConfigKeyPath
}

export interface ReviewInput {
  config: WearConfig
  /** Names in `dependencies` and `devDependencies`; undefined when there is no readable package.json. */
  dependencies: readonly string[] | undefined
  /** Which platform projects exist under `platforms/`. */
  platforms: { watchos: boolean; wearos: boolean }
  /** Paths tracked by git, relative to the project; undefined when it is not a git repository. */
  trackedFiles: readonly string[] | undefined
  /**
   * Each key the configuration spec does not describe: its `describeUnknownKey`
   * text, or the text with the key's path.
   */
  unknownKeys: readonly (string | UnknownKeyInput)[]
  /** Installed @wearjs packages the project resolves, by name; undefined when node_modules is unreadable. */
  installed: Readonly<Record<string, string>> | undefined
  /** Version of the running CLI. */
  cliVersion: string
  /**
   * Names in `devDependencies`, so that a fix edits the section a package is
   * listed in; any other name is edited under `dependencies`.
   */
  devDependencies?: readonly string[]
  /** The project's plugins as `wear sync` reads them; undefined when they were not read. */
  plugins?: readonly ResolvedPlugin[]
  /** Why the plugins could not be read, when that is so. */
  pluginsProblem?: string
  /** Whether `wear-plugins.lock.json` exists, and whether it differs from what the plugins call for. */
  pluginLock?: { readonly exists: boolean; readonly stale: boolean }
}

/** The documentation the code cites for `ITSAppUsesNonExemptEncryption`. */
export const ENCRYPTION_DOCS_URL =
  'https://developer.apple.com/documentation/security/complying-with-encryption-export-regulations'

/**
 * Each built-in plugin's own capability with its package and the slug of its
 * finding ids, from the built-in table. push rides on the notifications
 * package, so its checks are the notifications ones.
 */
const PLUGIN_CHECKS = BUILTIN_PLUGINS.map(plugin => ({
  capability: pluginCapability(plugin),
  pkg: plugin.package,
  slug: pluginSlug(plugin),
}))

const STORAGE_PACKAGE = PLUGIN_CHECKS.find(check => check.capability === 'storage')?.pkg

/**
 * What each permission prompt of the watchOS project is about, by the key of
 * its text. The keys are the ones a built-in descriptor requires for watchOS
 * with a message and a placeholder (`PROMPT_KEYS`); a spec checks the two agree.
 */
export const PROMPT_SUBJECTS: Readonly<Record<string, string>> = {
  motionUsageDescription: 'the motion sensors',
  locationUsageDescription: "the watch's position",
}

/** The watchOS prompt texts the built-in plugins require, with the capability that requires each. */
export const PROMPT_KEYS = BUILTIN_PLUGINS.flatMap(plugin =>
  ((plugin.descriptor as EmbeddedDescriptor).config ?? []).flatMap(key => {
    const name = key.path.replace(/^watchos\./, '')
    return key.requiredMessage !== undefined &&
      key.path.startsWith('watchos.') &&
      name in USAGE_PLACEHOLDERS
      ? [{ capability: pluginCapability(plugin), key: name as UsageDescriptionKey }]
      : []
  }),
)

/**
 * Entries that can reach more than one registrable name. Without a
 * public-suffix list the check is structural: a wildcard whose suffix has
 * fewer than two labels (`*.com`, `*`). A suffix such as `co.uk` has two
 * labels and is not detected.
 */
export const isBroadAllowEntry = (entry: string): boolean => {
  const value = entry.trim().toLowerCase()
  if (!value.startsWith('*')) return false
  const suffix = value.replace(/^\*\.?/, '')
  return suffix.split('.').filter(label => label !== '').length < 2
}

/** The Wear OS project's copy of wearos.googleServicesFile, relative to the project. */
const GOOGLE_SERVICES_COPY = `platforms/wearos/${GOOGLE_SERVICES_TARGET}`

const isSigningFile = (file: string): boolean => {
  const normalized = file.replace(/\\/g, '/')
  const lower = normalized.toLowerCase()
  return (
    normalized === 'platforms/wearos/keystore.properties' ||
    lower.endsWith('.jks') ||
    lower.endsWith('.keystore')
  )
}

const LEVEL_ORDER: FindingLevel[] = ['problem', 'warning', 'note']

/** The packages read even when the project does not list them: every app bundles them. */
const RUNTIME_PACKAGES = ['@wearjs/core', '@wearjs/ui', '@wearjs/wearx']

/**
 * The version rule: every installed @wearjs package has the version of the
 * running CLI, which generates the native shell and so decides the protocols
 * its side speaks. Before 1.0 the versions must be equal; from 1.0 on, major
 * and minor must be equal and a different patch is a note.
 */
export function reviewVersions(
  input: Pick<ReviewInput, 'installed' | 'cliVersion' | 'devDependencies'>,
): Finding[] {
  const { installed, cliVersion: reference } = input
  const findings: Finding[] = []
  if (installed === undefined || installed['@wearjs/core'] === undefined) {
    findings.push({
      id: 'versions-unreadable',
      level: 'warning',
      message:
        'The installed @wearjs packages could not be read, so their versions were not compared.',
      fix: "Run the package manager's install in the project.",
    })
  }
  if (installed === undefined) return findings

  const ref = parseVersion(reference)
  const mixed: string[] = []
  const patch: string[] = []
  for (const name of Object.keys(installed).sort()) {
    const version = installed[name]
    if (version === reference) continue
    const parsed = parseVersion(version)
    if (
      ref !== undefined &&
      ref.core[0] >= 1 &&
      parsed !== undefined &&
      parsed.core[0] === ref.core[0] &&
      parsed.core[1] === ref.core[1]
    ) {
      patch.push(name)
    } else {
      mixed.push(name)
    }
  }
  const list = (names: string[]): string =>
    names.map(name => `${name}@${installed[name]}`).join(', ')
  if (mixed.length > 0) {
    const dev = new Set(input.devDependencies ?? [])
    findings.push({
      id: 'versions-mixed',
      level: 'problem',
      message: `@wearjs packages of different versions are installed: ${list(mixed)} with @wearjs/cli@${reference}. The script and the native shell would speak different protocols.`,
      fix: `Install one version of every @wearjs package: npm install ${mixed.map(name => `${name}@${reference}`).join(' ')}`,
      fixes: [
        {
          title: `Set every @wearjs package to ${reference} in package.json`,
          edits: mixed.map(name => ({
            file: 'package.json' as const,
            path: [dev.has(name) ? 'devDependencies' : 'dependencies', name],
            value: reference,
          })),
        },
      ],
    })
  }
  if (patch.length > 0) {
    findings.push({
      id: 'versions-patch',
      level: 'note',
      message: `@wearjs packages differ in patch version: ${list(patch)} with @wearjs/cli@${reference}.`,
      fix: 'Install the same patch version to stay on a tested combination.',
    })
  }
  return findings
}

export function reviewConfig(input: ReviewInput): Finding[] {
  const { config, dependencies, platforms, trackedFiles, unknownKeys } = input
  const findings: Finding[] = [...reviewVersions(input)]
  const add = (
    id: string,
    level: FindingLevel,
    message: string,
    fix: string,
    path?: ConfigKeyPath,
    edits?: ConfigEdit[],
    fixes?: FindingFix[],
  ): void => {
    findings.push({
      id,
      level,
      message,
      fix,
      ...(path !== undefined ? { path } : {}),
      ...(edits !== undefined ? { edits } : {}),
      ...(fixes !== undefined ? { fixes } : {}),
    })
  }

  // Network policy.
  const allow = config.network?.allow ?? []
  if (allow.length === 0) {
    add(
      'network-allow-missing',
      'warning',
      'network.allow is not set, so release builds can reach any HTTPS host.',
      'List the hosts the app uses in "network.allow" in wear.config.json.',
      ['network', 'allow'],
    )
  }
  const broad = allow.filter(isBroadAllowEntry)
  if (broad.length > 0) {
    add(
      'network-allow-broad',
      'warning',
      `network.allow has ${broad.length === 1 ? 'an entry' : 'entries'} that cover${broad.length === 1 ? 's' : ''} a whole top-level domain: ${broad.map(entry => `"${entry}"`).join(', ')}.`,
      'Replace each wildcard in "network.allow" with the host or the "*.<domain>" of the service the app uses.',
      ['network', 'allow'],
    )
  }

  // Capabilities against the project's dependencies. A default holds for a
  // plugin package the project lists in `dependencies`, where "wear sync"
  // reads the plugins; without a readable package.json every built-in
  // default is taken.
  const devOnly = new Set(input.devDependencies ?? [])
  const resolved = resolveCapabilities(
    config,
    dependencies === undefined
      ? BUILTIN_PLUGINS
      : dependencies.filter(name => !devOnly.has(name)).map(name => ({ package: name })),
  )
  if (dependencies !== undefined) {
    for (const { capability, pkg, slug: key } of PLUGIN_CHECKS) {
      const has = dependencies.includes(pkg) && !devOnly.has(pkg)
      // A default holds only with the package; only an explicit true asks for
      // it, through any capability of the plugin (push is the notifications').
      const explicit = BUILTIN_CAPABILITIES.find(
        entry => entry.plugin.package === pkg && config.capabilities?.[entry.key] === true,
      )?.key
      if (!has && explicit !== undefined) {
        add(
          `capability-without-plugin-${key}`,
          'problem',
          `${missingPluginMessage(explicit, pkg, input.cliVersion)}. "wear sync" stops until it is there: the plugin's native code is in the package.`,
          `Add ${pkg} to the dependencies, or set "capabilities.${explicit}" to false in wear.config.json.`,
          ['capabilities', explicit],
          undefined,
          [
            {
              title: `Turn off capabilities.${explicit}`,
              edits: [{ path: ['capabilities', explicit], value: false }],
            },
            {
              title: `Add ${pkg} to package.json`,
              edits: [
                { file: 'package.json', path: ['dependencies', pkg], value: firstPartyRange() },
              ],
            },
          ],
        )
      }
      if (!resolved[capability] && has) {
        add(
          `plugin-without-capability-${key}`,
          'problem',
          `${pkg} is a dependency but capabilities.${capability} is off, so its calls fail at run time.`,
          `Set "capabilities.${capability}" to true in wear.config.json and run "wear sync".`,
          ['capabilities', capability],
          [{ path: ['capabilities', capability], value: true }],
        )
      }
      if (devOnly.has(pkg) && explicit === undefined) {
        add(
          `plugin-in-dev-dependencies-${key}`,
          'warning',
          `${pkg} is in devDependencies, where "wear sync" does not read plugins, so the app has no native code of it and its calls fail on a watch.`,
          `Move ${pkg} to "dependencies" in package.json.`,
        )
      }
    }
    if (
      STORAGE_PACKAGE !== undefined &&
      dependencies.includes(STORAGE_PACKAGE) &&
      !resolved.secureStorage
    ) {
      add(
        'storage-not-encrypted',
        'note',
        '@wearjs/plugin-storage keeps values unencrypted (UserDefaults, SharedPreferences).',
        'Keep credentials in @wearjs/plugin-secure-storage and set "capabilities.secureStorage" to true.',
        ['capabilities', 'secureStorage'],
      )
    }
  }

  // Health data is declared to each store, whatever the code does with it.
  if (resolved.health) {
    add(
      'health-store-declarations',
      'note',
      'capabilities.health is on: the app reads heart rate, steps or energy, and both stores ask what health data an app handles.',
      'Answer the health and fitness data questions in App Store Connect and complete the health apps declaration in Play Console before uploading (see "Health data on the stores" in docs/guide/security.md).',
      ['capabilities', 'health'],
    )
    if (platforms.watchos && config.watchos?.teamId === undefined) {
      add(
        'health-needs-team',
        'warning',
        'capabilities.health adds the HealthKit entitlement, which only a signed build carries, and watchos.teamId is not set.',
        'Set "watchos.teamId" in wear.config.json to the 10-character Apple Developer team id, so Xcode can sign with HealthKit.',
        ['watchos', 'teamId'],
      )
    }
  }

  if (resolved.phoneLink && platforms.watchos) {
    add(
      'phone-link-companion',
      'note',
      'capabilities.phoneLink is on: the watchOS app ships inside a companion iPhone app instead of a watch-only container.',
      'If the app is already on the App Store as a watch-only app, adding an iPhone app is not a plain update and existing users may not receive it; try the transition with TestFlight before releasing.',
      ['capabilities', 'phoneLink'],
    )
  }

  // The watchOS project is generated only with the text of each permission prompt.
  if (platforms.watchos) {
    for (const { capability, key } of PROMPT_KEYS) {
      const what = PROMPT_SUBJECTS[key]
      const text = config.watchos?.[key]
      if (resolved[capability] && (typeof text !== 'string' || text.trim() === '')) {
        add(
          'watchos-usage-description-missing',
          'problem',
          `capabilities.${capability} is on and watchos.${key} is not set, so "wear sync" fails for watchOS: the permission prompt on the watch shows this text.`,
          `Add "${key}" under "watchos" in wear.config.json, saying why the app reads ${what}.`,
          ['watchos', key],
          [{ path: ['watchos', key], value: USAGE_PLACEHOLDERS[key] }],
        )
      }
    }
  }

  // Sign in with Apple: an entitlement the App ID has to allow, and a review rule.
  if (resolved.signIn && platforms.watchos && config.watchos?.signInWithApple === true) {
    add(
      'sign-in-with-apple',
      'note',
      'watchos.signInWithApple is on: the watch app carries the Sign in with Apple entitlement, and a build for a real watch fails unless its App ID allows it.',
      'Turn on Sign in with Apple for the App ID of the watch app (the bundle id plus ".watchkitapp") in the Apple Developer account; with automatic signing, signing in to Xcode with the team\'s account and building once adds it. App Review asks that an app offering another account sign-in also offers Sign in with Apple (guideline 4.8).',
      ['watchos', 'signInWithApple'],
    )
  }
  if (config.watchos?.signInWithApple === true && !resolved.signIn) {
    add(
      'sign-in-with-apple-unused',
      'warning',
      'watchos.signInWithApple is true but capabilities.signIn is off, so the entitlement is not added.',
      'Set "capabilities.signIn" to true in wear.config.json and run "wear sync", or remove "watchos.signInWithApple".',
      ['watchos', 'signInWithApple'],
    )
  }

  // Plugins from other packages: the app's word, the descriptors' own
  // findings, and the record of what they add.
  if (input.pluginsProblem !== undefined) {
    add(
      'plugins-invalid',
      'problem',
      input.pluginsProblem,
      'Correct or remove the plugin package; "wear sync" stops on it.',
    )
  }
  const plugins = input.plugins ?? []
  const pluginCapabilities = resolveCapabilities(config, plugins)
  for (const plugin of plugins) {
    const on = pluginCapabilities[ownCapability(plugin)]
    if (!plugin.firstParty && !on) {
      add(
        `plugin-not-enabled-${plugin.package}`,
        'note',
        `${plugin.package} is a plugin package in the dependencies and "plugins" does not turn it on, so it adds no native code to the app.`,
        `To use its native half, set "plugins": { "${plugin.package}": { "enabled": true } } in wear.config.json; to use its JavaScript only, leave it off.`,
        ['plugins', plugin.package],
      )
    }
    if (!on) continue
    for (const rule of plugin.descriptor.doctor ?? []) {
      if (!holds(rule.when, { capabilities: pluginCapabilities, config, plugins }, plugin)) continue
      add(
        plugin.firstParty ? rule.id : `${plugin.package}:${rule.id}`,
        rule.level,
        rule.message,
        rule.fix,
        rule.path === undefined
          ? undefined
          : plugin.firstParty
            ? rule.path.split('.')
            : ['plugins', plugin.package, rule.path],
      )
    }
  }
  if (input.pluginLock?.stale) {
    add(
      'plugins-lock-stale',
      'problem',
      `${LOCK_FILE} does not record what the enabled plugins from other packages add, so "wear build --release" stops.`,
      'Run "wear sync", review the change of the file and commit it.',
    )
  }
  if (
    input.pluginLock?.exists &&
    trackedFiles !== undefined &&
    !trackedFiles.some(file => file.replace(/\\/g, '/') === LOCK_FILE)
  ) {
    add(
      'plugins-lock-untracked',
      'warning',
      `git does not track ${LOCK_FILE}, the record of what the plugins from other packages add.`,
      `Commit ${LOCK_FILE}, so a change of a plugin's permissions or files shows in review.`,
    )
  }

  // Store metadata at defaults.
  if (config.version === undefined || config.build === undefined) {
    const parts = [
      config.version === undefined && 'version is not set (1.0.0 is used)',
      config.build === undefined && 'build is not set (1 is used)',
    ].filter(Boolean)
    add(
      'store-version-default',
      'note',
      `${parts.join('; ')}.`,
      'Set "version" and "build" in wear.config.json; "build" has to grow with each store upload.',
      [config.version === undefined ? 'version' : 'build'],
    )
  }
  if (config.icon === undefined) {
    add(
      'store-icon-default',
      'note',
      'icon is not set, so the generated default icon is used.',
      'Set "icon" in wear.config.json to a 1024x1024 PNG without an alpha channel.',
      ['icon'],
    )
  }

  // Signing material.
  if (trackedFiles !== undefined) {
    const signing = trackedFiles.filter(isSigningFile)
    if (signing.length > 0) {
      add(
        'signing-material-tracked',
        'problem',
        `git tracks signing material: ${signing.join(', ')}.`,
        `Run "git rm --cached" on ${signing.length === 1 ? 'it' : 'each file'}, keep the file in .gitignore, and replace the key if it was ever pushed.`,
      )
    }
    // The copy "wear sync" makes of wearos.googleServicesFile: it names the
    // Firebase project and carries its API key, and the generated .gitignore excludes it.
    if (trackedFiles.some(file => file.replace(/\\/g, '/') === GOOGLE_SERVICES_COPY)) {
      add(
        'google-services-tracked',
        'warning',
        `git tracks ${GOOGLE_SERVICES_COPY}, the copy "wear sync" makes of wearos.googleServicesFile.`,
        `Run "git rm --cached ${GOOGLE_SERVICES_COPY}" and keep it in platforms/wearos/.gitignore; the file wearos.googleServicesFile names is the one to keep.`,
        ['wearos', 'googleServicesFile'],
      )
    }
  }
  if (platforms.watchos && config.watchos?.teamId === undefined) {
    add(
      'watchos-team-missing',
      'note',
      'watchos.teamId is not set; a real watch and a release build need it.',
      'Set "watchos.teamId" in wear.config.json to the 10-character Apple Developer team id.',
      ['watchos', 'teamId'],
    )
  }

  // Encryption declaration.
  if (config.watchos?.usesNonExemptEncryption === true) {
    add(
      'watchos-encryption-declared',
      'note',
      'watchos.usesNonExemptEncryption is true, so uploads declare encryption beyond the exempt forms.',
      `Check the declaration against Apple's export-compliance documentation: ${ENCRYPTION_DOCS_URL}`,
      ['watchos', 'usesNonExemptEncryption'],
    )
  }

  for (const unknown of unknownKeys) {
    add(
      'unknown-config-key',
      'warning',
      typeof unknown === 'string' ? unknown : unknown.message,
      'Correct or remove the key in wear.config.json; the CLI ignores it.',
      typeof unknown === 'string' ? undefined : unknown.path,
    )
  }

  return LEVEL_ORDER.flatMap(level => findings.filter(finding => finding.level === level))
}

/** `git ls-files` for the project, or undefined when it is not inside a git repository. */
export type TrackedFiles = (projectDir: string) => string[] | undefined

export const gitTrackedFiles: TrackedFiles = projectDir => {
  try {
    const out = execFileSync('git', ['ls-files', '-z'], {
      cwd: projectDir,
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 64 * 1024 * 1024,
    }).toString('utf8')
    return out.split('\0').filter(file => file !== '')
  } catch {
    return undefined
  }
}

/** The names in the project's `dependencies` and `devDependencies`; undefined without a readable package.json. */
const readDependencySections = (
  projectDir: string,
): { dependencies: string[]; devDependencies: string[] } | undefined => {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(projectDir, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>
      devDependencies?: Record<string, string>
    }
    return {
      dependencies: Object.keys(pkg.dependencies ?? {}),
      devDependencies: Object.keys(pkg.devDependencies ?? {}),
    }
  } catch {
    return undefined
  }
}

/**
 * The version of each installed @wearjs package the project resolves: the
 * ones its package.json lists, and the runtime packages every app bundles
 * when they are installed. Undefined when there is no `node_modules` to read
 * (a Plug'n'Play install). Only package.json files are read.
 */
export function readInstalledVersions(
  projectDir: string,
  listed: readonly string[] = [],
): Record<string, string> | undefined {
  if (!hasNodeModules(projectDir)) return undefined
  const names = new Set([
    ...listed.filter(name => name.startsWith('@wearjs/')),
    ...RUNTIME_PACKAGES,
  ])
  const installed: Record<string, string> = {}
  for (const name of names) {
    const version = resolvePackage(name, projectDir)?.manifest.version
    if (typeof version === 'string') installed[name] = version
  }
  return installed
}

/** The input of {@link reviewVersions} for a project on disk. */
const versionInput = (
  projectDir: string,
  sections: ReturnType<typeof readDependencySections>,
  cliVersion: string,
): Pick<ReviewInput, 'installed' | 'cliVersion' | 'devDependencies'> => ({
  installed: readInstalledVersions(projectDir, [
    ...(sections?.dependencies ?? []),
    ...(sections?.devDependencies ?? []),
  ]),
  cliVersion,
  devDependencies: sections?.devDependencies ?? [],
})

/**
 * The version rule for the commands that bundle the app, read from
 * package.json files only. With `stop`, a `problem` throws its message and
 * fix. The other findings except notes are returned as lines to print.
 */
export function checkInstalledVersions(
  projectDir: string,
  { stop, cliVersion = runningCliVersion() }: { stop: boolean; cliVersion?: string },
): string[] {
  const findings = reviewVersions(
    versionInput(projectDir, readDependencySections(projectDir), cliVersion),
  )
  const problem = findings.find(finding => finding.level === 'problem')
  if (stop && problem) {
    throw new Error(`${problem.message} ${problem.fix}`)
  }
  return findings
    .filter(finding => finding.level !== 'note')
    .map(finding => `${finding.message} ${finding.fix}`)
}

export type ConfigReview = { state: 'missing' } | { state: 'reviewed'; findings: Finding[] }

/** Reads the project and reviews it; an invalid configuration is itself a problem finding. */
export function reviewProject(
  projectDir: string,
  listTracked: TrackedFiles = gitTrackedFiles,
  cliVersion: string = runningCliVersion(),
): ConfigReview {
  const file = path.join(projectDir, CONFIG_FILE)
  if (!fs.existsSync(file)) return { state: 'missing' }
  let config: WearConfig
  try {
    config = loadConfig(projectDir)
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error
    return {
      state: 'reviewed',
      findings: [
        {
          id: 'config-invalid',
          level: 'problem',
          message: error.message,
          fix: error.fix ?? `Correct ${CONFIG_FILE}; every wear command reads it.`,
          ...(error.path !== undefined ? { path: error.path } : {}),
          ...(error.edits !== undefined ? { edits: [...error.edits] } : {}),
        },
      ],
    }
  }
  const raw: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
  const sections = readDependencySections(projectDir)
  let plugins: ResolvedPlugin[] | undefined
  let pluginsProblem: string | undefined
  let pluginLock: { exists: boolean; stale: boolean } | undefined
  try {
    plugins = discoverPlugins(projectDir)
    pluginLock = {
      exists: fs.existsSync(path.join(projectDir, LOCK_FILE)),
      stale: lockIsStale(projectDir),
    }
  } catch (error) {
    // A package that is not installed, or of another release, is the version
    // findings' subject; a package that is, and breaks a rule, is this one.
    if (!(error instanceof InstallError)) {
      pluginsProblem = error instanceof Error ? error.message : String(error)
    }
  }
  return {
    state: 'reviewed',
    findings: reviewConfig({
      config,
      dependencies: sections && [...sections.dependencies, ...sections.devDependencies],
      ...versionInput(projectDir, sections, cliVersion),
      platforms: {
        watchos: fs.existsSync(path.join(projectDir, 'platforms', 'watchos')),
        wearos: fs.existsSync(path.join(projectDir, 'platforms', 'wearos')),
      },
      trackedFiles: listTracked(projectDir),
      unknownKeys: unknownConfigKeys(raw).map(unknown => ({
        message: describeUnknownKey(unknown),
        path: unknown.keys,
      })),
      ...(plugins === undefined ? {} : { plugins }),
      ...(pluginsProblem === undefined ? {} : { pluginsProblem }),
      ...(pluginLock === undefined ? {} : { pluginLock }),
    }),
  }
}

const GROUPS: { level: FindingLevel; title: string; mark: () => string }[] = [
  { level: 'problem', title: 'Problems', mark: () => colors().red('✖') },
  { level: 'warning', title: 'Warnings', mark: () => colors().yellow('▲') },
  { level: 'note', title: 'Notes', mark: () => colors().blue('●') },
]

export const NO_FINDINGS_LINE = 'No configuration findings.'
export const NOT_CHECKED_LINE = `Not checked: no ${CONFIG_FILE} in this directory.`

/** The printed section: a heading, then findings grouped by level with their fix lines. */
export function formatConfigSection(review: ConfigReview): string[] {
  const lines = ['', 'Configuration']
  if (review.state === 'missing') return [...lines, NOT_CHECKED_LINE]
  if (review.findings.length === 0) return [...lines, NO_FINDINGS_LINE]
  for (const group of GROUPS) {
    const items = review.findings.filter(finding => finding.level === group.level)
    if (items.length === 0) continue
    lines.push(`${group.title} (${items.length})`)
    for (const item of items) {
      lines.push(`  ${group.mark()} [${item.id}] ${item.message}`, `      fix: ${item.fix}`)
    }
  }
  return lines
}

export interface DoctorRun {
  /** Lines for stdout; one JSON line with `json`. */
  lines: string[]
  /** 1 when a `problem` finding exists; toolchain results do not change it. */
  exitCode: number
}

export interface DoctorDeps {
  checker: CommandChecker
  nodeVersion?: string
  listTracked?: TrackedFiles
  /** The version the installed @wearjs packages are compared with; the running CLI's by default. */
  cliVersion?: string
  /** The Android SDK folder, when known; `androidSdkDir()` by default. */
  androidSdk?: string
  /** Whether a path exists; `fs.existsSync` by default. */
  exists?: (file: string) => boolean
}

/**
 * The Android SDK folder: `sdk.dir` of the project's `platforms/wearos/local.properties`,
 * which Gradle reads first, else `ANDROID_HOME`, else `ANDROID_SDK_ROOT`, else
 * the folder Android Studio installs it to on macOS and Linux.
 */
export function androidSdkDir(
  projectDir: string,
  env: NodeJS.ProcessEnv = process.env,
  home: string = os.homedir(),
): string | undefined {
  const local = path.join(projectDir, 'platforms', 'wearos', 'local.properties')
  if (fs.existsSync(local)) {
    const line = fs
      .readFileSync(local, 'utf8')
      .split(/\r?\n/)
      .find(entry => /^\s*sdk\.dir\s*[=:]/.test(entry))
    if (line !== undefined)
      return line.replace(/^\s*sdk\.dir\s*[=:]\s*/, '').replace(/\\(.)/g, '$1')
  }
  const fromEnv = env.ANDROID_HOME ?? env.ANDROID_SDK_ROOT
  if (fromEnv !== undefined && fromEnv !== '') return fromEnv
  const studio =
    process.platform === 'darwin'
      ? path.join(home, 'Library', 'Android', 'sdk')
      : path.join(home, 'Android', 'Sdk')
  return fs.existsSync(studio) ? studio : undefined
}

/**
 * The tools a project whose Wear OS shell runs QuickJS (`wearos.engine`)
 * needs to build: the pinned NDK and CMake of the Android SDK. None for
 * another project, or one without a readable configuration.
 */
export function quickjsToolChecks(
  projectDir: string,
  sdk: string | undefined,
  exists: (file: string) => boolean = fs.existsSync,
): DoctorCheck[] {
  let engine: string
  try {
    engine = wearosEngine(loadConfig(projectDir))
  } catch {
    return []
  }
  if (engine !== 'quickjs') return []
  const tool = (command: string, package_: string, file: string[]): DoctorCheck => ({
    platform: 'wearos',
    command,
    ok: sdk !== undefined && exists(path.join(sdk, ...file)),
    hint:
      sdk === undefined
        ? `set ANDROID_HOME to the Android SDK, then: sdkmanager "${package_}"`
        : `sdkmanager "${package_}"`,
  })
  return [
    tool(`ndk ${QUICKJS_NDK_VERSION}`, `ndk;${QUICKJS_NDK_VERSION}`, [
      'ndk',
      QUICKJS_NDK_VERSION,
      'source.properties',
    ]),
    tool(`cmake ${QUICKJS_CMAKE_VERSION}`, `cmake;${QUICKJS_CMAKE_VERSION}`, [
      'cmake',
      QUICKJS_CMAKE_VERSION,
      'bin',
      'cmake',
    ]),
  ]
}

const toolchainLines = (report: DoctorReport, paint = colors()): string[] => [
  `${report.node.ok ? paint.green('✔') : paint.red('✖')} node ${report.node.version} (>= 20 required)`,
  ...report.checks.map(check => {
    const mark = check.ok ? paint.green('✔') : paint.red('✖')
    return `${mark} [${check.platform}] ${check.command}${check.ok ? '' : ` — ${check.hint}`}`
  }),
]

/** `wear doctor`: the toolchain checks, then the configuration review. */
export function runDoctor(
  projectDir: string,
  deps: DoctorDeps,
  { json = false }: { json?: boolean } = {},
): DoctorRun {
  const report = doctor(deps.checker, deps.nodeVersion)
  report.checks.push(
    ...quickjsToolChecks(
      projectDir,
      'androidSdk' in deps ? deps.androidSdk : androidSdkDir(projectDir),
      deps.exists,
    ),
  )
  const review = reviewProject(projectDir, deps.listTracked, deps.cliVersion)
  const findings = review.state === 'reviewed' ? review.findings : []
  const exitCode = findings.some(finding => finding.level === 'problem') ? 1 : 0
  if (json) {
    const tools = [
      {
        platform: 'node',
        command: 'node',
        version: report.node.version,
        ok: report.node.ok,
        hint: 'Node.js 20 or later is required.',
      },
      ...report.checks,
    ]
    return { lines: [JSON.stringify({ tools, config: findings })], exitCode }
  }
  return { lines: [...toolchainLines(report), ...formatConfigSection(review)], exitCode }
}
