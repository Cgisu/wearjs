// Pure parts of the preview page: no DOM access, so they run in Node and in tests.
import { DEVICE_SIZES, defaultSize } from './devices'
import type { DeviceSizeName, Skin } from './devices'

export type EntryKind = 'action' | 'navigation' | 'bridge' | 'render' | 'log' | 'error'

/** One line of the console panel. */
export interface ConsoleEntry {
  kind: EntryKind
  text: string
}

export interface PageSession {
  /** Server-sent events stream that delivers `SessionMessage`s. */
  eventsUrl: string
  /** Endpoint that receives `log` and `error` entries as a JSON array. */
  logUrl: string
  /** Id of the build the page was loaded with; a different id in a message reloads the page. */
  buildId?: string
}

export interface PreviewPageOptions {
  skin?: Skin
  size?: DeviceSizeName
  session?: PageSession
  /** Entries kept in the console panel (default 200). */
  maxEntries?: number
  /**
   * `console` (default) builds the console column. `none` leaves that column
   * empty for the caller (`panelRoot`), for example to mount an inspector.
   */
  panel?: PanelMode
}

export type PanelMode = 'console' | 'none'

export interface NormalizedPageOptions {
  skin: Skin
  size: DeviceSizeName
  session?: PageSession
  maxEntries: number
  panel: PanelMode
}

export type SessionMessage =
  | { type: 'reload'; id?: string }
  | { type: 'build-ok'; id?: string }
  | { type: 'build-error'; text: string }

export const DEFAULT_MAX_ENTRIES = 200
export const MAX_ENTRY_TEXT = 400

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

export const isSkin = (value: unknown): value is Skin => value === 'watchos' || value === 'wearos'

export const isSizeName = (value: unknown): value is DeviceSizeName =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(DEVICE_SIZES, value)

/** Collapse whitespace to one line and cut text longer than `max` characters. */
export const truncate = (text: string, max: number = MAX_ENTRY_TEXT): string => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

/** Compact one-line JSON of a value; never throws. */
export const compact = (value: unknown, max: number = 120): string => {
  if (value === undefined) {
    return ''
  }
  if (typeof value === 'string') {
    return truncate(value, max)
  }
  try {
    return truncate(JSON.stringify(value) ?? String(value), max)
  } catch {
    return '[unserializable]'
  }
}

const str = (value: unknown, fallback = ''): string =>
  typeof value === 'string' ? value : fallback

/**
 * Turn a developer-tools event into a console line. Returns null for events
 * the panel does not show (`hello`, `state`, unknown types).
 */
export const eventToEntry = (event: unknown): ConsoleEntry | null => {
  if (!isRecord(event)) {
    return null
  }
  switch (event.type) {
    case 'action': {
      const value = event.value === undefined ? '' : ` ${compact(event.value, 60)}`
      const render = typeof event.renderId === 'number' ? ` #${event.renderId}` : ''
      return {
        kind: 'action',
        text: truncate(
          `action ${str(event.handlerId, '?')}${value}${render} → ${str(event.outcome, '?')}`,
        ),
      }
    }
    case 'navigation': {
      const stack = Array.isArray(event.stack) ? event.stack : []
      const path = stack
        .map(entry => (isRecord(entry) ? str(entry.screenId, '?') : '?'))
        .join(' > ')
      return { kind: 'navigation', text: truncate(`navigation ${str(event.reason, '?')}: ${path}`) }
    }
    case 'bridge': {
      const target = str(event.method) || str(event.event)
      const detail = event.error !== undefined ? ` error: ${compact(event.error, 80)}` : ''
      const time = typeof event.durationMs === 'number' ? ` ${round(event.durationMs)} ms` : ''
      return {
        kind: event.error !== undefined ? 'error' : 'bridge',
        text: truncate(
          `bridge ${str(event.phase, '?')} ${str(event.plugin, '?')}.${target}${time}${detail}`,
        ),
      }
    }
    case 'log': {
      const level = str(event.level, 'info')
      const prefix = level === 'info' ? '' : `${level}: `
      return {
        kind: level === 'error' ? 'error' : 'log',
        text: truncate(`${prefix}${str(event.message)}`),
      }
    }
    case 'error':
      return {
        kind: 'error',
        text: truncate(
          `${str(event.name, 'Error')} in ${str(event.context, '?')}: ${str(event.message)}`,
        ),
      }
    case 'render': {
      const id = typeof event.renderId === 'number' ? event.renderId : '?'
      const bytes = typeof event.bytes === 'number' ? ` ${event.bytes} B` : ''
      const time = typeof event.durationMs === 'number' ? ` ${round(event.durationMs)} ms` : ''
      return { kind: 'render', text: `render #${id}${bytes}${time}` }
    }
    default:
      return null
  }
}

const round = (value: number): string => String(Math.round(value * 10) / 10)

/** Format console arguments the way a console line shows them. */
export const formatArgs = (args: readonly unknown[]): string =>
  truncate(
    args
      .map(arg => {
        if (typeof arg === 'string') {
          return arg
        }
        if (arg instanceof Error) {
          return `${arg.name}: ${arg.message}`
        }
        return compact(arg, MAX_ENTRY_TEXT)
      })
      .join(' '),
  )

/** Parse one server-sent message. Unknown or malformed messages give null. */
export const parseSessionMessage = (data: unknown): SessionMessage | null => {
  if (typeof data !== 'string') {
    return null
  }
  let value: unknown
  try {
    value = JSON.parse(data)
  } catch {
    return null
  }
  if (!isRecord(value)) {
    return null
  }
  const id = typeof value.id === 'string' ? value.id : undefined
  switch (value.type) {
    case 'reload':
      return { type: 'reload', id }
    case 'build-ok':
      return { type: 'build-ok', id }
    case 'build-error':
      return { type: 'build-error', text: str(value.text, 'Build failed') }
    default:
      return null
  }
}

/** Merge explicit options over stored choices over defaults; invalid values are dropped. */
export const normalizePageOptions = (
  options: PreviewPageOptions = {},
  stored: unknown = undefined,
): NormalizedPageOptions => {
  const saved = isRecord(stored) ? stored : {}
  const skin = isSkin(options.skin) ? options.skin : isSkin(saved.skin) ? saved.skin : 'watchos'
  const size = isSizeName(options.size)
    ? options.size
    : isSizeName(saved.size)
      ? saved.size
      : defaultSize(skin)
  const max = options.maxEntries
  return {
    skin,
    size,
    session: options.session,
    maxEntries: typeof max === 'number' && max >= 1 ? Math.floor(max) : DEFAULT_MAX_ENTRIES,
    panel: options.panel === 'none' ? 'none' : 'console',
  }
}

/** The Inspect toggle is offered only while someone listens for picks. */
export const canInspect = (listenerCount: number): boolean => listenerCount > 0

/** Pick-mode state of the Inspect toggle: armed for one pick, then off. */
export interface PickState {
  armed: boolean
}

export const togglePick = (state: PickState): PickState => ({ armed: !state.armed })
export const completePick = (): PickState => ({ armed: false })

/** A queue that drops its oldest items beyond `limit`. */
export class BoundedQueue<T> {
  private items: T[] = []
  /** Items dropped since the last `drain`. */
  dropped = 0

  constructor(private readonly limit: number) {}

  push(item: T): void {
    this.items.push(item)
    while (this.items.length > this.limit) {
      this.items.shift()
      this.dropped++
    }
  }

  get size(): number {
    return this.items.length
  }

  drain(): T[] {
    const out = this.items
    this.items = []
    this.dropped = 0
    return out
  }
}
