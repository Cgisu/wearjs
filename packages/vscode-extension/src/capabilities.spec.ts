import * as fs from 'fs'
import * as path from 'path'
import { CONFIG_SPEC } from '../../cli/src/config-spec'
import {
  capabilitySpecs,
  firstSentence,
  readCapabilities,
  setCapabilityEdits,
} from './capabilities'
import { applyEdits } from './jsonedit'

const schema = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../../cli/schema/wear.config.schema.json'), 'utf8'),
)
const specs = capabilitySpecs(schema)

describe('capabilitySpecs', () => {
  it('lists the capabilities of the CLI schema, with descriptions and defaults', () => {
    const fields = CONFIG_SPEC.capabilities.fields
    expect(specs.map(spec => spec.name)).toEqual(Object.keys(fields))
    for (const spec of specs) {
      const field = fields[spec.name as keyof typeof fields]
      expect(spec.description).toBe(field.description)
      expect(spec.default).toBe('default' in field && field.default === true)
    }
    expect(specs.find(spec => spec.name === 'haptics')?.default).toBe(true)
    expect(specs.find(spec => spec.name === 'health')?.default).toBe(false)
  })

  it('gives an empty list for a schema without capabilities', () => {
    expect(capabilitySpecs(undefined)).toEqual([])
    expect(capabilitySpecs({ properties: {} })).toEqual([])
  })
})

describe('readCapabilities', () => {
  it('uses the value in the file, else the default', () => {
    const read = readCapabilities(
      specs,
      '{\n  // on for the run screen\n  "capabilities": { "haptics": false, "health": true, "speech": 1 }\n}',
    )
    if (!read.ok) throw new Error(read.reason)
    const by = Object.fromEntries(read.capabilities.map(c => [c.name, c]))
    expect(by.haptics).toMatchObject({ on: false, explicit: true, invalid: false })
    expect(by.health).toMatchObject({ on: true, explicit: true })
    expect(by.storage).toMatchObject({ on: true, explicit: false })
    expect(by.location).toMatchObject({ on: false, explicit: false })
    expect(by.speech).toMatchObject({ on: false, explicit: false, invalid: true })
  })

  it('reports a file that is not an object or a capabilities value that is not one', () => {
    expect(readCapabilities(specs, '{')).toEqual({
      ok: false,
      reason: 'wear.config.json is not a valid JSON object.',
    })
    expect(readCapabilities(specs, '{"capabilities": []}')).toEqual({
      ok: false,
      reason: '"capabilities" in wear.config.json is not an object.',
    })
  })

  it('reads back what setCapabilityEdits wrote', () => {
    const text = '{\n  "appId": "com.example.a"\n}\n'
    const result = setCapabilityEdits(text, 'location', true)
    if (!result.ok) throw new Error(result.reason)
    const read = readCapabilities(specs, applyEdits(text, result.edits))
    if (!read.ok) throw new Error(read.reason)
    expect(read.capabilities.find(c => c.name === 'location')).toMatchObject({
      on: true,
      explicit: true,
    })
  })
})

describe('firstSentence', () => {
  it('keeps the first sentence', () => {
    expect(firstSentence('Key-value storage through @wearjs/plugin-storage. More.')).toBe(
      'Key-value storage through @wearjs/plugin-storage.',
    )
    expect(firstSentence('No full stop')).toBe('No full stop')
  })
})
