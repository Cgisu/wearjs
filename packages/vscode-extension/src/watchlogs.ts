import * as http from 'http'

/*
 * The "wear.js: Watch" output: the log lines of apps in device sessions of
 * the preview's dev server. The extension reads the same streams as the
 * inspector in the page, with the token of the page's routes that `wear dev
 * --embed` prints on its `tools:` line: the session list on the page's event
 * stream (marked as an editor's, so it never takes a page command) and each
 * session's events on the relay's stream. Error stacks are mapped by the dev
 * server's resolve route, through the source map of the script the session
 * runs.
 */

/** The base URL and token of the page routes, from the `tools:` line. */
export interface DevTools {
  base: string
  token: string
}

export const EVENTS_ROUTE = '/__wear/events'
export const SESSION_EVENTS_ROUTE = '/__wear/sessions/events'
export const RESOLVE_ROUTE = '/__wear/resolve'
export const COMMAND_ROUTE = '/__wear/command'
/** The query that marks an editor's events stream (see `EDITOR_CLIENT_PARAM` in the CLI). */
export const OBSERVER_QUERY = 'client=observer'
/** At most this many stack lines per error. */
export const MAX_STACK_LINES = 20
/** Delay before a session's stream is opened again after it ended. */
export const RESUBSCRIBE_MS = 500

export type RevealPolicy = 'never' | 'onError' | 'always'
export const REVEAL_POLICIES: readonly RevealPolicy[] = ['never', 'onError', 'always']
export const DEFAULT_REVEAL: RevealPolicy = 'onError'

/** The `wearjs.watchLogs.reveal` setting; anything unknown is the default. */
export const readRevealPolicy = (value: unknown): RevealPolicy =>
  REVEAL_POLICIES.includes(value as RevealPolicy) ? (value as RevealPolicy) : DEFAULT_REVEAL

/** Whether a line of `kind` shows the channel: once per editor session at most. */
export const shouldReveal = (
  policy: RevealPolicy,
  kind: 'log' | 'error',
  revealedBefore: boolean,
): boolean => !revealedBefore && (policy === 'always' || (policy === 'onError' && kind === 'error'))

/** URL of a page route with the token, and more query when given. */
export const routeUrl = (tools: DevTools, route: string, query = ''): string =>
  `${tools.base}${route}?token=${encodeURIComponent(tools.token)}${query ? `&${query}` : ''}`

/** Line-buffered reader of a server-sent events stream: `feed` returns the data of each complete event. */
export class SseParser {
  private buffer = ''
  private data: string[] = []

  feed(chunk: string): string[] {
    this.buffer += chunk
    const events: string[] = []
    let at: number
    while ((at = this.buffer.search(/\r?\n|\r/)) !== -1) {
      const line = this.buffer.slice(0, at)
      const breakLength = this.buffer.startsWith('\r\n', at) ? 2 : 1
      this.buffer = this.buffer.slice(at + breakLength)
      if (line === '') {
        if (this.data.length > 0) {
          events.push(this.data.join('\n'))
          this.data = []
        }
      } else if (line.startsWith('data:')) {
        this.data.push(line.slice(5).replace(/^ /, ''))
      }
      // Comments (`:`), `event:`, `id:` and `retry:` lines carry nothing used here.
    }
    return events
  }
}

export interface SessionInfo {
  id: string
  name?: string
  platform?: string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The sessions of a `sessions` message of the page's event stream; undefined for another message. */
export const sessionsOf = (data: string): SessionInfo[] | undefined => {
  let value: unknown
  try {
    value = JSON.parse(data)
  } catch {
    return undefined
  }
  if (!isRecord(value) || value.type !== 'sessions' || !Array.isArray(value.sessions)) {
    return undefined
  }
  return value.sessions.flatMap(item =>
    isRecord(item) && typeof item.id === 'string'
      ? [
          {
            id: item.id,
            ...(typeof item.name === 'string' && item.name !== '' ? { name: item.name } : {}),
            ...(typeof item.platform === 'string' ? { platform: item.platform } : {}),
          },
        ]
      : [],
  )
}

/** Text for the output channel: control characters other than line breaks and tabs removed. */
export const cleanText = (text: string): string =>
  // eslint-disable-next-line no-control-regex
  text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')

const pad = (value: number, length = 2): string => String(value).padStart(length, '0')

/** `HH:MM:SS.mmm` in local time. */
export const formatTime = (at: number): string => {
  const date = new Date(at)
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`
}

/** `[device] level: message`, the first line; the following lines of the text indented. */
const entryLines = (at: number, device: string, label: string, text: string): string[] => {
  const [first, ...rest] = cleanText(text).split('\n')
  return [
    `${formatTime(at)} [${cleanText(device)}] ${label}: ${first}`,
    ...rest.map(line => `    ${line}`),
  ]
}

export interface DevicePosition {
  file: string
  line: number
  column?: number
}

export interface ResolvedPosition {
  file: string
  line: number
  column?: number
  name?: string
}

// QuickJS: `at fn (app.js:12:5)`, `at app.js:12:5`; Rhino: `at app.js:12`, `at app.js:12 (fn)`.
// The same expressions as `parseDeviceStackPositions` in the CLI; a spec keeps them equal.
const NAMED_LOCATION = /^at\s+(?:\S.*?\s+)?\(([^\s()]+?):(\d+)(?::(\d+))?\)$/
const PLAIN_LOCATION = /^at\s+([^\s()]+?):(\d+)(?::(\d+))?(?:\s+\(.*\))?$/
export const DEVICE_STACK_PATTERNS = { NAMED_LOCATION, PLAIN_LOCATION }

/** The position a stack line names, when it names one. */
export const stackLinePosition = (line: string): DevicePosition | undefined => {
  const trimmed = line.trim()
  const match = NAMED_LOCATION.exec(trimmed) ?? PLAIN_LOCATION.exec(trimmed)
  return match
    ? {
        file: match[1],
        line: Number(match[2]),
        ...(match[3] === undefined ? {} : { column: Number(match[3]) }),
      }
    : undefined
}

/** The lines of a stack, at most `MAX_STACK_LINES`, without the error's own first line. */
export const stackLines = (stack: string | undefined): string[] =>
  (stack ?? '')
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line.startsWith('at '))
    .slice(0, MAX_STACK_LINES)

const describeResolved = (frame: ResolvedPosition): string =>
  `${frame.file}:${frame.line}${frame.column === undefined ? '' : `:${frame.column}`}`

/** The name a QuickJS or Rhino frame gives its function, when it gives one. */
const frameName = (line: string): string | undefined =>
  /^at\s+(\S.*?)\s+\(/.exec(line)?.[1] ?? /^at\s+\S+?:\d+(?::\d+)?\s+\((.+)\)$/.exec(line)?.[1]

/**
 * The output lines of one event of a session: `log` and `error` events only,
 * undefined for any other. `resolved` holds the dev server's answer for each
 * stack line that has a position, in order (null where it had none).
 */
export const formatEvent = (
  device: string,
  event: Record<string, unknown>,
  resolved: readonly (ResolvedPosition | null)[] = [],
): { kind: 'log' | 'error'; lines: string[] } | undefined => {
  const at = typeof event.at === 'number' ? event.at : Date.now()
  if (event.type === 'log' && typeof event.message === 'string') {
    const level = typeof event.level === 'string' ? event.level : 'info'
    return {
      kind: level === 'error' ? 'error' : 'log',
      lines: entryLines(at, device, level, event.message),
    }
  }
  if (event.type === 'error' && typeof event.message === 'string') {
    const name = typeof event.name === 'string' && event.name !== '' ? event.name : 'Error'
    const context =
      typeof event.context === 'string' && event.context !== '' ? ` (${event.context})` : ''
    let answer = 0
    const stack = stackLines(typeof event.stack === 'string' ? event.stack : undefined).map(
      line => {
        if (!stackLinePosition(line)) {
          return `    ${cleanText(line)}`
        }
        const frame = resolved[answer++]
        if (!frame) {
          return `    ${cleanText(line)}`
        }
        const named = frame.name ?? frameName(line)
        return `    at ${cleanText(named ? `${named} (${describeResolved(frame)})` : describeResolved(frame))}`
      },
    )
    return {
      kind: 'error',
      lines: [...entryLines(at, device, `error${context}`, `${name}: ${event.message}`), ...stack],
    }
  }
  return undefined
}

/** The positions of an error's stack lines, for the resolve route. */
export const errorPositions = (event: Record<string, unknown>): DevicePosition[] =>
  stackLines(typeof event.stack === 'string' ? event.stack : undefined).flatMap(line => {
    const position = stackLinePosition(line)
    return position ? [position] : []
  })

/** The frames of a resolve answer: one per position, null where there is none. */
export const resolvedFrames = (value: unknown, count: number): (ResolvedPosition | null)[] => {
  const frames = isRecord(value) && Array.isArray(value.frames) ? value.frames : []
  return Array.from({ length: count }, (_, index) => {
    const frame: unknown = frames[index]
    return isRecord(frame) &&
      typeof frame.file === 'string' &&
      typeof frame.line === 'number' &&
      (frame.column === undefined || typeof frame.column === 'number')
      ? {
          file: frame.file,
          line: frame.line,
          ...(typeof frame.column === 'number' ? { column: frame.column } : {}),
          ...(typeof frame.name === 'string' && frame.name !== '' ? { name: frame.name } : {}),
        }
      : null
  })
}

/** An open stream; `close` stops it without calling `onEnd`. */
export interface StreamHandle {
  close(): void
}

/** How the logs reach the dev server; tests replace it. */
export interface Transport {
  /** Open a server-sent events stream; `onEnd` is called once when it ends or fails. */
  stream(url: string, onChunk: (text: string) => void, onEnd: () => void): StreamHandle
  /** POST a JSON body and read a JSON answer; rejects on failure. */
  postJson(url: string, body: unknown): Promise<unknown>
}

/** Where the lines go: the output channel, which the extension creates on the first line. */
export interface LogSink {
  write(lines: readonly string[], kind: 'log' | 'error'): void
}

export interface Timers {
  setTimeout(callback: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

const realTimers: Timers = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

interface Subscription {
  info: SessionInfo
  handle?: StreamHandle
  timer?: unknown
  /** The content id of the script the session runs, from its latest `hello`. */
  script?: string
  /** The time of the newest event received, and how many arrived at that time. */
  lastAt: number
  countAtLast: number
  /**
   * Set while a stream opened again replays what the server still holds: how
   * many events at `lastAt` remain to be skipped before the replay is past
   * what was received.
   */
  replaying?: { remainingAtLast: number }
}

/**
 * Follows the device sessions of one dev server and writes their `log` and
 * `error` events to a sink, in the order they arrived. A session's stream
 * replays its buffered events when it is opened, and ends when the app says
 * hello again; it is opened again then, and the replayed events that were
 * already received are skipped. Identical lines in a row are all written.
 */
export class WatchLogClient {
  private list?: StreamHandle
  private readonly sessions = new Map<string, Subscription>()
  private stopped = false
  private chain: Promise<void> = Promise.resolve()

  constructor(
    private readonly tools: DevTools,
    private readonly transport: Transport,
    private readonly sink: LogSink,
    private readonly timers: Timers = realTimers,
  ) {}

  start(): void {
    if (this.list || this.stopped) {
      return
    }
    const parser = new SseParser()
    this.list = this.transport.stream(
      routeUrl(this.tools, EVENTS_ROUTE, OBSERVER_QUERY),
      chunk => {
        for (const data of parser.feed(chunk)) {
          const sessions = sessionsOf(data)
          if (sessions) {
            this.follow(sessions)
          }
        }
      },
      () => {
        // The server stopped; the preview's own handling ends the client.
        this.list = undefined
      },
    )
  }

  stop(): void {
    this.stopped = true
    this.list?.close()
    this.list = undefined
    for (const subscription of this.sessions.values()) {
      this.drop(subscription)
    }
    this.sessions.clear()
  }

  /** Resolves when every line queued so far is written; for tests. */
  whenIdle(): Promise<void> {
    return this.chain
  }

  private follow(sessions: readonly SessionInfo[]): void {
    const ids = new Set(sessions.map(session => session.id))
    for (const [id, subscription] of this.sessions) {
      if (!ids.has(id)) {
        this.drop(subscription)
        this.sessions.delete(id)
      }
    }
    for (const info of sessions) {
      const existing = this.sessions.get(info.id)
      if (existing) {
        existing.info = info
        continue
      }
      const subscription: Subscription = { info, lastAt: -Infinity, countAtLast: 0 }
      this.sessions.set(info.id, subscription)
      this.open(subscription)
    }
  }

  private drop(subscription: Subscription): void {
    subscription.handle?.close()
    subscription.handle = undefined
    if (subscription.timer !== undefined) {
      this.timers.clearTimeout(subscription.timer)
      subscription.timer = undefined
    }
  }

  private open(subscription: Subscription): void {
    const { id } = subscription.info
    const parser = new SseParser()
    // The first stream writes everything; one opened again starts with a replay.
    subscription.replaying =
      subscription.countAtLast > 0 ? { remainingAtLast: subscription.countAtLast } : undefined
    const handle = this.transport.stream(
      routeUrl(this.tools, SESSION_EVENTS_ROUTE, `session=${encodeURIComponent(id)}`),
      chunk => {
        for (const data of parser.feed(chunk)) {
          this.event(subscription, data)
        }
      },
      () => {
        if (subscription.handle !== handle) {
          return
        }
        subscription.handle = undefined
        if (!this.stopped && this.sessions.get(id) === subscription) {
          subscription.timer = this.timers.setTimeout(() => {
            subscription.timer = undefined
            if (!this.stopped && this.sessions.get(id) === subscription) {
              this.open(subscription)
            }
          }, RESUBSCRIBE_MS)
        }
      },
    )
    subscription.handle = handle
  }

  private event(subscription: Subscription, data: string): void {
    let value: unknown
    try {
      value = JSON.parse(data)
    } catch {
      return
    }
    if (!isRecord(value) || typeof value.at !== 'number') {
      return
    }
    // Written once: a stream opened again first replays what the server still
    // holds, oldest first, which ends with what was already received.
    const replaying = subscription.replaying
    if (replaying) {
      if (value.at < subscription.lastAt) {
        return
      }
      if (value.at === subscription.lastAt && replaying.remainingAtLast > 0) {
        replaying.remainingAtLast--
        return
      }
      subscription.replaying = undefined
    }
    if (value.at === subscription.lastAt) {
      subscription.countAtLast++
    } else if (value.at > subscription.lastAt) {
      subscription.lastAt = value.at
      subscription.countAtLast = 1
    }
    if (value.type === 'hello') {
      subscription.script = typeof value.bundleId === 'string' ? value.bundleId : undefined
      return
    }
    if (value.type !== 'log' && value.type !== 'error') {
      return
    }
    const event = value
    const device = subscription.info.name ?? subscription.info.id
    const script = typeof event.bundleId === 'string' ? event.bundleId : subscription.script
    const positions = event.type === 'error' ? errorPositions(event) : []
    const answer: Promise<(ResolvedPosition | null)[]> =
      positions.length === 0
        ? Promise.resolve([])
        : this.transport
            .postJson(routeUrl(this.tools, RESOLVE_ROUTE), {
              session: subscription.info.id,
              ...(script === undefined ? {} : { script }),
              frames: positions,
            })
            .then(
              result => resolvedFrames(result, positions.length),
              () => [],
            )
    // In arrival order: a line waits for the answers of the lines before it.
    this.chain = this.chain.then(async () => {
      const formatted = formatEvent(device, event, await answer)
      if (formatted && !this.stopped) {
        this.sink.write(formatted.lines, formatted.kind)
      }
    })
  }
}

/**
 * The transport over Node's `http`, for a dev server on the loopback. A POST
 * carries the `Origin` of the server itself, which the dev server requires of
 * every POST to a page route.
 */
export const httpTransport: Transport = {
  stream(url, onChunk, onEnd) {
    let ended = false
    const end = (): void => {
      if (!ended) {
        ended = true
        onEnd()
      }
    }
    const request = http.get(url, { agent: false }, response => {
      if (response.statusCode !== 200) {
        response.resume()
        end()
        return
      }
      response.setEncoding('utf8')
      response.on('data', (chunk: string) => onChunk(chunk))
      response.on('end', end)
      response.on('close', end)
      response.on('error', end)
    })
    request.on('error', end)
    return {
      close() {
        ended = true
        request.destroy()
      },
    }
  },
  postJson(url, body) {
    return new Promise((resolve, reject) => {
      const target = new URL(url)
      const payload = Buffer.from(JSON.stringify(body), 'utf8')
      const request = http.request(
        target,
        {
          method: 'POST',
          agent: false,
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': String(payload.length),
            Origin: target.origin,
          },
        },
        response => {
          const chunks: Buffer[] = []
          response.on('data', (chunk: Buffer) => chunks.push(chunk))
          response.on('end', () => {
            const status = response.statusCode ?? 0
            if (status < 200 || status >= 300) {
              reject(new Error(`the dev server answered ${status}`))
              return
            }
            const text = Buffer.concat(chunks).toString('utf8')
            try {
              resolve(text === '' ? undefined : (JSON.parse(text) as unknown))
            } catch {
              resolve(undefined)
            }
          })
          response.on('error', reject)
        },
      )
      request.on('error', reject)
      request.end(payload)
    })
  },
}
