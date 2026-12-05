/**
 * `wear replay [recording]`: runs a recording of `wear dev --record` again
 * under Node and reports where the replay differs from the watch
 * (src/testing/replay.ts). Without a name it takes the newest recording.
 */

import * as fs from 'fs'
import * as path from 'path'
import {
  listRecordings,
  readRecording,
  replayExitCode,
  replayRecording,
  replayReport,
  timeZoneFor,
} from '../testing/replay'
import { RECORDINGS_DIR } from './dev-record'

export interface ReplayOptions {
  /** A recording's folder name, or a path to its folder. Default: the newest. */
  recording?: string
  list?: boolean
  strict?: boolean
  /** Sets the process's time zone; tests replace it. Default: `process.env.TZ`. */
  setTimeZone?: (zone: string) => void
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
  const result = replayRecording(recording, { strict: options.strict })
  return {
    lines: [...lines, ...replayReport(recording, result)],
    exitCode: replayExitCode(result),
  }
}
