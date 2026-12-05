import type { SessionLimits, SessionSection } from './types'

/** Events of a type the model does not know, kept for a saved session. */
export const UNKNOWN_EVENT_LIMIT = 100

interface Held {
  readonly seq: number
  readonly event: Readonly<Record<string, unknown>>
}

/**
 * The protocol events a session holds, kept as they arrived so that a saved
 * session plays back into the same panels. Each kind is bounded like the list
 * the model shows it in; the latest `hello` is always kept.
 */
export interface EventLog {
  add(event: unknown): void
  /** Forget everything, as the session does on `reset`. */
  reset(): void
  /** Forget what the model forgets on `clear(section)`. */
  clear(section: SessionSection): void
  /** The held events, oldest first. */
  events(): Readonly<Record<string, unknown>>[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The bucket an event is bounded in, and the bound. */
const bucketOf = (
  event: Readonly<Record<string, unknown>>,
  limits: SessionLimits,
): { name: string; limit: number } => {
  switch (event.type) {
    case 'hello':
      return { name: 'hello', limit: 1 }
    case 'render':
      return { name: 'render', limit: limits.renders }
    case 'action':
      return { name: 'action', limit: limits.actions }
    case 'navigation':
      return { name: 'navigation', limit: limits.navigation }
    case 'state':
      // One timeline per scope: the app state and each named store.
      return {
        name: event.scope === 'store' ? `state:store:${String(event.store)}` : 'state:app',
        limit: limits.state,
      }
    case 'bridge':
      // A call is a request and a response; native events have their own list.
      return event.phase === 'event'
        ? { name: 'bridge:event', limit: limits.bridge }
        : { name: 'bridge:call', limit: limits.bridge * 2 }
    case 'request':
      // A call is a request and a response.
      return { name: 'request', limit: limits.requests * 2 }
    case 'log':
    case 'error':
      return { name: 'console', limit: limits.console }
    // Each of these carries the whole of what it reports: the latest is enough.
    case 'failureTables':
      return { name: 'failureTables', limit: 1 }
    case 'pluginAnswers':
      return { name: 'pluginAnswers', limit: 1 }
    // The parts of the results of scenarios run in the app.
    case 'test':
      return { name: 'test', limit: limits.console }
    // The records of a recording, which a dev server keeps out of a session.
    case 'record':
      return { name: 'record', limit: limits.console }
    default:
      return { name: 'unknown', limit: UNKNOWN_EVENT_LIMIT }
  }
}

export function createEventLog(limits: SessionLimits): EventLog {
  const buckets = new Map<string, Held[]>()
  let seq = 0

  const keepLast = (name: string): void => {
    const list = buckets.get(name)
    if (list && list.length > 1) {
      buckets.set(name, list.slice(-1))
    }
  }

  return {
    add(event) {
      if (!isRecord(event) || typeof event.type !== 'string' || typeof event.at !== 'number') {
        return
      }
      const { name, limit } = bucketOf(event, limits)
      const list = buckets.get(name) ?? []
      list.push({ seq: ++seq, event })
      if (list.length > limit) {
        list.splice(0, list.length - limit)
      }
      buckets.set(name, list)
    },
    reset() {
      buckets.clear()
    },
    clear(section) {
      switch (section) {
        case 'renders':
          // The model keeps the current render.
          keepLast('render')
          break
        case 'console':
          buckets.delete('console')
          break
        case 'actions':
          buckets.delete('action')
          break
        case 'navigation':
          // The model keeps the current stack.
          keepLast('navigation')
          break
        case 'state':
          // The model keeps the current value of each scope.
          for (const name of buckets.keys()) {
            if (name.startsWith('state:')) {
              keepLast(name)
            }
          }
          break
        case 'bridge': {
          // The model keeps the calls that are still pending.
          const calls = buckets.get('bridge:call') ?? []
          const answered = new Set(
            calls
              .filter(held => held.event.phase === 'response')
              .map(held => String(held.event.callbackId)),
          )
          buckets.set(
            'bridge:call',
            calls.filter(
              held =>
                held.event.phase === 'request' && !answered.has(String(held.event.callbackId)),
            ),
          )
          buckets.delete('bridge:event')
          break
        }
        case 'requests': {
          // The model keeps the calls that are still pending.
          const calls = buckets.get('request') ?? []
          const answered = new Set(
            calls
              .filter(held => held.event.phase === 'response')
              .map(held => String(held.event.id)),
          )
          buckets.set(
            'request',
            calls.filter(
              held => held.event.phase === 'request' && !answered.has(String(held.event.id)),
            ),
          )
          break
        }
        case 'performance':
          // The figures are derived from the renders, which stay.
          break
      }
    },
    events() {
      const all: Held[] = []
      for (const list of buckets.values()) {
        all.push(...list)
      }
      return all.sort((a, b) => a.seq - b.seq).map(held => held.event)
    },
  }
}
