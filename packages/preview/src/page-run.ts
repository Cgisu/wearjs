import type { DeviceTarget } from './page-model'
import type { PageStatus } from './page-status'

/*
 * The app of `wear dev --target` on its way to the device. The dev server says
 * which step runs or which one stopped; the page shows the steps beside the
 * watch, and what to do when the connection dropped.
 */

export type RunStage = 'build' | 'install' | 'start'
export type TargetKind = 'watch' | 'simulator' | 'emulator'

export interface TargetRun {
  readonly kind: TargetKind
  readonly stage: RunStage
  readonly state: 'running' | 'stopped'
  readonly retry?: number
  readonly reason?: string
}

/** A run on its way, and the id of the session of the app once it ran. */
export interface RunState {
  readonly run?: TargetRun
  readonly session?: string
}

const STAGES: readonly RunStage[] = ['build', 'install', 'start']
const KINDS: readonly TargetKind[] = ['watch', 'simulator', 'emulator']
const MAX_REASON = 600

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const parseRun = (value: unknown): TargetRun | undefined => {
  if (!isRecord(value)) {
    return undefined
  }
  const kind = KINDS.find(item => item === value.kind)
  const stage = STAGES.find(item => item === value.stage)
  if (!kind || !stage || (value.state !== 'running' && value.state !== 'stopped')) {
    return undefined
  }
  return {
    kind,
    stage,
    state: value.state,
    ...(typeof value.retry === 'number' && value.retry > 0 ? { retry: value.retry } : {}),
    ...(typeof value.reason === 'string' && value.reason !== ''
      ? { reason: value.reason.slice(0, MAX_REASON) }
      : {}),
  }
}

/** The state of a `target` message; what it does not understand is left out. */
export const parseRunState = (message: Record<string, unknown>): RunState => {
  const run = parseRun(message.run)
  return {
    ...(run ? { run } : {}),
    ...(typeof message.session === 'string' ? { session: message.session } : {}),
  }
}

export interface RunStep {
  readonly state: 'done' | 'now' | 'stopped' | 'next'
  readonly word: string
  readonly text: string
  readonly hint?: string
}

const WORDS = { done: 'Done', now: 'Now', stopped: 'Stopped', next: 'Next' } as const

const stepText = (stage: RunStage, kind: TargetKind): string =>
  stage === 'build'
    ? 'Build the app'
    : stage === 'install'
      ? `Copy it to the ${kind}`
      : 'Start it and connect'

const stepHint = ({ stage, kind, retry }: TargetRun): string | undefined => {
  if (stage === 'build') {
    return 'The first build takes longer than the next ones.'
  }
  if (kind !== 'watch') {
    return undefined
  }
  if (stage === 'start') {
    return 'Keep the watch unlocked and its screen on.'
  }
  return retry === undefined
    ? "Takes about half a minute. Keep the watch's screen on."
    : 'The connection dropped, trying again. Unlock the watch and keep its screen on.'
}

export const runSteps = (run: TargetRun): RunStep[] => {
  const at = STAGES.indexOf(run.stage)
  return STAGES.map((stage, index) => {
    const state =
      index < at ? 'done' : index > at ? 'next' : run.state === 'stopped' ? 'stopped' : 'now'
    const hint = state === 'now' ? stepHint(run) : undefined
    return {
      state,
      word: WORDS[state],
      text: stepText(stage, run.kind),
      ...(hint === undefined ? {} : { hint }),
    }
  })
}

export interface RunAlert {
  readonly title: string
  readonly text: string
  readonly button: string
}

/** What stopped a run and what to do about it; undefined while it goes on. */
export const runAlert = (run: TargetRun | undefined): RunAlert | undefined => {
  if (run?.state !== 'stopped') {
    return undefined
  }
  const wake = run.kind === 'watch' ? 'Unlock the watch and keep its screen on.' : ''
  if (run.stage === 'install' && run.reason !== undefined) {
    return {
      title: `The app could not be copied to the ${run.kind}.`,
      text: `${run.reason} The app was built and is ready to copy.`,
      button: 'Try again',
    }
  }
  if (run.stage === 'install') {
    return {
      title: `The connection to the ${run.kind} dropped while the app was being copied.`,
      text: `${wake} The app was built and is ready to copy.`.trim(),
      button: 'Try again',
    }
  }
  return {
    title: run.reason ?? `The app could not be started on the ${run.kind}.`,
    text: wake,
    button: 'Start the app',
  }
}

export const runStatus = (run: TargetRun): PageStatus => {
  if (run.state === 'stopped') {
    return { text: 'Not connected', kind: 'error' }
  }
  const text = {
    build: 'Building the app',
    install: `Copying to the ${run.kind}`,
    start: `Starting on the ${run.kind}`,
  }[run.stage]
  return { text, kind: 'warn' }
}

/**
 * The sessions as the page counts them while a run is on its way: one that is
 * connected already is not chosen before the app on it has started.
 */
export const heldSessions = (
  sessions: readonly DeviceTarget[],
  run: TargetRun | undefined,
  selected: string | null,
): readonly DeviceTarget[] =>
  run?.state === 'running'
    ? sessions.map(item => (item.id === selected ? item : { ...item, status: 'idle' }))
    : sessions
