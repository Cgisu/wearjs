import * as fs from 'fs'
import * as path from 'path'
import { BUILTIN_PACKAGES, pluginSlug } from './builtin'
import { checkDescriptor, DescriptorError, descriptorJsonSchema } from './validate'
import { formatWithPrettier } from '../../test/format'
import { PLUGINS_DIR } from '../../test/workspace-plugins'

/** A small valid descriptor of a package outside the built-in table. */
const minimal = () => ({
  descriptor: 1,
  name: 'Nfc',
  capabilities: [{ key: '@acme/wear-nfc', description: 'Reads NFC tags.' }],
  js: { api: 'Nfc' },
  watchos: { plugin: 'AcmeNfcPlugin', sources: [{ from: 'native/watchos/AcmeNfcPlugin.swift' }] },
  wearos: {
    plugin: 'com.acme.nfc.NfcPlugin',
    sources: [{ from: 'native/wearos/NfcPlugin.kt' }],
  },
})

/** The problems the check reports, or none. */
const problems = (value: unknown, firstParty = false): readonly string[] => {
  try {
    checkDescriptor(value, { source: 'test/wear-plugin.json', firstParty })
    return []
  } catch (error) {
    if (!(error instanceof DescriptorError)) throw error
    return error.problems
  }
}

describe('the descriptor check', () => {
  it('accepts every built-in descriptor as first-party', () => {
    for (const name of BUILTIN_PACKAGES) {
      const file = path.join(PLUGINS_DIR, pluginSlug({ package: name }), 'wear-plugin.json')
      expect([name, problems(JSON.parse(fs.readFileSync(file, 'utf8')), true)]).toEqual([name, []])
    }
  })

  it('accepts a minimal descriptor and notes for the reader', () => {
    expect(problems(minimal())).toEqual([])
    const noted = { ...minimal(), $comment: 'A note.', js: { $comment: 'Also here.', api: 'Nfc' } }
    expect(problems(noted)).toEqual([])
  })

  it('refuses a key it does not know, anywhere', () => {
    expect(problems({ ...minimal(), extra: true })).toEqual(['extra: unknown key'])
    const nested = minimal()
    ;(nested.wearos as Record<string, unknown>).gradle = "implementation 'x:y:1'"
    expect(problems(nested)).toEqual(['wearos.gradle: unknown key'])
  })

  it('names a missing field and a value of the wrong type', () => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { js, ...withoutJs } = minimal()
    expect(problems(withoutJs)).toEqual(['js: required'])
    expect(problems({ ...minimal(), descriptor: 2 })).toEqual(['descriptor: expected 1'])
    expect(problems({ ...minimal(), capabilities: [] })).toEqual([
      'capabilities: needs at least 1 entry',
    ])
    expect(problems({ ...minimal(), name: 'nfc' })).toEqual([
      'name: "nfc" does not match /^[A-Z][A-Za-z0-9]{1,39}$/',
    ])
  })

  it('keeps every text that reaches a project file a name', () => {
    const permission = minimal()
    ;(permission.wearos as Record<string, unknown>).permissions = [
      { name: 'android.permission.NFC" android:debuggable="true' },
    ]
    expect(problems(permission)).toEqual([
      expect.stringMatching(/^wearos\.permissions\[0\]\.name: .* does not match/),
    ])
    const dependency = minimal()
    ;(dependency.wearos as Record<string, unknown>).dependencies = [
      { notation: "com.acme:nfc:1.0'\nimplementation 'evil:evil:1" },
    ]
    // A line break is allowed in text, not in a name.
    expect(problems(dependency)).toEqual([
      expect.stringMatching(/^wearos\.dependencies\[0\]\.notation: [\s\S]* does not match /),
    ])
    const file = minimal()
    file.watchos.sources = [{ from: 'native/watchos/../../package.json' }]
    expect(problems(file)).toEqual([expect.stringMatching(/^watchos\.sources\[0\]\.from: /)])
  })

  it('refuses the fields only a built-in plugin may use in any other package', () => {
    const descriptor = minimal()
    descriptor.capabilities = [{ ...descriptor.capabilities[0], default: true } as never]
    ;(descriptor.wearos as Record<string, unknown>).hostFeatures = ['phoneModule']
    ;(descriptor.wearos as Record<string, unknown>).permissions = [
      { name: 'android.permission.NFC', when: { platformCapability: 'health' } },
    ]
    expect(problems(descriptor)).toEqual([
      'capabilities[0].default: only a built-in plugin may set it',
      'wearos.permissions[0].when.platformCapability: only a built-in plugin may name another plugin',
      'wearos.hostFeatures: only a built-in plugin may set it',
    ])
  })

  it('requires conditions and references to name what the descriptor declares', () => {
    const descriptor = minimal()
    ;(descriptor.wearos as Record<string, unknown>).permissions = [
      { name: 'android.permission.NFC', when: { capability: 'other' } },
      { name: 'android.permission.VIBRATE', when: { all: [{ config: 'missing' }] } },
    ]
    expect(problems(descriptor)).toEqual([
      'wearos.permissions[0].when: "other" is not a capability of this plugin',
      'wearos.permissions[1].when: "missing" is not a configuration key of this plugin',
    ])
    expect(
      problems({
        ...minimal(),
        js: { api: 'Nfc' },
        watchos: { ...minimal().watchos, infoPlist: [{ key: 'X', value: { config: 'nope' } }] },
      }),
    ).toEqual(['watchos.infoPlist[0].value: "nope" is not a configuration key of this plugin'])
  })

  it('checks the form of a condition', () => {
    const descriptor = minimal()
    ;(descriptor.wearos as Record<string, unknown>).permissions = [
      { name: 'android.permission.NFC', when: { capability: '@acme/wear-nfc', not: {} } },
      { name: 'android.permission.NFC', when: { $comment: 'x', capability: '@acme/wear-nfc' } },
    ]
    expect(problems(descriptor)).toEqual([
      expect.stringMatching(/^wearos\.permissions\[0\]\.when: a condition has exactly one of/),
      'wearos.permissions[1].when: unknown key "$comment"',
    ])
  })

  it('refuses a background mode a watch app does not have, and the keys that hold the modes', () => {
    const descriptor = minimal()
    ;(descriptor.watchos as Record<string, unknown>).backgroundModes = [
      { mode: 'audio' },
      { mode: 'workout-processing' },
      { mode: 'fetch' },
    ]
    ;(descriptor.watchos as Record<string, unknown>).infoPlist = [
      { key: 'UIBackgroundModes', value: ['audio'] },
    ]
    expect(problems(descriptor)).toEqual([
      'watchos.infoPlist[0].key: the shell sets "UIBackgroundModes"',
      expect.stringMatching(
        /^watchos\.backgroundModes\[2\]\.mode: "fetch" is not a background mode of a watch app \(/,
      ),
    ])
  })

  it('refuses a comment an XML or Gradle comment cannot hold, and a key the shell sets', () => {
    const descriptor = minimal()
    ;(descriptor.wearos as Record<string, unknown>).permissions = [
      { name: 'android.permission.NFC', comment: 'ends here --> <evil/>' },
    ]
    ;(descriptor.watchos as Record<string, unknown>).infoPlist = [
      { key: 'NSAppTransportSecurity', value: 'x' },
    ]
    expect(problems(descriptor)).toEqual([
      'watchos.infoPlist[0].key: the shell sets "NSAppTransportSecurity"',
      'wearos.permissions[0].comment: a comment cannot hold "--" or "*/"',
    ])
  })

  it('names the file and every problem in its error', () => {
    expect(() =>
      checkDescriptor(
        { ...minimal(), extra: 1, name: 1 },
        { source: 'pkg/wear-plugin.json', firstParty: false },
      ),
    ).toThrow(
      'pkg/wear-plugin.json is not a valid wear-plugin.json:\n  extra: unknown key\n  name: expected a string, found a number',
    )
  })
})

describe('the published JSON Schema of the descriptor', () => {
  const file = path.join(__dirname, '..', '..', 'schema', 'wear-plugin.schema.json')

  it('matches the reference file (UPDATE_REFERENCE=1 rewrites it)', () => {
    if (process.env.UPDATE_REFERENCE === '1') {
      fs.writeFileSync(file, formatWithPrettier(file, JSON.stringify(descriptorJsonSchema())))
    }
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(descriptorJsonSchema())
  })

  it('describes every key of the format, and closes every object', () => {
    const schema = descriptorJsonSchema() as {
      properties: Record<string, unknown>
      required: string[]
      additionalProperties: boolean
    }
    expect(Object.keys(schema.properties)).toEqual([
      '$comment',
      '$schema',
      'descriptor',
      'name',
      'capabilities',
      'config',
      'js',
      'constants',
      'watchos',
      'wearos',
      'doctor',
    ])
    expect(schema.required).toEqual([
      'descriptor',
      'name',
      'capabilities',
      'js',
      'watchos',
      'wearos',
    ])
    expect(schema.additionalProperties).toBe(false)
  })
})
