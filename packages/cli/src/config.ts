import * as fs from 'fs'
import * as path from 'path'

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
