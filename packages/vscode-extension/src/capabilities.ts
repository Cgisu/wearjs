/**
 * The capabilities of `wear.config.json` and whether each is on. Names,
 * descriptions and defaults come from the CLI's JSON Schema that the build
 * copies into the extension, so this list follows the CLI without a copy.
 */
import { parseJsonc, propertyOf, setValueEdits, valueOf } from './jsonedit'
import type { EditResult } from './jsonedit'

export interface CapabilitySpec {
  name: string
  description: string
  /** The value the CLI uses when the key is absent. */
  default: boolean
}

export interface CapabilityState extends CapabilitySpec {
  on: boolean
  /** The file sets the key (to a boolean); otherwise `on` is the default. */
  explicit: boolean
  /** The file sets the key to something other than true or false. */
  invalid: boolean
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The boolean properties of `capabilities` in the schema, in its order. */
export const capabilitySpecs = (schema: unknown): CapabilitySpec[] => {
  const capabilities =
    isRecord(schema) && isRecord(schema.properties) ? schema.properties.capabilities : undefined
  const properties = isRecord(capabilities) ? capabilities.properties : undefined
  if (!isRecord(properties)) {
    return []
  }
  return Object.entries(properties).flatMap(([name, spec]) =>
    isRecord(spec) && spec.type === 'boolean'
      ? [
          {
            name,
            description: typeof spec.description === 'string' ? spec.description : '',
            default: spec.default === true,
          },
        ]
      : [],
  )
}

export type CapabilityRead =
  { ok: true; capabilities: CapabilityState[] } | { ok: false; reason: string }

/** Each capability's state in a `wear.config.json` text. */
export const readCapabilities = (
  specs: readonly CapabilitySpec[],
  text: string,
): CapabilityRead => {
  const root = parseJsonc(text)
  if (!root || root.kind !== 'object') {
    return { ok: false, reason: 'wear.config.json is not a valid JSON object.' }
  }
  const section = propertyOf(root, 'capabilities')
  if (section && section.value.kind !== 'object') {
    return { ok: false, reason: '"capabilities" in wear.config.json is not an object.' }
  }
  const values = section ? (valueOf(section.value) as Record<string, unknown>) : {}
  return {
    ok: true,
    capabilities: specs.map(spec => {
      const value = Object.prototype.hasOwnProperty.call(values, spec.name)
        ? values[spec.name]
        : undefined
      const explicit = typeof value === 'boolean'
      return {
        ...spec,
        on: explicit ? value : spec.default,
        explicit,
        invalid: value !== undefined && !explicit,
      }
    }),
  }
}

/** The edits that set `capabilities.<name>` to `on`. */
export const setCapabilityEdits = (text: string, name: string, on: boolean): EditResult =>
  setValueEdits(text, ['capabilities', name], on)

/** The first sentence of a description, for places with room for one line. */
export const firstSentence = (description: string): string => {
  const match = /^(.+?\.)(?:\s|$)/.exec(description)
  return (match ? match[1] : description).trim()
}
