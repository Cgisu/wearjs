import * as fs from 'fs'
import * as path from 'path'
import { allowEntryProblem } from './network-policy'

/** Mirrors `WearConfig` in @wearjs/core (kept dependency-free). */
export interface WearConfig {
  appId: string
  appName: string
  /** Directory with the app source; `<appDir>/app.js` is the entry. */
  appDir: string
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
   * Opt-in platform capabilities. Each flag gates both the native handler
   * registration in the shell and the permissions/entitlements a real build
   * needs — off by default so apps carry only what they use.
   */
  capabilities?: {
    /** Heart-rate / workout streaming via @wearjs/plugin-health. */
    health?: boolean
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
