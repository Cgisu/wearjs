import {
  EventEmitter,
  createBridgePlugin,
  describePlugin,
  invalidArgument,
  onDevPluginEvent,
  registerPlugin,
  type PluginListenerHandle,
} from '@wearjs/core'
import { SESSIONS_FAILURES } from './failures'

/** The running session, or `{ active: false }`. Times are epoch milliseconds. */
export interface SessionState {
  active: boolean
  title?: string
  startedAt?: number
  /** The end of a countdown the app set with `endsAt`. */
  endsAt?: number
  /** When the platform ends the session at the latest (watchOS session types have a limit). */
  expiresAt?: number
}

/**
 * Why a session ended:
 * - `ended` — the app called `end()`, or a countdown reached `endsAt` (Wear OS)
 * - `expired` — the platform's time limit was reached
 * - `left` — the user left the app (watchOS in-front session types)
 * - `system` — the system ended it (another session, a resource limit)
 * - `error` — the platform reported an error (`message` says which)
 */
export type SessionEndReason = 'ended' | 'expired' | 'left' | 'system' | 'error'

export interface SessionEnded {
  reason: SessionEndReason
  message?: string
}

/**
 * Events, with what each delivers: `expiring` — the platform ends the
 * session soon (watchOS, about 15 seconds before `expiresAt`), with no data;
 * `ended` — the session is over, with a {@link SessionEnded}.
 */
export interface SessionsEvents {
  expiring: Record<string, never>
  ended: SessionEnded
}

/** The name of a {@link SessionsEvents} event. */
export type SessionsEvent = keyof SessionsEvents

export const MAX_TITLE_LENGTH = 64

const fail = (method: string, detail: string): never =>
  invalidArgument(`Sessions.${method} failed: ${detail}`)

const checkTitle = (method: string, title: unknown): string => {
  if (typeof title !== 'string' || title.trim() === '') {
    return fail(method, 'it needs a title')
  }
  if (title.length > MAX_TITLE_LENGTH) {
    return fail(method, `the title is ${title.length} characters; the limit is ${MAX_TITLE_LENGTH}`)
  }
  return title
}

const checkEndsAt = (method: string, endsAt: unknown, now: number): number | undefined => {
  if (endsAt === undefined) return undefined
  if (typeof endsAt !== 'number' || !isFinite(endsAt) || endsAt <= now) {
    return fail(method, 'endsAt must be a time in the future, in epoch milliseconds')
  }
  return Math.floor(endsAt)
}

const checkEvent = (event: unknown): SessionsEvent => {
  if (event !== 'expiring' && event !== 'ended') {
    invalidArgument(`Sessions has no event ${String(event)}`, {
      plugin: 'Sessions',
      method: 'addListener',
    })
  }
  return event as SessionsEvent
}

/**
 * A long-running task of the user — a timer, a breathing
 * exercise — that keeps running with the wrist down: an extended runtime
 * session on watchOS (`WKExtendedRuntimeSession`, of the type
 * `watchos.sessionType` names) and a foreground service with an ongoing
 * activity on Wear OS. Workouts belong to `@wearjs/plugin-health`.
 */
export interface SessionsPlugin {
  /**
   * Start the session; only while the app is in front. A countdown when
   * `endsAt` is given, else elapsed time. Rejects while one runs.
   */
  start(options: { title: string; endsAt?: number }): Promise<SessionState>
  /** Change the title or the countdown of the running session. */
  update(options: { title?: string; endsAt?: number }): Promise<SessionState>
  /** End the running session (`ended` follows with reason `ended`). Nothing happens without one. */
  end(): Promise<void>
  /**
   * The session as the shell knows it. Call it when the app starts: a
   * session can outlive the script (Wear OS) or end while it was not
   * listening.
   */
  getState(): Promise<SessionState>
  /** Subscribe to a session event; await the handle and call `remove()` to stop. */
  addListener<E extends SessionsEvent>(
    event: E,
    listener: (data: SessionsEvents[E]) => void,
  ): Promise<PluginListenerHandle>
}

/** Watch implementation: bridge calls and events handled by the shell. */
class BridgeSessions implements SessionsPlugin {
  private native = createBridgePlugin('Sessions')

  async start(options: { title: string; endsAt?: number }): Promise<SessionState> {
    const title = checkTitle('start', options?.title)
    const endsAt = checkEndsAt('start', options?.endsAt, Date.now())
    return this.native.call<SessionState>(
      'start',
      endsAt === undefined ? { title } : { title, endsAt },
    )
  }

  async update(options: { title?: string; endsAt?: number }): Promise<SessionState> {
    const args: { title?: string; endsAt?: number } = {}
    if (options?.title !== undefined) args.title = checkTitle('update', options.title)
    const endsAt = checkEndsAt('update', options?.endsAt, Date.now())
    if (endsAt !== undefined) args.endsAt = endsAt
    return this.native.call<SessionState>('update', args)
  }

  async end(): Promise<void> {
    await this.native.call('end')
  }

  getState(): Promise<SessionState> {
    return this.native.call<SessionState>('getState')
  }

  async addListener<E extends SessionsEvent>(
    event: E,
    listener: (data: SessionsEvents[E]) => void,
  ): Promise<PluginListenerHandle> {
    return this.native.on(checkEvent(event), data => listener((data ?? {}) as SessionsEvents[E]))
  }
}

/**
 * Dev fallback: keeps the session in memory; {@link DevSessions.expire} and
 * {@link DevSessions.finish} simulate the platform ending it.
 */
export class DevSessions implements SessionsPlugin {
  state: SessionState = { active: false }
  private events = new EventEmitter()

  constructor(private now: () => number = () => Date.now()) {}

  async start(options: { title: string; endsAt?: number }): Promise<SessionState> {
    const title = checkTitle('start', options?.title)
    const endsAt = checkEndsAt('start', options?.endsAt, this.now())
    if (this.state.active) throw SESSIONS_FAILURES.error('alreadyRunning')
    this.state = { active: true, title, startedAt: this.now() }
    if (endsAt !== undefined) this.state.endsAt = endsAt
    return { ...this.state }
  }

  async update(options: { title?: string; endsAt?: number }): Promise<SessionState> {
    if (!this.state.active) throw SESSIONS_FAILURES.error('noSession')
    if (options?.title !== undefined) this.state.title = checkTitle('update', options.title)
    const endsAt = checkEndsAt('update', options?.endsAt, this.now())
    if (endsAt !== undefined) this.state.endsAt = endsAt
    return { ...this.state }
  }

  async end(): Promise<void> {
    if (this.state.active) this.finish('ended')
  }

  async getState(): Promise<SessionState> {
    return { ...this.state }
  }

  async addListener<E extends SessionsEvent>(
    event: E,
    listener: (data: SessionsEvents[E]) => void,
  ): Promise<PluginListenerHandle> {
    return this.events.addListener(checkEvent(event), listener as (data: unknown) => void)
  }

  /** Simulates the platform's warning before it ends the session. */
  expire(): void {
    this.events.emit('expiring', {})
  }

  /** Simulates the session ending for `reason`. */
  finish(reason: SessionEndReason, message?: string): void {
    this.state = { active: false }
    this.events.emit('ended', message === undefined ? { reason } : { reason, message })
  }
}

export { BridgeSessions }

/** Defined by the CLI: `true` in development bundles, `false` in release bundles. */
declare const __WEAR_DEV__: unknown

/** The `Sessions` plugin: {@link BridgeSessions} on watchOS and Wear OS, {@link DevSessions} in development. */
export const Sessions = registerPlugin<SessionsPlugin>('Sessions', {
  watchos: () => new BridgeSessions(),
  wearos: () => new BridgeSessions(),
  // A release bundle defines `__WEAR_DEV__` false and leaves the fallback out.
  dev:
    typeof __WEAR_DEV__ === 'undefined' || __WEAR_DEV__ !== false
      ? () => {
          const sessions = new DevSessions()
          // Events the developer tools send reach the fallback as native events reach a watch.
          onDevPluginEvent('Sessions', (event, data) => {
            if (event === 'expiring') sessions.expire()
            if (event === 'ended') {
              const ended = (data ?? {}) as Partial<SessionEnded>
              sessions.finish(ended.reason ?? 'ended', ended.message)
            }
          })
          return sessions
        }
      : undefined,
})

// A development build describes the plugin to the developer tools, which can
// then answer its calls as a shell would; a release bundle leaves this out.
if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
  describePlugin({
    failures: SESSIONS_FAILURES,
    capability: 'sessions',
  })
}

export { SESSIONS_FAILURES }
