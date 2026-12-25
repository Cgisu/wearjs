import { isBackgroundMode, unknownBackgroundMode } from './background-modes'
import type { WearPluginDescriptor, When } from './descriptor'

/**
 * The check of a `wear-plugin.json`. The format is closed: a key the CLI does
 * not know is an error, so a descriptor written for a newer CLI is refused
 * instead of half applied. Every text that reaches a project file has a
 * pattern that keeps it a name, so no descriptor writes text of its own into
 * a manifest, a Gradle script or `project.yml`.
 *
 * Fields marked first-party are refused in a descriptor of any other package.
 * Any object other than a condition may carry `$comment`, a note for the
 * reader that the CLI ignores.
 */

/** A descriptor that does not pass, with one line per problem. */
export class DescriptorError extends Error {
  constructor(
    readonly source: string,
    readonly problems: readonly string[],
  ) {
    super(`${source} is not a valid wear-plugin.json:\n${problems.map(p => `  ${p}`).join('\n')}`)
    this.name = 'DescriptorError'
  }
}

/** The shape of a value. */
export type Shape =
  | { readonly type: 'string'; readonly pattern?: RegExp; readonly enum?: readonly string[] }
  | { readonly type: 'text' }
  | { readonly type: 'integer'; readonly minimum?: number }
  | { readonly type: 'number' }
  | { readonly type: 'boolean' }
  | { readonly type: 'literal'; readonly value: number }
  | { readonly type: 'array'; readonly items: Shape; readonly minItems?: number }
  | { readonly type: 'object'; readonly fields: Readonly<Record<string, Field>> }
  | { readonly type: 'union'; readonly options: readonly Shape[]; readonly label: string }
  | { readonly type: 'when' }

export interface Field {
  readonly shape: Shape
  readonly required?: boolean
  /** Only a built-in plugin of the CLI may use the field. */
  readonly firstParty?: boolean
}

const str = (pattern?: RegExp, values?: readonly string[]): Shape => ({
  type: 'string',
  ...(pattern ? { pattern } : {}),
  ...(values ? { enum: values } : {}),
})
const TEXT: Shape = { type: 'text' }
const BOOL: Shape = { type: 'boolean' }
const list = (items: Shape, minItems?: number): Shape => ({
  type: 'array',
  items,
  ...(minItems === undefined ? {} : { minItems }),
})
const obj = (fields: Record<string, Field | Shape>): Shape => ({
  type: 'object',
  fields: Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [
      key,
      'shape' in value ? value : { shape: value },
    ]),
  ),
})
const req = (shape: Shape): Field => ({ shape, required: true })
const first = (shape: Shape): Field => ({ shape, firstParty: true })
const WHEN: Shape = { type: 'when' }

/** A Java-style dotted name: `android.permission.VIBRATE`. */
const DOTTED = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/
/** A fully qualified Kotlin class: `wearjs.shell.WearHealthPlugin`. */
export const KOTLIN_CLASS = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*\.[A-Z][A-Za-z0-9_]*$/
/** A Swift type name. */
export const SWIFT_TYPE = /^[A-Za-z_][A-Za-z0-9_]*$/
/** A JavaScript identifier of the package entry. */
const JS_NAME = /^[A-Za-z_$][A-Za-z0-9_$]*$/
/** A file inside the package's native folder: `native/wearos/tests/WearHealthModelTest.kt`. */
export const NATIVE_FILE = /^native\/(watchos|wearos)(\/[A-Za-z0-9_][A-Za-z0-9_.-]*)+$/
/** A configuration key of a built-in plugin: `watchos.motionUsageDescription`. */
const PLATFORM_KEY = /^(watchos|wearos)\.[a-z][A-Za-z0-9]*$/
/** A configuration key name: `usageDescription`. */
const KEY_NAME = /^[a-z][A-Za-z0-9]*$/
/** A Gradle dependency: `group:artifact`, then the version. */
const NOTATION = /^[A-Za-z0-9_.-]+:[A-Za-z0-9_.-]+(:[A-Za-z0-9_.-]+)?$/

const PLIST_CONFIG = obj({ config: req(str()) })

const NATIVE_FILE_SHAPE = obj({ from: req(str(NATIVE_FILE)), when: WHEN })

const DESCRIPTOR_SHAPE: Shape = obj({
  $schema: str(),
  descriptor: req({ type: 'literal', value: 1 }),
  name: req(str(/^[A-Z][A-Za-z0-9]{1,39}$/)),
  capabilities: req(
    list(
      obj({
        key: req(str(/^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$|^[a-z][A-Za-z0-9]*$/)),
        description: req(TEXT),
        default: first(BOOL),
        enables: list(str()),
      }),
      1,
    ),
  ),
  config: list(
    obj({
      path: req(str()),
      type: req(str(undefined, ['string', 'integer', 'boolean', 'string[]'])),
      description: req(TEXT),
      pattern: TEXT,
      enum: list(TEXT),
      minimum: { type: 'number' },
      default: {
        type: 'union',
        label: 'a string, a number, a boolean or a list of strings',
        options: [TEXT, { type: 'number' }, BOOL, list(TEXT)],
      },
      example: {
        type: 'union',
        label: 'a string, a number, a boolean or a list of strings',
        options: [TEXT, { type: 'number' }, BOOL, list(TEXT)],
      },
      requiredWhen: WHEN,
      requiredMessage: TEXT,
    }),
  ),
  js: req(obj({ api: req(str(JS_NAME)), dev: str(JS_NAME), failures: str(JS_NAME) })),
  constants: list(
    obj({
      name: req(str(/^[a-z][A-Za-z0-9]{0,39}$/)),
      type: req(str(undefined, ['boolean', 'integer', 'string'])),
      from: req(obj({ config: req(str()) })),
      default: {
        type: 'union',
        label: 'a boolean, a number or a string',
        options: [BOOL, { type: 'number' }, TEXT],
      },
    }),
  ),
  watchos: req(
    obj({
      plugin: req(str(SWIFT_TYPE)),
      launch: BOOL,
      sources: req(list(NATIVE_FILE_SHAPE)),
      testable: first(list(NATIVE_FILE_SHAPE)),
      tests: list(NATIVE_FILE_SHAPE),
      infoPlist: list(
        obj({
          key: req(str(/^[A-Za-z][A-Za-z0-9_-]*$/)),
          value: req({
            type: 'union',
            label: 'a boolean, a string, a list of strings or { "config": <key> }',
            options: [BOOL, TEXT, list(TEXT), PLIST_CONFIG],
          }),
          when: WHEN,
        }),
      ),
      backgroundModes: list(
        obj({
          mode: req({
            type: 'union',
            label: 'a mode name or { "config": <key> }',
            options: [str(/^[a-z][a-z0-9-]*$/), PLIST_CONFIG],
          }),
          when: WHEN,
        }),
      ),
      entitlements: list(
        obj({
          key: req(str(/^[A-Za-z][A-Za-z0-9._-]*$/)),
          value: req({
            type: 'union',
            label: 'a boolean, a string or a list of strings',
            options: [BOOL, TEXT, list(TEXT)],
          }),
          when: WHEN,
        }),
      ),
      privacy: list(
        obj({
          category: req(str(/^NSPrivacyAccessedAPICategory[A-Za-z]+$/)),
          reasons: req(list(str(/^[A-Z0-9]{4}\.[0-9]+$/), 1)),
          when: WHEN,
        }),
      ),
      minimumDeploymentTarget: str(/^[0-9]+(\.[0-9]+){0,2}$/),
      hostFeatures: first(
        list({
          type: 'union',
          label: '"companionApp" or { "feature": "companionApp", "when": … }',
          options: [
            str(undefined, ['companionApp']),
            obj({ feature: req(str(undefined, ['companionApp'])), when: req(WHEN) }),
          ],
        }),
      ),
    }),
  ),
  wearos: req(
    obj({
      plugin: req(str(KOTLIN_CLASS)),
      sources: req(list(NATIVE_FILE_SHAPE)),
      tests: list(NATIVE_FILE_SHAPE),
      resources: list(
        obj({
          from: req(str(NATIVE_FILE)),
          to: req(str(/^[a-z]+(-[A-Za-z0-9]+)*\/[a-z0-9_]+\.[a-z]+$/)),
          when: WHEN,
        }),
      ),
      resourcePrefix: str(/^[a-z][a-z0-9]{2,15}_$/),
      permissions: list(
        obj({
          name: req(str(DOTTED)),
          maxSdkVersion: { type: 'integer', minimum: 1 },
          when: WHEN,
          comment: TEXT,
        }),
      ),
      features: list(obj({ name: req(str(DOTTED)), required: req(BOOL), when: WHEN })),
      queries: list(obj({ intentAction: req(str(DOTTED)), comment: TEXT })),
      components: list(
        obj({
          kind: req(str(undefined, ['service', 'receiver'])),
          name: req(str(KOTLIN_CLASS)),
          exported: req(BOOL),
          foregroundServiceType: str(/^[A-Za-z]+(\|[A-Za-z]+)*$/),
          intentFilters: list(
            obj({
              actions: req(list(str(DOTTED), 1)),
              data: obj({
                scheme: req(str(/^[a-z][a-z0-9+.-]*$/)),
                host: str(/^(\*|[A-Za-z0-9.-]+)$/),
                pathPrefix: str(/^\/[A-Za-z0-9/_.-]*$/),
              }),
            }),
          ),
          properties: list(
            obj({
              name: req(str(DOTTED)),
              value: req({
                type: 'union',
                label: 'a string or { "config": <key> }',
                options: [TEXT, PLIST_CONFIG],
              }),
            }),
          ),
          when: WHEN,
          comment: TEXT,
        }),
      ),
      dependencies: list(
        obj({ notation: req(str(NOTATION)), platform: BOOL, when: WHEN, comment: TEXT }),
      ),
      repositories: list(
        obj({ url: req(str(/^https:\/\/[A-Za-z0-9.-]+(:[0-9]+)?(\/[A-Za-z0-9._~/-]*)?$/)) }),
      ),
      hostFeatures: first(
        list({
          type: 'union',
          label: 'a host feature name or { "feature": …, "when": … }',
          options: [
            str(undefined, ['phoneModule', 'googleServices', 'backupExclusion']),
            obj({
              feature: req(str(undefined, ['phoneModule', 'googleServices', 'backupExclusion'])),
              when: req(WHEN),
            }),
          ],
        }),
      ),
    }),
  ),
  doctor: list(
    obj({
      id: req(str(/^[a-z0-9]+(-[a-z0-9]+)*$/)),
      level: req(str(undefined, ['problem', 'warning', 'note'])),
      when: req(WHEN),
      message: req(TEXT),
      fix: req(TEXT),
      path: str(),
    }),
  ),
})

/** The shape of a descriptor, which the published JSON Schema is written from. */
export const DESCRIPTOR_FORMAT: Shape = DESCRIPTOR_SHAPE

/** The key of a note for the reader, allowed in any object but a condition. */
export const COMMENT = '$comment'

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** A text without control characters other than the line break. */
const plainText = (value: string): boolean =>
  ![...value].some(c => c !== '\n' && (c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f))

const describe = (value: unknown): string =>
  Array.isArray(value) ? 'a list' : value === null ? 'null' : `a ${typeof value}`

interface Walk {
  readonly firstParty: boolean
  readonly problems: string[]
}

const at = (where: string, key: string | number): string =>
  typeof key === 'number' ? `${where}[${key}]` : where === '' ? key : `${where}.${key}`

/** The keys a `When` object can have, one form each. */
const WHEN_FORMS = [
  'capability',
  'config',
  'targetSdkAtLeast',
  'platformCapability',
  'not',
  'all',
  'any',
]

const checkWhen = (value: unknown, where: string, walk: Walk): void => {
  if (!isObject(value)) {
    walk.problems.push(`${where}: expected a condition object, found ${describe(value)}`)
    return
  }
  const forms = Object.keys(value).filter(key => WHEN_FORMS.includes(key))
  const unknown = Object.keys(value).filter(key => !WHEN_FORMS.includes(key) && key !== 'equals')
  if (unknown.length > 0) {
    walk.problems.push(`${where}: unknown key ${unknown.map(k => `"${k}"`).join(', ')}`)
    return
  }
  if (forms.length !== 1) {
    walk.problems.push(
      `${where}: a condition has exactly one of ${WHEN_FORMS.map(k => `"${k}"`).join(', ')}`,
    )
    return
  }
  const form = forms[0]
  const inner = value[form]
  if ('equals' in value && form !== 'config') {
    walk.problems.push(`${where}: "equals" belongs to a "config" condition`)
  }
  switch (form) {
    case 'capability':
    case 'config':
    case 'platformCapability':
      if (typeof inner !== 'string') walk.problems.push(`${at(where, form)}: expected a string`)
      if (form === 'platformCapability' && !walk.firstParty) {
        walk.problems.push(`${at(where, form)}: only a built-in plugin may name another plugin`)
      }
      if (
        form === 'config' &&
        'equals' in value &&
        !['string', 'number', 'boolean'].includes(typeof value.equals)
      ) {
        walk.problems.push(`${at(where, 'equals')}: expected a string, a number or a boolean`)
      }
      return
    case 'targetSdkAtLeast':
      if (!Number.isInteger(inner)) walk.problems.push(`${at(where, form)}: expected an integer`)
      return
    case 'not':
      checkWhen(inner, at(where, form), walk)
      return
    default:
      if (!Array.isArray(inner) || inner.length === 0) {
        walk.problems.push(`${at(where, form)}: expected a non-empty list of conditions`)
        return
      }
      inner.forEach((part, index) => checkWhen(part, at(at(where, form), index), walk))
  }
}

/** Problems of `value` against `shape`, written to `walk.problems`. */
const checkShape = (value: unknown, shape: Shape, where: string, walk: Walk): void => {
  switch (shape.type) {
    case 'string':
    case 'text':
      if (typeof value !== 'string') {
        walk.problems.push(`${where}: expected a string, found ${describe(value)}`)
      } else if (!plainText(value)) {
        walk.problems.push(`${where}: holds a control character`)
      } else if (shape.type === 'string' && shape.pattern && !shape.pattern.test(value)) {
        walk.problems.push(`${where}: "${value}" does not match ${String(shape.pattern)}`)
      } else if (shape.type === 'string' && shape.enum && !shape.enum.includes(value)) {
        walk.problems.push(
          `${where}: "${value}" is not one of ${shape.enum.map(v => `"${v}"`).join(', ')}`,
        )
      }
      return
    case 'integer':
      if (!Number.isInteger(value)) {
        walk.problems.push(`${where}: expected an integer, found ${describe(value)}`)
      } else if (shape.minimum !== undefined && (value as number) < shape.minimum) {
        walk.problems.push(`${where}: below ${shape.minimum}`)
      }
      return
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        walk.problems.push(`${where}: expected a number, found ${describe(value)}`)
      }
      return
    case 'boolean':
      if (typeof value !== 'boolean') {
        walk.problems.push(`${where}: expected true or false, found ${describe(value)}`)
      }
      return
    case 'literal':
      if (value !== shape.value) {
        walk.problems.push(`${where}: expected ${JSON.stringify(shape.value)}`)
      }
      return
    case 'when':
      checkWhen(value, where, walk)
      return
    case 'array':
      if (!Array.isArray(value)) {
        walk.problems.push(`${where}: expected a list, found ${describe(value)}`)
        return
      }
      if (shape.minItems !== undefined && value.length < shape.minItems) {
        walk.problems.push(
          `${where}: needs at least ${shape.minItems} entr${shape.minItems === 1 ? 'y' : 'ies'}`,
        )
      }
      value.forEach((item, index) => checkShape(item, shape.items, at(where, index), walk))
      return
    case 'union': {
      const fits = shape.options.some(option => {
        const trial: Walk = { firstParty: walk.firstParty, problems: [] }
        checkShape(value, option, where, trial)
        return trial.problems.length === 0
      })
      if (!fits) walk.problems.push(`${where}: expected ${shape.label}`)
      return
    }
    case 'object': {
      if (!isObject(value)) {
        walk.problems.push(
          `${where || 'the descriptor'}: expected an object, found ${describe(value)}`,
        )
        return
      }
      for (const key of Object.keys(value)) {
        if (key === COMMENT) {
          checkShape(value[key], TEXT, at(where, key), walk)
        } else if (!(key in shape.fields)) {
          walk.problems.push(`${at(where, key)}: unknown key`)
        }
      }
      for (const [key, field] of Object.entries(shape.fields)) {
        if (!(key in value)) {
          if (field.required) walk.problems.push(`${at(where, key)}: required`)
          continue
        }
        if (field.firstParty && !walk.firstParty) {
          walk.problems.push(`${at(where, key)}: only a built-in plugin may set it`)
          continue
        }
        checkShape(value[key], field.shape, at(where, key), walk)
      }
    }
  }
}

/** Every condition of a descriptor, with where it is. */
const conditionsOf = (descriptor: WearPluginDescriptor): { where: string; when: When }[] => {
  const found: { where: string; when: When }[] = []
  const visit = (value: unknown, where: string): void => {
    if (Array.isArray(value)) value.forEach((item, index) => visit(item, at(where, index)))
    else if (isObject(value)) {
      for (const [key, item] of Object.entries(value)) {
        if (key === 'when' || key === 'requiredWhen')
          found.push({ where: at(where, key), when: item as When })
        else visit(item, at(where, key))
      }
    }
  }
  visit(descriptor, '')
  return found
}

/** The leaves of a condition. */
const leaves = (when: When): When[] =>
  'not' in when
    ? leaves(when.not)
    : 'all' in when
      ? when.all.flatMap(leaves)
      : 'any' in when
        ? when.any.flatMap(leaves)
        : [when]

/** The Info.plist keys the shell writes itself, which no plugin may set. */
const SHELL_PLIST_KEY =
  /^(CFBundle.*|WKApplication|WKWatchOnly|WKCompanionAppBundleIdentifier|WKRunsIndependentlyOfCompanionApp|NSAppTransportSecurity|WKBackgroundModes|UIBackgroundModes|ITSAppUsesNonExemptEncryption|UILaunchScreen)$/

/** The rules beyond the shape: references inside the descriptor, comments, reserved keys. */
const checkRules = (descriptor: WearPluginDescriptor, walk: Walk): void => {
  const problems = walk.problems
  const keys = descriptor.capabilities.map(capability => capability.key)
  if (descriptor.name === 'Ui') problems.push('name: "Ui" is the render sink of the shell')
  if (new Set(keys).size !== keys.length) problems.push('capabilities: a key is declared twice')
  descriptor.capabilities.forEach((capability, index) => {
    for (const key of capability.enables ?? []) {
      if (!keys.includes(key) || key === capability.key) {
        problems.push(
          `capabilities[${index}].enables: "${key}" is not another capability of this plugin`,
        )
      }
    }
    if (walk.firstParty && !/^[a-z][A-Za-z0-9]*$/.test(capability.key)) {
      problems.push(`capabilities[${index}].key: "${capability.key}" is not a capability key`)
    }
  })
  const paths = (descriptor.config ?? []).map(key => key.path)
  ;(descriptor.config ?? []).forEach((key, index) => {
    const pattern = walk.firstParty ? PLATFORM_KEY : KEY_NAME
    if (!pattern.test(key.path)) {
      problems.push(`config[${index}].path: "${key.path}" does not match ${String(pattern)}`)
    }
    if (key.requiredMessage !== undefined && key.requiredWhen === undefined) {
      problems.push(`config[${index}].requiredMessage: needs "requiredWhen"`)
    }
    if (key.pattern !== undefined) {
      try {
        new RegExp(key.pattern)
      } catch {
        problems.push(`config[${index}].pattern: not a regular expression`)
      }
    }
  })
  if (new Set(paths).size !== paths.length) problems.push('config: a key is declared twice')
  const constants = (descriptor.constants ?? []).map(constant => constant.name)
  if (new Set(constants).size !== constants.length)
    problems.push('constants: a name is declared twice')
  ;(descriptor.constants ?? []).forEach((constant, index) => {
    if (!paths.includes(constant.from.config)) {
      problems.push(
        `constants[${index}].from.config: "${constant.from.config}" is not a key of this plugin`,
      )
    }
  })
  for (const { where, when } of conditionsOf(descriptor)) {
    for (const leaf of leaves(when)) {
      if ('capability' in leaf && !keys.includes(leaf.capability)) {
        problems.push(`${where}: "${leaf.capability}" is not a capability of this plugin`)
      }
      if ('config' in leaf && !paths.includes(leaf.config)) {
        problems.push(`${where}: "${leaf.config}" is not a configuration key of this plugin`)
      }
    }
  }
  const refs: { where: string; config: string }[] = []
  descriptor.watchos?.infoPlist?.forEach((entry, index) => {
    if (SHELL_PLIST_KEY.test(entry.key)) {
      problems.push(`watchos.infoPlist[${index}].key: the shell sets "${entry.key}"`)
    }
    if (typeof entry.value === 'object' && !Array.isArray(entry.value) && 'config' in entry.value) {
      refs.push({ where: `watchos.infoPlist[${index}].value`, config: entry.value.config })
    }
  })
  descriptor.watchos?.backgroundModes?.forEach((entry, index) => {
    if (typeof entry.mode === 'object') {
      refs.push({ where: `watchos.backgroundModes[${index}].mode`, config: entry.mode.config })
    } else if (!isBackgroundMode(entry.mode)) {
      problems.push(`watchos.backgroundModes[${index}].mode: ${unknownBackgroundMode(entry.mode)}`)
    }
  })
  descriptor.wearos?.components?.forEach((component, index) => {
    component.properties?.forEach((property, p) => {
      if (typeof property.value === 'object') {
        refs.push({
          where: `wearos.components[${index}].properties[${p}].value`,
          config: property.value.config,
        })
      }
    })
  })
  for (const ref of refs) {
    if (!paths.includes(ref.config)) {
      problems.push(`${ref.where}: "${ref.config}" is not a configuration key of this plugin`)
    }
  }
  const wearos = descriptor.wearos
  const commented = (
    name: string,
    entries: readonly { readonly comment?: string }[] | undefined,
  ): { where: string; text: string }[] =>
    (entries ?? []).flatMap((entry, index) =>
      entry.comment === undefined
        ? []
        : [{ where: `wearos.${name}[${index}].comment`, text: entry.comment }],
    )
  const comments = [
    ...commented('permissions', wearos?.permissions),
    ...commented('queries', wearos?.queries),
    ...commented('components', wearos?.components),
    ...commented('dependencies', wearos?.dependencies),
  ]
  for (const comment of comments) {
    if (/--|\*\//.test(comment.text)) {
      problems.push(`${comment.where}: a comment cannot hold "--" or "*/"`)
    }
  }
}

/**
 * Checks a parsed `wear-plugin.json` and returns it typed. `source` names the
 * file in the messages; `firstParty` allows the fields only a built-in plugin
 * of the CLI may use.
 */
export function checkDescriptor(
  value: unknown,
  { source, firstParty }: { source: string; firstParty: boolean },
): WearPluginDescriptor {
  const walk: Walk = { firstParty, problems: [] }
  checkShape(value, DESCRIPTOR_SHAPE, '', walk)
  if (walk.problems.length === 0) checkRules(value as WearPluginDescriptor, walk)
  if (walk.problems.length > 0) throw new DescriptorError(source, walk.problems)
  return value as WearPluginDescriptor
}

/**
 * The JSON Schema (draft 2020-12) of `wear-plugin.json`, written from the
 * shape the CLI checks; published as `schema/wear-plugin.schema.json`. The
 * rules beyond the shape (references inside the descriptor, the reserved
 * names, the rules for packages outside the built-in table) are the CLI's.
 */
export function descriptorJsonSchema(): Record<string, unknown> {
  const when = {
    description: 'A condition: exactly one of the forms.',
    oneOf: [
      {
        type: 'object',
        properties: { capability: { type: 'string' } },
        required: ['capability'],
        additionalProperties: false,
      },
      {
        type: 'object',
        properties: {
          config: { type: 'string' },
          equals: { type: ['string', 'number', 'boolean'] },
        },
        required: ['config'],
        additionalProperties: false,
      },
      {
        type: 'object',
        properties: { targetSdkAtLeast: { type: 'integer' } },
        required: ['targetSdkAtLeast'],
        additionalProperties: false,
      },
      {
        type: 'object',
        properties: { platformCapability: { type: 'string' } },
        required: ['platformCapability'],
        additionalProperties: false,
      },
      {
        type: 'object',
        properties: { not: { $ref: '#/$defs/when' } },
        required: ['not'],
        additionalProperties: false,
      },
      {
        type: 'object',
        properties: { all: { type: 'array', items: { $ref: '#/$defs/when' }, minItems: 1 } },
        required: ['all'],
        additionalProperties: false,
      },
      {
        type: 'object',
        properties: { any: { type: 'array', items: { $ref: '#/$defs/when' }, minItems: 1 } },
        required: ['any'],
        additionalProperties: false,
      },
    ],
  }
  const toSchema = (shape: Shape): Record<string, unknown> => {
    switch (shape.type) {
      case 'string':
        return {
          type: 'string',
          ...(shape.pattern ? { pattern: shape.pattern.source } : {}),
          ...(shape.enum ? { enum: [...shape.enum] } : {}),
        }
      case 'text':
        return { type: 'string' }
      case 'integer':
        return {
          type: 'integer',
          ...(shape.minimum === undefined ? {} : { minimum: shape.minimum }),
        }
      case 'number':
        return { type: 'number' }
      case 'boolean':
        return { type: 'boolean' }
      case 'literal':
        return { const: shape.value }
      case 'when':
        return { $ref: '#/$defs/when' }
      case 'array':
        return {
          type: 'array',
          items: toSchema(shape.items),
          ...(shape.minItems === undefined ? {} : { minItems: shape.minItems }),
        }
      case 'union':
        return { description: shape.label, anyOf: shape.options.map(toSchema) }
      case 'object': {
        const required = Object.entries(shape.fields)
          .filter(([, field]) => field.required)
          .map(([key]) => key)
        return {
          type: 'object',
          properties: {
            [COMMENT]: {
              type: 'string',
              description: 'A note for the reader; the CLI ignores it.',
            },
            ...Object.fromEntries(
              Object.entries(shape.fields).map(([key, field]) => [
                key,
                field.firstParty
                  ? {
                      ...toSchema(field.shape),
                      description: 'Only a built-in plugin of the CLI may set it.',
                    }
                  : toSchema(field.shape),
              ]),
            ),
          },
          ...(required.length > 0 ? { required } : {}),
          additionalProperties: false,
        }
      }
    }
  }
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'wear-plugin.json',
    description:
      'Descriptor of a wear.js plugin package: what the plugin adds to a generated project.',
    ...toSchema(DESCRIPTOR_FORMAT),
    $defs: { when },
  }
}
