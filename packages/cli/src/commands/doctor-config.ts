import { execFileSync } from 'child_process'
import * as fs from 'fs'
import * as path from 'path'
import pc from 'picocolors'
import { CONFIG_FILE, ConfigError, loadConfig, USAGE_PLACEHOLDERS, WearConfig } from '../config'
import type { ConfigEdit, ConfigKeyPath } from '../config'
import { describeUnknownKey, unknownConfigKeys } from '../config-spec'
import type { CommandChecker } from '../exec'
import { resolveCapabilities, ShellCapabilities } from '../platforms/capabilities'
import { GOOGLE_SERVICES_TARGET } from '../platforms/wearos-push'
import { firstPartyRange } from './init'
import { doctor, DoctorReport } from './vendor'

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
}

/** The documentation the code cites for `ITSAppUsesNonExemptEncryption`. */
export const ENCRYPTION_DOCS_URL =
  'https://developer.apple.com/documentation/security/complying-with-encryption-export-regulations'

// push rides on the notifications package; its checks are the notifications ones.
const PLUGIN_PACKAGE: Record<Exclude<keyof ShellCapabilities, 'push'>, string> = {
  haptics: '@wearjs/plugin-haptics',
  storage: '@wearjs/plugin-storage',
  health: '@wearjs/plugin-health',
  secureStorage: '@wearjs/plugin-secure-storage',
  phoneLink: '@wearjs/plugin-phone-link',
  notifications: '@wearjs/plugin-notifications',
  sessions: '@wearjs/plugin-sessions',
  motion: '@wearjs/plugin-motion',
  location: '@wearjs/plugin-location',
  buttons: '@wearjs/plugin-buttons',
  speech: '@wearjs/plugin-speech',
  signIn: '@wearjs/plugin-sign-in',
  attestation: '@wearjs/plugin-attestation',
}

const KEBAB: Record<Exclude<keyof ShellCapabilities, 'push'>, string> = {
  haptics: 'haptics',
  storage: 'storage',
  health: 'health',
  secureStorage: 'secure-storage',
  phoneLink: 'phone-link',
  notifications: 'notifications',
  sessions: 'sessions',
  motion: 'motion',
  location: 'location',
  buttons: 'buttons',
  speech: 'speech',
  signIn: 'sign-in',
  attestation: 'attestation',
}

const CAPABILITIES = Object.keys(PLUGIN_PACKAGE) as (keyof typeof PLUGIN_PACKAGE)[]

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

export function reviewConfig(input: ReviewInput): Finding[] {
  const { config, dependencies, platforms, trackedFiles, unknownKeys } = input
  const findings: Finding[] = []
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

  // Capabilities against the project's dependencies.
  const resolved = resolveCapabilities(config)
  if (dependencies !== undefined) {
    for (const capability of CAPABILITIES) {
      const pkg = PLUGIN_PACKAGE[capability]
      const key = KEBAB[capability]
      const has = dependencies.includes(pkg)
      // haptics and storage are on by default; only an explicit true is a decision.
      const explicitOn = config.capabilities?.[capability] === true
      if (resolved[capability] && !has && explicitOn) {
        add(
          `capability-without-plugin-${key}`,
          'warning',
          `capabilities.${capability} is true but ${pkg} is not in package.json, so the app ships a handler${capability === 'health' ? ' and permissions' : ''} it does not use.`,
          `Add ${pkg} to the dependencies, or set "capabilities.${capability}" to false in wear.config.json.`,
          ['capabilities', capability],
          undefined,
          [
            {
              title: `Turn off capabilities.${capability}`,
              edits: [{ path: ['capabilities', capability], value: false }],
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
    }
    if (dependencies.includes(PLUGIN_PACKAGE.storage) && !resolved.secureStorage) {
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
    const prompts = [
      { capability: 'motion', key: 'motionUsageDescription', what: 'the motion sensors' },
      { capability: 'location', key: 'locationUsageDescription', what: "the watch's position" },
    ] as const
    for (const { capability, key, what } of prompts) {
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

const readDependencies = (projectDir: string): string[] | undefined => {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(projectDir, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>
      devDependencies?: Record<string, string>
    }
    return [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})]
  } catch {
    return undefined
  }
}

export type ConfigReview = { state: 'missing' } | { state: 'reviewed'; findings: Finding[] }

/** Reads the project and reviews it; an invalid configuration is itself a problem finding. */
export function reviewProject(
  projectDir: string,
  listTracked: TrackedFiles = gitTrackedFiles,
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
  return {
    state: 'reviewed',
    findings: reviewConfig({
      config,
      dependencies: readDependencies(projectDir),
      platforms: {
        watchos: fs.existsSync(path.join(projectDir, 'platforms', 'watchos')),
        wearos: fs.existsSync(path.join(projectDir, 'platforms', 'wearos')),
      },
      trackedFiles: listTracked(projectDir),
      unknownKeys: unknownConfigKeys(raw).map(unknown => ({
        message: describeUnknownKey(unknown),
        path: unknown.keys,
      })),
    }),
  }
}

const GROUPS: { level: FindingLevel; title: string; mark: () => string }[] = [
  { level: 'problem', title: 'Problems', mark: () => pc.red('✖') },
  { level: 'warning', title: 'Warnings', mark: () => pc.yellow('○') },
  { level: 'note', title: 'Notes', mark: () => pc.dim('·') },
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
}

const toolchainLines = (report: DoctorReport): string[] => [
  `${report.node.ok ? pc.green('✔') : pc.red('✖')} node ${report.node.version} (>= 20 required)`,
  ...report.checks.map(check => {
    const mark = check.ok ? pc.green('✔') : pc.yellow('○')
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
  const review = reviewProject(projectDir, deps.listTracked)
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
