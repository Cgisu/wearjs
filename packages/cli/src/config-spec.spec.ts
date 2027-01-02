import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { platformContext } from './commands/add'
import { initProject } from './commands/init'
import {
  CONFIG_SCHEMA_PATH,
  CONFIG_SPEC,
  configJsonSchema,
  describeUnknownKey,
  renderConfigReference,
  specAt,
  specPaths,
  unknownConfigKeys,
} from './config-spec'
import type { FieldSpec } from './config-spec'
import { FULL_CONFIG } from './config-spec.type-test'
import {
  alwaysOnFor,
  configWarnings,
  ConfigError,
  loadConfig,
  phoneAppGenerated,
  validateConfig,
  writeConfig,
} from './config'
import { linkSchemeProblem, linkSchemes } from './links'
import { normalizeAllowList } from './network-policy'
import { DEFAULT_CAPABILITIES, resolveCapabilities } from './platforms/capabilities'
import { getPlatformDefinition } from './platforms'
import { compileSdkFor } from './platforms/wearos'
import { workspacePlugins } from '../test/workspace-plugins'

const schemaPath = path.join(__dirname, '..', 'schema', 'wear.config.schema.json')
const MINIMAL = { appId: 'com.example.demo', appName: 'Demo', appDir: 'app' }

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

/** `MINIMAL` with the value at a dotted path replaced. */
function withValue(dotted: string, value: unknown): Record<string, unknown> {
  const config: Record<string, unknown> = clone(MINIMAL)
  const keys = dotted.split('.')
  let target = config
  for (const key of keys.slice(0, -1)) {
    target = (target[key] ??= {}) as Record<string, unknown>
  }
  target[keys[keys.length - 1]] = value
  if (dotted === 'capabilities.health' && value === true) {
    // The capability needs the texts of the two permission prompts.
    config.watchos = {
      healthShareUsageDescription: 'Reads your heart rate.',
      healthUpdateUsageDescription: 'Saves your workout.',
      ...(config.watchos as object | undefined),
    }
  }
  return config
}

const leafPaths = specPaths().filter(dotted => specAt(dotted)?.type !== 'object')
const get = (value: unknown, dotted: string): unknown =>
  dotted
    .split('.')
    .reduce<unknown>((v, key) => (v as Record<string, unknown> | undefined)?.[key], value)

describe('config spec and the configuration type', () => {
  it('describes every key of a fully populated config, and the config sets every spec key', () => {
    expect(unknownConfigKeys(FULL_CONFIG)).toEqual([])
    for (const dotted of specPaths()) {
      expect(get(FULL_CONFIG, dotted)).toBeDefined()
    }
    expect(() => validateConfig(FULL_CONFIG)).not.toThrow()
  })

  it('reads the capability names from the spec', () => {
    expect(Object.keys(CONFIG_SPEC.capabilities.fields).sort()).toEqual(
      Object.keys(DEFAULT_CAPABILITIES).sort(),
    )
  })
})

/**
 * Fields whose value the validator does not check: a value of the wrong type
 * is accepted and read as is. Listed so the test fails once one is validated
 * and the entry has to go.
 */
const NOT_VALIDATED = new Set<string>()

const wrongTypeFor = (field: FieldSpec): unknown => {
  switch (field.type) {
    case 'string':
      return {}
    case 'integer':
      return 'x'
    case 'boolean':
      return 'yes'
    case 'string[]':
      return 'x'
    default:
      return 'x'
  }
}

describe('config spec and validateConfig', () => {
  it.each(specPaths())('rejects a value of the wrong type at %s', dotted => {
    const field = specAt(dotted) as FieldSpec
    const config = withValue(dotted, wrongTypeFor(field))
    if (NOT_VALIDATED.has(dotted)) {
      expect(() => validateConfig(config)).not.toThrow()
    } else {
      expect(() => validateConfig(config)).toThrow()
    }
  })

  it('rejects an array entry that is not a string', () => {
    expect(() => validateConfig(withValue('network.allow', [1]))).toThrow()
  })

  it.each(['appId', 'appName', 'appDir'])('requires %s', key => {
    const config: Record<string, unknown> = clone(MINIMAL)
    delete config[key]
    expect(() => validateConfig(config)).toThrow(`"${key}"`)
  })

  it('lists exactly the required keys of the spec', () => {
    expect(
      Object.entries(CONFIG_SPEC)
        .filter(([, field]) => 'required' in field)
        .map(([key]) => key),
    ).toEqual(['appId', 'appName', 'appDir'])
  })

  it.each(leafPaths.filter(dotted => specAt(dotted)?.pattern !== undefined))(
    'rejects a value that does not match the pattern at %s',
    dotted => {
      expect(() => validateConfig(withValue(dotted, ' '))).toThrow()
    },
  )

  it('rejects a value below the minimum', () => {
    expect(() => validateConfig(withValue('build', 0))).toThrow()
    expect(() => validateConfig(withValue('build', 1.5))).toThrow()
    expect(() => validateConfig(withValue('build', 1))).not.toThrow()
  })

  it.each(leafPaths.filter(dotted => specAt(dotted)?.example !== undefined))(
    'accepts the example at %s',
    dotted => {
      const field = specAt(dotted) as FieldSpec
      expect(() => validateConfig(withValue(dotted, field.example))).not.toThrow()
    },
  )

  it('rejects the value one step past each documented limit', () => {
    for (const dotted of leafPaths) {
      const field = specAt(dotted) as FieldSpec
      if (field.minimum !== undefined) {
        expect(() => validateConfig(withValue(dotted, field.minimum! - 1))).toThrow()
      }
    }
  })
})

describe('config spec defaults', () => {
  const makeProject = (appId = 'com.Example.Demo'): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-spec-'))
    initProject({ projectDir: dir, appName: 'Demo', appId })
    fs.writeFileSync(path.join(dir, 'app/app.js'), 'console.log("x")\n')
    return dir
  }
  const generated = (dir: string, platform: 'watchos' | 'wearos', file: string): string => {
    const definition = getPlatformDefinition(platform)
    const found = definition.generate(platformContext(dir, definition)).find(f => f.path === file)
    if (!found) throw new Error(`missing generated file ${file}`)
    return found.content.toString()
  }

  const dir = makeProject()
  const yml = (): string => generated(dir, 'watchos', 'project.yml')
  const gradle = (): string => generated(dir, 'wearos', 'app/build.gradle')
  const def = (dotted: string): string | number | boolean | readonly string[] | undefined =>
    specAt(dotted)?.default

  /** How the generators apply each default; a default added to the spec needs an entry. */
  const CHECKS: Record<string, () => void> = {
    version: () => {
      expect(yml()).toContain(`MARKETING_VERSION: "${def('version')}"`)
      expect(gradle()).toContain(`versionName = '${def('version')}'`)
    },
    build: () => {
      expect(yml()).toContain(`CURRENT_PROJECT_VERSION: "${def('build')}"`)
      expect(gradle()).toContain(`versionCode = ${def('build')}`)
    },
    'watchos.deploymentTarget': () => {
      expect(yml()).toContain(`deploymentTarget: '${def('watchos.deploymentTarget')}'`)
    },
    'watchos.usesNonExemptEncryption': () => {
      expect(yml()).toContain(
        `ITSAppUsesNonExemptEncryption: ${def('watchos.usesNonExemptEncryption')}`,
      )
    },
    'wearos.minSdkVersion': () => {
      expect(gradle()).toContain(`minSdk = ${def('wearos.minSdkVersion')}`)
    },
    'wearos.targetSdkVersion': () => {
      expect(gradle()).toContain(`targetSdk = ${def('wearos.targetSdkVersion')}`)
      expect(gradle()).toContain(
        `compileSdk = ${compileSdkFor(def('wearos.targetSdkVersion') as number)}`,
      )
    },
    'capabilities.haptics': () => {
      expect(resolveCapabilities(validateConfig(MINIMAL), workspacePlugins()).haptics).toBe(
        def('capabilities.haptics'),
      )
    },
    'capabilities.storage': () => {
      expect(resolveCapabilities(validateConfig(MINIMAL), workspacePlugins()).storage).toBe(
        def('capabilities.storage'),
      )
    },
    'capabilities.health': () => {
      expect(resolveCapabilities(validateConfig(MINIMAL), workspacePlugins()).health).toBe(
        def('capabilities.health'),
      )
    },
    'capabilities.secureStorage': () => {
      expect(resolveCapabilities(validateConfig(MINIMAL), workspacePlugins()).secureStorage).toBe(
        def('capabilities.secureStorage'),
      )
    },
    'capabilities.phoneLink': () => {
      expect(resolveCapabilities(validateConfig(MINIMAL), workspacePlugins()).phoneLink).toBe(
        def('capabilities.phoneLink'),
      )
    },
    'capabilities.notifications': () => {
      expect(resolveCapabilities(validateConfig(MINIMAL), workspacePlugins()).notifications).toBe(
        def('capabilities.notifications'),
      )
    },
    'capabilities.motion': () => {
      expect(resolveCapabilities(validateConfig(MINIMAL), workspacePlugins()).motion).toBe(
        def('capabilities.motion'),
      )
    },
    'capabilities.location': () => {
      expect(resolveCapabilities(validateConfig(MINIMAL), workspacePlugins()).location).toBe(
        def('capabilities.location'),
      )
    },
    'capabilities.buttons': () => {
      expect(resolveCapabilities(validateConfig(MINIMAL), workspacePlugins()).buttons).toBe(
        def('capabilities.buttons'),
      )
    },
    'capabilities.speech': () => {
      expect(resolveCapabilities(validateConfig(MINIMAL), workspacePlugins()).speech).toBe(
        def('capabilities.speech'),
      )
    },
    'capabilities.signIn': () => {
      expect(resolveCapabilities(validateConfig(MINIMAL), workspacePlugins()).signIn).toBe(
        def('capabilities.signIn'),
      )
    },
    'capabilities.attestation': () => {
      expect(resolveCapabilities(validateConfig(MINIMAL), workspacePlugins()).attestation).toBe(
        def('capabilities.attestation'),
      )
    },
    'capabilities.widgets': () => {
      expect(resolveCapabilities(validateConfig(MINIMAL), workspacePlugins()).widgets).toBe(
        def('capabilities.widgets'),
      )
    },
    'watchos.signInWithApple': () => {
      // Off by default: the entitlement is left out even with the capability on.
      expect(def('watchos.signInWithApple')).toBe(false)
      const files = getPlatformDefinition('watchos').generate({
        plugins: workspacePlugins(),
        projectDir: '/p',
        platformDir: '/p/platforms/watchos',
        config: validateConfig({ ...MINIMAL, capabilities: { signIn: true } }),
      })
      const project = files.find(f => f.path === 'project.yml')?.content.toString() ?? ''
      expect(project).toContain('PRODUCT_BUNDLE_IDENTIFIER')
      expect(project).not.toContain('com.apple.developer.applesignin')
    },
    'capabilities.sessions': () => {
      expect(resolveCapabilities(validateConfig(MINIMAL), workspacePlugins()).sessions).toBe(
        def('capabilities.sessions'),
      )
      expect(() => validateConfig({ ...MINIMAL, watchos: { sessionType: 'alarm' } })).toThrow(
        'watchos.sessionType "alarm" must be one of self-care, mindfulness, physical-therapy',
      )
    },
    'capabilities.push': () => {
      expect(resolveCapabilities(validateConfig(MINIMAL), workspacePlugins()).push).toBe(
        def('capabilities.push'),
      )
      // Push arrives through the notifications handler, which it turns on.
      const on = resolveCapabilities(
        validateConfig({ ...MINIMAL, capabilities: { push: true } }),
        workspacePlugins(),
      )
      expect(on.notifications).toBe(true)
      expect(() =>
        validateConfig({ ...MINIMAL, capabilities: { push: true, notifications: false } }),
      ).toThrow('capabilities.push needs capabilities.notifications')
    },
    'network.allow': () => {
      expect(normalizeAllowList(undefined)).toEqual(def('network.allow'))
    },
    'phoneLink.phoneApp': () => {
      expect(phoneAppGenerated(validateConfig(MINIMAL))).toBe(
        def('phoneLink.phoneApp') === 'generated',
      )
      expect(() => validateConfig({ ...MINIMAL, phoneLink: { phoneApp: 'mine' } })).toThrow(
        'phoneLink.phoneApp "mine" must be one of generated, external',
      )
    },
    'links.schemes': () => {
      expect(linkSchemes(validateConfig(MINIMAL))).toEqual(def('links.schemes'))
      expect(generated(dir, 'wearos', 'app/src/main/AndroidManifest.xml')).not.toContain(
        'android.intent.action.VIEW',
      )
    },
  }

  it('has a check for every default in the spec', () => {
    const withDefault = specPaths().filter(dotted => specAt(dotted)?.default !== undefined)
    expect(Object.keys(CHECKS).sort()).toEqual(withDefault.sort())
  })

  it.each(Object.keys(CHECKS))('matches what the generators use for %s', dotted => {
    CHECKS[dotted]()
  })

  it('turns the always-on display on for watchOS and off for Wear OS unless display.alwaysOn says', () => {
    expect(specAt('display.alwaysOn')?.derivedDefault).toBe('on for watchOS, off for Wear OS')
    const unset = validateConfig(MINIMAL)
    expect([alwaysOnFor(unset, 'watchos'), alwaysOnFor(unset, 'wearos')]).toEqual([true, false])
    const on = validateConfig({ ...MINIMAL, display: { alwaysOn: true } })
    expect([alwaysOnFor(on, 'watchos'), alwaysOnFor(on, 'wearos')]).toEqual([true, true])
    const off = validateConfig({ ...MINIMAL, display: { alwaysOn: false } })
    expect([alwaysOnFor(off, 'watchos'), alwaysOnFor(off, 'wearos')]).toEqual([false, false])
    expect(() => validateConfig({ ...MINIMAL, display: { alwaysOn: 'yes' } })).toThrow(
      'display.alwaysOn must be true or false',
    )
    expect(() => validateConfig({ ...MINIMAL, display: true })).toThrow('display must be an object')
  })

  it('derives the bundle id and application id from appId in lower case', () => {
    expect(specAt('watchos.bundleId')?.derivedDefault).toContain('lower case')
    expect(specAt('wearos.applicationId')?.derivedDefault).toContain('lower case')
    expect(yml()).toContain('PRODUCT_BUNDLE_IDENTIFIER: com.example.demo')
    expect(gradle()).toContain("applicationId = 'com.example.demo'")
  })

  it('has no default for keys the generators do not default', () => {
    for (const dotted of ['appId', 'appName', 'appDir', 'icon', 'watchos.teamId']) {
      expect(specAt(dotted)?.default).toBeUndefined()
    }
  })
})

describe('unknown keys', () => {
  it('reports keys at any level with the closest known key', () => {
    expect(
      unknownConfigKeys({
        appId: 'x',
        watchOS: {},
        wearos: { applicationID: 'a', zzzzzz: 1 },
        watchos: { teamID: 'ABCDE12345' },
        capabilities: { hapticss: true },
        network: { alow: [] },
        shoe: 1,
      }),
    ).toEqual([
      { path: 'watchOS', keys: ['watchOS'], suggestion: 'watchos' },
      {
        path: 'wearos.applicationID',
        keys: ['wearos', 'applicationID'],
        suggestion: 'wearos.applicationId',
      },
      { path: 'wearos.zzzzzz', keys: ['wearos', 'zzzzzz'] },
      { path: 'watchos.teamID', keys: ['watchos', 'teamID'], suggestion: 'watchos.teamId' },
      {
        path: 'capabilities.hapticss',
        keys: ['capabilities', 'hapticss'],
        suggestion: 'capabilities.haptics',
      },
      { path: 'network.alow', keys: ['network', 'alow'], suggestion: 'network.allow' },
      { path: 'shoe', keys: ['shoe'] },
    ])
  })

  it('keeps a key that contains a dot as one key', () => {
    expect(unknownConfigKeys({ watchos: { 'team.id': 'x' } })).toEqual([
      { path: 'watchos.team.id', keys: ['watchos', 'team.id'], suggestion: 'watchos.teamId' },
    ])
  })

  it('ignores $schema and values that are not objects', () => {
    expect(unknownConfigKeys({ $schema: 'x', watchos: 'nope' })).toEqual([])
    expect(unknownConfigKeys(null)).toEqual([])
    expect(unknownConfigKeys([1])).toEqual([])
  })

  it('refuses an engine other than QuickJS, with the change that removes the key', () => {
    const refusal = (engine: unknown): ConfigError => {
      try {
        validateConfig(withValue('wearos.engine', engine))
      } catch (error) {
        if (error instanceof ConfigError) return error
      }
      throw new Error(`wearos.engine ${String(engine)} was not refused`)
    }
    const error = refusal('rhino')
    expect(error.message).toBe(
      'wearos.engine "rhino" is not supported: the engine is no longer a setting, and the Wear OS shell runs the app in QuickJS. Remove "engine" under "wearos" in wear.config.json, then run "wear sync".',
    )
    expect(error.path).toEqual(['wearos', 'engine'])
    expect(error.edits).toEqual([{ path: ['wearos', 'engine'], remove: true }])
    expect(refusal('v8').message).toContain('wearos.engine "v8" is not supported')
    expect(refusal(null).message).toContain('wearos.engine "null" is not supported')
  })

  it('loads a leftover wearos.engine "quickjs", which it reports as an unknown key', () => {
    const config = withValue('wearos.engine', 'quickjs')
    expect(() => validateConfig(config)).not.toThrow()
    expect(unknownConfigKeys(config).map(key => key.path)).toEqual(['wearos.engine'])
  })

  it('stays tolerant when loading, and warns through configWarnings', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-spec-'))
    fs.writeFileSync(
      path.join(dir, 'wear.config.json'),
      JSON.stringify({ ...MINIMAL, watchOS: {}, watchos: { teamID: 'ABCDE12345' } }),
    )
    expect(() => loadConfig(dir)).not.toThrow()
    expect(configWarnings(dir)).toEqual([
      'watchOS is not a known wear.config.json key; did you mean "watchos"?',
      'watchos.teamID is not a known wear.config.json key; did you mean "watchos.teamId"?',
    ])
    expect(describeUnknownKey({ path: 'zz' })).toBe('zz is not a known wear.config.json key')
    expect(configWarnings(path.join(dir, 'missing'))).toEqual([])
  })
})

describe('$schema key', () => {
  it('is written first by init, accepted by the validator, and kept when the file is rewritten', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-spec-'))
    initProject({ projectDir: dir, appName: 'Demo', appId: 'com.example.demo' })
    const written = JSON.parse(fs.readFileSync(path.join(dir, 'wear.config.json'), 'utf8'))
    expect(Object.keys(written)[0]).toBe('$schema')
    expect(written.$schema).toBe(CONFIG_SCHEMA_PATH)
    const config = loadConfig(dir)
    writeConfig(dir, config)
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'wear.config.json'), 'utf8')).$schema).toBe(
      CONFIG_SCHEMA_PATH,
    )
  })
})

type Json = Record<string, unknown>

/** Structural check of a value against the subset of JSON Schema that `configJsonSchema` uses. */
function check(schema: Json, value: unknown, at: string): string[] {
  const problems: string[] = []
  const type = schema.type as string
  if (type === 'object') {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return [`${at}: not an object`]
    }
    const properties = (schema.properties ?? {}) as Record<string, Json>
    for (const key of (schema.required as string[] | undefined) ?? []) {
      if (!(key in value)) problems.push(`${at}${key}: required`)
    }
    for (const [key, child] of Object.entries(value)) {
      if (properties[key] === undefined) {
        if (schema.additionalProperties === false) problems.push(`${at}${key}: not allowed`)
        else if (typeof schema.additionalProperties === 'object') {
          problems.push(...check(schema.additionalProperties as Json, child, `${at}${key}.`))
        }
      } else {
        problems.push(...check(properties[key], child, `${at}${key}.`))
      }
    }
    return problems
  }
  if (type === 'array') {
    if (!Array.isArray(value)) return [`${at}: not an array`]
    return value.flatMap((item, i) => check(schema.items as Json, item, `${at}[${i}].`))
  }
  const ok =
    type === 'string'
      ? typeof value === 'string'
      : type === 'integer'
        ? Number.isInteger(value)
        : typeof value === 'boolean'
  if (!ok) return [`${at}: not a ${type}`]
  if (typeof value === 'string') {
    if (schema.pattern && !new RegExp(schema.pattern as string).test(value)) {
      problems.push(`${at}: pattern`)
    }
    if (typeof schema.minLength === 'number' && value.length < schema.minLength) {
      problems.push(`${at}: too short`)
    }
    if (schema.enum && !(schema.enum as string[]).includes(value)) problems.push(`${at}: enum`)
  }
  if (typeof value === 'number' && typeof schema.minimum === 'number' && value < schema.minimum) {
    problems.push(`${at}: below minimum`)
  }
  return problems
}

describe('JSON Schema', () => {
  const schema = configJsonSchema() as Json

  it('accepts a populated config and one with $schema', () => {
    expect(check(schema, FULL_CONFIG, '')).toEqual([])
    expect(check(schema, { $schema: CONFIG_SCHEMA_PATH, ...MINIMAL }, '')).toEqual([])
  })

  it('rejects missing required keys, unknown keys, wrong types and values out of range', () => {
    expect(check(schema, { appId: 'com.example.demo' }, '')).toEqual([
      'appName: required',
      'appDir: required',
    ])
    expect(check(schema, { ...MINIMAL, watchOS: {} }, '')).toEqual(['watchOS: not allowed'])
    expect(check(schema, { ...MINIMAL, watchos: { teamID: 'x' } }, '')).toEqual([
      'watchos.teamID: not allowed',
    ])
    expect(check(schema, { ...MINIMAL, build: 'x' }, '')).toEqual(['build.: not a integer'])
    expect(check(schema, { ...MINIMAL, build: 0 }, '')).toEqual(['build.: below minimum'])
    expect(check(schema, { ...MINIMAL, watchos: { teamId: 'abc' } }, '')).toEqual([
      'watchos.teamId.: pattern',
    ])
    expect(check(schema, { ...MINIMAL, network: { allow: [1] } }, '')).toEqual([
      'network.allow.[0].: not a string',
    ])
  })

  it('agrees with the validator on each example, default and wrong value', () => {
    for (const dotted of leafPaths) {
      const field = specAt(dotted) as FieldSpec
      if (field.example !== undefined) {
        expect(check(schema, withValue(dotted, field.example), '')).toEqual([])
      }
      if (field.default !== undefined) {
        expect(check(schema, withValue(dotted, field.default), '')).toEqual([])
      }
      const wrong = withValue(dotted, wrongTypeFor(field))
      expect(check(schema, wrong, '')).not.toEqual([])
    }
  })

  it('carries title, description, required, default, pattern, minimum and examples', () => {
    const properties = schema.properties as Record<string, Json>
    expect(schema).toMatchObject({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: 'wear.config.json',
      type: 'object',
      required: ['appId', 'appName', 'appDir'],
      additionalProperties: false,
    })
    expect(properties.$schema).toMatchObject({ type: 'string' })
    expect(properties.build).toMatchObject({ default: 1, minimum: 1, examples: [7] })
    expect(properties.appId.pattern).toBe(CONFIG_SPEC.appId.pattern)
    expect((properties.watchos as Json).additionalProperties).toBe(false)
  })
})

/**
 * JSON laid out the way prettier does: objects expanded, arrays on one line
 * when they fit in 100 columns, so the file passes `prettier --check`.
 */
function inlineJson(value: unknown): string {
  return Array.isArray(value) ? `[${value.map(inlineJson).join(', ')}]` : JSON.stringify(value)
}

function formatJson(value: unknown, indent = '', prefix = ''): string {
  if (Array.isArray(value)) {
    const inline = inlineJson(value)
    const nested = value.length > 1 && value.every(item => Array.isArray(item))
    if (!nested && indent.length + prefix.length + inline.length < 100) return inline
    const inner = `${indent}  `
    return `[\n${value.map(item => `${inner}${formatJson(item, inner)}`).join(',\n')}\n${indent}]`
  }
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value)
    if (entries.length === 0) return '{}'
    const inner = `${indent}  `
    const lines = entries.map(([key, child]) => {
      const head = `${inner}${JSON.stringify(key)}: `
      return `${head}${formatJson(child, inner, `${JSON.stringify(key)}: `)}`
    })
    return `{\n${lines.join(',\n')}\n${indent}}`
  }
  return JSON.stringify(value)
}

describe('generated reference', () => {
  it('matches the committed JSON Schema file (UPDATE_REFERENCE=1 rewrites it)', () => {
    if (process.env.UPDATE_REFERENCE === '1') {
      const text = formatJson(configJsonSchema())
      fs.mkdirSync(path.dirname(schemaPath), { recursive: true })
      fs.writeFileSync(schemaPath, `${text}\n`)
    }
    expect(JSON.parse(fs.readFileSync(schemaPath, 'utf8'))).toEqual(configJsonSchema())
  })

  it('renders a table per object level with dotted keys', () => {
    const reference = renderConfigReference()
    for (const heading of [
      '### Top-level keys',
      '### `watchos`',
      '### `wearos`',
      '### `capabilities`',
      '### `network`',
    ]) {
      expect(reference).toContain(heading)
    }
    for (const dotted of specPaths()) {
      expect(reference).toContain(`\`${dotted}\``)
    }
    expect(reference).toContain('`"1.0.0"`')
  })
})

describe('values written into generated build files', () => {
  it.each(['10', '10.0', '11.2', '27.2.1'])('accepts watchos.deploymentTarget %s', target => {
    expect(() => validateConfig(withValue('watchos.deploymentTarget', target))).not.toThrow()
  })

  it.each(['9.0', '9.6.3', '9', '10.x', "10.0'\n    other: 1", '', 10])(
    'rejects watchos.deploymentTarget %p',
    target => {
      expect(() => validateConfig(withValue('watchos.deploymentTarget', target))).toThrow(
        /watchos\.deploymentTarget/,
      )
    },
  )

  it.each([29, 30.5, '35', '35\n  evil()'])('rejects wearos.minSdkVersion %p', level => {
    expect(() => validateConfig(withValue('wearos.minSdkVersion', level))).toThrow(
      /wearos\.minSdkVersion/,
    )
  })

  it('rejects a target API level below the minimum one', () => {
    const config = withValue('wearos.minSdkVersion', 34) as { wearos: Record<string, unknown> }
    config.wearos.targetSdkVersion = 33
    expect(() => validateConfig(config)).toThrow(/cannot be lower than/)
    // The default target (36) is compared against an explicit minimum too.
    expect(() => validateConfig(withValue('wearos.minSdkVersion', 37))).toThrow(
      /cannot be lower than/,
    )
  })

  it.each(['watchos', 'wearos', 'network', 'links'])(
    'rejects a %s section that is not an object',
    key => {
      for (const value of ['x', 3, [], null]) {
        expect(() => validateConfig(withValue(key, value))).toThrow(`${key} must be an object`)
      }
    },
  )

  it('rejects ids that are not strings', () => {
    expect(() => validateConfig(withValue('watchos.bundleId', 42))).toThrow(/watchos\.bundleId/)
    expect(() => validateConfig(withValue('wearos.applicationId', 42))).toThrow(
      /wearos\.applicationId/,
    )
    expect(() => validateConfig(withValue('watchos.teamId', 1234567890))).toThrow(/watchos\.teamId/)
  })
})

describe('links.schemes', () => {
  it.each(['myapp', 'my-app', 'my.app', 'x+y', 'a1', 'web', 'wear'])('accepts %s', scheme => {
    expect(() => validateConfig(withValue('links.schemes', [scheme]))).not.toThrow()
    expect(linkSchemeProblem(scheme)).toBeUndefined()
    expect(check(configJsonSchema() as Json, withValue('links.schemes', [scheme]), '')).toEqual([])
  })

  it.each([
    [
      'https',
      'links.schemes entry "https" is a web scheme; links take a custom scheme of the app, such as "myapp"',
    ],
    ['http', 'links.schemes entry "http" is a web scheme'],
    [
      'wearjs',
      'links.schemes entry "wearjs" starts with "wearjs", which the shells keep for their own URIs',
    ],
    ['wearjs-notification', 'starts with "wearjs"'],
    [
      'MyApp',
      'links.schemes entry "MyApp" must start with a lowercase letter and hold only lowercase letters, digits, "+", "-" and "."',
    ],
    ['1app', 'must start with a lowercase letter'],
    ['my_app', 'must start with a lowercase letter'],
    ['my app', 'must start with a lowercase letter'],
    ['myapp:', 'must start with a lowercase letter'],
    ['', 'must start with a lowercase letter'],
  ])('refuses %p', (scheme, message) => {
    expect(() => validateConfig(withValue('links.schemes', [scheme]))).toThrow(message)
    expect(check(configJsonSchema() as Json, withValue('links.schemes', [scheme]), '')).not.toEqual(
      [],
    )
  })

  it('refuses a list that is not one of strings', () => {
    expect(() => validateConfig(withValue('links.schemes', 'myapp'))).toThrow(
      'links.schemes must be an array of URL schemes, e.g. ["myapp"]',
    )
    expect(() => validateConfig(withValue('links.schemes', [7]))).toThrow(
      'links.schemes entry "7" must be a string',
    )
  })

  it('keeps each scheme once, in the order written', () => {
    expect(linkSchemes({ links: { schemes: ['b', 'a', 'b'] } })).toEqual(['b', 'a'])
    expect(linkSchemes({ links: {} })).toEqual([])
    expect(linkSchemes({})).toEqual([])
  })
})

describe('the plugins key', () => {
  it('holds one object per package, each with a boolean enabled', () => {
    expect(() => validateConfig({ ...MINIMAL, plugins: [] })).toThrow(
      'plugins must be an object with one entry per plugin package',
    )
    expect(() => validateConfig({ ...MINIMAL, plugins: { x: true } })).toThrow(
      'plugins["x"] must be an object such as { "enabled": true }',
    )
    expect(() => validateConfig({ ...MINIMAL, plugins: { x: {} } })).toThrow(
      'plugins["x"].enabled must be true or false',
    )
    expect(() =>
      validateConfig({ ...MINIMAL, plugins: { '@wearjs/plugin-health': { enabled: true } } }),
    ).toThrow('which a key under "capabilities" turns on')
  })

  it("leaves a plugin's settings to its descriptor", () => {
    const config = { ...MINIMAL, plugins: { 'wear-plugin-echo': { enabled: true, mode: 1 } } }
    expect(() => validateConfig(config)).not.toThrow()
    expect(unknownConfigKeys(config)).toEqual([])
    expect(check(configJsonSchema() as Json, config, '')).toEqual([])
    expect(
      check(configJsonSchema() as Json, { ...MINIMAL, plugins: { 'wear-plugin-echo': {} } }, ''),
    ).toEqual(['plugins.wear-plugin-echo.enabled: required'])
  })

  it('appears in the reference with the keys of one entry', () => {
    const reference = renderConfigReference()
    expect(reference).toContain('`plugins`')
    expect(reference).toContain('### `plugins.<package>`')
    expect(reference).toContain('`plugins.<package>.enabled`')
  })
})
