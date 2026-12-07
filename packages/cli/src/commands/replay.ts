/**
 * `wear replay [recording]`: runs a recording of `wear dev --record` again
 * under Node and reports where the replay differs from the watch
 * (src/testing/replay.ts). Without a name it takes the newest recording.
 */

import * as fs from 'fs'
import * as inspector from 'inspector'
import * as path from 'path'
import {
  firstErrorEntry,
  isUnloweredRecording,
  listRecordings,
  readRecording,
  replayExitCode,
  replayRecording,
  replayReport,
  timeZoneFor,
  type ReplayDebug,
} from '../testing/replay'
import { openReplayLink } from '../testing/replay-link'
import { RECORDINGS_DIR } from './dev-record'

export interface ReplayOptions {
  /** A recording's folder name, or a path to its folder. Default: the newest. */
  recording?: string
  list?: boolean
  strict?: boolean
  /**
   * Runs the bundler's output before the ES5 lowering (`app.stage1.js`)
   * instead of the lowered script the watch ran.
   */
  unlowered?: boolean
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

function findRecording(projectDir: string, name: string | undefined): string {
  if (name === undefined) {
    const newest = listRecordings(projectDir)[0]
    if (newest === undefined) throw new Error(NO_RECORDINGS)
    return newest.dir
  }
  for (const candidate of [
    path.join(projectDir, RECORDINGS_DIR, name),
    path.resolve(projectDir, name),
  ]) {
    if (fs.existsSync(path.join(candidate, 'header.json'))) return candidate
  }
  throw new Error(
    `No recording "${name}". "wear replay --list" lists the recordings of the project.`,
  )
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
  const recording = readRecording(findRecording(projectDir, options.recording))
  const lines: string[] = []
  // The script formats local times with the watch's offset.
  const zone = recording.header.zone
  if (
    typeof zone === 'number' &&
    new Date(recording.header.startedAt).getTimezoneOffset() !== zone
  ) {
    const name = timeZoneFor(zone)
    if (name !== undefined) {
      ;(options.setTimeZone ?? ((value: string) => (process.env.TZ = value)))(name)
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
        `${recording.name} has no app.js.map; the debugger shows the ${options.unlowered || isUnloweredRecording(recording) ? 'bundled' : 'lowered'} script, not the app's source.`,
      )
    }
    const host = options.inspector ?? nodeInspector
    say(`Waiting for a debugger on ${host.open(options.inspect)}`)
    host.waitForDebugger()
  }
  const result = replayRecording(recording, {
    strict: options.strict,
    until: options.until,
    unlowered: options.unlowered,
    debug,
    onPost: options.onPost,
  })
  return {
    lines: [...lines, ...replayReport(recording, result, { unlowered: options.unlowered })],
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
  const recording = readRecording(findRecording(projectDir, options.recording))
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
