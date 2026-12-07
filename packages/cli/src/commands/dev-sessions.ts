import { randomBytes, timingSafeEqual } from 'crypto'
import type * as http from 'http'
import { WEAR_VERSIONS } from '@wearjs/core'
import { SHELL_FINGERPRINT } from '../platforms/shell-fingerprint'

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
 * - Items on the commands long-poll are of two kinds. A protocol command has a
 *   string `type`; a channel instruction (`{ "channel": "reload", "bundle":
 *   "<id>" }`) has a string `channel` and no `type`. The app's channel acts on
 *   instructions itself and passes only commands on to JavaScript. Only this
 *   process queues a reload: a tool's command that carries a `channel` key
 *   is refused, so a page cannot forge one. The one instruction a tool may
 *   send is `display` (`{ "channel": "display", "state": "dimmed" | "on" }`),
 *   which dims the screen of a debug build or turns it on again.
 * - The guards below mirror `isDevtoolsEvent` / `isDevtoolsCommand` of
 *   `@wearjs/core/devtools`.
 * - A session whose developer-tools protocol differs from this release's
 *   (`WEAR_VERSIONS.devtools`) is listed, so the tools can say why it cannot
 *   be used, but no command is delivered to it.
 */

export const DEVICE_ROUTE = {
  hello: '/__wear/device/hello',
  events: '/__wear/device/events',
  commands: '/__wear/device/commands',
  bundle: '/__wear/device/bundle',
}
/** Response header of the bundle route: the id of the device build the body is. */
export const BUNDLE_ID_HEADER = 'X-Wear-Bundle-Id'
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
  /**
   * Set by a client that runs in this process and speaks for a device that
   * has no route to the server (the console transport); a hello that arrives
   * over HTTP never carries it. Such a session gets no HTTP instructions.
   */
  transport?: 'console'
  /**
   * The id of the device build the app's running script was loaded from by a
   * reload; absent while it runs its built-in bundle. A value that is not a
   * valid build id is dropped, never an error.
   */
  bundle?: string
  platform: string
  appId?: string
  name?: string
  protocolVersion: number
  /**
   * The shell fingerprint of the build (16 hex digits); absent when the app
   * sent none or a malformed one. A reload goes only to an app whose
   * fingerprint equals the project's.
   */
  shell?: string
  /**
   * `true` for the session of a replay (`wear replay --to`): the process
   * that runs a recording again says hello as a device, and gets no reload.
   */
  replay?: true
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
  /** Set for the session of a replay (`wear replay --to`), which is no device and takes no reload. */
  replay?: true
}

interface SessionRecord extends SessionSummary {
  clientId: string
  transport?: 'console'
  events: unknown[]
  commands: unknown[]
  droppedEvents: number
  droppedCommands: number
  invalidEvents: number
  invalidCommands: number
  instructions: number
  /** The content id the running script reported in its latest `hello` event. */
  script?: string
  /** The shell fingerprint of the latest device hello. */
  shell?: string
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
  /** Channel instructions accepted for the session. */
  instructions: number
}

/** What the dev server tells a running app's channel to do; never passed to JavaScript. */
export interface ChannelInstruction {
  channel: 'reload'
  /** The id of the device build to load. */
  bundle: string
  /**
   * Set for the script of a test run (`wear test --target`): the shell leaves
   * the snapshot the app saved for a relaunch where it is and offers none to
   * the new script, so the app gets its place back with the next reload.
   */
  keepSnapshot?: true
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
  /**
   * Called for every event the registry accepted, after it was stored.
   * `script` is the content id of the script the event came from: the one the
   * event itself names, otherwise the one the session's latest `hello` named.
   */
  onEvent?: (
    session: SessionSummary,
    event: Record<string, unknown>,
    script: string | undefined,
  ) => void
  /**
   * Called for every `record` event, the records of a recording
   * (`wear dev --record`). They never enter the session's buffer or reach its
   * subscribers and `onEvent`: they would take the places of the events the
   * tools read. Without this option they are dropped.
   */
  onRecord?: (session: SessionSummary, event: Record<string, unknown>, shell?: string) => void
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

/** What a device build id looks like: it is also a file name on the watch. */
export const BUNDLE_ID = /^[A-Za-z0-9_-]{1,32}$/

/**
 * What the content id of a development bundle looks like (see
 * `buildDeviceBundleDetailed`). The app reports it in its `hello` and `error`
 * events as `bundleId`.
 */
export const CONTENT_ID = /^[0-9a-f]{16}$/

const contentIdOf = (value: unknown): string | undefined =>
  typeof value === 'string' && CONTENT_ID.test(value) ? value : undefined

/**
 * An object with a string `type`; unknown types pass. An object with a
 * `channel` key is never a command: that key marks an instruction.
 */
export const isCommand = (value: unknown): boolean =>
  isRecord(value) && typeof value.type === 'string' && !('channel' in value)

/** The display instruction a tool may send: dim the screen of a debug build, or turn it on. */
export interface DisplayInstruction {
  channel: 'display'
  state: 'dimmed' | 'on'
}

/** A display instruction with no other key. */
export const isDisplayInstruction = (value: unknown): value is DisplayInstruction =>
  isRecord(value) &&
  value.channel === 'display' &&
  (value.state === 'dimmed' || value.state === 'on') &&
  Object.keys(value).length === 2

/** A channel instruction as the server queues it. */
export const isInstruction = (value: unknown): value is ChannelInstruction =>
  isRecord(value) &&
  value.channel === 'reload' &&
  typeof value.bundle === 'string' &&
  BUNDLE_ID.test(value.bundle) &&
  (value.keepSnapshot === undefined || value.keepSnapshot === true) &&
  !('type' in value)

/** The reload instruction of a device build. */
export const reloadInstruction = (build: {
  id: string
  keepSnapshot?: boolean
}): ChannelInstruction =>
  build.keepSnapshot === true
    ? { channel: 'reload', bundle: build.id, keepSnapshot: true }
    : { channel: 'reload', bundle: build.id }

/** True for an item of the commands array that is an instruction, not a command. */
export const isChannelItem = (value: unknown): boolean =>
  isRecord(value) && typeof value.channel === 'string'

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
  if (typeof value.bundle === 'string' && BUNDLE_ID.test(value.bundle)) {
    info.bundle = value.bundle
  }
  if (typeof value.shell === 'string' && SHELL_FINGERPRINT.test(value.shell)) {
    info.shell = value.shell
  }
  if (value.replay === true) {
    info.replay = true
  }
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

/**
 * The answer to a command for a session that speaks another developer-tools
 * protocol. The same text as the inspector's banner (`compatibilityOf` of
 * `@wearjs/devtools/model`).
 */
export const devtoolsMismatchMessage = (app: number): string =>
  `This app speaks developer-tools protocol ${app}; these tools speak ${WEAR_VERSIONS.devtools}. ` +
  "Use the tools of the wear.js version the app was built with, or update the project's @wearjs packages and rebuild."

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
  /**
   * The content id of the script the session's app runs, as its latest
   * `hello` event reported it. `undefined` until that event arrives after a
   * (re)connect, and for an app that reports none.
   */
  script(id: string): string | undefined
  /** The shell fingerprint the session's latest device hello carried. */
  shell(id: string): string | undefined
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
  /**
   * Queue a command for the device. `unknown` session, `invalid` command,
   * `incompatible` when the session speaks another developer-tools protocol,
   * or `queued`.
   */
  sendCommand(id: string, command: unknown): 'queued' | 'invalid' | 'unknown' | 'incompatible'
  /**
   * Queue a channel instruction for one session, behind what is already
   * queued. A reload replaces an older reload that is still waiting: only the
   * newest build matters.
   */
  sendInstruction(id: string, instruction: unknown): 'queued' | 'invalid' | 'unknown'
  /** Queue a display instruction a tool sent, as {@link sendInstruction} does. */
  sendDisplay(id: string, instruction: DisplayInstruction): 'queued' | 'unknown'
  /**
   * Queue an instruction for every session that reaches the server over HTTP
   * (not the sessions a console client speaks for) and that `accept`, when
   * given, accepts; never the session of a replay. Returns how many got it.
   */
  broadcastInstruction(
    instruction: ChannelInstruction,
    accept?: (session: SessionSummary, shell: string | undefined) => boolean,
  ): number
  /**
   * Hand an event the dev server raises for a session (a refused reload) to
   * the session's buffer and the tools that follow it; the `onEvent`
   * observer is not called. `false` for an unknown session.
   */
  report(id: string, event: Record<string, unknown>): boolean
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
  if (record.replay === true) {
    summary.replay = true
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

  const enqueue = (record: SessionRecord, item: unknown): void => {
    record.commands.push(item)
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
  }
  const queueInstruction = (record: SessionRecord, instruction: ChannelInstruction): void => {
    record.instructions++
    if (instruction.channel === 'reload') {
      record.commands = record.commands.filter(
        item => !(isRecord(item) && item.channel === 'reload'),
      )
    }
    enqueue(record, instruction)
  }

  const reset = (record: SessionRecord, reported?: string): void => {
    record.events = []
    // The script that was running is not known to be the one that runs now.
    record.script = undefined
    // Commands belong to the old process; a reload that was queued meanwhile
    // does not, or an edit saved while the app restarts would be lost.
    record.commands = record.commands
      .filter(isChannelItem)
      .slice(-1)
      // A reload for the build the app just reported it runs is moot.
      .filter(item => !(isRecord(item) && reported !== undefined && item.bundle === reported))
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
        reset(record, info.bundle)
        record.platform = info.platform
        record.appId = info.appId
        record.name = info.name
        record.transport = info.transport
        record.protocolVersion = info.protocolVersion
        record.shell = info.shell
        record.replay = info.replay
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
          transport: info.transport,
          platform: info.platform,
          appId: info.appId,
          name: info.name,
          protocolVersion: info.protocolVersion,
          shell: info.shell,
          replay: info.replay,
          connectedAt: at,
          lastSeenAt: at,
          status: 'connected',
          events: [],
          commands: [],
          droppedEvents: 0,
          droppedCommands: 0,
          invalidEvents: 0,
          invalidCommands: 0,
          instructions: 0,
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
          instructions: record.instructions,
        }
      )
    },
    script: id => known(id)?.script,
    shell: id => known(id)?.shell,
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
        if ((event as { type: unknown }).type === 'record') {
          if (options.onRecord) {
            try {
              options.onRecord(summarize(record), event as Record<string, unknown>, record.shell)
            } catch {
              // A recording must not break the session.
            }
          }
          continue
        }
        const named = contentIdOf((event as { bundleId?: unknown }).bundleId)
        if ((event as { type: unknown }).type === 'hello') {
          record.script = named
        }
        record.events.push(event)
        if (record.events.length > maxEvents) {
          record.events.shift()
          record.droppedEvents++
        }
        for (const subscriber of Array.from(record.subscribers)) {
          subscriber.onEvent(event)
        }
        if (options.onEvent) {
          try {
            options.onEvent(
              summarize(record),
              event as Record<string, unknown>,
              named ?? record.script,
            )
          } catch {
            // An observer must not break the session.
          }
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
      if (record.protocolVersion !== WEAR_VERSIONS.devtools) {
        return 'incompatible'
      }
      enqueue(record, command)
      return 'queued'
    },
    sendInstruction(id, instruction) {
      const record = known(id)
      if (!record) {
        return 'unknown'
      }
      if (!isInstruction(instruction)) {
        record.invalidCommands++
        return 'invalid'
      }
      queueInstruction(record, instruction)
      return 'queued'
    },
    sendDisplay(id, instruction) {
      const record = known(id)
      if (!record) {
        return 'unknown'
      }
      record.instructions++
      enqueue(record, { channel: 'display', state: instruction.state })
      return 'queued'
    },
    broadcastInstruction(instruction, accept) {
      sweep()
      let count = 0
      for (const record of Array.from(sessions.values())) {
        if (
          record.transport !== 'console' &&
          record.replay !== true &&
          (!accept || accept(summarize(record), record.shell))
        ) {
          queueInstruction(record, instruction)
          count++
        }
      }
      return count
    },
    report(id, event) {
      const record = known(id)
      if (!record || !isEvent(event)) {
        return false
      }
      record.events.push(event)
      if (record.events.length > maxEvents) {
        record.events.shift()
        record.droppedEvents++
      }
      for (const subscriber of Array.from(record.subscribers)) {
        subscriber.onEvent(event)
      }
      return true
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
  /**
   * Called after a hello over HTTP, with the session and what the app said it
   * runs. The dev server uses it to bring an app with an older script up to date.
   */
  onHello?: (session: SessionSummary, info: HelloInfo) => void
  /** Called for every event a session reported; see `RegistryOptions.onEvent`. */
  onEvent?: RegistryOptions['onEvent']
  /** Called for every record of a recording a session posted; see `RegistryOptions.onRecord`. */
  onRecord?: RegistryOptions['onRecord']
  /** The current device bundle for a session (its platform's form of the script), when the server keeps one. */
  bundle?: (sessionId: string) => { id: string; code: string } | undefined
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
  const registry = createSessionRegistry({
    ...options.registry,
    onEvent: context.onEvent,
    onRecord: context.onRecord,
  })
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
      const expected =
        route === DEVICE_ROUTE.commands || route === DEVICE_ROUTE.bundle ? 'GET' : 'POST'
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
          context.onHello?.(session, info)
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

      if (route === DEVICE_ROUTE.bundle) {
        const bundle = context.bundle?.(id)
        if (!bundle) {
          fail(res, 404, 'no-device-bundle')
          return
        }
        const body = Buffer.from(bundle.code, 'utf8')
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          'Content-Type': 'text/javascript; charset=utf-8',
          'Content-Length': String(body.length),
          [BUNDLE_ID_HEADER]: bundle.id,
        })
        res.end(body)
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
          // The inspector's Dim for a device session: an instruction for the
          // shell's development channel, never passed to the script.
          const outcome = isDisplayInstruction(body.value)
            ? registry.sendDisplay(id, body.value)
            : registry.sendCommand(id, body.value)
          if (outcome === 'queued') {
            res.writeHead(204, SECURITY_HEADERS)
            res.end()
          } else if (outcome === 'incompatible') {
            json(res, 409, {
              error: 'incompatible-session',
              message: devtoolsMismatchMessage(registry.get(id)?.protocolVersion ?? 0),
            })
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
      // The stream ends when the app says hello again (a reload or a relaunch);
      // a short retry makes the page's EventSource come back at once.
      res.write('retry: 500\n\n: connected\n\n')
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
