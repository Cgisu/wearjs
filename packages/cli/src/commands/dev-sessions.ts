import { randomBytes, timingSafeEqual } from 'crypto'
import type * as http from 'http'

/*
 * Device sessions for `wear dev`: a relay between an app on a watch simulator,
 * an emulator or a watch, and the tools in the browser page.
 *
 * Constraints that shape the protocol:
 * - A watchOS app has no WebSocket it can use for this, so the device side is
 *   plain request/response HTTP: events are POSTed in batches and commands are
 *   fetched by long-poll.
 * - The server stays on 127.0.0.1. A simulator shares the host's loopback, an
 *   Android emulator reaches it as 10.0.2.2, and a physical Wear OS watch goes
 *   through `adb reverse`.
 * - The guards below mirror `isDevtoolsEvent` / `isDevtoolsCommand` of
 *   `@wearjs/core/devtools` (the CLI does not depend on that package).
 */

export const DEVICE_ROUTE = {
  hello: '/__wear/device/hello',
  events: '/__wear/device/events',
  commands: '/__wear/device/commands',
}
export const TOOL_ROUTE = {
  events: '/__wear/sessions/events',
  commands: '/__wear/sessions/commands',
}
/** The address an Android emulator uses for the host's loopback. */
export const EMULATOR_HOST = '10.0.2.2'

export const MAX_EVENTS_BODY = 256 * 1024
const MAX_HELLO_BODY = 4 * 1024
const MAX_COMMAND_BODY = 64 * 1024
const MAX_WAIT_SECONDS = 25
const HEARTBEAT_MS = 25_000

export type SessionStatus = 'connected' | 'idle'

export interface HelloInfo {
  clientId: string
  platform: string
  appId?: string
  name?: string
  protocolVersion: number
}

/** A session as the page and the tests see it. */
export interface SessionSummary {
  id: string
  platform: string
  appId?: string
  name?: string
  protocolVersion: number
  connectedAt: number
  lastSeenAt: number
  status: SessionStatus
}

interface SessionRecord extends SessionSummary {
  clientId: string
  events: unknown[]
  commands: unknown[]
  droppedEvents: number
  droppedCommands: number
  invalidEvents: number
  invalidCommands: number
  waiter?: { resolve: (commands: unknown[] | null) => void; stop: () => void }
  subscribers: Set<{ onEvent: (event: unknown) => void; onEnd?: () => void }>
}

export interface SessionStats {
  buffered: number
  queued: number
  droppedEvents: number
  droppedCommands: number
  invalidEvents: number
  invalidCommands: number
}

export interface RegistryOptions {
  now?: () => number
  newId?: () => string
  /** Events kept per session; the oldest are dropped and counted. Default 500. */
  maxEvents?: number
  /** Commands queued per session. Default 100. */
  maxCommands?: number
  /** A session is idle after this long without a device request. Default 40 s. */
  idleMs?: number
  /** A session is removed after this long without a device request. Default 10 minutes. */
  removeMs?: number
  /** Sessions kept at once; the least recently seen is evicted. Default 16. */
  maxSessions?: number
}

export interface EventSubscription {
  /** Called when the session ends (removed, replaced by a relaunch of the app, or the registry closed). */
  onEnd?: () => void
  /** Deliver the buffered events first, synchronously. Default true. */
  replay?: boolean
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/** An object with a string `type` and a numeric `at`; unknown types pass. */
export const isEvent = (value: unknown): boolean =>
  isRecord(value) && typeof value.type === 'string' && typeof value.at === 'number'

/** An object with a string `type`; unknown types pass. */
export const isCommand = (value: unknown): boolean =>
  isRecord(value) && typeof value.type === 'string'

const shortString = (value: unknown, max: number): string | undefined =>
  typeof value === 'string' && value.length > 0 && value.length <= max ? value : undefined

/** Validate a hello body; `undefined` when a required field is missing or malformed. */
export const parseHello = (value: unknown): HelloInfo | undefined => {
  if (!isRecord(value)) {
    return undefined
  }
  const clientId = shortString(value.clientId, 128)
  const platform = shortString(value.platform, 32)
  const version = value.protocolVersion
  if (
    clientId === undefined ||
    platform === undefined ||
    typeof version !== 'number' ||
    !Number.isInteger(version) ||
    version < 0
  ) {
    return undefined
  }
  const info: HelloInfo = { clientId, platform, protocolVersion: version }
  const appId = shortString(value.appId, 256)
  const name = shortString(value.name, 128)
  if (appId !== undefined) {
    info.appId = appId
  }
  if (name !== undefined) {
    info.name = name
  }
  return info
}

export const tokenMatches = (expected: Buffer, given: string | null): boolean => {
  if (given === null) {
    return false
  }
  const actual = Buffer.from(given)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

export interface SessionRegistry {
  hello(info: HelloInfo): SessionSummary
  has(id: string): boolean
  get(id: string): SessionSummary | undefined
  stats(id: string): SessionStats | undefined
  /** Store valid events; the rest are dropped and counted. `undefined` for an unknown session. */
  pushEvents(
    id: string,
    events: readonly unknown[],
  ): { accepted: number; invalid: number } | undefined
  /**
   * Resolve with the queued commands at once, otherwise when one arrives or
   * `waitMs` passes. A second waiter for the session resolves the first with
   * an empty list; an aborted signal or `close()` resolves with an empty list.
   * `null` when the session is unknown or removed while waiting.
   */
  takeCommands(id: string, waitMs: number, signal?: AbortSignal): Promise<unknown[] | null>
  /** Queue a command for the device. `unknown` session, `invalid` command, or `queued`. */
  sendCommand(id: string, command: unknown): 'queued' | 'invalid' | 'unknown'
  list(): SessionSummary[]
  /** Called with the list after every change of membership or status. */
  subscribe(listener: (sessions: SessionSummary[]) => void): () => void
  /** Buffered events first (unless `replay` is false), then live ones. `undefined` for an unknown session. */
  subscribeEvents(
    id: string,
    listener: (event: unknown) => void,
    options?: EventSubscription,
  ): (() => void) | undefined
  /** Apply idle and removal timing; the server calls it on a timer. */
  sweep(): void
  /** Settle every waiter, end every subscription, forget the sessions. */
  close(): void
}

const summarize = (record: SessionRecord): SessionSummary => {
  const summary: SessionSummary = {
    id: record.id,
    platform: record.platform,
    protocolVersion: record.protocolVersion,
    connectedAt: record.connectedAt,
    lastSeenAt: record.lastSeenAt,
    status: record.status,
  }
  if (record.appId !== undefined) {
    summary.appId = record.appId
  }
  if (record.name !== undefined) {
    summary.name = record.name
  }
  return summary
}

export function createSessionRegistry(options: RegistryOptions = {}): SessionRegistry {
  const now = options.now ?? (() => Date.now())
  const newId = options.newId ?? (() => randomBytes(8).toString('hex'))
  const maxEvents = options.maxEvents ?? 500
  const maxCommands = options.maxCommands ?? 100
  const idleMs = options.idleMs ?? 40_000
  const removeMs = options.removeMs ?? 10 * 60_000
  const maxSessions = options.maxSessions ?? 16
  const sessions = new Map<string, SessionRecord>()
  const listeners = new Set<(sessions: SessionSummary[]) => void>()
  let closed = false

  const list = (): SessionSummary[] => Array.from(sessions.values(), summarize)
  const changed = (): void => {
    const snapshot = list()
    for (const listener of Array.from(listeners)) {
      listener(snapshot)
    }
  }
  const endSubscribers = (record: SessionRecord): void => {
    const subscribers = Array.from(record.subscribers)
    record.subscribers.clear()
    for (const subscriber of subscribers) {
      subscriber.onEnd?.()
    }
  }
  const settleWaiter = (record: SessionRecord, value: unknown[] | null): void => {
    const waiter = record.waiter
    if (waiter) {
      record.waiter = undefined
      waiter.stop()
      waiter.resolve(value)
    }
  }
  const remove = (record: SessionRecord): void => {
    sessions.delete(record.id)
    settleWaiter(record, null)
    endSubscribers(record)
  }
  // Any device request counts as a sign of life; it returns an idle session to connected.
  const touch = (record: SessionRecord): boolean => {
    record.lastSeenAt = now()
    if (record.status === 'idle') {
      record.status = 'connected'
      return true
    }
    return false
  }

  const sweep = (): void => {
    if (closed) {
      return
    }
    const at = now()
    let dirty = false
    for (const record of Array.from(sessions.values())) {
      const silent = at - record.lastSeenAt
      // A request that is waiting for commands is a sign of life.
      if (record.waiter) {
        continue
      }
      if (silent >= removeMs) {
        remove(record)
        dirty = true
      } else if (silent >= idleMs && record.status === 'connected') {
        record.status = 'idle'
        dirty = true
      }
    }
    if (dirty) {
      changed()
    }
  }

  const known = (id: string): SessionRecord | undefined => {
    sweep()
    return sessions.get(id)
  }

  const reset = (record: SessionRecord): void => {
    record.events = []
    record.commands = []
    settleWaiter(record, [])
    endSubscribers(record)
  }

  return {
    hello(info) {
      sweep()
      const at = now()
      let record = Array.from(sessions.values()).find(item => item.clientId === info.clientId)
      if (record) {
        // A relaunched app starts over: stale events and commands belong to the old process.
        reset(record)
        record.platform = info.platform
        record.appId = info.appId
        record.name = info.name
        record.protocolVersion = info.protocolVersion
        record.connectedAt = at
        record.lastSeenAt = at
        record.status = 'connected'
      } else {
        if (sessions.size >= maxSessions) {
          let oldest: SessionRecord | undefined
          for (const item of sessions.values()) {
            if (!oldest || item.lastSeenAt < oldest.lastSeenAt) {
              oldest = item
            }
          }
          if (oldest) {
            remove(oldest)
          }
        }
        record = {
          id: newId(),
          clientId: info.clientId,
          platform: info.platform,
          appId: info.appId,
          name: info.name,
          protocolVersion: info.protocolVersion,
          connectedAt: at,
          lastSeenAt: at,
          status: 'connected',
          events: [],
          commands: [],
          droppedEvents: 0,
          droppedCommands: 0,
          invalidEvents: 0,
          invalidCommands: 0,
          subscribers: new Set(),
        }
        sessions.set(record.id, record)
      }
      changed()
      return summarize(record)
    },
    has: id => known(id) !== undefined,
    get(id) {
      const record = known(id)
      return record && summarize(record)
    },
    stats(id) {
      const record = known(id)
      return (
        record && {
          buffered: record.events.length,
          queued: record.commands.length,
          droppedEvents: record.droppedEvents,
          droppedCommands: record.droppedCommands,
          invalidEvents: record.invalidEvents,
          invalidCommands: record.invalidCommands,
        }
      )
    },
    pushEvents(id, events) {
      const record = known(id)
      if (!record) {
        return undefined
      }
      const revived = touch(record)
      let accepted = 0
      let invalid = 0
      for (const event of events) {
        if (!isEvent(event)) {
          invalid++
          record.invalidEvents++
          continue
        }
        accepted++
        record.events.push(event)
        if (record.events.length > maxEvents) {
          record.events.shift()
          record.droppedEvents++
        }
        for (const subscriber of Array.from(record.subscribers)) {
          subscriber.onEvent(event)
        }
      }
      if (revived) {
        changed()
      }
      return { accepted, invalid }
    },
    takeCommands(id, waitMs, signal) {
      const record = known(id)
      if (!record) {
        return Promise.resolve(null)
      }
      const revived = touch(record)
      if (revived) {
        changed()
      }
      // A newer poll replaces an older one; the older client gets an empty list.
      settleWaiter(record, [])
      if (record.commands.length > 0) {
        const taken = record.commands
        record.commands = []
        return Promise.resolve(taken)
      }
      if (closed || waitMs <= 0 || signal?.aborted) {
        return Promise.resolve([])
      }
      return new Promise(resolve => {
        const finish = (): void => {
          record.lastSeenAt = now()
          settleWaiter(record, [])
        }
        const timer = setTimeout(finish, waitMs)
        signal?.addEventListener('abort', finish, { once: true })
        record.waiter = {
          resolve,
          stop: () => {
            clearTimeout(timer)
            signal?.removeEventListener('abort', finish)
          },
        }
      })
    },
    sendCommand(id, command) {
      const record = known(id)
      if (!record) {
        return 'unknown'
      }
      if (!isCommand(command)) {
        record.invalidCommands++
        return 'invalid'
      }
      record.commands.push(command)
      if (record.commands.length > maxCommands) {
        record.commands.shift()
        record.droppedCommands++
      }
      if (record.waiter) {
        const taken = record.commands
        record.commands = []
        record.lastSeenAt = now()
        settleWaiter(record, taken)
      }
      return 'queued'
    },
    list() {
      sweep()
      return list()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    subscribeEvents(id, listener, subscription = {}) {
      const record = known(id)
      if (!record) {
        return undefined
      }
      const subscriber = { onEvent: listener, onEnd: subscription.onEnd }
      record.subscribers.add(subscriber)
      if (subscription.replay !== false) {
        for (const event of record.events.slice()) {
          listener(event)
        }
      }
      return () => {
        record.subscribers.delete(subscriber)
      }
    },
    sweep,
    close() {
      if (closed) {
        return
      }
      closed = true
      for (const record of Array.from(sessions.values())) {
        sessions.delete(record.id)
        settleWaiter(record, [])
        endSubscribers(record)
      }
      listeners.clear()
    },
  }
}

// ---------------------------------------------------------------------------
// HTTP handling

export interface RelayOptions {
  registry?: RegistryOptions
  /** Wait a device is told to use for a commands request, in milliseconds. Default 20 s. */
  pollMs?: number
  /** Interval of the idle/removal check. Default 5 s. */
  sweepMs?: number
  /** Interval of the comment line that keeps event streams open. Default 25 s. */
  heartbeatMs?: number
}

export interface RelayContext {
  /** The device token. */
  deviceToken: string
  /** Hosts a browser page may use (`127.0.0.1:<port>` and friends). */
  allowedHosts: () => ReadonlySet<string>
  port: () => number
}

export interface Relay {
  registry: SessionRegistry
  isDeviceRoute(pathname: string): boolean
  isToolRoute(pathname: string): boolean
  /** Handle a request to a device route, including every check of that route. */
  handleDevice(req: http.IncomingMessage, res: http.ServerResponse, url: URL): void
  /**
   * Handle a tool route. The caller has checked the Host, `Sec-Fetch-Site`,
   * the page token and, for POST, the Origin.
   */
  handleTool(req: http.IncomingMessage, res: http.ServerResponse, url: URL): void
  close(): void
}

const SECURITY_HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }

const json = (res: http.ServerResponse, status: number, body: unknown): void => {
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}
const fail = (res: http.ServerResponse, status: number, error: string): void =>
  json(res, status, { error })

type Body = { ok: true; value: unknown } | { ok: false; status: number; error: string }

/** Read a size-limited JSON body; never throws. */
const readJson = (req: http.IncomingMessage, limit: number): Promise<Body> =>
  new Promise(resolve => {
    if (Number(req.headers['content-length'] ?? 0) > limit) {
      req.resume()
      resolve({ ok: false, status: 413, error: 'payload-too-large' })
      return
    }
    const chunks: Buffer[] = []
    let size = 0
    let done = false
    const finish = (body: Body): void => {
      if (!done) {
        done = true
        resolve(body)
      }
    }
    req.on('data', (chunk: Buffer) => {
      if (done) {
        return
      }
      size += chunk.length
      if (size > limit) {
        chunks.length = 0
        finish({ ok: false, status: 413, error: 'payload-too-large' })
        return
      }
      chunks.push(chunk)
    })
    req.on('error', () => finish({ ok: false, status: 400, error: 'bad-request' }))
    req.on('end', () => {
      try {
        finish({ ok: true, value: JSON.parse(Buffer.concat(chunks).toString('utf8')) })
      } catch {
        finish({ ok: false, status: 400, error: 'malformed-json' })
      }
    })
  })

const sendBodyError = (res: http.ServerResponse, body: { status: number; error: string }): void => {
  if (body.status === 413) {
    res.setHeader('Connection', 'close')
  }
  fail(res, body.status, body.error)
}

export function createRelay(context: RelayContext, options: RelayOptions = {}): Relay {
  const registry = createSessionRegistry(options.registry)
  const deviceBuffer = Buffer.from(context.deviceToken)
  const pollMs = options.pollMs ?? 20_000
  const streams = new Set<http.ServerResponse>()

  const sweeper = setInterval(() => registry.sweep(), options.sweepMs ?? 5000)
  sweeper.unref()
  const heartbeat = setInterval(() => {
    for (const stream of streams) {
      stream.write(': keep-alive\n\n')
    }
  }, options.heartbeatMs ?? HEARTBEAT_MS)
  heartbeat.unref()

  const deviceHostOk = (host: string | undefined): boolean =>
    host !== undefined &&
    (context.allowedHosts().has(host) || host === `${EMULATOR_HOST}:${context.port()}`)

  return {
    registry,
    isDeviceRoute: pathname => Object.values(DEVICE_ROUTE).includes(pathname),
    isToolRoute: pathname => Object.values(TOOL_ROUTE).includes(pathname),

    handleDevice(req, res, url) {
      const reject = (status: number, error: string): void => {
        req.resume()
        fail(res, status, error)
      }
      if (!deviceHostOk(req.headers.host)) {
        reject(403, 'forbidden-host')
        return
      }
      // A browser page is not a device: any browser-labelled request is refused,
      // as is one that carries an Origin.
      if (req.headers['sec-fetch-site'] !== undefined || req.headers.origin !== undefined) {
        reject(403, 'browser-request')
        return
      }
      const route = url.pathname
      const expected = route === DEVICE_ROUTE.commands ? 'GET' : 'POST'
      if (req.method !== expected) {
        reject(405, 'method-not-allowed')
        return
      }
      if (!tokenMatches(deviceBuffer, url.searchParams.get('token'))) {
        reject(403, 'forbidden')
        return
      }

      if (route === DEVICE_ROUTE.hello) {
        void readJson(req, MAX_HELLO_BODY).then(body => {
          if (!body.ok) {
            sendBodyError(res, body)
            return
          }
          const info = parseHello(body.value)
          if (!info) {
            fail(res, 400, 'invalid-hello')
            return
          }
          const session = registry.hello(info)
          json(res, 200, { sessionId: session.id, pollMs })
        })
        return
      }

      const id = url.searchParams.get('session') ?? ''
      if (!registry.has(id)) {
        reject(404, 'unknown-session')
        return
      }
      if (route === DEVICE_ROUTE.events) {
        void readJson(req, MAX_EVENTS_BODY).then(body => {
          if (!body.ok) {
            sendBodyError(res, body)
            return
          }
          if (!Array.isArray(body.value)) {
            fail(res, 400, 'expected-array')
            return
          }
          if (registry.pushEvents(id, body.value) === undefined) {
            fail(res, 404, 'unknown-session')
            return
          }
          res.writeHead(204, SECURITY_HEADERS)
          res.end()
        })
        return
      }

      // Commands: a long-poll. A closed socket releases the waiter.
      const requested = Number(url.searchParams.get('wait'))
      const seconds = Number.isFinite(requested)
        ? Math.min(Math.max(requested, 0), MAX_WAIT_SECONDS)
        : 0
      const abort = new AbortController()
      const onClose = (): void => {
        if (!res.writableEnded) {
          abort.abort()
        }
      }
      res.on('close', onClose)
      void registry.takeCommands(id, seconds * 1000, abort.signal).then(commands => {
        res.off('close', onClose)
        if (res.destroyed) {
          return
        }
        if (commands === null) {
          fail(res, 404, 'unknown-session')
        } else {
          json(res, 200, commands)
        }
      })
    },

    handleTool(req, res, url) {
      const id = url.searchParams.get('session') ?? ''
      if (!registry.has(id)) {
        req.resume()
        fail(res, 404, 'unknown-session')
        return
      }
      if (url.pathname === TOOL_ROUTE.commands) {
        void readJson(req, MAX_COMMAND_BODY).then(body => {
          if (!body.ok) {
            sendBodyError(res, body)
            return
          }
          const outcome = registry.sendCommand(id, body.value)
          if (outcome === 'queued') {
            res.writeHead(204, SECURITY_HEADERS)
            res.end()
          } else {
            fail(res, outcome === 'unknown' ? 404 : 400, `${outcome}-command`)
          }
        })
        return
      }
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'Content-Type': 'text/event-stream',
        Connection: 'keep-alive',
      })
      res.write(': connected\n\n')
      streams.add(res)
      const stop = registry.subscribeEvents(
        id,
        event => res.write(`data: ${JSON.stringify(event)}\n\n`),
        {
          onEnd: () => res.end(),
        },
      )
      res.on('close', () => {
        streams.delete(res)
        stop?.()
      })
    },

    close() {
      clearInterval(sweeper)
      clearInterval(heartbeat)
      registry.close()
      for (const stream of streams) {
        stream.end()
      }
      streams.clear()
    },
  }
}
