/**
 * A replay: a recording that `wear dev --record` wrote (commands/dev-record.ts)
 * run again in a Node `vm` context made as the Node harness makes it, cut
 * down to the recorded engine. The context evaluates the stored
 * `bootstrap.js`, the transport script, `testing/trace.js` and
 * `testing/replay.js`, offers the recorded snapshot when the header has
 * one, and evaluates the stored `app.js`: the lowered script the watch ran,
 * at the same positions. `testing/replay.js` feeds the recorded entries in
 * and compares what each one sent out with its record.
 */

import * as fs from 'fs'
import * as path from 'path'
import { pathToFileURL } from 'url'
import * as vm from 'vm'
import { RECORDINGS_DIR } from '../commands/dev-record'
import type { EngineName } from '../engine-facts'
import { devTransportScript } from '../platforms/dev-transport-script'
import { realProjectDir } from '../project-root'
import { extractInlineSourceMap, inlineSourceMapComment } from '../source-map'
import { decodeArgument, runInNode } from './node-harness'

const TESTING = path.resolve(__dirname, '..', '..', 'testing')
const readTesting = (name: string): string => fs.readFileSync(path.join(TESTING, name), 'utf8')

/** The header of a recording, as `header.json` holds it. */
export interface RecordingHeader {
  format: number
  platform: string
  engine: string
  bundleId: string | null
  startedAt: number
  zone: number
  seed: number
  restore: unknown
  /** The open request the shell offered before the app ran, as JSON text. */
  open?: string
  device?: string | null
  [field: string]: unknown
}

/** An operation of an entry, as the recorder keeps it (testing/trace.js). */
export type RecordedOp = (string | number | boolean)[]

/** A line of `records.jsonl`: the record of an entry, or a gap. */
export type RecordLine =
  | {
      n: number
      enter?: string[]
      clock?: number[]
      random?: number
      ops?: RecordedOp[]
      flags?: string[]
    }
  | { gap: [number, number] }

/** A recording read from its folder. */
export interface Recording {
  name: string
  dir: string
  header: RecordingHeader
  records: RecordLine[]
  bootstrap: string
  app: string
  /** The session's events, when the recording includes app data. */
  events?: Record<string, unknown>[]
  /** The map of `app.js` to the sources, with their content, when the folder has one. */
  map?: string
  /** `app.stage1.js`: the bundler's output before the lowering, its map inline, when the folder has it. */
  stage1?: string
}

const readLines = (file: string): unknown[] =>
  fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter(line => line.trim() !== '')
    .map(line => JSON.parse(line) as unknown)

/** The recording in `dir`. Throws with the file that is missing or unreadable. */
export function readRecording(dir: string): Recording {
  const read = (file: string): string => {
    const at = path.join(dir, file)
    if (!fs.existsSync(at)) {
      throw new Error(`${path.basename(dir)} is not a recording: ${file} is missing.`)
    }
    return fs.readFileSync(at, 'utf8')
  }
  let header: RecordingHeader
  let records: RecordLine[]
  try {
    header = JSON.parse(read('header.json')) as RecordingHeader
    records = readLines(path.join(dir, 'records.jsonl')) as RecordLine[]
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error(`${path.basename(dir)} cannot be read: ${error.message}`)
    }
    throw error
  }
  if (header.format !== 1) {
    throw new Error(
      `${path.basename(dir)} has recording format ${String(header.format)}; this CLI reads format 1.`,
    )
  }
  const eventsFile = path.join(dir, 'events.jsonl')
  const mapFile = path.join(dir, 'app.js.map')
  const stage1File = path.join(dir, 'app.stage1.js')
  return {
    name: path.basename(dir),
    dir,
    header,
    records,
    bootstrap: read('bootstrap.js'),
    app: read('app.js'),
    ...(fs.existsSync(mapFile) ? { map: fs.readFileSync(mapFile, 'utf8') } : {}),
    ...(fs.existsSync(stage1File) ? { stage1: fs.readFileSync(stage1File, 'utf8') } : {}),
    ...(fs.existsSync(eventsFile)
      ? { events: readLines(eventsFile) as Record<string, unknown>[] }
      : {}),
  }
}

/** A recording of the project, as `wear replay --list` shows it. */
export interface RecordingSummary {
  name: string
  dir: string
  platform?: string
  device?: string
  entries: number
  /** Whether the session's events are in it. */
  events: boolean
}

/** The project's recordings, newest first (their names start with the time they began). */
export function listRecordings(projectDir: string): RecordingSummary[] {
  const root = path.join(projectDir, RECORDINGS_DIR)
  if (!fs.existsSync(root)) return []
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter(
      entry => entry.isDirectory() && fs.existsSync(path.join(root, entry.name, 'header.json')),
    )
    .map(entry => entry.name)
    .sort()
    .reverse()
    .map(name => {
      const dir = path.join(root, name)
      let header: Partial<RecordingHeader> = {}
      try {
        header = JSON.parse(
          fs.readFileSync(path.join(dir, 'header.json'), 'utf8'),
        ) as RecordingHeader
      } catch {
        // Listed without its details.
      }
      const records = path.join(dir, 'records.jsonl')
      const entries = fs.existsSync(records)
        ? fs
            .readFileSync(records, 'utf8')
            .split('\n')
            .filter(line => line.startsWith('{"n":')).length
        : 0
      return {
        name,
        dir,
        ...(typeof header.platform === 'string' ? { platform: header.platform } : {}),
        ...(typeof header.device === 'string' ? { device: header.device } : {}),
        entries,
        events: fs.existsSync(path.join(dir, 'events.jsonl')),
      }
    })
}

/** A difference the replay found at an entry (testing/replay.js). */
export type Difference =
  | {
      entry: number
      kind: 'identity'
      index: number
      watch: RecordedOp | null
      replay: RecordedOp | null
    }
  | { entry: number; kind: 'digest'; op: RecordedOp; data?: string }
  | { entry: number; kind: 'clock' | 'random'; watch: number; replay: number }
  | { entry: number; kind: 'error'; watch: boolean; replay: boolean }
  | { entry: number; kind: 'thrown'; watch: boolean; replay: boolean; message?: string }
  | { entry: number; kind: 'gap'; from: number; to: number }

/** A render the replayed script sent: the entry that sent it, its callback id and its payload as JSON text. */
export interface CollectedRender {
  entry: number
  id: string
  data: string
}

/** What a replay collects besides its report, when it is asked to (`collect`). */
export interface Collected {
  /** Every `Ui.render` the replayed script sent, in order. */
  renders: CollectedRender[]
  /** The entries of the timers that flushed the developer-tools hook: they exist in a development build with a transport only. */
  flushes: number[]
}

export interface ReplayResult {
  /** Entries the replay ran and compared with their records, from entry 0. */
  entries: number
  /** The entry the replay stopped at, or null when it ran to the end. */
  stopped: number | null
  /** The entry the replay ended after because `until` asked for it, or null. */
  until: number | null
  differences: Difference[]
  /** With the `collect` option: the renders and the hook's flush timers. */
  collected?: Collected
}

const ENGINES: readonly string[] = ['quickjs', 'rhino']

/** What a replay under a debugger does besides running. */
export interface ReplayDebug {
  /** The project's folder: a source of the map that is a file of it, with the content the recording stored, is shown as that file. */
  projectDir: string
  /** A `debugger` statement runs before the app script. */
  start?: boolean
  /** A `debugger` statement runs before the call of this entry. */
  beforeEntry?: number
}

/**
 * The map of a recording's `app.js` for a debugger: each source that is a
 * file of the project whose present content equals the stored one is the
 * file's URL, so a breakpoint set in the editor binds; any other source is
 * shown from the stored content under a `recording/` path. Undefined when the
 * recording has no readable map.
 */
export function debuggerMap(recording: Recording, projectDir: string): object | undefined {
  return mapForDebugger(recording.map, projectDir)
}

/** {@link debuggerMap} for the map text `text`. */
function mapForDebugger(text: string | undefined, projectDir: string): object | undefined {
  if (text === undefined) return undefined
  let map: { sources?: unknown; sourcesContent?: unknown } & Record<string, unknown>
  try {
    map = JSON.parse(text) as typeof map
  } catch {
    return undefined
  }
  if (!Array.isArray(map.sources)) return undefined
  const contents = Array.isArray(map.sourcesContent) ? (map.sourcesContent as unknown[]) : []
  const sources = (map.sources as unknown[]).map((source, index) => {
    const name = String(source)
    const file = path.resolve(realProjectDir(projectDir), name)
    let present: string | undefined
    try {
      present = fs.readFileSync(file, 'utf8')
    } catch {
      present = undefined
    }
    if (present !== undefined && present === contents[index]) return pathToFileURL(file).href
    return `recording/${name.replace(/^(\.\.\/)+/, '').replace(/^\/+/, '')}`
  })
  return { ...map, sources }
}

/** Whether the script the watch ran was not lowered (QuickJS on Wear OS): its `app.js` is the bundler's output. */
export const isUnloweredRecording = (recording: Recording): boolean =>
  recording.header.form === 'stage1'

/** The script of `recording` that runs: the lowered one, or with `unlowered` the bundler's output before the lowering. */
const scriptOf = (recording: Recording, unlowered: boolean): { name: string; code: string } => {
  if (!unlowered || isUnloweredRecording(recording)) return { name: 'app.js', code: recording.app }
  if (recording.stage1 === undefined) {
    throw new Error(
      `${recording.name} has no app.stage1.js; --unlowered needs a recording that wear dev --record wrote.`,
    )
  }
  return { name: 'app.stage1.js', code: recording.stage1 }
}

const appWithMap = (
  script: { code: string },
  mapText: string | undefined,
  projectDir: string,
): string => {
  const map = mapForDebugger(mapText, projectDir)
  const text = script.code.endsWith('\n') ? script.code : `${script.code}\n`
  return map === undefined ? script.code : `${text}${inlineSourceMapComment(map)}\n`
}

/** The number of the first entry the watch flagged `error`, which `--break error` stops before. */
export function firstErrorEntry(recording: Recording): number | undefined {
  for (const record of recording.records) {
    if ('n' in record && record.flags?.includes('error')) return record.n
  }
  return undefined
}

/**
 * Runs `recording` again and compares each entry with its record. With
 * `strict`, the first difference of any kind stops the replay. The process's
 * time zone is left as it is: `wear replay` sets it from the header
 * (`timeZoneFor`) before it calls this.
 */
export function replayRecording(
  recording: Recording,
  options: {
    strict?: boolean
    until?: number
    unlowered?: boolean
    debug?: ReplayDebug
    onPost?: (json: string) => void
    /** Also return the payload of every render, for `wear replay --to-scenario`. */
    collect?: boolean
  } = {},
): ReplayResult {
  const { header } = recording
  const debug = options.debug
  const records = withGaps(recording.records)
  const script = scriptOf(recording, options.unlowered === true)
  const setup: [string, string][] = [
    ['bootstrap.js', recording.bootstrap],
    ['transport.js', devTransportScript],
    ['trace.js', readTesting('trace.js')],
    ['replay.js', readTesting('replay.js')],
  ]
  if (header.restore !== null && header.restore !== undefined) {
    setup.push(['restore.js', `__wearRestore(${JSON.stringify(JSON.stringify(header.restore))})\n`])
  }
  if (typeof header.open === 'string') {
    // Through the shell's entry when the recorded bootstrap.js has it, as
    // the shell offered it; otherwise into the global that entry fills.
    const text = JSON.stringify(header.open)
    setup.push([
      'open.js',
      `if (typeof __wearOpen === 'function') __wearOpen(${text})\nelse globalThis.__WEAR_OPEN__ = ${text}\n`,
    ])
  }
  const result = runInNode({
    id: recording.name,
    setup,
    // Under a debugger the script has the name of its file and carries its map.
    app: [
      debug === undefined
        ? [script.name, script.code]
        : [
            recording.dir === ''
              ? script.name
              : pathToFileURL(path.join(recording.dir, script.name)).href,
            appWithMap(
              script,
              // The stage-one script carries its own map; the lowered one has the composed map beside it.
              script.name === 'app.stage1.js' ? extractInlineSourceMap(script.code) : recording.map,
              debug.projectDir,
            ),
          ],
    ],
    ...(options.onPost === undefined ? {} : { onDevtoolsPost: options.onPost }),
    ...(debug === undefined
      ? {}
      : { debug: { start: debug.start, beforeCall: debug.beforeEntry } }),
    ...(ENGINES.includes(header.engine) ? { engine: header.engine as EngineName } : {}),
    define: context => {
      context.__replayText = JSON.stringify({
        header,
        records,
        strict: options.strict === true,
        until: options.until ?? null,
        collect: options.collect === true,
      })
    },
  })
  if (result.status !== 'done') {
    throw new Error(`the replay of ${recording.name} could not run: ${result.text}`)
  }
  return JSON.parse(result.text) as ReplayResult
}

/**
 * The records in entry order, with a gap line where entries are missing
 * that no gap line marks (a records.jsonl that was cut or edited), and
 * without a record that repeats an entry.
 */
export function withGaps(records: RecordLine[]): RecordLine[] {
  const out: RecordLine[] = []
  let next = 0
  for (const record of records) {
    if ('gap' in record) {
      out.push(record)
      next = Math.max(next, record.gap[1] + 1)
      continue
    }
    if (record.n < next) continue
    if (record.n > next) out.push({ gap: [next, record.n - 1] })
    out.push(record)
    next = record.n + 1
  }
  return out
}

/** The record of entry `n`. */
const recordOf = (recording: Recording, n: number): RecordLine | undefined =>
  recording.records.find(record => 'n' in record && record.n === n)

/**
 * A zone whose offset is the recording's (`zone`, minutes as
 * `getTimezoneOffset` gives them), for `TZ`: `Etc/GMT+1` for 60. Undefined
 * when no such zone exists (an offset that is not whole hours, or beyond the
 * zones' range).
 */
export function timeZoneFor(zone: number): string | undefined {
  if (!Number.isInteger(zone) || zone % 60 !== 0) return undefined
  const hours = zone / 60
  if (hours < -14 || hours > 12) return undefined
  return hours === 0 ? 'Etc/GMT' : `Etc/GMT${hours > 0 ? '+' : '-'}${Math.abs(hours)}`
}

// ---------------------------------------------------------------------------
// The report

/** The call of an entry, as the report names it: `__wearNativeEvent Health sample`. */
export function describeEntry(record: RecordLine | undefined): string {
  if (record === undefined || 'gap' in record) return 'the end of the recording'
  if (record.enter === undefined) return 'the app script'
  const [name, ...args] = record.enter
  const values = args.map(decodeArgument)
  switch (name) {
    case '__wearNativeEvent':
      return `${name} ${String(values[0])} ${String(values[1])}`
    case '__wearDevtoolsCommand': {
      try {
        const command = JSON.parse(String(values[0])) as { type?: unknown }
        return `${name} ${String(command.type)}`
      } catch {
        return name
      }
    }
    default:
      return values.length > 0 ? `${name} ${String(values[0])}` : name
  }
}

/** A console line of `level`, with its article: `an error line`, `a warn line`. */
const lineOf = (level: string): string => `${/^[aeiou]/.test(level) ? 'an' : 'a'} ${level} line`

/** What an operation did, as the report says it: `called Health.stopUpdates (Health.stopUpdates.7)`. */
export function describeOp(op: RecordedOp | null): string {
  if (op === null) return 'did nothing more'
  switch (op[0]) {
    case 'bridge':
      return `called ${op[1]}.${op[2]} (${op[3]})`
    case 'timer.set':
      return `set timer ${op[1]} (${op[2]} ms${op[3] === true ? ', repeating' : ''})`
    case 'timer.clear':
      return `cleared timer ${op[1]}`
    case 'fetch':
      return `requested ${op[2]} ${op[3]}`
    case 'console':
      return `wrote ${lineOf(String(op[1]))}`
    case 'incompatible':
      return `reported an incompatible ${op[1]} protocol`
    default:
      return `sent ${String(op[0])}`
  }
}

// The render as text (testing/trace.js), or the value as indented JSON.
let traceContext: vm.Context | undefined
function textOf(value: unknown, render: boolean): string[] {
  if (render) {
    traceContext ??= vm.createContext({})
    if (traceContext.__wearTrace === undefined) {
      vm.runInContext(readTesting('trace.js'), traceContext)
    }
    traceContext.__renderText = JSON.stringify(value)
    try {
      const text = vm.runInContext(
        '__wearTrace.treeText(JSON.parse(__renderText), {})',
        traceContext,
      ) as string
      return text.split('\n')
    } catch {
      // Not a render payload: shown as JSON.
    }
  }
  return JSON.stringify(value, null, 1).split('\n')
}

/** The data the watch's events show for a call: its arguments, or the payload of its render. */
function watchData(
  events: Record<string, unknown>[] | undefined,
  op: RecordedOp,
  replayData: unknown,
): { value: unknown } | undefined {
  if (events === undefined || op[0] !== 'bridge') return undefined
  const request = events.find(
    event =>
      event.type === 'bridge' &&
      event.phase === 'request' &&
      event.callbackId === op[3] &&
      event.redacted !== true &&
      'args' in event,
  )
  if (request) return { value: request.args }
  if (
    op[1] === 'Ui' &&
    op[2] === 'render' &&
    typeof replayData === 'object' &&
    replayData !== null
  ) {
    const renderId = (replayData as { renderId?: unknown }).renderId
    const render = events.find(event => event.type === 'render' && event.renderId === renderId)
    if (render) return { value: render.payload }
  }
  return undefined
}

const PAD = ' '.repeat(13)

function digestLines(
  difference: Extract<Difference, { kind: 'digest' }>,
  recording: Recording,
): string[] {
  const { op } = difference
  let title: string
  switch (op[0]) {
    case 'bridge':
      title =
        op[1] === 'Ui' && op[2] === 'render'
          ? `render differs (${op[3]})`
          : `${op[1]}.${op[2]} differs (${op[3]})`
      break
    case 'fetch':
      title = `request ${op[1]} differs (${op[2]} ${op[3]})`
      break
    case 'console':
      title = `${lineOf(String(op[1]))} differs`
      break
    default:
      title = `${String(op[0])} differs`
  }
  const lines = [title]
  let replayData: unknown = difference.data
  if (op[0] === 'bridge' && typeof difference.data === 'string') {
    try {
      replayData = JSON.parse(difference.data)
    } catch {
      // Shown as the text it is.
    }
  }
  const watch = watchData(recording.events, op, replayData)
  if (watch !== undefined) {
    const render = op[1] === 'Ui' && op[2] === 'render'
    const a = textOf(watch.value, render)
    const b = textOf(replayData, render)
    const index = a.findIndex((line, i) => line !== b[i])
    const at = index < 0 ? Math.min(a.length, b.length) : index
    lines.push(`${PAD}watch:  ${(a[at] ?? '').trim()}`, `${PAD}replay: ${(b[at] ?? '').trim()}`)
  } else if (op[0] === 'console' && typeof difference.data === 'string') {
    lines.push(`${PAD}replay: ${difference.data.split('\n')[0]}`)
  }
  return lines
}

/** The lines of one difference; the first is put after `entry <n>`. */
function differenceLines(difference: Difference, recording: Recording): string[] {
  switch (difference.kind) {
    case 'identity':
      return [
        describeEntry(recordOf(recording, difference.entry)),
        `${PAD}the watch then ${describeOp(difference.watch)}`,
        `${PAD}the replay ${describeOp(difference.replay)}`,
      ]
    case 'digest':
      return digestLines(difference, recording)
    case 'clock':
      return [`read the clock ${difference.replay} times; on the watch ${difference.watch}`]
    case 'random':
      return [`drew ${difference.replay} random numbers; on the watch ${difference.watch}`]
    case 'error':
      return [
        difference.watch
          ? 'the watch reported an error that the replay did not raise'
          : 'the replay raised an error that the watch did not report',
      ]
    case 'thrown':
      return [
        difference.watch
          ? 'the call threw on the watch and not in the replay'
          : `the call threw in the replay and not on the watch: ${difference.message ?? ''}`.trim(),
      ]
    case 'gap':
      return [
        difference.from === difference.to
          ? `the recording has a gap: entry ${difference.from} did not arrive`
          : `the recording has a gap: entries ${difference.from} to ${difference.to} did not arrive`,
      ]
  }
}

/** The exit status of `wear replay`: 0 without a difference, 1 with listed ones, 3 when it stopped. */
export function replayExitCode(result: ReplayResult): 0 | 1 | 3 {
  if (result.stopped !== null) return 3
  return result.differences.length > 0 ? 1 : 0
}

/** The report of a replay, line by line. */
export function replayReport(
  recording: Recording,
  result: ReplayResult,
  options: { unlowered?: boolean } = {},
): string[] {
  const entries = recording.records.filter(record => !('gap' in record)).length
  const lines = [
    `replay of ${recording.name} (${recording.header.engine}, ${entries} entr${entries === 1 ? 'y' : 'ies'}, ${options.unlowered || isUnloweredRecording(recording) ? 'unlowered' : 'lowered'} script)`,
  ]
  for (const difference of result.differences) {
    const [first, ...rest] = differenceLines(difference, recording)
    lines.push(`entry ${difference.entry}  ${first}`, ...rest)
  }
  if (result.stopped !== null) {
    lines.push(`stopped at entry ${result.stopped}.`)
  } else if (result.until !== null) {
    const ran = `${result.entries} entr${result.entries === 1 ? 'y' : 'ies'}`
    lines.push(
      `stopped after entry ${result.until}, as --until asked: ${ran} ran, ${
        result.differences.length === 0
          ? 'no difference'
          : `${result.differences.length} difference${result.differences.length === 1 ? '' : 's'}`
      }.`,
    )
  } else if (result.differences.length === 0) {
    lines.push(`no difference in ${result.entries} entr${result.entries === 1 ? 'y' : 'ies'}.`)
  } else {
    lines.push(
      `${result.differences.length} difference${result.differences.length === 1 ? '' : 's'} in ${result.entries} entries.`,
    )
  }
  return lines
}
