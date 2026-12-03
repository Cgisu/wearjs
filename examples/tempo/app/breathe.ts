// A breathing session: a ring that follows the breath, a vibration and an
// optional spoken word at each phase, and a session of the sessions plugin
// that keeps it running with the wrist down. Without a session the exercise
// still runs while the screen is on, and a note says so.
import { createStore } from '@wearjs/wearx'
import { Sessions, type SessionEnded } from '@wearjs/plugin-sessions'
import { breathAt, patternOf, PHASE_LABELS, type BreathPatternId } from './breath'
import { settings } from './stores'
import { announce, buzz, hush } from './voice'
import { codeOf, messageOf } from './errors'

/** How often the ring moves. */
const TICK_MS = 250

export interface BreatheState {
  status: 'idle' | 'running'
  patternId: BreathPatternId
  /** Epoch milliseconds. */
  startedAt: number
  endsAt: number
  now: number
  session: 'off' | 'starting' | 'on' | 'unavailable'
  notices: string[]
}

const idle: BreatheState = {
  status: 'idle',
  patternId: 'calm',
  startedAt: 0,
  endsAt: 0,
  now: 0,
  session: 'off',
  notices: [],
}

export const breathe = createStore({
  name: 'breathe',
  state: idle,
  computed: {
    position: (state: BreatheState) =>
      breathAt(patternOf(state.patternId), Math.max(0, state.now - state.startedAt)),
  },
  actions: {
    start(set, start: Pick<BreatheState, 'patternId' | 'startedAt' | 'endsAt'>) {
      set({ ...idle, ...start, status: 'running', now: start.startedAt, session: 'starting' })
    },
    tick(set, now: number) {
      set({ now })
    },
    session(set, session: BreatheState['session']) {
      set({ session })
    },
    notice(set, text: string) {
      set(state =>
        state.notices.indexOf(text) >= 0 ? {} : { notices: state.notices.concat([text]) },
      )
    },
    stop(set) {
      // The notices stay, so the reason an exercise ended can be read after it.
      set(state => ({ ...idle, patternId: state.patternId, notices: state.notices }))
    },
  },
})

let ticker: ReturnType<typeof setInterval> | undefined

const breathing = (): boolean => breathe.getState().status === 'running'

/** What the user reads when no session could start, by the error's code. */
export function sessionNote(error: unknown): string {
  const code = codeOf(error)
  if (code === 'DISABLED') return 'Sessions are off in this build: keep the screen on.'
  if (code === 'UNAVAILABLE' || code === 'NOT_IMPLEMENTED')
    return 'This watch keeps no session: keep the screen on.'
  return 'The session did not start: keep the screen on.'
}

/**
 * Listen to the sessions plugin once, and end a session that outlived the
 * script (Wear OS keeps its foreground service when the script restarts).
 */
export async function initBreathe(): Promise<void> {
  try {
    await Sessions.addListener('ended', ended => onEnded(ended))
    const current = await Sessions.getState()
    if (current.active && !breathing()) await Sessions.end()
  } catch (error) {
    if (codeOf(error) !== 'DISABLED') console.warn(`sessions: ${messageOf(error)}`)
  }
}

function onEnded({ reason }: SessionEnded): void {
  if (!breathing() || breathe.getState().session !== 'on') return
  breathe.actions.session('off')
  if (reason === 'ended') {
    // Wear OS ends the session at its countdown, as the exercise ends.
    finishBreathing(true)
  } else {
    breathe.actions.notice(
      reason === 'left' ? 'Leaving the app ended the session.' : 'The watch ended the session.',
    )
    finishBreathing(false)
  }
}

/** Begin: the ring at once, the session as it answers. */
export function beginBreathing(): void {
  if (breathing()) return
  const { breathPattern, breathMinutes } = settings.getState()
  const startedAt = Date.now()
  const endsAt = startedAt + breathMinutes * 60 * 1000
  breathe.actions.start({ patternId: breathPattern, startedAt, endsAt })
  ticker = setInterval(() => tick(Date.now()), TICK_MS)
  startSession(endsAt).catch(error => console.warn(`session: ${messageOf(error)}`))
}

function tick(now: number): void {
  if (!breathing()) return
  if (now >= breathe.getState().endsAt) {
    finishBreathing(true)
    return
  }
  breathe.actions.tick(now)
}

async function startSession(endsAt: number): Promise<void> {
  try {
    await Sessions.start({ title: 'Breathe', endsAt })
    if (!breathing()) {
      await Sessions.end()
      return
    }
    breathe.actions.session('on')
  } catch (error) {
    breathe.actions.session('unavailable')
    breathe.actions.notice(sessionNote(error))
    if (codeOf(error) !== 'DISABLED') console.warn(`session: ${messageOf(error)}`)
  }
}

/** End the exercise: `completed` when its minutes are over, false when it was stopped. */
export function finishBreathing(completed: boolean): void {
  if (!breathing()) return
  if (ticker !== undefined) clearInterval(ticker)
  ticker = undefined
  const hadSession = breathe.getState().session === 'on'
  breathe.actions.stop()
  hush()
  if (completed) buzz('success')
  if (hadSession) Sessions.end().catch(error => console.warn(`session: ${messageOf(error)}`))
}

/** Stop pressed, or the screen left. */
export const stopBreathing = (): void => finishBreathing(false)

const PHASE_HAPTICS = { in: 'start', hold: 'click', out: 'stop' } as const

// A vibration and, with spoken cues on, the word at each phase.
breathe.whenever(
  state =>
    state.status === 'running'
      ? breathAt(patternOf(state.patternId), Math.max(0, state.now - state.startedAt)).count
      : -1,
  count => {
    if (count < 0) return
    const { phase } = breathe.computed.position
    buzz(PHASE_HAPTICS[phase])
    announce(undefined, PHASE_LABELS[phase])
  },
)
