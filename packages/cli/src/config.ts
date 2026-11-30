import * as fs from 'fs'
import * as path from 'path'
import { allowEntryProblem } from './network-policy'

/** Mirrors `WearConfig` in @wearjs/core (kept dependency-free). */
export interface WearConfig {
  appId: string
  appName: string
  /** Directory with the app source; `<appDir>/app.js` is the entry. */
  appDir: string
  /** Marketing version shown in the stores, dotted numbers. Default `1.0.0`. */
  version?: string
  /** Build number, a positive integer that must grow with each upload. Default 1. */
  build?: number
  /** Path, relative to the project, to a 1024x1024 opaque PNG app icon. */
  icon?: string
  watchos?: {
    bundleId?: string
    deploymentTarget?: string
    /**
     * Apple Developer team that signs builds for a real watch (10
     * characters, shown in Xcode › Settings › Accounts and at
     * developer.apple.com › Account › Membership). Required for
     * `--device`; the CLI never picks a team on its own.
     */
    teamId?: string
  }
  wearos?: {
    applicationId?: string
    minSdkVersion?: number
    targetSdkVersion?: number
  }
  /**
   * Platform capabilities. Each flag gates both the native handler
   * registration in the shell and the permissions/entitlements a real build
   * needs. `haptics` and `storage` default to on; `health` is opt-in.
   */
  capabilities?: {
    /** Heart-rate / workout streaming via @wearjs/plugin-health. Default off. */
    health?: boolean
    /** Vibration via @wearjs/plugin-haptics (and the Wear OS VIBRATE permission). Default on. */
    haptics?: boolean
    /** Key-value storage via @wearjs/plugin-storage. Default on. */
    storage?: boolean
  }
  /**
   * Network policy for the app's `fetch`. Release builds only reach HTTPS
   * hosts; when `allow` is non-empty, only the listed hosts (`api.example.com`)
   * or subdomain wildcards (`*.example.com`) can be reached.
   */
  network?: {
    allow?: string[]
  }
}

export const CONFIG_FILE = 'wear.config.json'

export class ConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ConfigError'
  }
}

/** Apple Developer team ids are 10 uppercase letters and digits. */
const TEAM_ID_PATTERN = /^[A-Z0-9]{10}$/

const APP_ID_PATTERN = /^[a-zA-Z][a-zA-Z0-9]*(\.[a-zA-Z][a-zA-Z0-9-]*)+$/

/** Apple bundle ids: letters, digits, hyphens, dots; no empty segments. */
const BUNDLE_ID_PATTERN = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*$/

/** Android application ids and Kotlin packages: segments start with a letter; no hyphens. */
const ANDROID_ID_PATTERN = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/

/** CFBundleShortVersionString allows up to three dot-separated integers. */
const VERSION_PATTERN = /^\d+(\.\d+){0,2}$/

const CAPABILITY_KEYS = ['haptics', 'storage', 'health']

export const isValidAndroidId = (id: string): boolean => ANDROID_ID_PATTERN.test(id)

/** Hyphens become underscores; the result is a valid Android id when the rest is. */
export const suggestAndroidId = (id: string): string => id.replace(/-/g, '_')

export function validateConfig(raw: unknown): WearConfig {
  if (typeof raw !== 'object' || raw === null) {
    throw new ConfigError(`${CONFIG_FILE} must contain a JSON object`)
  }
  const config = raw as Partial<WearConfig>
  for (const field of ['appId', 'appName', 'appDir'] as const) {
    if (typeof config[field] !== 'string' || config[field].trim() === '') {
      throw new ConfigError(`${CONFIG_FILE} is missing required field "${field}"`)
    }
  }
  if (!APP_ID_PATTERN.test(config.appId as string)) {
    throw new ConfigError(
      `appId "${config.appId}" must be reverse-DNS, e.g. "com.example.mywatchapp"`,
    )
  }
  const version = config.version as unknown
  if (version !== undefined && (typeof version !== 'string' || !VERSION_PATTERN.test(version))) {
    throw new ConfigError(
      `version "${String(version)}" must be dotted numbers with up to three parts, e.g. "1.0.0"`,
    )
  }
  const build = config.build as unknown
  if (
    build !== undefined &&
    (typeof build !== 'number' || !Number.isSafeInteger(build) || build < 1)
  ) {
    throw new ConfigError(`build "${String(build)}" must be a positive integer, e.g. 1`)
  }
  const icon = config.icon as unknown
  if (icon !== undefined && (typeof icon !== 'string' || icon.trim() === '')) {
    throw new ConfigError('icon must be a path to a 1024x1024 PNG, relative to the project')
  }
  const teamId = config.watchos?.teamId
  if (teamId !== undefined && !TEAM_ID_PATTERN.test(teamId)) {
    throw new ConfigError(
      `watchos.teamId "${teamId}" must be a 10-character Apple Developer team id, e.g. "ABCDE12345"`,
    )
  }
  const bundleId = config.watchos?.bundleId
  if (bundleId !== undefined && !BUNDLE_ID_PATTERN.test(bundleId)) {
    throw new ConfigError(
      `watchos.bundleId "${bundleId}" may contain only letters, digits, hyphens and dots, e.g. "com.example.mywatchapp"`,
    )
  }
  const applicationId = config.wearos?.applicationId
  if (applicationId !== undefined && !isValidAndroidId(applicationId)) {
    throw new ConfigError(
      `wearos.applicationId "${applicationId}" must have dot-separated segments of letters, digits and underscores, each starting with a letter` +
        ` (no hyphens), e.g. "${suggestAndroidId(applicationId)}"`,
    )
  }
  const capabilities = config.capabilities as unknown
  if (capabilities !== undefined) {
    if (typeof capabilities !== 'object' || capabilities === null || Array.isArray(capabilities)) {
      throw new ConfigError('capabilities must be an object of boolean flags')
    }
    for (const [key, value] of Object.entries(capabilities)) {
      if (!CAPABILITY_KEYS.includes(key)) {
        throw new ConfigError(
          `capabilities.${key} is not a known capability (known: ${CAPABILITY_KEYS.join(', ')})`,
        )
      }
      if (typeof value !== 'boolean') {
        throw new ConfigError(`capabilities.${key} must be true or false`)
      }
    }
  }
  const allow = config.network?.allow
  if (allow !== undefined) {
    if (!Array.isArray(allow)) {
      throw new ConfigError('network.allow must be an array of host names')
    }
    for (const entry of allow) {
      const problem = allowEntryProblem(entry)
      if (problem !== undefined) {
        throw new ConfigError(`network.allow entry "${String(entry)}" ${problem}`)
      }
    }
  }
  return config as WearConfig
}

export function loadConfig(projectDir: string): WearConfig {
  const file = path.join(projectDir, CONFIG_FILE)
  if (!fs.existsSync(file)) {
    throw new ConfigError(`No ${CONFIG_FILE} found in ${projectDir}. Run "wear init" first.`)
  }
  let raw: unknown
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    throw new ConfigError(`${CONFIG_FILE} is not valid JSON: ${(error as Error).message}`)
  }
  return validateConfig(raw)
}

export function writeConfig(projectDir: string, config: WearConfig): string {
  const file = path.join(projectDir, CONFIG_FILE)
  fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`)
  return file
}
