import { reportError } from '../report'
import {
  DEVTOOLS_PROTOCOL_VERSION,
  isDevtoolsCommand,
  type DevtoolsCommand,
  type DevtoolsCommandType,
  type DevtoolsEvent,
  type DevtoolsGlobalHook,
} from './protocol'

declare const __WEAR_DEV__: unknown

const BUFFER_LIMIT = 200
const MAX_DEPTH = 8

type Distribute<T> = T extends unknown ? Omit<T, 'at'> & { at?: number } : never
/** An event as emitted by the runtime: `at` is filled in when omitted. */
export type DevtoolsEventInput = Distribute<DevtoolsEvent>

type CommandOf<T extends DevtoolsCommandType> = Extract<DevtoolsCommand, { type: T }>

/**
 * True only in builds that define `__WEAR_DEV__` as `true` (`wear sync --dev`).
 * Read on every call so the bundler can fold it away when it is `false`.
 */
export function devtoolsEnabled(): boolean {
  return typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true
}

/**
 * Copy a value into plain JSON data: functions are dropped, cycles and values
 * past the depth limit become markers, and anything a getter or serializer
 * would throw on becomes a marker too. Never throws.
 */
export function toJsonSafe(value: unknown, depth: number = MAX_DEPTH): unknown {
  return convert(value, depth, [])
}

function convert(value: unknown, depth: number, ancestors: unknown[]): unknown {
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return value
    case 'number':
      return isFinite(value) ? value : String(value)
    case 'bigint':
    case 'symbol':
      return String(value)
    case 'function':
    case 'undefined':
      return undefined
  }
  if (value === null) {
    return null
  }
  const object = value as Record<string, unknown>
  if (ancestors.indexOf(object) !== -1) {
    return '[Circular]'
  }
  if (depth <= 0) {
    return '[Truncated]'
  }
  ancestors.push(object)
  try {
    if (object instanceof Date) {
      return isNaN(object.getTime()) ? null : object.toISOString()
    }
    if (object instanceof Error) {
      return { name: object.name, message: object.message }
    }
    if (Array.isArray(object)) {
      return object.map(item => {
        const next = convert(item, depth - 1, ancestors)
        return next === undefined ? null : next
      })
    }
    if (object instanceof Set) {
      return convert(Array.from(object), depth, ancestors)
    }
    if (object instanceof Map) {
      return convert(Array.from(object), depth, ancestors)
    }
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(object)) {
      let item: unknown
      try {
        item = convert(object[key], depth - 1, ancestors)
      } catch {
        item = '[Unserializable]'
      }
      if (item !== undefined) {
        out[key] = item
      }
    }
    return out
  } catch {
    return '[Unserializable]'
  } finally {
    ancestors.pop()
  }
}

type Listener = (event: DevtoolsEvent) => void

let listeners: Listener[] = []
let buffer: DevtoolsEvent[] = []
const handlers = new Map<string, ((command: never) => void)[]>()
// Set while a subscriber failure is being reported: a failure raised while
// reporting a failure is dropped instead of looping through the error event.
let reportingFailure = false

function failure(error: unknown, context: string): void {
  if (reportingFailure) {
    return
  }
  reportingFailure = true
  try {
    reportError(error, context)
  } finally {
    reportingFailure = false
  }
}

function send(command: DevtoolsCommand): void {
  if (!isDevtoolsCommand(command)) {
    return
  }
  const list = handlers.get(command.type)
  if (!list) {
    return
  }
  for (const handler of list.slice()) {
    try {
      ;(handler as (command: DevtoolsCommand) => void)(command)
    } catch (error) {
      failure(error, `devtools command "${command.type}"`)
    }
  }
}

const api: DevtoolsGlobalHook = {
  version: DEVTOOLS_PROTOCOL_VERSION,
  subscribe(listener) {
    listeners.push(listener)
    return () => {
      listeners = listeners.filter(item => item !== listener)
    }
  },
  buffered: () => buffer.slice(),
  send,
}

const CONSOLE_LEVELS = [
  ['debug', 'debug'],
  ['log', 'info'],
  ['info', 'info'],
  ['warn', 'warn'],
  ['error', 'error'],
] as const
type ConsoleMethod = (typeof CONSOLE_LEVELS)[number][0]
type ConsoleFn = (...args: unknown[]) => void

const MAX_LOG_MESSAGE = 2000

interface Capture {
  original: ConsoleFn
  wrapper: ConsoleFn
}
const captured = new Map<ConsoleMethod, Capture>()
let consoleCaptured = false
// True while a console call is being published, so a subscriber that logs
// does not publish again.
let publishingLog = false

function describeArgument(value: unknown): string {
  if (typeof value === 'string') {
    return value
  }
  if (value instanceof Error) {
    return `${value.name}: ${value.message}`
  }
  const safe = toJsonSafe(value)
  if (safe === undefined) {
    return String(value)
  }
  if (typeof safe === 'string') {
    return safe
  }
  try {
    return JSON.stringify(safe)
  } catch {
    return '[Unserializable]'
  }
}

function formatConsoleArguments(args: unknown[]): string {
  const parts: string[] = []
  for (const arg of args) {
    try {
      parts.push(describeArgument(arg))
    } catch {
      parts.push('[Unserializable]')
    }
  }
  const text = parts.join(' ')
  return text.length > MAX_LOG_MESSAGE ? `${text.slice(0, MAX_LOG_MESSAGE - 1)}…` : text
}

/**
 * Publish console output as `log` events. Relies on `console` existing when
 * the hook is first set up (the watch shells define it in their bootstrap
 * script before the app bundle runs); without it nothing is wrapped.
 */
function captureConsole(): void {
  if (consoleCaptured || typeof console === 'undefined' || console === null) {
    return
  }
  consoleCaptured = true
  const target = console as unknown as Record<string, unknown>
  for (const [method, level] of CONSOLE_LEVELS) {
    const original = target[method]
    if (typeof original !== 'function') {
      continue
    }
    const call = original as ConsoleFn
    const wrapper: ConsoleFn = (...args: unknown[]): void => {
      try {
        call.apply(console, args)
      } catch {
        // A failing console method must not break the app; the event is still published.
      } finally {
        // After a reset a wrapper that is still referenced passes calls through.
        if (consoleCaptured && !publishingLog) {
          publishingLog = true
          try {
            emitDevtools({ type: 'log', level, message: formatConsoleArguments(args) })
          } catch {
            // Publishing must not break the app's own logging.
          } finally {
            publishingLog = false
          }
        }
      }
    }
    captured.set(method, { original: call, wrapper })
    target[method] = wrapper
  }
}

function restoreConsole(): void {
  consoleCaptured = false
  const target = (typeof console === 'undefined' ? {} : console) as unknown as Record<
    string,
    unknown
  >
  captured.forEach((entry, method) => {
    if (target[method] === entry.wrapper) {
      target[method] = entry.original
    }
  })
  captured.clear()
  publishingLog = false
}

/**
 * Print through the console method as it was before capture, so text the
 * runtime reports as an `error` event is not published a second time as a
 * `log` event.
 */
export function printUncaptured(method: ConsoleMethod, text: string): void {
  const entry = captured.get(method)
  if (entry) {
    entry.original.call(console, text)
    return
  }
  const fn = (console as unknown as Record<string, unknown>)[method]
  if (typeof fn === 'function') {
    ;(fn as ConsoleFn).call(console, text)
  }
}

// Attach lazily, and again if a host removed it, so a tool always finds the
// hook once the app has started in a dev build.
function attach(): void {
  const host = globalThis as { __WEAR_DEVTOOLS__?: DevtoolsGlobalHook }
  if (host.__WEAR_DEVTOOLS__ !== api) {
    host.__WEAR_DEVTOOLS__ = api
  }
  captureConsole()
}

// A dev build exposes the hook from load, so a transport can subscribe before
// the app starts.
if (devtoolsEnabled()) {
  attach()
}

/** Publish an event to tools. A no-op unless dev tools are enabled; never throws. */
export function emitDevtools(event: DevtoolsEventInput): void {
  if (!devtoolsEnabled()) {
    return
  }
  let safe: DevtoolsEvent
  try {
    attach()
    safe = toJsonSafe(event) as DevtoolsEvent
    if (typeof safe.at !== 'number') {
      safe.at = Date.now()
    }
  } catch {
    return
  }
  buffer.push(safe)
  if (buffer.length > BUFFER_LIMIT) {
    buffer.shift()
  }
  for (const listener of listeners.slice()) {
    try {
      listener(safe)
    } catch (error) {
      failure(error, 'devtools subscriber')
    }
  }
}

/**
 * Handle a command from tools. Returns an unsubscribe. When dev tools are
 * disabled the handler is never stored or called.
 */
export function onDevtoolsCommand<T extends DevtoolsCommandType>(
  type: T,
  handler: (command: CommandOf<T>) => void,
): () => void {
  if (!devtoolsEnabled()) {
    return () => undefined
  }
  attach()
  const list = handlers.get(type) ?? []
  list.push(handler as (command: never) => void)
  handlers.set(type, list)
  return () => {
    const current = handlers.get(type)
    if (current) {
      const next = current.filter(item => item !== handler)
      if (next.length > 0) {
        handlers.set(type, next)
      } else {
        handlers.delete(type)
      }
    }
  }
}

/** Clear subscribers, handlers, the buffer, and the global (tests). */
export function resetDevtools(): void {
  listeners = []
  buffer = []
  handlers.clear()
  reportingFailure = false
  restoreConsole()
  delete (globalThis as { __WEAR_DEVTOOLS__?: unknown }).__WEAR_DEVTOOLS__
}
