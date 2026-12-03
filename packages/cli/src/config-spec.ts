import { code, markdownTable } from './markdown'

/**
 * `wear.config.json` described as data. The JSON Schema, the generated
 * reference, the unknown-key check and the validator's patterns all read this
 * one tree; `config-spec.spec.ts` and `config-spec.type-test.ts` fail when it
 * and `WearConfig` disagree. Plain data with no dependency on the generators.
 */

export type FieldType = 'string' | 'integer' | 'boolean' | 'object' | 'string[]'

export interface FieldSpec {
  readonly type: FieldType
  readonly required?: boolean
  /** The value the generators use when the key is absent. */
  readonly default?: string | number | boolean | readonly string[]
  /** Describes a default computed from other keys, when there is no fixed value. */
  readonly derivedDefault?: string
  /** One sentence. */
  readonly description: string
  /** ECMAScript regular expression the (string) value must match, unanchored unless it says so. */
  readonly pattern?: string
  readonly enum?: readonly string[]
  readonly minimum?: number
  readonly example?: string | number | boolean | readonly string[]
  /** Keys of an `object` field. */
  readonly fields?: Readonly<Record<string, FieldSpec>>
}

/** A string with at least one non-whitespace character. */
const NON_BLANK = '\\S'

export const CONFIG_SPEC = {
  appId: {
    type: 'string',
    required: true,
    description:
      'Reverse-DNS application id. It is the default for the watchOS bundle id and the Wear OS application id.',
    pattern: '^[a-zA-Z][a-zA-Z0-9]*(\\.[a-zA-Z][a-zA-Z0-9-]*)+$',
    example: 'com.example.mywatchapp',
  },
  appName: {
    type: 'string',
    required: true,
    description: 'Human readable app name shown on the watch.',
    pattern: NON_BLANK,
    example: 'My Watch App',
  },
  appDir: {
    type: 'string',
    required: true,
    description:
      'Directory, relative to the project, with the app source; `<appDir>/app.js` or `<appDir>/app.ts` is the entry. `wear init` writes `app`.',
    pattern: NON_BLANK,
    example: 'app',
  },
  version: {
    type: 'string',
    default: '1.0.0',
    description:
      'Marketing version, one to three dot-separated integers. It becomes MARKETING_VERSION on watchOS and versionName on Wear OS.',
    pattern: '^\\d+(\\.\\d+){0,2}$',
    example: '1.2.0',
  },
  build: {
    type: 'integer',
    default: 1,
    description:
      'Build number, a positive integer. It becomes CURRENT_PROJECT_VERSION on watchOS and versionCode on Wear OS, and must increase with each store upload.',
    minimum: 1,
    example: 7,
  },
  icon: {
    type: 'string',
    description:
      'Path, relative to the project, to a 1024x1024 PNG without an alpha channel, used as the app icon on both platforms. Without it a default icon is generated.',
    pattern: NON_BLANK,
    example: 'assets/icon.png',
  },
  watchos: {
    type: 'object',
    description: 'Apple watchOS settings.',
    fields: {
      bundleId: {
        type: 'string',
        derivedDefault: '`appId` in lower case',
        description:
          'Bundle identifier of the app in App Store Connect. The watch app inside it appends `.watchkitapp` and the UI test target appends `.uitests`.',
        pattern: '^[A-Za-z0-9-]+(\\.[A-Za-z0-9-]+)*$',
        example: 'com.example.mywatchapp',
      },
      deploymentTarget: {
        type: 'string',
        default: '9.0',
        description:
          'Minimum watchOS version, written to the generated Xcode project. The shell needs watchOS 9 or later.',
        pattern: '^(9|[1-9][0-9])(\\.[0-9]+){0,2}$',
        example: '10.0',
      },
      teamId: {
        type: 'string',
        description:
          'Apple Developer team that signs builds for a real watch; `--device` requires it and the CLI never picks a team on its own.',
        pattern: '^[A-Z0-9]{10}$',
        example: 'ABCDE12345',
      },
      usesNonExemptEncryption: {
        type: 'boolean',
        default: false,
        description:
          'Whether the app uses encryption that Apple does not exempt; HTTPS through URLSession is exempt. It is written as `ITSAppUsesNonExemptEncryption`, which spares the export-compliance questions on each upload.',
        example: false,
      },
      healthShareUsageDescription: {
        type: 'string',
        description:
          'Text of `NSHealthShareUsageDescription`, which the permission prompt shows when the app reads health data. Required when `capabilities.health` is true; say what the app reads and why.',
        pattern: NON_BLANK,
        example: 'Workouts reads your heart rate and energy burned during a workout.',
      },
      healthUpdateUsageDescription: {
        type: 'string',
        description:
          'Text of `NSHealthUpdateUsageDescription`, which the permission prompt shows when the app saves a workout to Health. Required when `capabilities.health` is true; say what the app saves and why.',
        pattern: NON_BLANK,
        example: 'Workouts saves your finished workouts to Health.',
      },
      motionUsageDescription: {
        type: 'string',
        description:
          'Text of `NSMotionUsageDescription`, which the permission prompt shows before the app reads steps or altitude. Required to generate the watchOS project with `capabilities.motion` on.',
        pattern: NON_BLANK,
        example: 'Counts your steps and tracks climbs during a session.',
      },
      locationUsageDescription: {
        type: 'string',
        description:
          'Text of `NSLocationWhenInUseUsageDescription`, which the permission prompt shows before the app reads its position. Required to generate the watchOS project with `capabilities.location` on.',
        pattern: NON_BLANK,
        example: 'Shows how far you have walked.',
      },
      signInWithApple: {
        type: 'boolean',
        default: false,
        description:
          'With `capabilities.signIn`, adds the Sign in with Apple entitlement (`com.apple.developer.applesignin`) to the watch app. The App ID needs the Sign in with Apple capability in the developer account first, or builds for a real watch fail. Off, `SignIn.signInWithPlatform` rejects on watchOS and web sign-in still works.',
        example: true,
      },
      sessionType: {
        type: 'string',
        enum: ['self-care', 'mindfulness', 'physical-therapy'],
        description:
          'The extended runtime session type of `capabilities.sessions`, chosen by what the app is for (App Review checks it): `self-care` (in front, up to 10 minutes), `mindfulness` (in front, up to 1 hour) or `physical-therapy` (also in the background, up to 1 hour). Required to generate the watchOS project with sessions on.',
        example: 'mindfulness',
      },
    },
  },
  wearos: {
    type: 'object',
    description: 'Google Wear OS settings.',
    fields: {
      applicationId: {
        type: 'string',
        derivedDefault: '`appId` in lower case, which must then be a valid Android id',
        description:
          'Gradle applicationId and namespace: dot-separated segments of letters, digits and underscores, each starting with a letter.',
        pattern: '^[a-zA-Z][a-zA-Z0-9_]*(\\.[a-zA-Z][a-zA-Z0-9_]*)+$',
        example: 'com.example.mywatchapp',
      },
      minSdkVersion: {
        type: 'integer',
        default: 30,
        minimum: 30,
        description:
          'Minimum Android API level (minSdk). The shell needs API 30 (Wear OS 3) or later.',
        example: 33,
      },
      targetSdkVersion: {
        type: 'integer',
        default: 35,
        description:
          'Android API level the app targets; the project also compiles against it. Google Play requires API 35 or higher for Wear OS apps. It cannot be lower than `minSdkVersion`.',
        minimum: 30,
        example: 35,
      },
      googleServicesFile: {
        type: 'string',
        description:
          'The google-services.json of the Firebase Android app for this application id, relative to the project or starting with `~`. Needed with `capabilities.push`; `wear sync` copies it into the Wear OS project.',
        example: 'firebase/google-services.json',
      },
      sessionDescription: {
        type: 'string',
        description:
          'What the foreground service of `capabilities.sessions` does, in a sentence; written as the special-use subtype that Google Play reviews. Required to generate the Wear OS project with sessions on.',
        pattern: NON_BLANK,
        example:
          'Keeps a breathing exercise the user started running and visible with the wrist down.',
      },
    },
  },
  capabilities: {
    type: 'object',
    description:
      'Platform capabilities. Each flag gates the native handler in the shell and the permissions or entitlements a real build needs.',
    fields: {
      haptics: {
        type: 'boolean',
        default: true,
        description:
          'Vibration through @wearjs/plugin-haptics; on Wear OS it adds the VIBRATE permission.',
        example: true,
      },
      storage: {
        type: 'boolean',
        default: true,
        description: 'Key-value storage through @wearjs/plugin-storage.',
        example: true,
      },
      health: {
        type: 'boolean',
        default: false,
        description:
          'Heart rate and workout streaming through @wearjs/plugin-health. On watchOS it adds the HealthKit capability, the workout-processing background mode and the two usage descriptions (`watchos.healthShareUsageDescription`, `watchos.healthUpdateUsageDescription`, both required). On Wear OS it adds the Health Services dependency, a foreground service for workouts and the permissions for the target API.',
        example: true,
      },
      secureStorage: {
        type: 'boolean',
        default: false,
        description:
          'String values kept by the platform keystore through @wearjs/plugin-secure-storage: Keychain Services on watchOS and an Android Keystore key on Wear OS. On Wear OS it also excludes the encrypted values from cloud backup and device transfer.',
        example: true,
      },
      phoneLink: {
        type: 'boolean',
        default: false,
        description:
          'Messages and shared state with a companion phone app through @wearjs/plugin-phone-link. On watchOS the iOS container becomes a companion iPhone app (WatchConnectivity) and the watch app keeps running without it. On Wear OS it adds a `phone` module with the same application id and signing (Data Layer).',
        example: true,
      },
      notifications: {
        type: 'boolean',
        default: false,
        description:
          'Local notifications through @wearjs/plugin-notifications: permission, immediate and scheduled notifications, actions and priority. On watchOS it adds the time-sensitive notifications entitlement; on Wear OS the notification permission, a boot receiver that re-arms scheduled notifications, and a notification icon.',
        example: true,
      },
      push: {
        type: 'boolean',
        default: false,
        description:
          'Push notifications through @wearjs/plugin-notifications: Notifications.registerForPush returns the device token, and a pushed notification reaches the same action listener as a local one. Turns on capabilities.notifications too. On watchOS it adds the aps-environment entitlement (APNs).',
        example: true,
      },
      sessions: {
        type: 'boolean',
        default: false,
        description:
          'A long-running task of the user (a timer, a breathing exercise) kept alive with the wrist down through @wearjs/plugin-sessions: an extended runtime session of `watchos.sessionType` on watchOS, a foreground service with an ongoing activity on Wear OS.',
        example: true,
      },
      motion: {
        type: 'boolean',
        default: false,
        description:
          'Accelerometer, gyroscope, step and altitude readings through @wearjs/plugin-motion, while the app is in front. On watchOS it adds NSMotionUsageDescription from `watchos.motionUsageDescription`; on Wear OS the activity-recognition permission for steps.',
        example: true,
      },
      location: {
        type: 'boolean',
        default: false,
        description:
          "The watch's position through @wearjs/plugin-location, while the app is in front. On watchOS it adds NSLocationWhenInUseUsageDescription from `watchos.locationUsageDescription`; on Wear OS the fine and coarse location permissions and the fused location provider.",
        example: true,
      },
      buttons: {
        type: 'boolean',
        default: false,
        description:
          "Presses of the watch's multifunction buttons through @wearjs/plugin-buttons, while the script listens. On Wear OS it adds androidx.wear:wear-input; watchOS gives apps no hardware buttons.",
        example: true,
      },
      speech: {
        type: 'boolean',
        default: false,
        description:
          'Spoken text and short cue sounds through @wearjs/plugin-speech. On watchOS AVSpeechSynthesizer and synthesized tones; on Wear OS TextToSpeech, with the text-to-speech service query in the manifest, and synthesized tones.',
        example: true,
      },
      signIn: {
        type: 'boolean',
        default: false,
        description:
          'Sign-in through @wearjs/plugin-sign-in. On watchOS Sign in with Apple (its entitlement only with `watchos.signInWithApple`) and OAuth in a web session on the watch; on Wear OS Credential Manager with Google accounts and saved passwords, and OAuth with the browser step on the phone (androidx.credentials, googleid and wear-phone-interactions).',
        example: true,
      },
      attestation: {
        type: 'boolean',
        default: false,
        description:
          "Evidence for the app's own server through @wearjs/plugin-attestation; nothing is verified on the watch. On watchOS App Attest keys, attestations and assertions and DeviceCheck tokens (DeviceCheck framework, no entitlement); on Wear OS Play Integrity standard requests (com.google.android.play:integrity).",
        example: true,
      },
    },
  },
  network: {
    type: 'object',
    description: "Network policy for the app's `fetch`. Release builds only reach HTTPS hosts.",
    fields: {
      allow: {
        type: 'string[]',
        default: [],
        description:
          'Host names (`api.example.com`) or subdomain wildcards (`*.example.com`) the app may reach, written without scheme, port or path. When empty, any HTTPS host is allowed.',
        example: ['api.example.com', '*.example.org'],
      },
    },
  },
  push: {
    type: 'object',
    description:
      'The keys that `wear push` uses to send a notification to the watch: APNs for watchOS, Firebase Cloud Messaging for Wear OS. The key files stay outside the project.',
    fields: {
      apnsKeyId: {
        type: 'string',
        description: 'The 10-character Key ID of an APNs authentication key.',
        pattern: '^[A-Z0-9]{10}$',
        example: 'ABC123DEFG',
      },
      apnsKeyPath: {
        type: 'string',
        derivedDefault: '`~/.wearjs/AuthKey_<apnsKeyId>.p8`',
        description:
          'The .p8 key file, outside the project; `~` is the home folder. The WEAR_APNS_KEY_PATH environment variable takes precedence.',
        example: '~/.wearjs/AuthKey_ABC123DEFG.p8',
      },
      fcmServiceAccountPath: {
        type: 'string',
        description:
          'The Firebase service account key (JSON) that `wear push` uses to send to Wear OS, outside the project; `~` is the home folder. The WEAR_FCM_SERVICE_ACCOUNT environment variable takes precedence.',
        example: '~/.wearjs/firebase-service-account.json',
      },
    },
  },
} as const satisfies Readonly<Record<string, FieldSpec>>

export const CONFIG_SCHEMA_PATH = './node_modules/@wearjs/cli/schema/wear.config.schema.json'

/** Editors read this key to find the schema; validation ignores it. */
export const SCHEMA_KEY = '$schema'

type Fields = Readonly<Record<string, FieldSpec>>

const rootFields = CONFIG_SPEC as Fields

/** The spec entry at a dotted path such as `watchos.teamId`. */
export function specAt(dotted: string): FieldSpec | undefined {
  let fields: Fields | undefined = rootFields
  let found: FieldSpec | undefined
  for (const key of dotted.split('.')) {
    found = fields?.[key]
    if (found === undefined) return undefined
    fields = found.fields
  }
  return found
}

/** Every dotted path in the spec, objects before their keys. */
export function specPaths(fields: Fields = rootFields, prefix = ''): string[] {
  return Object.entries(fields).flatMap(([key, field]) => [
    `${prefix}${key}`,
    ...(field.fields ? specPaths(field.fields, `${prefix}${key}.`) : []),
  ])
}

const fieldSchema = (field: FieldSpec): Record<string, unknown> => {
  const schema: Record<string, unknown> =
    field.type === 'string[]'
      ? { type: 'array', items: { type: 'string', minLength: 1 } }
      : { type: field.type }
  schema.description = field.description
  if (field.pattern !== undefined) schema.pattern = field.pattern
  if (field.enum !== undefined) schema.enum = field.enum
  if (field.minimum !== undefined) schema.minimum = field.minimum
  if (field.default !== undefined) schema.default = field.default
  if (field.example !== undefined) schema.examples = [field.example]
  if (field.fields) Object.assign(schema, objectSchema(field.fields))
  return schema
}

const objectSchema = (fields: Fields): Record<string, unknown> => {
  const required = Object.entries(fields)
    .filter(([, field]) => field.required)
    .map(([key]) => key)
  return {
    properties: Object.fromEntries(
      Object.entries(fields).map(([key, field]) => [key, fieldSchema(field)]),
    ),
    ...(required.length > 0 ? { required } : {}),
    additionalProperties: false,
  }
}

/** JSON Schema (draft 2020-12) for `wear.config.json`. */
export function configJsonSchema(): Record<string, unknown> {
  const body = objectSchema(rootFields) as { properties: Record<string, unknown> }
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'wear.config.json',
    description: 'Configuration of a wear.js project.',
    type: 'object',
    ...body,
    properties: {
      [SCHEMA_KEY]: {
        type: 'string',
        description: 'Location of this schema, read by editors and ignored by the CLI.',
      },
      ...body.properties,
    },
  }
}

const levenshtein = (a: string, b: string): number => {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(
        previous[j] + 1,
        row[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      )
    }
    previous = row
  }
  return previous[b.length]
}

/** The known key closest to `key`, when the two differ by a small edit. */
function closestKey(key: string, known: string[]): string | undefined {
  const lower = key.toLowerCase()
  const limit = Math.max(1, Math.min(2, Math.floor(key.length / 3)))
  let best: { key: string; distance: number } | undefined
  for (const candidate of known) {
    const distance = levenshtein(lower, candidate.toLowerCase())
    if (distance <= limit && (best === undefined || distance < best.distance)) {
      best = { key: candidate, distance }
    }
  }
  return best?.key
}

export interface UnknownConfigKey {
  /** Dotted path of the key, e.g. `watchos.teamID`. */
  path: string
  /** The same path as keys, e.g. `['watchos', 'teamID']`; a key may itself contain a dot. */
  keys: string[]
  /** The closest known key at that level, as a dotted path. */
  suggestion?: string
}

/** Keys at any level that the spec does not describe. `$schema` is allowed at the top. */
export function unknownConfigKeys(raw: unknown): UnknownConfigKey[] {
  const found: UnknownConfigKey[] = []
  const walk = (value: unknown, fields: Fields, prefix: string, parents: string[]): void => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return
    const known = Object.keys(fields)
    for (const [key, child] of Object.entries(value)) {
      if (prefix === '' && key === SCHEMA_KEY) continue
      const field = fields[key]
      if (field === undefined) {
        const close = closestKey(key, known)
        found.push({
          path: `${prefix}${key}`,
          keys: [...parents, key],
          ...(close !== undefined ? { suggestion: `${prefix}${close}` } : {}),
        })
      } else if (field.fields) {
        walk(child, field.fields, `${prefix}${key}.`, [...parents, key])
      }
    }
  }
  walk(raw, rootFields, '', [])
  return found
}

/** One line per unknown key, for CLI output. */
export const describeUnknownKey = (
  unknown: Pick<UnknownConfigKey, 'path' | 'suggestion'>,
): string =>
  `${unknown.path} is not a known wear.config.json key` +
  (unknown.suggestion ? `; did you mean "${unknown.suggestion}"?` : '')

const literal = (value: unknown): string => code(JSON.stringify(value))

const typeCell = (field: FieldSpec, path: string): string => {
  const base = field.type === 'object' ? `object, see \`${path}\` below` : field.type
  return field.required ? `${base}, required` : base
}

const defaultCell = (field: FieldSpec): string => {
  if (field.default !== undefined) return literal(field.default)
  return field.derivedDefault ?? ''
}

/** Markdown reference: one table per object level, nested keys written as `watchos.teamId`. */
export function renderConfigReference(): string {
  const sections: string[] = []
  const level = (title: string, fields: Fields, prefix: string): void => {
    const rows = Object.entries(fields).map(([key, field]) => [
      code(`${prefix}${key}`),
      typeCell(field, `${prefix}${key}`),
      defaultCell(field),
      field.description,
    ])
    sections.push(
      `### ${title}\n\n${markdownTable(['Key', 'Type', 'Default', 'Description'], rows)}`,
    )
    for (const [key, field] of Object.entries(fields)) {
      if (field.fields) level(code(`${prefix}${key}`), field.fields, `${prefix}${key}.`)
    }
  }
  level('Top-level keys', rootFields, '')
  return sections.join('\n\n')
}
