export type ParseResult<T> = { ok: true; value: T } | { ok: false; message: string }

/** The primitive kinds a state leaf can be edited as. */
export type LeafKind = 'string' | 'number' | 'boolean' | 'null'

/** The editable kind of a value, or undefined for containers and non-JSON values. */
export function leafKind(value: unknown): LeafKind | undefined {
  if (value === null) {
    return 'null'
  }
  switch (typeof value) {
    case 'string':
      return 'string'
    case 'number':
      return 'number'
    case 'boolean':
      return 'boolean'
    default:
      return undefined
  }
}

/** The text an editor starts with for a leaf. */
export function leafInputText(value: unknown): string {
  return typeof value === 'string' ? value : value === null ? 'null' : String(value)
}

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/

const jsonMessage = (error: unknown): string =>
  error instanceof Error ? error.message : 'Not valid JSON'

/**
 * Turn typed text into the new value of a leaf, keeping the leaf's type:
 * a string takes the text as it is, a number needs a decimal literal, a
 * boolean `true` or `false`. A `null` leaf has no type to keep, so it takes
 * a JSON primitive (`null`, a number, `true`, `false` or a quoted string).
 */
export function parseLeafInput(
  kind: LeafKind,
  text: string,
): ParseResult<string | number | boolean | null> {
  const trimmed = text.trim()
  switch (kind) {
    case 'string':
      return { ok: true, value: text }
    case 'number': {
      if (!NUMBER.test(trimmed) || !isFinite(Number(trimmed))) {
        return { ok: false, message: 'Enter a number, such as 12, -0.5 or 1e3.' }
      }
      return { ok: true, value: Number(trimmed) }
    }
    case 'boolean': {
      const lower = trimmed.toLowerCase()
      if (lower === 'true' || lower === 'false') {
        return { ok: true, value: lower === 'true' }
      }
      return { ok: false, message: 'Enter true or false.' }
    }
    case 'null': {
      let parsed: unknown
      try {
        parsed = JSON.parse(trimmed)
      } catch {
        return {
          ok: false,
          message: 'Enter null, a number, true, false or a quoted string such as "text".',
        }
      }
      if (parsed !== null && typeof parsed === 'object') {
        return { ok: false, message: 'A null value can only become a primitive here.' }
      }
      return { ok: true, value: parsed as string | number | boolean | null }
    }
  }
}

/** Parse optional JSON text; empty text gives `undefined`. Any JSON value passes. */
export function parseJsonValue(text: string): ParseResult<unknown> {
  const trimmed = text.trim()
  if (trimmed === '') {
    return { ok: true, value: undefined }
  }
  try {
    return { ok: true, value: JSON.parse(trimmed) as unknown }
  } catch (error) {
    return { ok: false, message: `Invalid JSON: ${jsonMessage(error)}` }
  }
}

/** Parse optional JSON text that must be an object; empty text gives `undefined`. */
export function parseJsonObject(text: string): ParseResult<Record<string, unknown> | undefined> {
  const parsed = parseJsonValue(text)
  if (!parsed.ok || parsed.value === undefined) {
    return parsed as ParseResult<undefined>
  }
  const value = parsed.value
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, message: 'Params must be a JSON object, such as {"id": "run"}.' }
  }
  return { ok: true, value: value as Record<string, unknown> }
}
