import { COMMON_NODE_PROPS, IMAGE_SRC_PATTERN, NODE_SPECS } from '@wearjs/ui/schema'
import type { NodeSpec, PropSpec } from '@wearjs/ui/schema'
import { positionKey } from './frames'
import { numberText } from './tree'
import type { ResolvedFrame, Session, SessionSnapshot } from './types'

/** The `format` of a session file. */
export const SESSION_FILE_FORMAT = 'wearjs-session'
/** The version of the session file format these tools write and open. */
export const SESSION_FILE_VERSION = 1
/** What a text of the app becomes in a session saved without app data. */
export const REMOVED_TEXT = '[removed]'
/**
 * What the separator of a picker group becomes in a session saved without
 * app data: one character, so the payload stays valid (1 to 3 characters).
 */
export const REMOVED_SEPARATOR = '-'
/** The end of the file name these tools suggest for a session file. */
export const SESSION_FILE_SUFFIX = '.wear-session.json'

/** One frame position of the session and the source position the host answered for it. */
export interface SessionFrame {
  readonly file: string
  readonly line: number
  readonly column?: number
  /** `null` when the host answered that the position has no source. */
  readonly resolved: ResolvedFrame | null
}

/**
 * A saved session: the protocol events the inspector held, in order, and the
 * source positions it had found for the frames of their errors. Nothing in it
 * is executed when it is opened; the inspector plays the events back.
 */
export interface SessionFile {
  readonly format: typeof SESSION_FILE_FORMAT
  readonly version: number
  /** The name given when saving. */
  readonly name: string
  /** When it was saved, as an ISO 8601 time. */
  readonly savedAt: string
  /** `removed`: app data was replaced by its shape (see `withoutAppData`). */
  readonly appData: 'removed' | 'included'
  readonly events: readonly Readonly<Record<string, unknown>>[]
  readonly frames: readonly SessionFrame[]
}

/** What the inspector shows about an open session file. */
export type SessionFileInfo = Pick<SessionFile, 'name' | 'savedAt' | 'appData'>

export interface SaveOptions {
  /** Defaults to `defaultSessionName`. */
  readonly name?: string
  /** Keep the app's data as it was shown. Default: false. */
  readonly includeAppData?: boolean
  /** The time of saving; defaults to now. */
  readonly now?: Date
}

export type SessionFileResult =
  | { readonly ok: true; readonly file: SessionFile }
  | { readonly ok: false; readonly message: string }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const MAX_DEPTH = 64

/**
 * The shape of a value: the same structure with no data in it. Every string
 * becomes `[removed]`, every number 0 and every boolean false; `null` stays,
 * an array keeps its length and an object keeps its keys.
 */
export function shapeOf(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) {
    return null
  }
  if (typeof value === 'string') {
    return REMOVED_TEXT
  }
  if (typeof value === 'number' || typeof value === 'bigint') {
    return 0
  }
  if (typeof value === 'boolean') {
    return false
  }
  if (Array.isArray(value)) {
    return value.map(item => shapeOf(item, depth + 1))
  }
  if (isRecord(value)) {
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) {
      out[key] = shapeOf(item, depth + 1)
    }
    return out
  }
  return value === undefined ? undefined : null
}

/**
 * Stand-ins for the identities on screens (node keys and list row ids): the
 * same value gets the same stand-in throughout one file, so a row keeps its
 * identity from render to render without its id.
 */
class Aliases {
  private readonly keys = new Map<string, string>()
  private readonly rows = new Map<string, string>()

  key(value: string): string {
    return this.alias(this.keys, 'key', value)
  }

  row(value: string): string {
    return this.alias(this.rows, 'row', value)
  }

  /** The stand-in of a row id already seen, if any. */
  knownRow(value: unknown): string | undefined {
    return typeof value === 'string' ? this.rows.get(value) : undefined
  }

  /**
   * A handler id with the keys in it replaced: a keyed node's handler id is
   * `k:<key>/<key>#<prop>` (each key escaped, see `serializeScreen` of
   * `@wearjs/ui`); a positional one (`h12`) has none and stays.
   */
  handler(value: string): string {
    const end = value.lastIndexOf('#')
    if (!value.startsWith('k:') || end < 2) {
      return value
    }
    const keys = value
      .slice(2, end)
      .split('/')
      .map(part => this.key(part.replace(/%2F/g, '/').replace(/%23/g, '#').replace(/%25/g, '%')))
    return `k:${keys.join('/')}${value.slice(end)}`
  }

  private alias(map: Map<string, string>, prefix: string, value: string): string {
    let alias = map.get(value)
    if (alias === undefined) {
      alias = `${prefix}-${map.size + 1}`
      map.set(value, alias)
    }
    return alias
  }
}

const SPECS: Readonly<Record<string, NodeSpec>> = NODE_SPECS
const BODY_PROPS: Readonly<Record<string, PropSpec>> = COMMON_NODE_PROPS
const HANDLER_NAME = /^on[A-Z]/

/** Props of the payload envelope that hold no app data. */
const ENVELOPE_KEPT = new Set(['version', 'renderId', 'depth', 'canGoBack', 'theme'])

/**
 * A node of a type these tools do not know, or a value under a prop they do
 * not know: everything becomes its shape except the `type` and the handler
 * ids of nested nodes, so the outline keeps its structure.
 */
function unknownShape(value: unknown, aliases: Aliases, depth: number): unknown {
  if (depth > MAX_DEPTH) {
    return null
  }
  if (Array.isArray(value)) {
    return value.map(item => unknownShape(item, aliases, depth + 1))
  }
  if (!isRecord(value)) {
    return shapeOf(value)
  }
  const out: Record<string, unknown> = {}
  for (const [name, item] of Object.entries(value)) {
    out[name] =
      name === 'type' && typeof item === 'string'
        ? item
        : HANDLER_NAME.test(name) && typeof item === 'string'
          ? aliases.handler(item)
          : unknownShape(item, aliases, depth + 1)
  }
  return out
}

/** The lowest value a node's `value` may take: its `min`, the start of its range, or 0. */
function lowestValue(node: Record<string, unknown>, spec: PropSpec): number {
  if (typeof node.min === 'number') {
    return node.min
  }
  if (spec.range) {
    return spec.range[0]
  }
  return typeof node.max === 'number' ? Math.min(0, node.max) : 0
}

function redactProp(
  name: string,
  spec: PropSpec,
  value: unknown,
  owner: Record<string, unknown>,
  aliases: Aliases,
  depth: number,
): unknown {
  switch (spec.kind) {
    case 'handler':
      return typeof value === 'string' ? aliases.handler(value) : value
    case 'enum':
    case 'color':
      return value
    case 'nodes':
      return Array.isArray(value)
        ? value.map(child => redactNode(child, false, aliases, depth + 1))
        : unknownShape(value, aliases, depth + 1)
    case 'items': {
      if (!Array.isArray(value)) {
        return unknownShape(value, aliases, depth + 1)
      }
      const itemProps = spec.itemProps ?? {}
      return value.map(item => {
        if (!isRecord(item)) {
          return unknownShape(item, aliases, depth + 1)
        }
        const out: Record<string, unknown> = {}
        for (const [key, entry] of Object.entries(item)) {
          const itemSpec = itemProps[key]
          out[key] =
            key === 'id' && typeof entry === 'string'
              ? aliases.row(entry)
              : itemSpec
                ? redactProp(key, itemSpec, entry, item, aliases, depth + 1)
                : unknownShape(entry, aliases, depth + 1)
        }
        return out
      })
    }
    case 'string':
      if (typeof value !== 'string') {
        return unknownShape(value, aliases, depth + 1)
      }
      if (name === 'key') {
        return aliases.key(value)
      }
      // A picker's value is the id of an option, which keeps the stand-in of
      // that option, or a number as text, which becomes the lowest value.
      if (name === 'value' && owner.type === 'picker') {
        return Array.isArray(owner.options)
          ? aliases.row(value)
          : numberText(typeof owner.min === 'number' ? owner.min : 0)
      }
      // The separator of a picker group is a text of the app, with a length
      // the schema bounds: it becomes one fixed character.
      if (name === 'separator' && owner.type === 'pickerGroup') {
        return REMOVED_SEPARATOR
      }
      // An image's asset path names a file of the app, not data of its user.
      return spec.pattern === IMAGE_SRC_PATTERN ? value : REMOVED_TEXT
    case 'number':
      if (typeof value !== 'number') {
        return unknownShape(value, aliases, depth + 1)
      }
      // A control's value is data; its bounds, step and sizes are layout.
      return name === 'value' ? lowestValue(owner, spec) : value
    case 'boolean':
      if (typeof value !== 'boolean') {
        return unknownShape(value, aliases, depth + 1)
      }
      return name === 'value' ? false : value
    default:
      return unknownShape(value, aliases, depth + 1)
  }
}

function redactNode(node: unknown, root: boolean, aliases: Aliases, depth: number): unknown {
  if (depth > MAX_DEPTH || !isRecord(node)) {
    return unknownShape(node, aliases, depth)
  }
  const type = node.type
  const spec =
    typeof type === 'string' && Object.prototype.hasOwnProperty.call(SPECS, type)
      ? SPECS[type]
      : undefined
  if (!spec) {
    return unknownShape(node, aliases, depth)
  }
  const props: Readonly<Record<string, PropSpec>> = root
    ? spec.props
    : { ...spec.props, ...BODY_PROPS }
  const out: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(node)) {
    const prop = Object.prototype.hasOwnProperty.call(props, name) ? props[name] : undefined
    out[name] =
      name === 'type'
        ? value
        : prop
          ? redactProp(name, prop, value, node, aliases, depth)
          : unknownShape(value, aliases, depth + 1)
  }
  return out
}

/** A render payload without the app's data: see `withoutAppData`. */
function redactPayload(payload: unknown, aliases: Aliases): unknown {
  if (!isRecord(payload)) {
    return shapeOf(payload)
  }
  const out: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(payload)) {
    out[name] =
      name === 'screen'
        ? redactNode(value, true, aliases, 0)
        : ENVELOPE_KEPT.has(name)
          ? value
          : shapeOf(value)
  }
  return out
}

/**
 * What happens to a field of an event saved without app data:
 *
 * - `keep`: saved as it is (it describes the event, or it is the developer's
 *   own diagnostics: log text, error messages, failure messages and codes);
 * - `shape`: replaced by its shape (`shapeOf`);
 * - `screen`: a render payload, reduced by the schema (see `withoutAppData`);
 * - `stack`: the navigation stack, its screen ids kept and its params shaped;
 * - `handler`: a handler id, its keys replaced by their stand-ins;
 * - `row`: an action value, the stand-in of the row it names or its shape;
 * - `url`: a request URL, its query values, fragment and credentials
 *   replaced (`urlWithoutAppData`).
 */
export type FieldRule = 'keep' | 'shape' | 'screen' | 'stack' | 'handler' | 'row' | 'url'

/**
 * The rule for every field of every event type of the developer-tools
 * protocol (`packages/core/src/devtools/protocol.ts`). A field without a rule
 * is left out of a file without app data, so a new protocol field reaches a
 * file only after a decision here; `session-file.spec.ts` fails while a field
 * of the protocol has none.
 */
export const EVENT_FIELD_RULES: Readonly<Record<string, Readonly<Record<string, FieldRule>>>> = {
  hello: {
    type: 'keep',
    at: 'keep',
    appId: 'keep',
    platform: 'keep',
    protocolVersion: 'keep',
    schemaVersion: 'keep',
    bundleId: 'keep',
    capabilities: 'keep',
  },
  render: {
    type: 'keep',
    at: 'keep',
    screenId: 'keep',
    renderId: 'keep',
    depth: 'keep',
    payload: 'screen',
    durationMs: 'keep',
    bytes: 'keep',
  },
  action: {
    type: 'keep',
    at: 'keep',
    handlerId: 'handler',
    value: 'row',
    renderId: 'keep',
    outcome: 'keep',
    startedAt: 'keep',
  },
  navigation: { type: 'keep', at: 'keep', stack: 'stack', reason: 'keep', open: 'keep' },
  state: {
    type: 'keep',
    at: 'keep',
    scope: 'keep',
    store: 'keep',
    state: 'shape',
    changedKeys: 'keep',
  },
  bridge: {
    type: 'keep',
    at: 'keep',
    phase: 'keep',
    plugin: 'keep',
    method: 'keep',
    event: 'keep',
    callbackId: 'keep',
    args: 'shape',
    data: 'shape',
    error: 'keep',
    code: 'keep',
    simulated: 'keep',
    fallback: 'keep',
    redacted: 'keep',
    durationMs: 'keep',
  },
  request: {
    type: 'keep',
    at: 'keep',
    phase: 'keep',
    id: 'keep',
    method: 'keep',
    url: 'url',
    headers: 'shape',
    body: 'shape',
    requestBytes: 'keep',
    status: 'keep',
    responseBytes: 'keep',
    durationMs: 'keep',
    error: 'keep',
    code: 'keep',
    refused: 'keep',
  },
  log: { type: 'keep', at: 'keep', level: 'keep', message: 'keep' },
  error: {
    type: 'keep',
    at: 'keep',
    context: 'keep',
    name: 'keep',
    message: 'keep',
    stack: 'keep',
    bundleId: 'keep',
  },
  failureTables: {
    type: 'keep',
    at: 'keep',
    tables: 'keep',
    shell: 'keep',
    plugins: 'keep',
    platform: 'keep',
  },
}

/**
 * Event types left out of a file without app data. `pluginAnswers` holds the
 * answers the tools give to plugin calls, with the values typed for their
 * messages: a shape of them would show answers nobody set. `test` holds, as
 * text, the transcript of a scenario that `wear test --target` ran in the
 * app: its screens, calls and console lines. `record` holds a record of a
 * recording, with the answers and events the app received.
 */
export const LEFT_OUT_EVENT_TYPES: ReadonlySet<string> = new Set([
  'pluginAnswers',
  'test',
  'record',
])

/**
 * A request URL without the app's data: the scheme, host, port and path stay;
 * each query value, a query item without a name, the fragment and the
 * credentials before the host become `[removed]`; the query's names stay.
 * Anything but a string becomes its shape.
 */
export function urlWithoutAppData(value: unknown): unknown {
  if (typeof value !== 'string') {
    return shapeOf(value)
  }
  let rest = value
  let fragment = ''
  const hash = rest.indexOf('#')
  if (hash !== -1) {
    fragment = hash === rest.length - 1 ? '#' : `#${REMOVED_TEXT}`
    rest = rest.slice(0, hash)
  }
  let query = ''
  const mark = rest.indexOf('?')
  if (mark !== -1) {
    const items = rest
      .slice(mark + 1)
      .split('&')
      .map(item => {
        if (item === '') {
          return item
        }
        const equals = item.indexOf('=')
        return equals <= 0 ? REMOVED_TEXT : `${item.slice(0, equals)}=${REMOVED_TEXT}`
      })
    query = `?${items.join('&')}`
    rest = rest.slice(0, mark)
  }
  rest = rest.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, `$1${REMOVED_TEXT}@`)
  return rest + query + fragment
}

/** A navigation stack: each entry's screen id kept, its params shaped, nothing else. */
const redactStack = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(entry =>
        isRecord(entry)
          ? {
              ...('screenId' in entry ? { screenId: entry.screenId } : {}),
              ...('params' in entry ? { params: shapeOf(entry.params) } : {}),
            }
          : shapeOf(entry),
      )
    : shapeOf(value)

function redactField(rule: FieldRule, value: unknown, aliases: Aliases): unknown {
  switch (rule) {
    case 'keep':
      return value
    case 'shape':
      return shapeOf(value)
    case 'screen':
      return redactPayload(value, aliases)
    case 'stack':
      return redactStack(value)
    case 'handler':
      return typeof value === 'string' ? aliases.handler(value) : shapeOf(value)
    case 'row':
      // A tapped row keeps its stand-in, so the action still names its row.
      return aliases.knownRow(value) ?? shapeOf(value)
    case 'url':
      return urlWithoutAppData(value)
  }
}

function redactEvent(
  event: Readonly<Record<string, unknown>>,
  aliases: Aliases,
): Record<string, unknown> {
  const type = String(event.type)
  const rules = Object.prototype.hasOwnProperty.call(EVENT_FIELD_RULES, type)
    ? EVENT_FIELD_RULES[type]
    : undefined
  const out: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(event)) {
    if (!rules) {
      // An event type these tools do not know: nothing but its type and time.
      out[name] = name === 'type' || name === 'at' ? value : shapeOf(value)
      continue
    }
    const rule = Object.prototype.hasOwnProperty.call(rules, name) ? rules[name] : undefined
    // A field without a rule is left out: it reaches a file only after a decision.
    if (rule !== undefined) {
      out[name] = redactField(rule, value, aliases)
    }
  }
  return out
}

/**
 * The events without the app's data, in the same order. What is removed:
 *
 * - `state`: the value of the app state and of each store becomes its shape
 *   (`shapeOf`); the store name and the changed keys stay.
 * - `render`: on the screen every text becomes `[removed]` (titles, labels,
 *   values, units, details, alternative texts); a control's `value` becomes
 *   the lowest value it allows (a toggle's becomes false, a picker's the
 *   stand-in of its option or its lowest number as text, the separator of a
 *   picker group becomes `-`); node keys and
 *   list row ids become stand-ins (`key-1`, `row-1`), the same for the same
 *   value throughout the file, also where a key is part of a handler id
 *   (`k:key-1/key-2#onTap`). Node types, positional handler ids (`h3`),
 *   roles, colours, icon names, image asset paths, bounds, steps, sizes and
 *   the other on/off props stay, and so do the screen id, the timings and the
 *   size.
 * - `navigation`: the params of each screen on the stack become their shape;
 *   the screen ids, the reason, and the source, route and outcome of an open
 *   request stay.
 * - `action`: the value becomes its shape, or the stand-in of the row it
 *   names; the handler id stays, with its keys replaced; the outcome stays.
 * - `bridge`: the arguments of a call and the data of a result or a native
 *   event become their shape; the plugin, method, event name, timings, the
 *   failure message and code, and the marks of a call the tools answered
 *   (`simulated`) and of one the development fallback answered (`fallback`)
 *   stay.
 * - `request`: the headers and the body of a `fetch` call become their
 *   shape, and so do the query values of its URL (`urlWithoutAppData`); the
 *   method, the scheme, host and path, the status, the sizes, the timings,
 *   the failure message and code, and the policy's reason stay.
 * - `pluginAnswers`, the answers the tools give to plugin calls, is left out,
 *   and so are `test`, a part of the result of a scenario run in the app,
 *   and `record`, a record of a recording.
 * - `hello`, `log`, `error` and `failureTables` stay as they are: log text,
 *   error messages and failure messages are the developer's own diagnostics,
 *   and the failure tables are part of the app's plugins.
 * - A field of a known event type that `EVENT_FIELD_RULES` does not name is
 *   left out. An event of a type these tools do not know keeps only its `type`
 *   and `at`, every other field becomes its shape. A node of a type the schema
 *   does not know, and a prop it does not know, become their shape apart from
 *   nested types and handler ids.
 */
export function withoutAppData(
  events: readonly Readonly<Record<string, unknown>>[],
): Record<string, unknown>[] {
  const aliases = new Aliases()
  return events
    .filter(event => !LEFT_OUT_EVENT_TYPES.has(String(event.type)))
    .map(event => redactEvent(event, aliases))
}

/** The positions the host answered for, from the console entries of a snapshot, each once. */
export function frameTable(snapshot: Pick<SessionSnapshot, 'console'>): SessionFrame[] {
  const seen = new Set<string>()
  const table: SessionFrame[] = []
  for (const entry of snapshot.console.entries) {
    for (const frame of entry.stack) {
      if (frame.resolved === undefined || frame.file === undefined || frame.line === undefined) {
        continue
      }
      const position = {
        file: frame.file,
        line: frame.line,
        ...(frame.column === undefined ? {} : { column: frame.column }),
      }
      const key = positionKey(position)
      if (!seen.has(key)) {
        seen.add(key)
        table.push({ ...position, resolved: frame.resolved })
      }
    }
  }
  return table
}

/** `<app id> on <platform>`, or a plain name before the app has said hello. */
export function defaultSessionName(snapshot: Pick<SessionSnapshot, 'connection'>): string {
  const hello = snapshot.connection.hello
  return hello ? `${hello.appId ?? 'app'} on ${hello.platform}` : 'wear.js session'
}

/** A copy of an event that survives JSON, or undefined for one that does not. */
const jsonCopy = (
  event: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> | undefined => {
  try {
    const text = JSON.stringify(event)
    return typeof text === 'string' ? (JSON.parse(text) as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

/**
 * The session file of what a session holds now: its events, with app data
 * replaced by its shape unless `includeAppData` is set, and the source
 * positions found for the frames of its errors.
 */
export function createSessionFile(
  source: Pick<Session, 'events' | 'snapshot'>,
  options: SaveOptions = {},
): SessionFile {
  const include = options.includeAppData === true
  const copied = source
    .events()
    .map(jsonCopy)
    .filter((event): event is Readonly<Record<string, unknown>> => event !== undefined)
  const name = options.name?.trim()
  return {
    format: SESSION_FILE_FORMAT,
    version: SESSION_FILE_VERSION,
    name: name ? name : defaultSessionName(source.snapshot),
    savedAt: (options.now ?? new Date()).toISOString(),
    appData: include ? 'included' : 'removed',
    events: include ? copied : withoutAppData(copied),
    frames: frameTable(source.snapshot),
  }
}

/** The file's text: JSON, two spaces of indentation, a final newline. */
export const serializeSessionFile = (file: SessionFile): string =>
  `${JSON.stringify(file, null, 2)}\n`

/** `<name>-<yyyymmdd>T<hhmmss>.wear-session.json`, the name in lowercase letters, digits and hyphens. */
export function sessionFileName(file: Pick<SessionFile, 'name' | 'savedAt'>): string {
  const slug =
    file.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
      .replace(/-+$/, '') || 'session'
  const stamp = file.savedAt.replace(/[-:]/g, '').slice(0, 15)
  return `${slug}-${stamp}${SESSION_FILE_SUFFIX}`
}

const NOT_A_SESSION = 'This file is not a wear.js session file.'

const isFrame = (value: unknown): value is SessionFrame => {
  if (!isRecord(value)) {
    return false
  }
  const resolved = value.resolved
  return (
    typeof value.file === 'string' &&
    typeof value.line === 'number' &&
    (value.column === undefined || typeof value.column === 'number') &&
    (resolved === null ||
      (isRecord(resolved) &&
        typeof resolved.file === 'string' &&
        typeof resolved.line === 'number' &&
        typeof resolved.inProject === 'boolean'))
  )
}

/**
 * Read a session file that was parsed from JSON. Refused, with one sentence
 * that says why: anything that is not a session file, a file of another
 * format version, and a file without a list of events. Events that are not
 * protocol events (an object with a string `type` and a numeric `at`) and
 * frames of another shape are left out.
 */
export function readSessionFile(value: unknown): SessionFileResult {
  if (!isRecord(value) || value.format !== SESSION_FILE_FORMAT) {
    return { ok: false, message: NOT_A_SESSION }
  }
  if (value.version !== SESSION_FILE_VERSION) {
    const version =
      typeof value.version === 'number' || typeof value.version === 'string'
        ? String(value.version)
        : 'unknown'
    return {
      ok: false,
      message: `This session file has version ${version}; these tools open version ${SESSION_FILE_VERSION}. Open it with the wear.js tools that saved it.`,
    }
  }
  if (!Array.isArray(value.events)) {
    return { ok: false, message: 'This session file has no list of events.' }
  }
  const events = value.events.filter(
    (event): event is Record<string, unknown> =>
      isRecord(event) && typeof event.type === 'string' && typeof event.at === 'number',
  )
  return {
    ok: true,
    file: {
      format: SESSION_FILE_FORMAT,
      version: SESSION_FILE_VERSION,
      name: typeof value.name === 'string' && value.name.trim() ? value.name : 'Session',
      savedAt: typeof value.savedAt === 'string' ? value.savedAt : '',
      appData: value.appData === 'included' ? 'included' : 'removed',
      events,
      frames: Array.isArray(value.frames) ? value.frames.filter(isFrame) : [],
    },
  }
}

/** Parse the text of a session file; see `readSessionFile` for what is refused. */
export function parseSessionFile(text: string): SessionFileResult {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { ok: false, message: 'This file is not a wear.js session file. It is not JSON.' }
  }
  return readSessionFile(value)
}

/** The info line of an open file. */
export const sessionFileInfo = (file: SessionFile): SessionFileInfo => ({
  name: file.name,
  savedAt: file.savedAt,
  appData: file.appData,
})

/** The local date and time of saving, or a phrase for a file whose time cannot be read. */
export function savedAtText(savedAt: string): string {
  const date = new Date(savedAt)
  return savedAt === '' || Number.isNaN(date.getTime())
    ? 'at an unknown time'
    : date.toLocaleString()
}

/** Shown under Save while app data is left out. */
export const APP_DATA_REMOVED_NOTE =
  'App data is replaced by its shape: state and store values, the text and values on screens, navigation params, action values, the arguments and results of plugin calls, and the headers, bodies and query values of requests. Log lines, error messages and the failure messages of plugin calls and requests are kept as the app wrote them.'

/** Shown under Save while app data is included. */
export const APP_DATA_INCLUDED_NOTE =
  'The file holds the app data as the inspector shows it. Share it only with people who may see that data.'
