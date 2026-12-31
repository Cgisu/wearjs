/**
 * `wear replay [recording]`: runs a recording of `wear dev --record` again
 * under Node and reports where the replay differs from the watch
 * (src/testing/replay.ts). Without a name it takes the newest recording.
 * With `toScenario` it writes the recording as a scenario file instead
 * (src/testing/to-scenario.ts).
 */

import * as fs from 'fs'
import * as inspector from 'inspector'
import * as path from 'path'
import {
  firstErrorEntry,
  listRecordings,
  readRecording,
  type Recording,
  replayExitCode,
  replayRecording,
  replayReport,
  timeZoneFor,
  type ReplayDebug,
} from '../testing/replay'
import { openReplayLink } from '../testing/replay-link'
import { SCENARIO_FILE } from '../testing/scenarios'
import { recordingToScenario } from '../testing/to-scenario'
import { RECORDINGS_DIR } from './dev-record'

export interface ReplayOptions {
  /** A recording's folder name, or a path to its folder. Default: the newest. */
  recording?: string
  /** Replays a recording from outside the project's recordings folder. */
  trust?: boolean
  list?: boolean
  strict?: boolean
  /** Ends the replay after this entry; the report says what ran up to it. */
  until?: number
  /**
   * Opens Node's inspector on this port of 127.0.0.1 (0 picks a free one),
   * prints the address and waits for a debugger before the replay runs.
   */
  inspect?: number
  /**
   * With `inspect`: where a `debugger` statement runs. `start` is before the
   * app script, `error` before the first entry the watch flagged `error`, a
   * number before that entry. Nothing is set without it; the debugger's own
   * breakpoints stop the replay.
   */
  breakAt?: 'start' | 'error' | number
  /** A line that is not part of the report, printed at once (the debugger's address). */
  say?: (line: string) => void
  /** Node's inspector; tests replace it. */
  inspector?: { open(port: number): string; waitForDebugger(): void }
  /** Receives each batch of developer-tools events (a JSON array) the replayed script posts. */
  onPost?: (json: string) => void
  /** Sets the process's time zone; tests replace it. Default: `process.env.TZ`. */
  setTimeZone?: (zone: string) => void
  /**
   * Writes the recording as a scenario file in place of the report: to this
   * path (relative to the project, ending in `.scenario.js` or `.scenario.ts`),
   * or `true` for a file named after the recording beside its folder.
   */
  toScenario?: string | true
  /** With `toScenario`: replace the file when it exists. */
  update?: boolean
}

/** The inspector of this process, on the loopback address only. */
const nodeInspector = {
  open(port: number): string {
    inspector.open(port, '127.0.0.1', false)
    return inspector.url() ?? `ws://127.0.0.1:${port}`
  },
  waitForDebugger(): void {
    inspector.waitForDebugger()
  },
}

export interface ReplayRun {
  lines: string[]
  exitCode: number
}

/** `-240` minutes as `getTimezoneOffset` gives them is `UTC+04:00`. */
const offsetText = (zone: number): string => {
  const minutes = Math.abs(zone)
  const sign = zone <= 0 ? '+' : '-'
  return `UTC${sign}${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}

const NO_RECORDINGS = `No recordings in ${RECORDINGS_DIR}/. Record one with "wear dev --target <platform> --record".`

/** Whether `dir` lies in the project's recordings folder, symbolic links resolved. */
function isOwnRecording(projectDir: string, dir: string): boolean {
  const recordings = path.join(projectDir, RECORDINGS_DIR)
  if (!fs.existsSync(recordings)) return false
  const relative = path.relative(fs.realpathSync(recordings), fs.realpathSync(dir))
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

/**
 * The folder of a recording. A replay runs the scripts in it in this process,
 * with the rights of whoever starts it, so one from outside the project's
 * recordings folder needs `trust`.
 */
function findRecording(
  projectDir: string,
  { recording: name, trust }: Pick<ReplayOptions, 'recording' | 'trust'>,
): string {
  if (name === undefined) {
    const newest = listRecordings(projectDir)[0]
    if (newest === undefined) throw new Error(NO_RECORDINGS)
    return newest.dir
  }
  for (const candidate of [
    path.join(projectDir, RECORDINGS_DIR, name),
    path.resolve(projectDir, name),
  ]) {
    if (!fs.existsSync(path.join(candidate, 'header.json'))) continue
    if (!trust && !isOwnRecording(projectDir, candidate)) {
      throw new Error(
        `"${name}" is not in ${RECORDINGS_DIR}/ of this project. A replay runs the scripts in a recording with your rights: add --trust to replay one whose origin you trust.`,
      )
    }
    return candidate
  }
  throw new Error(
    `No recording "${name}". "wear replay --list" lists the recordings of the project.`,
  )
}

/**
 * The script formats local times with the watch's offset: the process takes a
 * zone of whole hours with that offset. Lines for what cannot be matched.
 */
function zoneLines(recording: Recording, setTimeZone?: (zone: string) => void): string[] {
  const lines: string[] = []
  const zone = recording.header.zone
  if (
    typeof zone === 'number' &&
    new Date(recording.header.startedAt).getTimezoneOffset() !== zone
  ) {
    const name = timeZoneFor(zone)
    if (name !== undefined) {
      ;(setTimeZone ?? ((value: string) => (process.env.TZ = value)))(name)
    } else {
      lines.push(
        `The watch's time zone was ${offsetText(zone)}, which no zone of whole hours matches; the replay runs in this machine's zone, so local times can differ.`,
      )
    }
  }
  if (recording.records.some(record => 'flags' in record && record.flags?.includes('zone'))) {
    lines.push(
      "The watch's time zone changed during the recording; the replay keeps the offset it began with.",
    )
  }
  return lines
}

/** `file` relative to `from` when it lies inside it, else as it is. */
function shown(from: string, file: string): string {
  const relative = path.relative(from, file)
  return relative.startsWith('..') || path.isAbsolute(relative) ? file : relative
}

/**
 * `wear replay --to-scenario`: runs the recording once, for the screens its
 * actions were sent for, and writes it as a scenario file. The replay's own
 * report is not printed; `wear replay` without the option gives it.
 */
function runToScenario(
  projectDir: string,
  recording: Recording,
  options: ReplayOptions,
): ReplayRun {
  const target =
    options.toScenario === true
      ? path.join(path.dirname(recording.dir), `${recording.name}.scenario.js`)
      : path.resolve(projectDir, options.toScenario as string)
  if (!SCENARIO_FILE.test(path.basename(target))) {
    throw new Error(
      `--to-scenario takes a file name that ends in .scenario.js or .scenario.ts, so that wear test finds it: "${path.basename(target)}" does not.`,
    )
  }
  if (fs.existsSync(target) && !options.update) {
    throw new Error(
      `${shown(projectDir, target)} already exists. Add --update to replace it with a new one written from the recording.`,
    )
  }
  if (
    options.until !== undefined &&
    !recording.records.some(record => 'n' in record && record.n === options.until)
  ) {
    throw new Error(`${recording.name} has no entry ${options.until}.`)
  }
  const lines = zoneLines(recording, options.setTimeZone)
  const result = replayRecording(recording, { until: options.until, collect: true })
  const scenario = recordingToScenario(recording, {
    projectDir,
    replay: result,
    until: options.until,
  })
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, scenario.text)
  const written = shown(projectDir, target)
  const actions = `${scenario.actions} action${scenario.actions === 1 ? '' : 's'}`
  const left =
    scenario.skipped === 0
      ? ''
      : `, ${scenario.skipped} left out as a comment${scenario.skipped === 1 ? '' : 's'}`
  lines.push(`wrote ${written}: ${actions}${left}`, ...scenario.notes)
  if (result.stopped !== null) {
    lines.push(
      `The replay stopped at entry ${result.stopped}: "wear replay ${recording.name}" says where it parted from the watch.`,
    )
  } else if (result.differences.length > 0) {
    const count = `${result.differences.length} place${result.differences.length === 1 ? '' : 's'}`
    lines.push(
      `The replay differs from the watch in ${count}: "wear replay ${recording.name}" lists them.`,
    )
  }
  lines.push(`Run it with: wear test ${written}`)
  return { lines, exitCode: 0 }
}

export function runReplay(projectDir: string, options: ReplayOptions = {}): ReplayRun {
  if (options.list) {
    const recordings = listRecordings(projectDir)
    if (recordings.length === 0) return { lines: [NO_RECORDINGS], exitCode: 0 }
    return {
      lines: recordings.map(recording =>
        [
          recording.name,
          recording.platform ?? '?',
          `${recording.entries} entr${recording.entries === 1 ? 'y' : 'ies'}`,
          ...(recording.events ? ['with events'] : []),
        ].join('  '),
      ),
      exitCode: 0,
    }
  }
  const recording = readRecording(findRecording(projectDir, options))
  if (options.toScenario !== undefined) return runToScenario(projectDir, recording, options)
  const lines: string[] = zoneLines(recording, options.setTimeZone)
  if (
    options.until !== undefined &&
    !recording.records.some(record => 'n' in record && record.n === options.until)
  ) {
    throw new Error(`${recording.name} has no entry ${options.until}.`)
  }
  let debug: ReplayDebug | undefined
  if (options.inspect !== undefined) {
    debug = { projectDir }
    const say = options.say ?? (() => undefined)
    if (options.breakAt === 'start') {
      debug.start = true
    } else if (options.breakAt === 'error') {
      const entry = firstErrorEntry(recording)
      if (entry === undefined) {
        say(
          `No entry of ${recording.name} is flagged error; the replay stops only at the debugger's breakpoints.`,
        )
      } else {
        debug.beforeEntry = entry
        say(`The replay stops before entry ${entry}, the first the watch flagged error.`)
      }
    } else if (options.breakAt !== undefined) {
      if (!recording.records.some(record => 'n' in record && record.n === options.breakAt)) {
        throw new Error(`${recording.name} has no entry ${options.breakAt}.`)
      }
      debug.beforeEntry = options.breakAt
      say(`The replay stops before entry ${options.breakAt}.`)
    }
    if (recording.map === undefined) {
      say(
        `${recording.name} has no app.js.map; the debugger shows the bundled script, not the app's source.`,
      )
    }
    const host = options.inspector ?? nodeInspector
    say(`Waiting for a debugger on ${host.open(options.inspect)}`)
    host.waitForDebugger()
  }
  const result = replayRecording(recording, {
    strict: options.strict,
    until: options.until,
    debug,
    onPost: options.onPost,
  })
  return {
    lines: [...lines, ...replayReport(recording, result)],
    exitCode: replayExitCode(result),
  }
}

/**
 * `wear replay --to`: the replay is a session of a running `wear dev`. It says
 * hello to the device routes first, so the page lists it before a debugger
 * has attached, and hands the events its script posts to the server as it
 * runs. `to` is the address and token of the `device:` line.
 */
export async function runReplayOnServer(
  projectDir: string,
  options: ReplayOptions,
  to: { base: string; token: string },
): Promise<ReplayRun> {
  const recording = readRecording(findRecording(projectDir, options))
  const link = await openReplayLink({
    ...to,
    name: recording.name,
    platform: recording.header.platform,
    ...(typeof recording.header.appId === 'string' ? { appId: recording.header.appId } : {}),
  })
  try {
    return runReplay(projectDir, { ...options, recording: recording.dir, onPost: link.post })
  } finally {
    await link.close()
  }
}
