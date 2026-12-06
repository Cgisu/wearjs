// The toolbar's controls for recording a device session and replaying a
// recording. The dev server owns the state (`wear dev --record`, the folder
// `.wear/recordings/`) and sends it as a `recordings` message; the page shows
// what the state allows and posts the action the developer chose.

import type { PageTarget } from './page-model'

/** A recording of the project, as `wear replay --list` shows it. */
export interface RecordingItem {
  name: string
  platform?: string
  device?: string
  entries: number
  /** Whether the session's events are in it (`--include-app-data`). */
  events: boolean
}

/** The replay the server started last. */
export interface ReplayState {
  /** The recording's folder name. */
  name: string
  state: 'running' | 'done' | 'failed'
  /** The address of the inspector the replay waits on, with a debugger. */
  inspector?: string
  /** What the replay printed last: the report's closing line, or why it failed. */
  text: string
}

export interface RecordingsState {
  /** The server records the device sessions now. */
  on: boolean
  /** What a recording writes to the project and leaves out, in one statement. */
  statement: string
  /** The folders being written. */
  active: string[]
  /** The project's recordings, newest first. */
  list: RecordingItem[]
  replay?: ReplayState
}

/** What the page posts to the dev server. */
export type RecordingAction =
  { action: 'start' } | { action: 'stop' } | { action: 'replay'; name: string; debug?: boolean }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const text = (value: unknown, limit = 600): string =>
  typeof value === 'string' ? value.slice(0, limit) : ''

/** The state of a `recordings` message; null when it is not one. */
export const parseRecordingsState = (value: unknown): RecordingsState | null => {
  if (!isRecord(value) || typeof value.on !== 'boolean') {
    return null
  }
  const list: RecordingItem[] = []
  for (const item of Array.isArray(value.list) ? value.list : []) {
    if (!isRecord(item) || typeof item.name !== 'string' || item.name === '') {
      continue
    }
    list.push({
      name: item.name,
      ...(typeof item.platform === 'string' ? { platform: item.platform } : {}),
      ...(typeof item.device === 'string' ? { device: item.device } : {}),
      entries: typeof item.entries === 'number' ? item.entries : 0,
      events: item.events === true,
    })
  }
  const replay = value.replay
  return {
    on: value.on,
    statement: text(value.statement, 1200),
    active: Array.isArray(value.active)
      ? value.active.filter((name): name is string => typeof name === 'string')
      : [],
    list,
    ...(isRecord(replay) &&
    typeof replay.name === 'string' &&
    (replay.state === 'running' || replay.state === 'done' || replay.state === 'failed')
      ? {
          replay: {
            name: replay.name,
            state: replay.state,
            ...(typeof replay.inspector === 'string' ? { inspector: replay.inspector } : {}),
            text: text(replay.text),
          },
        }
      : {}),
  }
}

export interface RecordingControls {
  /** Record: a device is the target and nothing is being recorded. */
  record: boolean
  /** Stop: a recording is on or being written. */
  stop: boolean
  /** Replay and its recording list: the project has recordings and no replay runs. */
  replay: boolean
  /** The line shown beside the controls. */
  note: string
}

/** Which controls the page shows, and the line beside them. */
export const recordingControls = (
  state: RecordingsState | undefined,
  target: PageTarget,
): RecordingControls => {
  if (state === undefined) {
    return { record: false, stop: false, replay: false, note: '' }
  }
  const recording = state.on || state.active.length > 0
  const running = state.replay?.state === 'running'
  let note = ''
  if (state.active.length > 0) {
    note = `recording ${state.active.join(', ')}`
  } else if (state.on) {
    note = 'recording: waiting for the device to restart its script'
  } else if (state.replay) {
    const { name, inspector, state: outcome, text: detail } = state.replay
    note =
      outcome === 'running'
        ? `replaying ${name}${inspector ? `: waiting for a debugger on ${inspector}` : ''}`
        : `replay of ${name}: ${detail}`
  }
  return {
    record: !recording && target.kind === 'device' && target.session.replay !== true,
    stop: recording,
    replay: state.list.length > 0 && !running,
    note,
  }
}
