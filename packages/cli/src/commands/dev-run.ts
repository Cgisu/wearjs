import type { RunStage } from '../platforms/types'
import type { SessionRegistry } from './dev-sessions'

/*
 * Where the app of `wear dev --target` is on its way to the device: which
 * step runs, or which one stopped and why. The page shows it, so that a copy
 * that takes half a minute and a connection that dropped are seen there and
 * not only in the terminal.
 */

export type TargetKind = 'watch' | 'simulator' | 'emulator'

export interface TargetRun {
  kind: TargetKind
  stage: RunStage
  state: 'running' | 'stopped'
  /** Which retry of the step this is, when the connection dropped during it. */
  retry?: number
  /** What stopped it, in a sentence, when the step alone does not say. */
  reason?: string
}

/** What the page knows of the target: a run on its way, then the session it led to. */
export interface TargetState {
  run?: TargetRun
  /** The id of the app's device session once it runs. */
  session?: string
}

export interface RunTracker {
  stage(stage: RunStage, retry?: number): void
  stopped(stage: RunStage, reason?: string): void
  /** The app runs and answers, as this session. */
  live(session: string): void
  /**
   * For an app that reaches the server itself: it is live when a session of
   * `platform` says hello after its start, or after it was gone, and stopped
   * when that session is gone. Returns the unsubscribe function.
   */
  followSessions(registry: SessionRegistry, platform: string): () => void
}

export function trackRun(
  kind: TargetKind,
  show: (state: TargetState) => void,
  now: () => number = Date.now,
): RunTracker {
  let run: TargetRun | undefined
  let session: string | undefined
  // A hello from before this moment is of an earlier run of the app.
  let since = Number.POSITIVE_INFINITY
  let shown = ''
  const set = (next: TargetRun | undefined): void => {
    run = next
    const state = { ...(run ? { run } : {}), ...(session === undefined ? {} : { session }) }
    const text = JSON.stringify(state)
    if (text !== shown) {
      shown = text
      show(state)
    }
  }
  const tracker: RunTracker = {
    stage(stage, retry = 0) {
      since = stage === 'start' ? now() : Number.POSITIVE_INFINITY
      set({ kind, stage, state: 'running', ...(retry > 0 ? { retry } : {}) })
    },
    stopped(stage, reason) {
      since = stage === 'start' ? now() : Number.POSITIVE_INFINITY
      set({ kind, stage, state: 'stopped', ...(reason === undefined ? {} : { reason }) })
    },
    live(id) {
      session = id
      set(undefined)
    },
    followSessions(registry, platform) {
      return registry.subscribe(sessions => {
        if (run === undefined) {
          if (session !== undefined && !sessions.some(item => item.id === session)) {
            tracker.stopped('start', `The app on the ${kind} no longer answers.`)
          }
          return
        }
        const own = sessions.find(
          item =>
            item.platform === platform &&
            !item.replay &&
            item.status === 'connected' &&
            item.connectedAt >= since,
        )
        if (own) {
          tracker.live(own.id)
        }
      })
    },
  }
  return tracker
}
