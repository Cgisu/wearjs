import * as fs from 'fs'
import * as path from 'path'
import { CONFIG_SPEC, describeUnknownKey, unknownConfigKeys } from './config-spec'
import { linkSchemeProblem } from './links'
import { allowEntryProblem } from './network-policy'
import { BUILTIN_PACKAGES, type CapabilityKey } from './plugins/builtin'

/**
 * Shape of `wear.config.json` at the root of a wear.js project. The CLI is
 * its only reader; `CONFIG_SPEC` (config-spec.ts) and the JSON Schema follow
 * this type.
 */
export interface WearConfig {
  /** Location of the JSON Schema for editors; ignored by the CLI. */
  $schema?: string
  appId: string
  appName: string
  /** Directory with the app source; `<appDir>/app.js` or `<appDir>/app.ts` is the entry. */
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
    /**
     * Whether the app uses encryption beyond what Apple exempts (HTTPS through
     * URLSession is exempt). Written as ITSAppUsesNonExemptEncryption.
     */
    usesNonExemptEncryption?: boolean
    /** NSHealthShareUsageDescription; required when `capabilities.health` is on. */
    healthShareUsageDescription?: string
    /** NSHealthUpdateUsageDescription; required when `capabilities.health` is on. */
    healthUpdateUsageDescription?: string
    /** NSMotionUsageDescription; required for the watchOS shell when `capabilities.motion` is on. */
    motionUsageDescription?: string
    /** NSLocationWhenInUseUsageDescription; required for the watchOS shell when `capabilities.location` is on. */
    locationUsageDescription?: string
    /** Extended runtime session type; required for the watchOS shell when `capabilities.sessions` is on. */
    sessionType?: 'self-care' | 'mindfulness' | 'physical-therapy'
    /**
     * Adds the Sign in with Apple entitlement to the watch app when
     * `capabilities.signIn` is on. The App ID needs the capability in the
     * developer account first, or builds for a real watch fail. Default false.
     */
    signInWithApple?: boolean
  }
  wearos?: {
    applicationId?: string
    minSdkVersion?: number
    targetSdkVersion?: number
    /** Firebase google-services.json for push on Wear OS (relative to the project, or `~/…`). */
    googleServicesFile?: string
    /** Special-use subtype text of the session service; required for the Wear OS shell when `capabilities.sessions` is on. */
    sessionDescription?: string
  }
  /**
   * Platform capabilities. Each flag gates both the native handler
   * registration in the shell and the permissions/entitlements a real build
   * needs. The keys are the capability keys of the built-in plugin table
   * (plugins/builtin.ts); `haptics` and `storage` default to on, the rest are
   * opt-in, and `push` turns on `notifications`.
   */
  capabilities?: { [K in CapabilityKey]?: boolean }
  /**
   * Plugins from packages outside the built-in table, by package name. A
   * package is part of the generated projects only with `enabled: true`; the
   * entry's other keys are the plugin's settings, which its `wear-plugin.json`
   * declares.
   */
  plugins?: { [packageName: string]: PluginSettings }
  /**
   * Network policy for the app's `fetch`. Release builds only reach HTTPS
   * hosts; when `allow` is non-empty, only the listed hosts (`api.example.com`)
   * or subdomain wildcards (`*.example.com`) can be reached.
   */
  network?: {
    allow?: string[]
  }
  /**
   * Links that open the app at a screen: URLs of the app's own schemes, of
   * the form `<scheme>://open/<route>?<key>=<value>…`.
   */
  links?: {
    /** Custom URL schemes (`myapp`); empty or absent turns links off. */
    schemes?: string[]
  }
  /**
   * The always-on display: while the wrist is down and the app stays in
   * front, the screen dims and keeps showing the app.
   */
  display?: {
    /**
     * Whether the app is shown on the dimmed screen. Unset: on for watchOS,
     * off for Wear OS; `true` turns it on and `false` turns it off, on watchOS and Wear OS.
     */
    alwaysOn?: boolean
  }
  /** The phone app of `capabilities.phoneLink`. */
  phoneLink?: {
    /**
     * `generated` (default): wear.js writes the phone app, the iPhone app
     * that carries the watch app and the Android `phone` module. `external`:
     * the phone app is the developer's own (a Capacitor app with
     * `@wearjs/plugin-phone-link`, for one); wear.js writes no phone app and
     * the watch app keeps the keys that pair it with one.
     */
    phoneApp?: 'generated' | 'external'
  }
  /**
   * The APNs signing key `wear push` uses. Only its id and where the file is:
   * the key itself never belongs in the project.
   */
  push?: {
    apnsKeyId?: string
    apnsKeyPath?: string
    /** Firebase service account key for sending to Wear OS; outside the project. */
    fcmServiceAccountPath?: string
  }
}

/**
 * Whether wear.js writes the phone app of the phone link: true unless
 * `phoneLink.phoneApp` is `external`.
 */
export const phoneAppGenerated = (config: Pick<WearConfig, 'phoneLink'>): boolean =>
  config.phoneLink?.phoneApp !== 'external'

/** One entry of `plugins`: whether the package is on, and its settings. */
export interface PluginSettings {
  enabled: boolean
  [setting: string]: unknown
}

/** The `watchos` settings of {@link WearConfig} (developer.apple.com/watchos). */
export type WatchosConfig = NonNullable<WearConfig['watchos']>
/** The `wearos` settings of {@link WearConfig} (developer.android.com/wear). */
export type WearosConfig = NonNullable<WearConfig['wearos']>
/** The opt-in `capabilities` of {@link WearConfig}. */
export type WearCapabilities = NonNullable<WearConfig['capabilities']>
/** The `network` policy of {@link WearConfig}. */
export type WearNetworkConfig = NonNullable<WearConfig['network']>
/** The `display` settings of {@link WearConfig}. */
export type WearDisplayConfig = NonNullable<WearConfig['display']>
/** The `push` signing settings of {@link WearConfig}. */
export type WearPushConfig = NonNullable<WearConfig['push']>

export const CONFIG_FILE = 'wear.config.json'

/**
 * Whether a platform's shell shows the app on the dimmed always-on screen:
 * `display.alwaysOn` when set, otherwise on for watchOS (the platform's own
 * default) and off for Wear OS.
 */
export const alwaysOnFor = (config: WearConfig, platform: 'watchos' | 'wearos'): boolean =>
  config.display?.alwaysOn ?? platform === 'watchos'

/** A key, or an array index, on the way from the top of `wear.config.json` to a value. */
export type ConfigKeyPath = readonly (string | number)[]

/**
 * A change to `wear.config.json` that carries out a fix, for an editor to
 * offer: `value` sets the key (adding it, and the objects on the way, when it
 * is missing); `remove` deletes it.
 */
export type ConfigEdit =
  { path: ConfigKeyPath; value: unknown } | { path: ConfigKeyPath; remove: true }

export class ConfigError extends Error {
  /** The key the error is about, when there is one, e.g. `['watchos', 'teamId']`. */
  readonly path?: ConfigKeyPath
  /** What to do, one sentence, when the error knows more than "correct the file". */
  readonly fix?: string
  /** The edits that carry out `fix`, when they are mechanical. */
  readonly edits?: readonly ConfigEdit[]

  constructor(
    message: string,
    path?: ConfigKeyPath,
    remedy: { fix?: string; edits?: readonly ConfigEdit[] } = {},
  ) {
    super(message)
    this.name = 'ConfigError'
    if (path !== undefined) this.path = path
    if (remedy.fix !== undefined) this.fix = remedy.fix
    if (remedy.edits !== undefined) this.edits = remedy.edits
  }
}

/**
 * The start of the text a quick fix writes into a usage description that the
 * developer has to word. Text that starts with it is refused, so it never
 * reaches a build.
 */
export const USAGE_PLACEHOLDER_MARK = 'TODO:'

/** The placeholder of each usage description, for the edits that add a missing one. */
export const USAGE_PLACEHOLDERS = {
  healthShareUsageDescription: `${USAGE_PLACEHOLDER_MARK} say which health data the app reads and why`,
  healthUpdateUsageDescription: `${USAGE_PLACEHOLDER_MARK} say which workouts the app saves to Health and why`,
  motionUsageDescription: `${USAGE_PLACEHOLDER_MARK} say what the app reads from the motion sensors and why`,
  locationUsageDescription: `${USAGE_PLACEHOLDER_MARK} say why the app reads the watch's position`,
} as const

export type UsageDescriptionKey = keyof typeof USAGE_PLACEHOLDERS

export const isUsagePlaceholder = (text: string): boolean =>
  text.trim().startsWith(USAGE_PLACEHOLDER_MARK)

const placeholderError = (key: UsageDescriptionKey): ConfigError =>
  new ConfigError(
    `watchos.${key} still holds placeholder text: the permission prompt on the watch shows it.`,
    ['watchos', key],
    { fix: `Replace the text of "${key}" under "watchos" in ${CONFIG_FILE} with your own words.` },
  )

/** The patterns come from the spec so the JSON Schema and the validator cannot differ. */
const TEAM_ID_PATTERN = new RegExp(CONFIG_SPEC.watchos.fields.teamId.pattern)
const APP_ID_PATTERN = new RegExp(CONFIG_SPEC.appId.pattern)
const BUNDLE_ID_PATTERN = new RegExp(CONFIG_SPEC.watchos.fields.bundleId.pattern)
/** Android application ids and Kotlin packages: segments start with a letter; no hyphens. */
const ANDROID_ID_PATTERN = new RegExp(CONFIG_SPEC.wearos.fields.applicationId.pattern)
/** CFBundleShortVersionString allows up to three dot-separated integers. */
const VERSION_PATTERN = new RegExp(CONFIG_SPEC.version.pattern)
const DEPLOYMENT_TARGET_PATTERN = new RegExp(CONFIG_SPEC.watchos.fields.deploymentTarget.pattern)
const APNS_KEY_ID_PATTERN = new RegExp(CONFIG_SPEC.push.fields.apnsKeyId.pattern)
const MIN_API_LEVEL = CONFIG_SPEC.wearos.fields.minSdkVersion.minimum

const CAPABILITY_KEYS = Object.keys(CONFIG_SPEC.capabilities.fields)

export const HEALTH_USAGE_KEYS = [
  'healthShareUsageDescription',
  'healthUpdateUsageDescription',
] as const

/**
 * Whether a project has the watchOS platform: `platforms/watchos` exists. The
 * one place that decides it. A key under `watchos` that a capability makes
 * required (the permission texts, the session type) is required only then,
 * or when the command at work generates the watchOS project; a project with
 * no platform yet counts as one without watchOS.
 */
export const projectHasWatchos = (projectDir: string): boolean =>
  fs.existsSync(path.join(projectDir, 'platforms', 'watchos'))

/** What the checks of a configuration depend on besides its text. */
export interface ValidateOptions {
  /**
   * Whether the project has watchOS, which makes the texts of the watchOS
   * permission prompts required. Default: true, the strict reading.
   */
  watchos?: boolean
}

/**
 * HealthKit makes the app fail App Review without usage descriptions, so the
 * text comes from the developer; the CLI does not make one up. Without
 * watchOS (`watchos: false`) a missing text is no error; a text that is
 * there is still checked.
 */
export function requireHealthUsageDescriptions(
  config: Partial<WearConfig>,
  options: ValidateOptions = {},
): void {
  const missing =
    options.watchos === false
      ? []
      : HEALTH_USAGE_KEYS.filter(key => {
          const text = config.watchos?.[key]
          return typeof text !== 'string' || text.trim() === ''
        })
  const [key] = missing
  if (key !== undefined) {
    throw new ConfigError(
      `capabilities.health is true, so watchos.${key} is required: the permission prompt on the watch shows this text and App Review rejects an app without it. ` +
        `Add "${key}" under "watchos" in ${CONFIG_FILE}, saying what the app reads or saves and why.`,
      ['watchos', key],
      {
        fix: `Add ${missing.map(name => `"${name}"`).join(' and ')} under "watchos" in ${CONFIG_FILE}, saying what the app reads or saves and why.`,
        edits: missing.map(name => ({ path: ['watchos', name], value: USAGE_PLACEHOLDERS[name] })),
      },
    )
  }
  for (const name of HEALTH_USAGE_KEYS) {
    const text = config.watchos?.[name]
    if (typeof text === 'string' && isUsagePlaceholder(text)) {
      throw placeholderError(name)
    }
  }
}

export const isValidAndroidId = (id: string): boolean => ANDROID_ID_PATTERN.test(id)

/** Hyphens become underscores; the result is a valid Android id when the rest is. */
export const suggestAndroidId = (id: string): string => id.replace(/-/g, '_')

export function validateConfig(raw: unknown, options: ValidateOptions = {}): WearConfig {
  if (typeof raw !== 'object' || raw === null) {
    throw new ConfigError(`${CONFIG_FILE} must contain a JSON object`)
  }
  const config = raw as Partial<WearConfig>
  for (const field of ['appId', 'appName', 'appDir'] as const) {
    if (typeof config[field] !== 'string' || config[field].trim() === '') {
      throw new ConfigError(`${CONFIG_FILE} is missing required field "${field}"`, [field])
    }
  }
  if (!APP_ID_PATTERN.test(config.appId as string)) {
    throw new ConfigError(
      `appId "${config.appId}" must be reverse-DNS, e.g. "com.example.mywatchapp"`,
      ['appId'],
    )
  }
  const version = config.version as unknown
  if (version !== undefined && (typeof version !== 'string' || !VERSION_PATTERN.test(version))) {
    throw new ConfigError(
      `version "${String(version)}" must be dotted numbers with up to three parts, e.g. "1.0.0"`,
      ['version'],
    )
  }
  const build = config.build as unknown
  if (
    build !== undefined &&
    (typeof build !== 'number' || !Number.isSafeInteger(build) || build < 1)
  ) {
    throw new ConfigError(`build "${String(build)}" must be a positive integer, e.g. 1`, ['build'])
  }
  const icon = config.icon as unknown
  if (icon !== undefined && (typeof icon !== 'string' || icon.trim() === '')) {
    throw new ConfigError('icon must be a path to a 1024x1024 PNG, relative to the project', [
      'icon',
    ])
  }
  for (const section of [
    'watchos',
    'wearos',
    'network',
    'links',
    'display',
    'phoneLink',
    'push',
  ] as const) {
    const value = config[section] as unknown
    if (
      value !== undefined &&
      (typeof value !== 'object' || value === null || Array.isArray(value))
    ) {
      throw new ConfigError(`${section} must be an object`, [section])
    }
  }
  // These values are written into project.yml and build.gradle as they are.
  const deploymentTarget = config.watchos?.deploymentTarget as unknown
  if (
    deploymentTarget !== undefined &&
    (typeof deploymentTarget !== 'string' || !DEPLOYMENT_TARGET_PATTERN.test(deploymentTarget))
  ) {
    throw new ConfigError(
      `watchos.deploymentTarget "${String(deploymentTarget)}" must be a watchOS version of 10 or later, e.g. "10.0"`,
      ['watchos', 'deploymentTarget'],
    )
  }
  for (const key of ['minSdkVersion', 'targetSdkVersion'] as const) {
    const level = config.wearos?.[key] as unknown
    if (
      level !== undefined &&
      (typeof level !== 'number' || !Number.isSafeInteger(level) || level < MIN_API_LEVEL)
    ) {
      throw new ConfigError(
        `wearos.${key} "${String(level)}" must be an Android API level of ${MIN_API_LEVEL} or higher, e.g. 35`,
        ['wearos', key],
      )
    }
  }
  const minSdk = config.wearos?.minSdkVersion ?? CONFIG_SPEC.wearos.fields.minSdkVersion.default
  const targetSdk =
    config.wearos?.targetSdkVersion ?? CONFIG_SPEC.wearos.fields.targetSdkVersion.default
  if (targetSdk < minSdk) {
    throw new ConfigError(
      `wearos.targetSdkVersion ${targetSdk} cannot be lower than wearos.minSdkVersion ${minSdk}`,
      ['wearos', 'targetSdkVersion'],
    )
  }
  const teamId = config.watchos?.teamId as unknown
  if (teamId !== undefined && (typeof teamId !== 'string' || !TEAM_ID_PATTERN.test(teamId))) {
    throw new ConfigError(
      `watchos.teamId "${teamId}" must be a 10-character Apple Developer team id, e.g. "ABCDE12345"`,
      ['watchos', 'teamId'],
    )
  }
  const encryption = config.watchos?.usesNonExemptEncryption as unknown
  if (encryption !== undefined && typeof encryption !== 'boolean') {
    throw new ConfigError('watchos.usesNonExemptEncryption must be true or false', [
      'watchos',
      'usesNonExemptEncryption',
    ])
  }
  const signInWithApple = config.watchos?.signInWithApple as unknown
  if (signInWithApple !== undefined && typeof signInWithApple !== 'boolean') {
    throw new ConfigError('watchos.signInWithApple must be true or false', [
      'watchos',
      'signInWithApple',
    ])
  }
  for (const key of HEALTH_USAGE_KEYS) {
    const text = config.watchos?.[key] as unknown
    if (text !== undefined && (typeof text !== 'string' || text.trim() === '')) {
      throw new ConfigError(`watchos.${key} must be a non-empty string`, ['watchos', key])
    }
  }
  const bundleId = config.watchos?.bundleId as unknown
  if (
    bundleId !== undefined &&
    (typeof bundleId !== 'string' || !BUNDLE_ID_PATTERN.test(bundleId))
  ) {
    throw new ConfigError(
      `watchos.bundleId "${bundleId}" may contain only letters, digits, hyphens and dots, e.g. "com.example.mywatchapp"`,
      ['watchos', 'bundleId'],
    )
  }
  const applicationId = config.wearos?.applicationId as unknown
  if (applicationId !== undefined && typeof applicationId !== 'string') {
    throw new ConfigError('wearos.applicationId must be a string, e.g. "com.example.mywatchapp"', [
      'wearos',
      'applicationId',
    ])
  }
  if (applicationId !== undefined && !isValidAndroidId(applicationId)) {
    throw new ConfigError(
      `wearos.applicationId "${applicationId}" must have dot-separated segments of letters, digits and underscores, each starting with a letter` +
        ` (no hyphens), e.g. "${suggestAndroidId(applicationId)}"`,
      ['wearos', 'applicationId'],
    )
  }
  const capabilities = config.capabilities as unknown
  if (capabilities !== undefined) {
    if (typeof capabilities !== 'object' || capabilities === null || Array.isArray(capabilities)) {
      throw new ConfigError('capabilities must be an object of boolean flags', ['capabilities'])
    }
    for (const [key, value] of Object.entries(capabilities)) {
      if (!CAPABILITY_KEYS.includes(key)) {
        throw new ConfigError(
          `capabilities.${key} is not a known capability (known: ${CAPABILITY_KEYS.join(', ')})`,
          ['capabilities', key],
        )
      }
      if (typeof value !== 'boolean') {
        throw new ConfigError(`capabilities.${key} must be true or false`, ['capabilities', key])
      }
    }
  }
  const plugins = config.plugins as unknown
  if (plugins !== undefined) {
    if (typeof plugins !== 'object' || plugins === null || Array.isArray(plugins)) {
      throw new ConfigError('plugins must be an object with one entry per plugin package', [
        'plugins',
      ])
    }
    for (const [name, entry] of Object.entries(plugins)) {
      if ((BUILTIN_PACKAGES as readonly string[]).includes(name)) {
        throw new ConfigError(
          `plugins["${name}"]: ${name} is a built-in plugin, which a key under "capabilities" turns on`,
          ['plugins', name],
        )
      }
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
        throw new ConfigError(`plugins["${name}"] must be an object such as { "enabled": true }`, [
          'plugins',
          name,
        ])
      }
      if (typeof (entry as { enabled?: unknown }).enabled !== 'boolean') {
        throw new ConfigError(`plugins["${name}"].enabled must be true or false`, [
          'plugins',
          name,
          'enabled',
        ])
      }
    }
  }
  if (config.capabilities?.health === true) requireHealthUsageDescriptions(config, options)
  if (config.capabilities?.push === true && config.capabilities?.notifications === false) {
    throw new ConfigError(
      'capabilities.push needs capabilities.notifications: remove "notifications": false from wear.config.json',
      ['capabilities', 'push'],
      {
        fix: `Remove "notifications": false from "capabilities" in ${CONFIG_FILE}.`,
        edits: [{ path: ['capabilities', 'notifications'], remove: true }],
      },
    )
  }
  const apnsKeyId = config.push?.apnsKeyId as unknown
  if (
    apnsKeyId !== undefined &&
    (typeof apnsKeyId !== 'string' || !APNS_KEY_ID_PATTERN.test(apnsKeyId))
  ) {
    throw new ConfigError(
      `push.apnsKeyId "${String(apnsKeyId)}" must be the 10-character Key ID of an APNs key, e.g. "ABC123DEFG"`,
      ['push', 'apnsKeyId'],
    )
  }
  const apnsKeyPath = config.push?.apnsKeyPath as unknown
  if (apnsKeyPath !== undefined && (typeof apnsKeyPath !== 'string' || apnsKeyPath.trim() === '')) {
    throw new ConfigError('push.apnsKeyPath must be a path to the .p8 key file', [
      'push',
      'apnsKeyPath',
    ])
  }
  const serviceAccount = config.push?.fcmServiceAccountPath as unknown
  if (
    serviceAccount !== undefined &&
    (typeof serviceAccount !== 'string' || serviceAccount.trim() === '')
  ) {
    throw new ConfigError(
      'push.fcmServiceAccountPath must be a path to the service account JSON file',
      ['push', 'fcmServiceAccountPath'],
    )
  }
  // Earlier versions chose the engine with `wearos.engine`. A leftover
  // "quickjs" says what the shell does and is an unknown key like any other.
  const engine = (config.wearos as { engine?: unknown } | undefined)?.engine
  if (engine !== undefined && engine !== 'quickjs') {
    throw new ConfigError(
      `wearos.engine "${String(engine)}" is not supported: the engine is no longer a setting, and the Wear OS shell runs the app in QuickJS. Remove "engine" under "wearos" in wear.config.json, then run "wear sync".`,
      ['wearos', 'engine'],
      {
        fix: 'Remove "engine" under "wearos" in wear.config.json, then run "wear sync".',
        edits: [{ path: ['wearos', 'engine'], remove: true }],
      },
    )
  }
  const phoneApp = config.phoneLink?.phoneApp as unknown
  const phoneApps = CONFIG_SPEC.phoneLink.fields.phoneApp.enum as readonly string[]
  if (phoneApp !== undefined && (typeof phoneApp !== 'string' || !phoneApps.includes(phoneApp))) {
    throw new ConfigError(
      `phoneLink.phoneApp "${String(phoneApp)}" must be one of ${phoneApps.join(', ')}`,
      ['phoneLink', 'phoneApp'],
    )
  }
  const sessionType = config.watchos?.sessionType as unknown
  const sessionTypes = CONFIG_SPEC.watchos.fields.sessionType.enum as readonly string[]
  if (
    sessionType !== undefined &&
    (typeof sessionType !== 'string' || !sessionTypes.includes(sessionType))
  ) {
    throw new ConfigError(
      `watchos.sessionType "${String(sessionType)}" must be one of ${sessionTypes.join(', ')}`,
      ['watchos', 'sessionType'],
    )
  }
  const motionText = config.watchos?.motionUsageDescription as unknown
  if (motionText !== undefined && (typeof motionText !== 'string' || motionText.trim() === '')) {
    throw new ConfigError('watchos.motionUsageDescription must be a non-empty string', [
      'watchos',
      'motionUsageDescription',
    ])
  }
  if (typeof motionText === 'string' && isUsagePlaceholder(motionText)) {
    throw placeholderError('motionUsageDescription')
  }
  const locationText = config.watchos?.locationUsageDescription as unknown
  if (
    locationText !== undefined &&
    (typeof locationText !== 'string' || locationText.trim() === '')
  ) {
    throw new ConfigError('watchos.locationUsageDescription must be a non-empty string', [
      'watchos',
      'locationUsageDescription',
    ])
  }
  if (typeof locationText === 'string' && isUsagePlaceholder(locationText)) {
    throw placeholderError('locationUsageDescription')
  }
  const sessionDescription = config.wearos?.sessionDescription as unknown
  if (
    sessionDescription !== undefined &&
    (typeof sessionDescription !== 'string' || sessionDescription.trim() === '')
  ) {
    throw new ConfigError('wearos.sessionDescription must be a sentence describing the session', [
      'wearos',
      'sessionDescription',
    ])
  }
  const googleServices = config.wearos?.googleServicesFile as unknown
  if (
    googleServices !== undefined &&
    (typeof googleServices !== 'string' || googleServices.trim() === '')
  ) {
    throw new ConfigError('wearos.googleServicesFile must be a path to google-services.json', [
      'wearos',
      'googleServicesFile',
    ])
  }
  const alwaysOn = config.display?.alwaysOn as unknown
  if (alwaysOn !== undefined && typeof alwaysOn !== 'boolean') {
    throw new ConfigError('display.alwaysOn must be true or false', ['display', 'alwaysOn'])
  }
  const allow = config.network?.allow
  if (allow !== undefined) {
    if (!Array.isArray(allow)) {
      throw new ConfigError('network.allow must be an array of host names', ['network', 'allow'])
    }
    for (const [index, entry] of allow.entries()) {
      const problem = allowEntryProblem(entry)
      if (problem !== undefined) {
        throw new ConfigError(`network.allow entry "${String(entry)}" ${problem}`, [
          'network',
          'allow',
          index,
        ])
      }
    }
  }
  const schemes = (config.links as { schemes?: unknown } | undefined)?.schemes
  if (schemes !== undefined) {
    if (!Array.isArray(schemes)) {
      throw new ConfigError('links.schemes must be an array of URL schemes, e.g. ["myapp"]', [
        'links',
        'schemes',
      ])
    }
    for (const [index, entry] of schemes.entries()) {
      const problem = linkSchemeProblem(entry)
      if (problem !== undefined) {
        throw new ConfigError(`links.schemes entry "${String(entry)}" ${problem}`, [
          'links',
          'schemes',
          index,
        ])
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
  return validateConfig(raw, { watchos: projectHasWatchos(projectDir) })
}

export function writeConfig(projectDir: string, config: WearConfig): string {
  const file = path.join(projectDir, CONFIG_FILE)
  fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`)
  return file
}

/**
 * One line per key in `wear.config.json` that the spec does not describe.
 * Loading stays tolerant, so these are warnings. Empty when the file is
 * missing or is not valid JSON; `loadConfig` reports those.
 */
export function configWarnings(projectDir: string): string[] {
  const file = path.join(projectDir, CONFIG_FILE)
  try {
    return unknownConfigKeys(JSON.parse(fs.readFileSync(file, 'utf8'))).map(describeUnknownKey)
  } catch {
    return []
  }
}
