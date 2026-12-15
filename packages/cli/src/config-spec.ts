import { LINK_SCHEME_PATTERN } from './links'
import { code, markdownTable } from './markdown'
import {
  BUILTIN_CAPABILITIES,
  type CapabilityKey,
  type EmbeddedDescriptor,
} from './plugins/builtin'
import { BUILTIN_DESCRIPTORS } from './plugins/builtin.generated'
import type { ConfigKeySpec } from './plugins/descriptor'

/**
 * `wear.config.json` described as data. The JSON Schema, the generated
 * reference, the unknown-key check and the validator's patterns all read this
 * one tree; `config-spec.spec.ts` and `config-spec.type-test.ts` fail when it
 * and `WearConfig` disagree. Plain data with no dependency on the generators.
 *
 * The capability flags and the keys a plugin reads come from the built-in
 * plugin descriptors, embedded from the plugin packages (plugins/builtin.ts),
 * so they are described and checked whether a package is installed or not;
 * this tree places them.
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
  /** ECMAScript regular expression the (string) value, or each string of a list, must match; unanchored unless it says so. */
  readonly pattern?: string
  readonly enum?: readonly string[]
  readonly minimum?: number
  readonly example?: string | number | boolean | readonly string[]
  /** Keys of an `object` field. */
  readonly fields?: Readonly<Record<string, FieldSpec>>
  /**
   * An `object` field whose keys are free (package names): each value
   * follows this spec. The spec describes no key of the field itself.
   */
  readonly entries?: FieldSpec
  /** An `object` field that may hold keys beyond `fields`, which another source describes. */
  readonly open?: boolean
}

/** A string with at least one non-whitespace character. */
const NON_BLANK = '\\S'

const LINK_SCHEMES_DESCRIPTION =
  'Custom URL schemes whose links open the app (`myapp://open/run?id=r7`): lowercase letters, digits, `+`, `-` and `.`, starting with a letter; not `http`, `https`, or a scheme that starts with `wearjs`. On Wear OS each gets an intent filter on the activity, so an app that sends a `VIEW` intent with such a URI reaches the activity; a link reaches only a screen that declares `open`, which receives the query values as strings. The watchOS shell does not read links. Another app can claim the same scheme. Empty turns links off.'

type ConfigKeysOf<D> = D extends { readonly config: readonly (infer C)[] } ? C : never
type ConfigPathsOf<D> = ConfigKeysOf<D> extends { readonly path: infer P } ? P : never

/** A plugin's configuration key as a spec entry: the descriptor entry without its path and requirement. */
type PluginField<C> = {
  readonly [K in Exclude<keyof C, 'path' | 'requiredWhen' | 'requiredMessage'>]: C[K]
}

/** The spec entry of a key a built-in plugin declares. */
const pluginKey = <D extends EmbeddedDescriptor, const P extends string>(
  descriptor: D,
  path: P & ConfigPathsOf<D>,
): PluginField<Extract<ConfigKeysOf<D>, { readonly path: P }>> => {
  const entry = descriptor.config?.find(key => key.path === path)
  if (entry === undefined) throw new Error(`${descriptor.name} declares no key ${path}`)
  const omitted = new Set<keyof ConfigKeySpec>(['path', 'requiredWhen', 'requiredMessage'])
  return Object.fromEntries(
    Object.entries(entry).filter(([key]) => !omitted.has(key as keyof ConfigKeySpec)),
  ) as PluginField<Extract<ConfigKeysOf<D>, { readonly path: P }>>
}

const HEALTH = BUILTIN_DESCRIPTORS.health.descriptor
const LOCATION = BUILTIN_DESCRIPTORS.location.descriptor
const MOTION = BUILTIN_DESCRIPTORS.motion.descriptor
const NOTIFICATIONS = BUILTIN_DESCRIPTORS.notifications.descriptor
const SESSIONS = BUILTIN_DESCRIPTORS.sessions.descriptor
const SIGN_IN = BUILTIN_DESCRIPTORS['sign-in'].descriptor

/** The flag of a built-in capability: off unless its descriptor says otherwise. */
interface CapabilityField {
  readonly type: 'boolean'
  readonly default: boolean
  readonly description: string
  readonly example: true
}

/** One flag per built-in capability, in the order of the built-in table. */
const CAPABILITY_FIELDS = Object.fromEntries(
  BUILTIN_CAPABILITIES.map(capability => [
    capability.key,
    {
      type: 'boolean',
      default: capability.default,
      description: capability.description,
      example: true,
    },
  ]),
) as { readonly [K in CapabilityKey]: CapabilityField }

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
      'Path, relative to the project, to a 1024x1024 PNG without an alpha channel, used as the app icon on each platform. Without it a default icon is generated.',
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
      healthShareUsageDescription: pluginKey(HEALTH, 'watchos.healthShareUsageDescription'),
      healthUpdateUsageDescription: pluginKey(HEALTH, 'watchos.healthUpdateUsageDescription'),
      motionUsageDescription: pluginKey(MOTION, 'watchos.motionUsageDescription'),
      locationUsageDescription: pluginKey(LOCATION, 'watchos.locationUsageDescription'),
      signInWithApple: pluginKey(SIGN_IN, 'watchos.signInWithApple'),
      sessionType: pluginKey(SESSIONS, 'watchos.sessionType'),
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
        default: 36,
        description:
          'Android API level the app targets; the project compiles against it or a higher level. Google Play requires API 35 or higher for Wear OS apps. It cannot be lower than `minSdkVersion`. The phone module of phone-link targets at least API 36, the level Google Play requires for phone apps.',
        minimum: 30,
        example: 36,
      },
      engine: {
        type: 'string',
        enum: ['rhino', 'quickjs'],
        default: 'quickjs',
        description:
          'The engine the shell runs the app in. `quickjs` is the engine of the watchOS shell, as a prebuilt native library that the CLI ships for each ABI. `rhino` runs on the JVM and is planned for removal before 1.0.',
        example: 'quickjs',
      },
      googleServicesFile: pluginKey(NOTIFICATIONS, 'wearos.googleServicesFile'),
      sessionDescription: pluginKey(SESSIONS, 'wearos.sessionDescription'),
    },
  },
  capabilities: {
    type: 'object',
    description:
      'Platform capabilities. Each flag gates the native handler in the shell and the permissions or entitlements a real build needs.',
    fields: CAPABILITY_FIELDS,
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
  links: {
    type: 'object',
    description:
      'Links that open the app at a screen: URLs of the form `<scheme>://open/<route>?<key>=<value>…` with a scheme of the app.',
    fields: {
      schemes: {
        type: 'string[]',
        default: [],
        description: LINK_SCHEMES_DESCRIPTION,
        pattern: LINK_SCHEME_PATTERN,
        example: ['myapp'],
      },
    },
  },
  display: {
    type: 'object',
    description:
      'The always-on display: while the wrist is down and the app stays in front, the screen dims and keeps showing the app.',
    fields: {
      alwaysOn: {
        type: 'boolean',
        derivedDefault: 'on for watchOS, off for Wear OS',
        description:
          'Whether the app is shown on the dimmed screen: `true` turns it on and `false` turns it off, on watchOS and Wear OS. While dimmed the app runs its `onDim` and `onPause` hooks, and the shell draws its latest render each time the system updates the dimmed screen: on watchOS about once a second during a workout or audio session, otherwise about once a minute.',
        example: true,
      },
    },
  },
  plugins: {
    type: 'object',
    description:
      'Plugins from packages other than the built-in ones, by package name. A package listed in `dependencies` whose package.json names a `wear-plugin.json` is part of the generated projects only when its entry has `"enabled": true`.',
    entries: {
      type: 'object',
      open: true,
      description:
        "One plugin package: `enabled`, and the plugin's settings, which its `wear-plugin.json` declares under `config`.",
      fields: {
        enabled: {
          type: 'boolean',
          required: true,
          description:
            'Whether the plugin is part of the generated projects: its native sources, permissions and project entries.',
          example: true,
        },
      },
    },
  },
  phoneLink: {
    type: 'object',
    description: 'The phone app of `capabilities.phoneLink`.',
    fields: {
      phoneApp: {
        type: 'string',
        enum: ['generated', 'external'],
        default: 'generated',
        description:
          'Who makes the phone app. `generated`: wear.js writes it, as the iPhone app that carries the watch app (Companion/ of the watchOS project) and the `phone` module of the Wear OS project. `external`: the phone app is your own, such as a Capacitor app with `@wearjs/plugin-phone-link`; wear.js writes no phone app and installs none, and the watch app keeps the keys that pair it with a phone app. On the iPhone that app has the bundle id `watchos.bundleId` and embeds the watch app; on Android it has the application id `wearos.applicationId` and the signing key of the watch app.',
        example: 'external',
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

/** Every dotted path in the spec, objects before their keys; the free keys of `entries` are not paths. */
export function specPaths(fields: Fields = rootFields, prefix = ''): string[] {
  return Object.entries(fields).flatMap(([key, field]) => [
    `${prefix}${key}`,
    ...(field.fields ? specPaths(field.fields, `${prefix}${key}.`) : []),
  ])
}

const fieldSchema = (field: FieldSpec): Record<string, unknown> => {
  // The pattern of a list applies to each of its strings.
  const schema: Record<string, unknown> =
    field.type === 'string[]'
      ? {
          type: 'array',
          items: {
            type: 'string',
            minLength: 1,
            ...(field.pattern === undefined ? {} : { pattern: field.pattern }),
          },
        }
      : { type: field.type }
  schema.description = field.description
  if (field.pattern !== undefined && field.type !== 'string[]') schema.pattern = field.pattern
  if (field.enum !== undefined) schema.enum = field.enum
  if (field.minimum !== undefined) schema.minimum = field.minimum
  if (field.default !== undefined) schema.default = field.default
  if (field.example !== undefined) schema.examples = [field.example]
  if (field.fields) Object.assign(schema, objectSchema(field.fields, field.open === true))
  if (field.entries) schema.additionalProperties = fieldSchema(field.entries)
  return schema
}

const objectSchema = (fields: Fields, open = false): Record<string, unknown> => {
  const required = Object.entries(fields)
    .filter(([, field]) => field.required)
    .map(([key]) => key)
  return {
    properties: Object.fromEntries(
      Object.entries(fields).map(([key, field]) => [key, fieldSchema(field)]),
    ),
    ...(required.length > 0 ? { required } : {}),
    ...(open ? {} : { additionalProperties: false }),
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

/**
 * Keys at any level that the spec does not describe. `$schema` is allowed at
 * the top. The entries of `plugins` are not walked: a plugin's settings are
 * checked against its installed descriptor when a shell is generated.
 */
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

/** The placeholder of a free key in the reference: `plugins.<package>`. */
const ENTRY_KEY = '<package>'

const typeCell = (field: FieldSpec, path: string): string => {
  const base =
    field.type !== 'object'
      ? field.type
      : field.entries
        ? `object of objects, see \`${path}.${ENTRY_KEY}\` below`
        : `object, see \`${path}\` below`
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
      const entry = field.entries
      if (entry?.fields) {
        level(code(`${prefix}${key}.${ENTRY_KEY}`), entry.fields, `${prefix}${key}.${ENTRY_KEY}.`)
      }
    }
  }
  level('Top-level keys', rootFields, '')
  return sections.join('\n\n')
}
