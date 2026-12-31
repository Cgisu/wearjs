/**
 * `wear replay --to-scenario`: a recording (commands/dev-record.ts) written as
 * a scenario file (`wear test`, docs/guide/testing.md) that a person then
 * edits. What the watch sent into the script becomes what a scenario has a
 * word for:
 *
 * - an action of the screen (`Ui` `action`, a tool command that dispatches one)
 *   becomes `t.tap`, `t.select` or `t.change` on `t.get(type, match)`, with the
 *   node found in the render the action was sent for. A render comes from
 *   `events.jsonl` when the recording has it, otherwise from the replay of the
 *   recording. An action that cannot be tied to one node is a comment that
 *   says why.
 * - the answers of plugin calls become the `plugins` table, one answer per
 *   call in the order of the calls; an answer that came after other input is
 *   `hold()` there and `t.answer` where it came.
 * - a phase (`Ui` `lifecycle`) becomes `t.phase`; a display event (`Ui`
 *   `display`) with the phase event a shell sends after it becomes `t.dim`
 *   or `t.wake`.
 * - an open request becomes `t.open` with the request the shell handed over
 *   (`Ui` `open` and the answer of `Ui.takeOpen`), or `open` of the scenario
 *   when the shell offered it before the app ran.
 * - a request's result becomes the `fetch` table, by URL.
 * - the clock, the timers and the time the watch read become `t.advance`.
 * - the script's state and the snapshot it was offered are not copied; the
 *   file says where they would go.
 * - a value the watch withheld stays withheld, and a comment marks it.
 */

import { buildSync } from 'esbuild'
import * as fs from 'fs'
import * as path from 'path'
import * as vm from 'vm'
import { formatFailure } from '@wearjs/core'
import { resolvePackage } from '../plugins/resolve-package'
import { testRunConfig, type TestPlugin } from './config'
import { decodeArgument } from './node-harness'
import {
  timeZoneFor,
  withGaps,
  type Recording,
  type RecordedOp,
  type RecordLine,
  type ReplayResult,
} from './replay'

/** Columns after which a literal is written over several lines (prettier's width of this repository). */
const WIDTH = 100

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/

/** `text` as a string literal in single quotes. */
export function quote(text: string): string {
  return `'${text.replace(
    // eslint-disable-next-line no-control-regex
    /[\\'\u0000-\u001f\u007f\u2028\u2029]/g,
    char => {
      switch (char) {
        case '\\':
          return '\\\\'
        case "'":
          return "\\'"
        case '\n':
          return '\\n'
        case '\r':
          return '\\r'
        case '\t':
          return '\\t'
        default:
          return `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`
      }
    },
  )}'`
}

const keyOf = (name: string): string => (IDENTIFIER.test(name) ? name : quote(name))

/** A JSON value on one line. */
function flat(value: unknown): string {
  if (value === null) return 'null'
  switch (typeof value) {
    case 'string':
      return quote(value)
    case 'number':
      return Number.isFinite(value) ? (Object.is(value, -0) ? '0' : String(value)) : 'null'
    case 'boolean':
      return String(value)
    case 'object':
      break
    default:
      return 'undefined'
  }
  if (Array.isArray(value)) return `[${value.map(flat).join(', ')}]`
  const entries = Object.entries(value as Record<string, unknown>).filter(
    ([, item]) => item !== undefined,
  )
  if (entries.length === 0) return '{}'
  return `{ ${entries.map(([key, item]) => `${keyOf(key)}: ${flat(item)}`).join(', ')} }`
}

/**
 * A JSON value as a JavaScript literal, over several lines where it does not
 * fit in the width: `indent` columns for the closing bracket, `used` columns
 * taken on the line it starts on.
 */
export function literal(value: unknown, indent = 0, used = 0): string {
  const line = flat(value)
  if (used + line.length < WIDTH || typeof value !== 'object' || value === null) return line
  const pad = ' '.repeat(indent + 2)
  if (Array.isArray(value)) {
    const items = value.map(item => `${pad}${literal(item, indent + 2, pad.length)},`)
    return `[\n${items.join('\n')}\n${' '.repeat(indent)}]`
  }
  const entries = Object.entries(value as Record<string, unknown>).filter(
    ([, item]) => item !== undefined,
  )
  const fields = entries.map(([key, item]) => {
    const head = `${pad}${keyOf(key)}: `
    return `${head}${literal(item, indent + 2, head.length)},`
  })
  return `{\n${fields.join('\n')}\n${' '.repeat(indent)}}`
}

// ---------------------------------------------------------------------------
// Failure tables

/** One entry of a plugin's failure table, as the table's data holds it. */
interface TableSpec {
  code: string
  message: string
  sites: string[]
}

/** The failure table of a plugin package, read as data. */
export interface LoadedTable {
  /** The plugin on the bridge (`Health`). */
  plugin: string
  /** The name the package exports it under (`HEALTH_FAILURES`). */
  exportName: string
  /** The module that exports it (`@wearjs/plugin-health/failures`). */
  module: string
  specs: Record<string, TableSpec>
}

/**
 * The failure table of `plugin`, from `<package>/failures` of the project. The
 * module is bundled with esbuild, as a scenario file is, and evaluated in a
 * context with no globals and no `require`. That keeps the names of this
 * process out of its way and is no security boundary: the module is code of a
 * dependency of the project. A text instead of the table says why it could not
 * be read.
 */
export function loadFailureTable(projectDir: string, plugin: TestPlugin): LoadedTable | string {
  const found = resolvePackage(plugin.package, projectDir)
  if (found === undefined) return `${plugin.package} is not installed`
  const exported = (found.manifest.exports as Record<string, unknown> | undefined)?.['./failures']
  if (exported === undefined && !hasFile(found.dir, 'failures')) {
    return `${plugin.package} exports no ./failures`
  }
  const module = `${plugin.package}/failures`
  try {
    const built = buildSync({
      stdin: {
        contents: `export * from ${JSON.stringify(module)}`,
        resolveDir: projectDir,
        loader: 'js',
      },
      absWorkingDir: projectDir,
      bundle: true,
      write: false,
      format: 'cjs',
      platform: 'neutral',
      mainFields: ['module', 'main'],
      conditions: ['module', 'default'],
      target: 'es2017',
      logLevel: 'silent',
    })
    const text = vm.runInNewContext(
      `(function () { var module = { exports: {} }; var exports = module.exports;\n${built.outputFiles[0].text}\n` +
        'return JSON.stringify(Object.keys(module.exports).map(function (name) {' +
        ' var table = module.exports[name];' +
        " if (table === null || typeof table !== 'object' || typeof table.plugin !== 'string' || table.specs === null || typeof table.specs !== 'object') return null;" +
        ' return { name: name, plugin: table.plugin, specs: table.specs } })) })()',
      {},
      { timeout: 5000 },
    ) as string
    const tables = (JSON.parse(text) as ({ name: string; plugin: string; specs: object } | null)[])
      .filter(table => table !== null)
      .map(table => table as { name: string; plugin: string; specs: Record<string, TableSpec> })
    const own = tables.find(table => table.plugin === plugin.name)
    return own === undefined
      ? `${module} has no table for ${plugin.name}`
      : { plugin: own.plugin, exportName: own.name, module, specs: own.specs }
  } catch (error) {
    return (error as Error).message.split('\n')[0]
  }
}

const hasFile = (dir: string, name: string): boolean =>
  ['.ts', '.js', '.mjs', '.cjs'].some(extension =>
    fs.existsSync(path.join(dir, `${name}${extension}`)),
  )

const CALL_PREFIX = /^([A-Z][A-Za-z0-9]*)\.([A-Za-z][A-Za-z0-9]*)\b/

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The entry of `table` that a shell of `platform` answers the call
 * `plugin.method` with the code and the message of a recorded failure: the
 * entry's id and the values of its placeholders (`{method}` is the call's).
 * Undefined when no entry gives exactly that failure.
 */
export function matchFailure(
  table: LoadedTable,
  call: { plugin: string; method: string; platform: string },
  failure: { code: string; message: string },
): { id: string; params?: Record<string, string> } | undefined {
  for (const [id, spec] of Object.entries(table.specs)) {
    if (spec.code !== failure.code) continue
    const shells: string[] = spec.sites.filter(site => site === 'watchos' || site === 'wearos')
    if (shells.length === 0 || !shells.includes(call.platform)) continue
    const fixed = CALL_PREFIX.exec(spec.message)
    if (fixed !== null && fixed[1] === call.plugin && fixed[2] !== call.method) continue
    const names: string[] = []
    const pattern = spec.message
      .split(/(\{[A-Za-z_][A-Za-z0-9_]*\})/)
      .map(part => {
        const placeholder = /^\{([A-Za-z_][A-Za-z0-9_]*)\}$/.exec(part)
        if (placeholder === null) return escapeRegExp(part)
        names.push(placeholder[1])
        return '([\\s\\S]*?)'
      })
      .join('')
    const found = new RegExp(`^${pattern}$`).exec(failure.message)
    if (found === null) continue
    const params: Record<string, string> = {}
    let consistent = true
    names.forEach((name, index) => {
      const value = found[index + 1]
      if (name === 'method') {
        if (value !== call.method) consistent = false
      } else if (name in params && params[name] !== value) {
        consistent = false
      } else {
        params[name] = value
      }
    })
    if (!consistent) continue
    // The entry must give the recorded text back, as the scenario's answer will.
    if (formatFailure(spec.message, { ...params, method: call.method }) !== failure.message)
      continue
    return Object.keys(params).length === 0 ? { id } : { id, params }
  }
  return undefined
}

// ---------------------------------------------------------------------------
// The render, and the node an action hit

type Json = Record<string, unknown>

const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Every node of `type` under `value` that `accept` takes, in the order `t.get` searches. */
function collect(
  value: unknown,
  type: string | undefined,
  accept: (node: Json) => boolean,
): Json[] {
  const out: Json[] = []
  const walk = (item: unknown): void => {
    if (Array.isArray(item)) {
      for (const child of item) walk(child)
      return
    }
    if (!isRecord(item)) return
    if (
      typeof item.type === 'string' &&
      (type === undefined || item.type === type) &&
      accept(item)
    ) {
      out.push(item)
    }
    for (const key of Object.keys(item)) if (key !== 'type') walk(item[key])
  }
  walk(value)
  return out
}

/** The name a node is known by in `t.get`: its label, its title, or a text's value. */
const nameOf = (node: Json): string | undefined => {
  if (typeof node.label === 'string') return node.label
  if (typeof node.title === 'string') return node.title
  if (node.type === 'text' && typeof node.value === 'string') return node.value
  return undefined
}

const HANDLER_PROP = /^on[A-Z]/

/** The nodes that hold `handlerId` in a handler prop, with the prop. */
function nodesWithHandler(body: unknown, handlerId: string): { node: Json; prop: string }[] {
  const found: { node: Json; prop: string }[] = []
  for (const node of collect(body, undefined, () => true)) {
    for (const prop of Object.keys(node)) {
      if (HANDLER_PROP.test(prop) && node[prop] === handlerId) found.push({ node, prop })
    }
  }
  return found
}

/**
 * What follows the type in `t.get(type, …)` for `node`: nothing when it is the
 * only node of its type, else its name, its key, or props that no other node
 * of the type shares. Undefined when none of those tells it apart.
 */
function matchFor(body: unknown, node: Json): string | undefined {
  const type = node.type as string
  if (collect(body, type, () => true).length === 1) return ''
  const name = nameOf(node)
  if (
    name !== undefined &&
    !name.startsWith('#') &&
    collect(body, type, other => nameOf(other) === name).length === 1
  ) {
    return `, ${quote(name)}`
  }
  const key = node.key
  if (typeof key === 'string' && collect(body, type, other => other.key === key).length === 1) {
    return `, ${quote(`#${key}`)}`
  }
  const scalars = Object.entries(node).filter(
    ([prop, value]) =>
      prop !== 'type' &&
      !HANDLER_PROP.test(prop) &&
      (value === null || ['string', 'number', 'boolean'].includes(typeof value)),
  )
  const sharing = (props: [string, unknown][]): number =>
    collect(body, type, other => props.every(([prop, value]) => other[prop] === value)).length
  for (const candidate of [...scalars.map(entry => [entry]), scalars]) {
    if (candidate.length > 0 && sharing(candidate) === 1) {
      return `, ${flat(Object.fromEntries(candidate))}`
    }
  }
  return undefined
}

// ---------------------------------------------------------------------------
// The recording as entries

interface Entry {
  n: number
  /** The global the shell called; undefined for entry 0, the evaluation of the script. */
  call?: string
  args: unknown[]
  ops: RecordedOp[]
  clock: number[]
  flags: string[]
}

type RecordEntry = Extract<RecordLine, { n: number }>

const entryOf = (record: RecordEntry): Entry => {
  const [call, ...args] = record.enter ?? []
  return {
    n: record.n,
    ...(call === undefined ? {} : { call }),
    args: args.map(decodeArgument),
    ops: record.ops ?? [],
    clock: record.clock ?? [],
    flags: record.flags ?? [],
  }
}

/** One answer of the `plugins` table. */
interface Slot {
  /** The answer as JavaScript, for a line that starts at column `indent`. */
  expr: (indent: number) => string
  /** Comments above the answer. */
  notes: string[]
  /** The shell answered DISABLED for a plugin of the project: nothing to write when the plugin is off. */
  disabled?: boolean
}

/** What the generator wrote, and what it says about it. */
export interface ScenarioText {
  text: string
  /** Lines for the person who ran the command, in the order they matter. */
  notes: string[]
  /** Actions and commands written as statements. */
  actions: number
  /** Inputs that were left as a comment, each with its reason. */
  skipped: number
}

export interface ScenarioOptions {
  projectDir: string
  /** The replay of the recording, run with `collect`. */
  replay: ReplayResult
  /** The last entry to write, as `wear replay --until`. */
  until?: number
  /** The plugins of the project; read from the project when not given. */
  plugins?: TestPlugin[]
  /** The failure table of a plugin; read from the plugin's package by default. */
  table?: (plugin: TestPlugin) => LoadedTable | string
}

/** The commands that only ask the app to report; a scenario reads state through `t`. */
const QUERY_COMMANDS = new Set(['requestSnapshot', 'requestFailures'])

const PHASES = new Set(['active', 'inactive', 'background'])

/**
 * The statement for a Ui display event that the phase event `next` follows
 * as a shell sends the pair: `dimmed` then `inactive` is `t.dim`, `on` then
 * `active` is `t.wake`. Undefined for any other event or pair.
 */
const displayStatement = (data: unknown, next: Entry | undefined): string | undefined => {
  if (!isRecord(data) || next === undefined || next.call !== '__wearNativeEvent') return undefined
  if (next.args[0] !== 'Ui' || next.args[1] !== 'lifecycle') return undefined
  const phase = parseJson(next.args[2])?.value
  if (!isRecord(phase) || Object.keys(phase).length !== 1) return undefined
  const keys = Object.keys(data).sort().join(',')
  if (data.state === 'on' && keys === 'state') {
    return phase.phase === 'active' ? 'await t.wake()' : undefined
  }
  if (
    data.state !== 'dimmed' ||
    keys !== 'burnIn,lowBit,state,updates' ||
    (data.updates !== 'minute' && data.updates !== 'second') ||
    typeof data.burnIn !== 'boolean' ||
    typeof data.lowBit !== 'boolean' ||
    phase.phase !== 'inactive'
  ) {
    return undefined
  }
  // Only what differs from t.dim()'s defaults.
  const details: string[] = []
  if (data.updates === 'second') details.push("updates: 'second'")
  if (data.burnIn) details.push('burnIn: true')
  if (data.lowBit) details.push('lowBit: true')
  return details.length === 0 ? 'await t.dim()' : `await t.dim({ ${details.join(', ')} })`
}

/** An action as the shell sends it: the handler, its value and the render it came from. */
interface Action {
  handlerId: string
  value?: unknown
  renderId?: unknown
}

const actionFields = (data: Json): Action => ({
  handlerId: String(data.handlerId),
  value: data.value,
  renderId: data.renderId,
})

/** The action a tool command dispatches, in its two forms. */
const commandAction = (command: Json): Action | undefined => {
  if (command.type === 'dispatchAction') return actionFields(command)
  if (
    command.type === 'emitPluginEvent' &&
    command.plugin === 'Ui' &&
    command.event === 'action' &&
    isRecord(command.data)
  ) {
    return actionFields(command.data)
  }
  return undefined
}

const parseJson = (text: unknown): { value: unknown } | undefined => {
  if (typeof text !== 'string') return undefined
  try {
    return { value: JSON.parse(text) }
  } catch {
    return undefined
  }
}

/** What ends a line of JavaScript: a `//` comment ends at any of them, not only at a line feed. */
const LINE_END = /\r\n|[\n\r\u2028\u2029]/

/** `text` as one line of a comment. */
const oneLine = (text: string): string => text.split(LINE_END).join(' ')

/** The scenario file of `recording`. */
export function recordingToScenario(recording: Recording, options: ScenarioOptions): ScenarioText {
  const { header } = recording
  const platform = header.platform === 'wearos' ? 'wearos' : 'watchos'
  const notes: string[] = []
  const entries: Entry[] = []
  let gap: [number, number] | undefined
  for (const record of withGaps(recording.records)) {
    if ('gap' in record) {
      gap = record.gap
      break
    }
    if (options.until !== undefined && record.n > options.until) break
    entries.push(entryOf(record))
  }

  let plugins: TestPlugin[] = options.plugins ?? []
  if (options.plugins === undefined) {
    try {
      plugins = testRunConfig(options.projectDir).plugins
    } catch (error) {
      notes.push(
        `The project's plugins could not be read (${(error as Error).message.split('\n')[0]}), so failures are written by hand.`,
      )
    }
  }
  const pluginNamed = (name: string): TestPlugin | undefined =>
    plugins.find(plugin => plugin.name === name)
  const tables = new Map<string, LoadedTable | string>()
  const tableOf = (plugin: TestPlugin): LoadedTable | string => {
    if (!tables.has(plugin.name)) {
      tables.set(
        plugin.name,
        (options.table ?? ((known: TestPlugin) => loadFailureTable(options.projectDir, known)))(
          plugin,
        ),
      )
    }
    return tables.get(plugin.name) as LoadedTable | string
  }
  const imports = new Map<string, string>()
  const capabilities: Record<string, boolean> = {}

  // The timers of the hook's flush are not part of a run of `wear test`.
  const flushEntries = new Set(options.replay.collected?.flushes ?? [])
  const flushTimers = new Set<number>()
  for (const entry of entries) {
    if (entry.call === '__wearTimerFire' && flushEntries.has(entry.n)) {
      flushTimers.add(Number(entry.args[0]))
    }
  }
  // -------------------------------------------------------------------------
  // Renders

  const rendersById = new Map<string, Json>()
  const unreliable = new Map<string, number>()
  for (const event of recording.events ?? []) {
    if (
      event.type === 'bridge' &&
      event.phase === 'request' &&
      event.plugin === 'Ui' &&
      event.method === 'render' &&
      typeof event.callbackId === 'string' &&
      'args' in event
    ) {
      const payload = typeof event.args === 'string' ? parseJson(event.args)?.value : event.args
      if (isRecord(payload)) rendersById.set(event.callbackId, payload)
    }
  }
  const differing = new Map<string, number>()
  for (const difference of options.replay.differences) {
    if (difference.kind === 'digest' && difference.op[0] === 'bridge') {
      differing.set(String(difference.op[3]), difference.entry)
    }
  }
  for (const render of options.replay.collected?.renders ?? []) {
    if (rendersById.has(render.id)) continue
    const payload = parseJson(render.data)?.value
    if (!isRecord(payload)) continue
    if (differing.has(render.id)) unreliable.set(render.id, differing.get(render.id) as number)
    else rendersById.set(render.id, payload)
  }

  /** The id of the last `Ui.render` that entries before `n` sent. */
  const lastRender = new Map<number, string | undefined>()
  {
    let last: string | undefined
    for (const entry of entries) {
      lastRender.set(entry.n, last)
      for (const op of entry.ops) {
        if (op[0] === 'bridge' && op[1] === 'Ui' && op[2] === 'render') last = String(op[3])
      }
    }
  }

  /** The statement of an action of the screen, or why there is none. */
  const actionOf = (
    entry: Entry,
    action: Action,
  ): { statement: string; title?: string } | { reason: string; what: string } => {
    const what =
      action.handlerId === '__back'
        ? 'the back action'
        : `an action (${action.value === undefined ? '' : `${flat(action.value)} on `}handler ${action.handlerId})`
    if (action.handlerId === '__back') return { statement: 'await t.back()' }
    const renderId = lastRender.get(entry.n)
    if (renderId === undefined) {
      return { what, reason: 'No render had been sent before it.' }
    }
    const payload = rendersById.get(renderId)
    if (payload === undefined) {
      const differs = unreliable.get(renderId)
      const stopped = options.replay.stopped
      return {
        what,
        reason:
          differs !== undefined
            ? `The replay draws the screen it was sent for (${renderId}) differently from the watch (entry ${differs}), and the recording has no events.jsonl to say which.`
            : stopped !== null && stopped !== undefined
              ? `The replay stopped at entry ${stopped}, before it drew the screen it was sent for (${renderId}), and the recording has no events.jsonl.`
              : `No render ${renderId} is in the recording's events or in the replay.`,
      }
    }
    const screen = isRecord(payload.screen) ? payload.screen : undefined
    const title = typeof screen?.title === 'string' ? screen.title : undefined
    if (action.renderId === undefined) {
      return { what, reason: 'It names no render, and the app drops such an action.' }
    }
    if (payload.renderId !== action.renderId) {
      return {
        what,
        reason: `It was sent for render ${String(action.renderId)}, and the screen on top was render ${String(payload.renderId)}. t.tap, t.select and t.change act on the screen on top.`,
      }
    }
    const found = nodesWithHandler(screen?.body, action.handlerId)
    if (found.length === 0) {
      return {
        what,
        reason: `No node of the screen "${title ?? ''}" holds the handler ${action.handlerId}, so no t.get can reach it.`,
      }
    }
    if (found.length > 1) {
      return {
        what,
        reason: `More than one node of the screen holds the handler ${action.handlerId}.`,
      }
    }
    const { node, prop } = found[0]
    const match = matchFor(screen?.body, node)
    if (match === undefined) {
      return {
        what,
        reason: `The ${String(node.type)} it hit has no label, key or prop that no other ${String(node.type)} of the screen shares.`,
      }
    }
    const target = `t.get(${quote(String(node.type))}${match})`
    const value = action.value
    if (prop === 'onTap' && value === undefined)
      return { statement: `await t.tap(${target})`, title }
    if ((prop === 'onSelect' || prop === 'onChange') && typeof value === 'string') {
      const verb = prop === 'onSelect' ? 'select' : 'change'
      return { statement: `await t.${verb}(${target}, ${quote(value)})`, title }
    }
    return {
      what,
      reason:
        prop === 'onTap' || value === undefined || typeof value !== 'string'
          ? `The ${String(node.type)} takes ${prop}, which t cannot send with ${value === undefined ? 'no value' : `the value ${flat(value)}`}.`
          : `The prop ${prop} has no method of t.`,
    }
  }

  // The calls of the shell that a scenario makes by a step are its inputs. An
  // answer or a request's result arrives by its table, as soon as the call or
  // the request is made, so its place among the inputs is the only one a table
  // keeps. A command that only asks a question, an event whose data is not
  // JSON and an action that cannot be tied to a node write no statement, so
  // they are no input that an answer can come after.
  const eventAction = (entry: Entry): Action | undefined => {
    if (
      entry.call !== '__wearNativeEvent' ||
      entry.args[0] !== 'Ui' ||
      entry.args[1] !== 'action'
    ) {
      return undefined
    }
    const data = parseJson(entry.args[2])
    return actionFields(data !== undefined && isRecord(data.value) ? data.value : {})
  }
  const commandsOf = (entry: Entry): unknown[] => {
    const parsed = parseJson(entry.args[0])
    return parsed === undefined ? [] : Array.isArray(parsed.value) ? parsed.value : [parsed.value]
  }
  const isInput = (entry: Entry): boolean => {
    switch (entry.call) {
      case '__wearTimerFire':
        return !flushTimers.has(Number(entry.args[0]))
      case '__wearNativeEvent': {
        const action = eventAction(entry)
        if (action !== undefined) return 'statement' in actionOf(entry, action)
        return entry.args[2] === undefined || parseJson(entry.args[2]) !== undefined
      }
      case '__wearDevtoolsCommand':
        return commandsOf(entry).some(command => {
          if (!isRecord(command) || typeof command.type !== 'string') return false
          if (QUERY_COMMANDS.has(command.type)) return false
          const action = commandAction(command)
          return action === undefined || 'statement' in actionOf(entry, action)
        })
      default:
        return false
    }
  }

  // Inputs up to and including each entry, to tell an answer that came
  // straight after its call from one that came after other input.
  const inputsUpTo = new Map<number, number>()
  let inputCount = 0
  for (const entry of entries) {
    if (isInput(entry)) inputCount++
    inputsUpTo.set(entry.n, inputCount)
  }
  const inputsBetween = (from: number, to: number): number =>
    (inputsUpTo.get(to - 1) ?? inputsUpTo.get(from) ?? 0) - (inputsUpTo.get(from) ?? 0)

  // -------------------------------------------------------------------------
  // Calls and their answers

  interface CallInfo {
    key: string
    plugin: string
    method: string
    id: string
    entry: number
    /** The place of the call among the calls of its key. */
    index: number
  }
  interface Response {
    entry: number
    data: string | undefined
    code: string | undefined
    message: string | undefined
    redacted: boolean
  }
  const calls: CallInfo[] = []
  const callsByKey = new Map<string, CallInfo[]>()
  const responses = new Map<string, Response>()
  for (const entry of entries) {
    for (const op of entry.ops) {
      if (op[0] !== 'bridge' || op[1] === 'Ui') continue
      const key = `${String(op[1])}.${String(op[2])}`
      const list = callsByKey.get(key) ?? []
      const info: CallInfo = {
        key,
        plugin: String(op[1]),
        method: String(op[2]),
        id: String(op[3]),
        entry: entry.n,
        index: list.length,
      }
      list.push(info)
      callsByKey.set(key, list)
      calls.push(info)
    }
    if (entry.call === '__wearNativeResponse') {
      const id = String(entry.args[0])
      if (!responses.has(id)) {
        responses.set(id, {
          entry: entry.n,
          data: typeof entry.args[1] === 'string' ? entry.args[1] : undefined,
          code: typeof entry.args[2] === 'string' ? entry.args[2] : undefined,
          message: typeof entry.args[3] === 'string' ? entry.args[3] : undefined,
          redacted: entry.flags.includes('redacted'),
        })
      }
    }
  }

  const WITHHELD =
    'Withheld on the watch: the values here are stand-ins of the same shape ("[redacted]", 0). Fill in what the app needs.'

  /** The answer `response` gives the call `call`, as a scenario writes it. */
  function answerOf(call: CallInfo, response: Response): Slot {
    const slot: Slot = { expr: () => 'ok()', notes: [] }
    if (response.redacted) slot.notes.push(WITHHELD)
    if (response.code !== undefined) {
      const message = response.message ?? ''
      const known = pluginNamed(call.plugin)
      if (response.code === 'DISABLED' && known !== undefined) {
        // A shell answers a plugin whose capability is off; so does a scenario that turns it off.
        if (known.on) capabilities[known.capability] = false
        const text = `fail(${quote(response.code)}, ${quote(message)})`
        return { expr: () => text, notes: [], disabled: true }
      }
      const loaded = known === undefined ? undefined : tableOf(known)
      const table = typeof loaded === 'object' ? loaded : undefined
      const hit =
        table === undefined
          ? undefined
          : matchFailure(
              table,
              { plugin: call.plugin, method: call.method, platform },
              { code: response.code, message },
            )
      if (table !== undefined && hit !== undefined) {
        imports.set(table.exportName, table.module)
        const params = hit.params === undefined ? '' : `, ${literal(hit.params)}`
        const text = `fail(${table.exportName}, ${quote(hit.id)}${params})`
        slot.expr = () => text
      } else {
        const text = `fail(${quote(response.code)}, ${quote(message)})`
        slot.expr = () => text
        if (known !== undefined) {
          slot.notes.push(
            typeof loaded === 'string'
              ? `The failure table of ${known.package} could not be read (${loaded}), so this failure is written by hand, and wear test refuses that for a plugin of a package: pick the entry of the table that fits.`
              : `No entry of the failure table of ${known.package} gives this failure, and wear test refuses a failure written by hand for a plugin of a package: pick the entry that fits.`,
          )
        }
      }
      return slot
    }
    if (response.data === undefined) return slot
    const parsed = parseJson(response.data)
    const data = response.data
    if (parsed === undefined) {
      slot.expr = () => `raw(${quote(data)})`
    } else {
      slot.expr = indent => `ok(${literal(parsed.value, indent, indent + 3)})`
    }
    return slot
  }

  /** The slot of each call of a key, and the answers that wait for a step. */
  interface Late {
    call: CallInfo
    slot: Slot
  }
  const late = new Map<number, Late[]>()
  const slotsOf = new Map<string, Slot[]>()
  for (const [key, list] of callsByKey) {
    const slots: Slot[] = []
    for (const call of list) {
      const response = responses.get(call.id)
      if (response === undefined) {
        slots.push({ expr: () => 'hold()', notes: ['No answer came in the recording.'] })
        continue
      }
      const slot = answerOf(call, response)
      if (inputsBetween(call.entry, response.entry) > 0) {
        slots.push({
          expr: () => 'hold()',
          notes: [
            `The answer came after other input; it is given by t.answer at entry ${response.entry}.`,
          ],
        })
        const waiting = late.get(response.entry) ?? []
        waiting.push({ call, slot })
        late.set(response.entry, waiting)
      } else {
        slots.push(slot)
      }
    }
    slotsOf.set(key, slots)
  }
  // An answer of the shell to a render that it refused: a scenario answers `Ui` itself.
  const uiFailures = new Map<number, string>()
  for (const entry of entries) {
    if (entry.call === '__wearNativeResponse' && String(entry.args[0]).startsWith('Ui.')) {
      if (typeof entry.args[2] === 'string') {
        uiFailures.set(
          entry.n,
          `The shell answered ${String(entry.args[0])} with the failure ${String(entry.args[2])}: ${String(entry.args[3] ?? '')}. A scenario answers every call of Ui itself.`,
        )
      }
    }
  }

  // -------------------------------------------------------------------------
  // Steps

  const body: string[] = []
  let actions = 0
  let skipped = 0
  let statements = 0
  const INDENT = '      '

  const say = (text: string): void => {
    for (const line of text.split(LINE_END)) body.push(`${INDENT}// ${line}`)
  }
  const emit = (statement: string): void => {
    for (const line of statement.split('\n')) body.push(`${INDENT}${line}`)
    statements++
  }
  const skip = (entry: number, what: string, reason: string): void => {
    skipped++
    say(`Entry ${entry}: ${what} is left out. ${reason}`)
  }

  let now = typeof header.startedAt === 'number' ? header.startedAt : 0
  interface SimTimer {
    due: number
    ms: number
    repeat: boolean
    order: number
  }
  const timers = new Map<number, SimTimer>()
  let timerOrder = 0
  /** For each timer, the statements written when the scenario would have fired it. */
  const fired = new Map<number, number[]>()
  const settle = (): void => {
    for (let guard = 0; guard < 100_000; guard++) {
      let next: [number, SimTimer] | undefined
      for (const entry of timers) {
        if (entry[1].due > now) continue
        if (
          next === undefined ||
          entry[1].due < next[1].due ||
          (entry[1].due === next[1].due && entry[1].order < next[1].order)
        ) {
          next = entry
        }
      }
      if (next === undefined) return
      const [id, timer] = next
      const list = fired.get(id) ?? []
      list.push(statements)
      fired.set(id, list)
      if (timer.repeat) {
        timer.due += Math.max(timer.ms, 1)
        timer.order = timerOrder++
      } else {
        timers.delete(id)
      }
    }
  }
  const nextDue = (): number => {
    let due = Infinity
    for (const timer of timers.values()) due = Math.min(due, timer.due)
    return due
  }
  const advance = (ms: number): void => {
    if (ms <= 0) return
    emit(`await t.advance(${ms})`)
    now += ms
    settle()
  }
  /** Moves the clock to the time the watch read, but not past a timer that fired later on the watch. */
  const catchUp = (entry: Entry): void => {
    if (entry.clock.length === 0) return
    const target = Math.min(entry.clock[0], nextDue() - 1)
    if (target > now) advance(target - now)
  }
  const afterOps = (entry: Entry): void => {
    for (const op of entry.ops) {
      if (op[0] === 'timer.set' && !flushTimers.has(Number(op[1]))) {
        timers.set(Number(op[1]), {
          due: now + Number(op[2]),
          ms: Number(op[2]),
          repeat: op[3] === true,
          order: timerOrder++,
        })
      } else if (op[0] === 'timer.clear') {
        timers.delete(Number(op[1]))
        fired.delete(Number(op[1]))
      }
    }
    settle()
  }

  const withheld = (entry: Entry): void => {
    if (entry.flags.includes('redacted')) say(WITHHELD)
  }

  // The phase events that a t.dim or t.wake already sends.
  const paired = new Set<number>()
  for (const [index, entry] of entries.entries()) {
    if (entry.n === 0 || entry.call === undefined || paired.has(entry.n)) {
      afterOps(entry)
      continue
    }
    const refused = uiFailures.get(entry.n)
    if (refused !== undefined) say(`Entry ${entry.n}: ${refused}`)
    const begin = body.length
    const before = statements
    let title: string | undefined
    switch (entry.call) {
      case '__wearTimerFire': {
        const id = Number(entry.args[0])
        if (flushTimers.has(id)) break
        const waiting = fired.get(id)
        if (waiting !== undefined && waiting.length > 0) {
          const at = waiting.shift() as number
          if (statements > at) {
            say(
              `Entry ${entry.n}: timer ${id} fired here on the watch; the scenario fires it earlier, when its time comes.`,
            )
          }
        } else if (timers.has(id)) {
          const timer = timers.get(id) as SimTimer
          advance(timer.due - now)
          fired.get(id)?.shift()
        } else {
          say(
            `Entry ${entry.n}: timer ${id} fired on the watch; the scenario has no such timer (it was set before the recording began, or the scenario cleared it).`,
          )
        }
        break
      }
      case '__wearNativeResponse': {
        const waiting = late.get(entry.n)
        if (waiting !== undefined) {
          catchUp(entry)
          for (const answer of waiting) {
            withheld(entry)
            for (const note of answer.slot.notes) say(note)
            emit(
              `await t.answer(t.calls(${quote(answer.call.key)})[${answer.call.index}], ${answer.slot.expr(0)})`,
            )
          }
        }
        break
      }
      case '__wearFetchDone':
        break
      case '__wearNativeEvent': {
        catchUp(entry)
        const plugin = String(entry.args[0])
        const name = String(entry.args[1])
        const raw = entry.args[2]
        const data = raw === undefined ? { value: undefined } : parseJson(raw)
        if (data === undefined) {
          skip(
            entry.n,
            `the event ${plugin}.${name}`,
            'Its data is not JSON text, which t.event cannot send.',
          )
        } else if (plugin === 'Ui' && name === 'action') {
          const result = actionOf(entry, eventAction(entry) as Action)
          if ('statement' in result) {
            title = result.title
            emit(result.statement)
            actions++
          } else {
            skip(entry.n, result.what, result.reason)
          }
        } else if (plugin === 'Ui' && name === 'open') {
          // The request is the answer of the Ui.takeOpen the event made.
          const take = entry.ops.find(
            op => op[0] === 'bridge' && op[1] === 'Ui' && op[2] === 'takeOpen',
          )
          const answer = take === undefined ? undefined : responses.get(String(take[3]))
          const request = answer?.data === undefined ? undefined : parseJson(answer.data)
          if (request === undefined || !isRecord(request.value)) {
            skip(
              entry.n,
              'an open request',
              'The recording holds no request the shell handed over.',
            )
          } else {
            emit(`await t.open(${literal(request.value, 0, INDENT.length + 20)})`)
            actions++
          }
        } else if (
          plugin === 'Ui' &&
          name === 'lifecycle' &&
          isRecord(data.value) &&
          Object.keys(data.value).length === 1 &&
          typeof data.value.phase === 'string' &&
          PHASES.has(data.value.phase)
        ) {
          emit(`await t.phase(${quote(data.value.phase)})`)
          actions++
        } else if (
          plugin === 'Ui' &&
          name === 'display' &&
          displayStatement(data.value, entries[index + 1]) !== undefined
        ) {
          const next = entries[index + 1]
          emit(displayStatement(data.value, next) as string)
          paired.add(next.n)
          actions++
        } else {
          withheld(entry)
          const value =
            data.value === undefined ? '' : `, ${literal(data.value, 0, INDENT.length + 20)}`
          emit(`await t.event(${quote(plugin)}, ${quote(name)}${value})`)
          actions++
        }
        break
      }
      case '__wearDevtoolsCommand': {
        catchUp(entry)
        if (parseJson(entry.args[0]) === undefined) {
          skip(entry.n, 'a tool command', 'Its text is not JSON.')
        }
        for (const command of commandsOf(entry)) {
          if (!isRecord(command) || typeof command.type !== 'string') {
            skip(entry.n, 'a tool command', 'It has no type.')
            continue
          }
          if (QUERY_COMMANDS.has(command.type)) continue
          const action = commandAction(command)
          if (action !== undefined) {
            const result = actionOf(entry, action)
            if ('statement' in result) {
              title = result.title
              emit(result.statement)
              actions++
            } else {
              skip(entry.n, `${result.what} sent as a tool command`, result.reason)
            }
          } else {
            withheld(entry)
            emit(`await t.command(${literal(command, 0, INDENT.length + 20)})`)
            actions++
          }
        }
        break
      }
      default:
        break
    }
    if (statements > before) {
      body.splice(
        begin,
        0,
        `${INDENT}// Entry ${entry.n}${title === undefined ? '' : `, on ${quote(title)}`}`,
      )
    }
    afterOps(entry)
  }
  if (gap !== undefined) {
    say(
      `The recording has a gap: ${gap[0] === gap[1] ? `entry ${gap[0]} did not arrive` : `entries ${gap[0]} to ${gap[1]} did not arrive`}. The scenario ends before it.`,
    )
    notes.push(`The recording has a gap from entry ${gap[0]}; the scenario ends before it.`)
  }

  // -------------------------------------------------------------------------
  // Tables

  const tableLines: string[] = []
  const answerLines = (): string[] => {
    const out: string[] = []
    for (const [key, slots] of slotsOf) {
      // A key that the shell only answered DISABLED is answered by the scenario's own `capabilities`.
      if (
        slots.every(slot => slot.disabled === true) &&
        pluginNamed(key.split('.')[0]) !== undefined
      ) {
        continue
      }
      // The last answer repeats, so equal answers at the end add nothing.
      const kept = [...slots]
      while (
        kept.length > 1 &&
        kept[kept.length - 1].expr(6) === kept[kept.length - 2].expr(6) &&
        kept[kept.length - 1].notes.length === 0
      ) {
        kept.pop()
      }
      const prefix = `    ${keyOf(key)}: `
      if (kept.length === 1) {
        for (const note of kept[0].notes) out.push(`    // ${note}`)
        out.push(`${prefix}${kept[0].expr(4)},`)
      } else {
        out.push(`${prefix}[`)
        for (const slot of kept) {
          for (const note of slot.notes) out.push(`      // ${note}`)
          out.push(`      ${slot.expr(6)},`)
        }
        out.push('    ],')
      }
    }
    return out
  }
  const pluginLines = answerLines()
  if (pluginLines.length > 0) tableLines.push('  plugins: {', ...pluginLines, '  },')

  // Requests and their results, by URL.
  interface Request {
    id: number
    method: string
    url: string
    entry: number
  }
  const requests: Request[] = []
  const results = new Map<
    number,
    { entry: number; status: number; body: string; error: string; redacted: boolean }
  >()
  for (const entry of entries) {
    for (const op of entry.ops) {
      if (op[0] === 'fetch') {
        requests.push({
          id: Number(op[1]),
          method: String(op[2]),
          url: String(op[3]),
          entry: entry.n,
        })
      }
    }
    if (entry.call === '__wearFetchDone') {
      const id = Number(entry.args[0])
      if (!results.has(id)) {
        results.set(id, {
          entry: entry.n,
          status: Number(entry.args[1] ?? 0),
          body: typeof entry.args[2] === 'string' ? entry.args[2] : '',
          error: typeof entry.args[3] === 'string' ? entry.args[3] : '',
          redacted: entry.flags.includes('redacted'),
        })
      }
    }
  }
  const byUrl = new Map<string, Request[]>()
  for (const request of requests) {
    byUrl.set(request.url, [...(byUrl.get(request.url) ?? []), request])
  }
  const fetchLines: string[] = []
  for (const [url, list] of byUrl) {
    const written = list.map(request => {
      const result = results.get(request.id)
      const comments: string[] = []
      if (result === undefined) {
        return { expr: '{ hold: true }', comments: ['No result came in the recording.'] }
      }
      if (result.redacted) comments.push(WITHHELD)
      if (inputsBetween(request.entry, result.entry) > 0) {
        comments.push(
          'The result came after other input on the watch; the scenario answers a request at once.',
        )
      }
      const expr =
        result.error !== ''
          ? `{ error: ${quote(result.error)} }`
          : result.body === ''
            ? `{ status: ${result.status} }`
            : `{ status: ${result.status}, body: ${quote(result.body)} }`
      return { expr, comments }
    })
    const first = written[0]
    const head = `    ${quote(url)}: `
    if (written.every(item => item.expr === first.expr)) {
      for (const comment of new Set(written.flatMap(item => item.comments))) {
        fetchLines.push(`    // ${comment}`)
      }
      fetchLines.push(`${head}${first.expr},`)
    } else {
      for (const comment of new Set(written.flatMap(item => item.comments))) {
        fetchLines.push(`    // ${comment}`)
      }
      fetchLines.push(
        `${head}(request, t) =>`,
        `      [${written.map(item => item.expr).join(', ')}][`,
        `        Math.min(t.fetches().filter(call => call.url === request.url).length - 1, ${written.length - 1})`,
        '      ],',
      )
    }
  }
  if (fetchLines.length > 0) tableLines.push('  fetch: {', ...fetchLines, '  },')

  // -------------------------------------------------------------------------
  // The file

  const top: string[] = [
    `// Written by wear replay --to-scenario from the recording ${recording.name}`,
    `// (${platform}, ${String(header.engine)}, ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'}${options.until === undefined ? '' : `, up to entry ${options.until}`}).`,
    '// It holds what the watch sent into the app, written out: plugin answers, events, request',
    '// results, tool commands, and the names of the nodes the actions hit. Read it before you share it.',
    '// Edit it as any scenario: add expectations with t.equal and t.expect, and take what the app',
    '// needs from the comments that mark withheld values.',
  ]
  if (header.restore !== null && header.restore !== undefined) {
    top.push(
      '//',
      "// The script was offered a saved snapshot before it ran. The snapshot is the app's data and is not",
      '// copied here. A scenario starts the app without one; t.relaunch() offers the snapshot the app',
      '// saved during the run.',
    )
    notes.push('The recording began from a saved snapshot, which the scenario does not copy.')
  }
  if (header.appData === true || recording.events !== undefined) {
    top.push(
      '//',
      "// The recording holds the app's state and its screens (events.jsonl). A scenario copies neither.",
      '// To start the app from a state, put this at the top of the first step, with the state:',
      "//   await t.command({ type: 'setState', partial: { … } })",
    )
  }
  const redactNames = Array.isArray(header.redact) ? (header.redact as unknown[]).map(String) : []
  if (redactNames.length > 0) {
    top.push('//', `// Withheld when it was recorded (--redact): ${redactNames.join(', ')}.`)
  }
  let timeZone: string | undefined
  if (typeof header.zone === 'number' && header.zone !== 0) {
    timeZone = timeZoneFor(header.zone)
    if (timeZone === undefined) {
      notes.push(
        `The watch's offset was ${header.zone} minutes from UTC, which no zone of whole hours matches; the scenario runs in UTC, so local times can differ.`,
      )
    }
  }
  // The open request the shell offered before the app ran.
  const offeredText = typeof header.open === 'string' ? parseJson(header.open) : undefined
  const offered =
    offeredText !== undefined && isRecord(offeredText.value) ? offeredText.value : undefined
  const names = [
    'scenario',
    ...['ok', 'fail', 'hold', 'raw'].filter(name => usesText(tableLines, body, name)),
  ]
  const lines: string[] = [
    ...top,
    `import { ${names.join(', ')} } from '@wearjs/testing'`,
    ...[...imports].map(([name, from]) => `import { ${name} } from ${quote(from)}`),
    '',
    'export default scenario({',
    `  name: ${quote(`recording ${recording.name}`)},`,
    `  platforms: [${quote(platform)}],`,
    ...(typeof header.startedAt === 'number' ? [`  clock: ${header.startedAt},`] : []),
    ...(typeof header.seed === 'number' && header.seed !== 1 ? [`  seed: ${header.seed},`] : []),
    ...(timeZone === undefined ? [] : [`  timeZone: ${quote(timeZone)},`]),
    ...(Object.keys(capabilities).length === 0 ? [] : [`  capabilities: ${flat(capabilities)},`]),
    ...(offered === undefined ? [] : [`  open: ${literal(offered, 2, 8)},`]),
    ...tableLines,
    '  steps: [',
    '    async t => {',
    ...(body.length === 0 ? [`${INDENT}// The recording holds no input to replay.`] : body),
    '    },',
    '  ],',
    '})',
    '',
  ]
  // Text of the recording in a comment must not end it: the file is code.
  const safe = lines.map(line => (line.trimStart().startsWith('//') ? oneLine(line) : line))
  return { text: safe.join('\n'), notes, actions, skipped }
}

/** Whether `name(` appears in the generated tables or steps (a helper the file needs to import). */
const usesText = (tables: string[], steps: string[], name: string): boolean =>
  [...tables, ...steps].some(
    line => !line.trimStart().startsWith('//') && line.includes(`${name}(`),
  )
