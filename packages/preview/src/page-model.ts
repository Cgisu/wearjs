// Pure parts of the preview page: no DOM access, so they run in Node and in tests.
import { DEVICE_SIZES, defaultSize } from './devices'
import type { DeviceSizeName, Skin } from './devices'
import type { PreviewHandle } from './dom'
import { initialSizes } from './compare'
import type { PageStorage, SkinSizes } from './compare'
import { BACK_HANDLER } from './render'
import type { NetworkPolicy } from './network'
import { parseRecordingsState } from './page-recording'
import { parseRunState } from './page-run'
import type { RunState } from './page-run'
import type { RecordingsState } from './page-recording'
import type { DisplayEvent } from '@wearjs/ui'

/** The page parts the lifecycle source reads; `document` satisfies it. */
export interface VisibilitySource {
  readonly visibilityState: string
  addEventListener(type: 'visibilitychange', listener: () => void): void
  removeEventListener(type: 'visibilitychange', listener: () => void): void
}

/** The phase of the app in the page: a visible page is `active`, a hidden one `inactive`. */
export type PagePhase = 'active' | 'inactive'

/** The page's counterpart of a watch's phases, for the app's `onLifecycle`. */
export interface PageLifecycle {
  /**
   * Tell `listener` the phase now, as a shell tells a script it launched,
   * then each change. The app takes the first phase as where it starts from,
   * so hiding the page later runs its `onPause`. Returns the unsubscribe.
   */
  subscribe(listener: (phase: PagePhase) => void): () => void
  /** Whether the page is visible: the app is in front. */
  readonly visible: boolean
  /** Whether the Dim toggle has dimmed the screen. */
  readonly dimmed: boolean
  /**
   * Listen for the display events of the Dim toggle, as a shell sends them on
   * wrist down with the always-on display. Returns the unsubscribe.
   */
  onDisplay(listener: (display: DisplayEvent) => void): () => void
  /**
   * Dim the screen or turn it on again, as a watch does: each display
   * listener hears the display event first, then each phase listener the
   * phase, `inactive` while dimmed and the page's own phase after. A hidden
   * page stays `inactive`; a dimmed page that becomes visible stays
   * `inactive` until the screen is on again.
   */
  setDimmed(dimmed: boolean): void
  /**
   * Tell every listener `inactive`, as when the app leaves the front, before
   * the page reloads for a new build: the app runs `onPause` and, with
   * `restore`, saves its snapshot. Later visibility changes are not told.
   */
  leave(): void
}

/**
 * The phases of a page: a visible page is `active`, a hidden one `inactive`.
 * The app's `onPause` and `onResume` hooks can be tried by switching tabs.
 */
export const createPageLifecycle = (source: VisibilitySource): PageLifecycle => {
  const listeners = new Set<(phase: PagePhase) => void>()
  const displayListeners = new Set<(display: DisplayEvent) => void>()
  let dimmed = false
  const current = (): PagePhase =>
    source.visibilityState === 'hidden' || dimmed ? 'inactive' : 'active'
  let left = false
  return {
    get visible() {
      return source.visibilityState !== 'hidden'
    },
    get dimmed() {
      return dimmed
    },
    onDisplay(listener) {
      displayListeners.add(listener)
      return () => {
        displayListeners.delete(listener)
      }
    },
    setDimmed(next) {
      if (next === dimmed || left) {
        return
      }
      const before = current()
      dimmed = next
      const display: DisplayEvent = next
        ? { state: 'dimmed', updates: 'minute', burnIn: false, lowBit: false }
        : { state: 'on' }
      for (const listener of Array.from(displayListeners)) {
        listener(display)
      }
      if (current() !== before) {
        for (const listener of Array.from(listeners)) {
          listener(current())
        }
      }
    },
    subscribe(listener) {
      const onChange = (): void => {
        if (!left) {
          listener(current())
        }
      }
      listeners.add(listener)
      source.addEventListener('visibilitychange', onChange)
      listener(current())
      return () => {
        listeners.delete(listener)
        source.removeEventListener('visibilitychange', onChange)
      }
    },
    leave() {
      left = true
      for (const listener of Array.from(listeners)) {
        listener('inactive')
      }
    },
  }
}

/**
 * The `sessionStorage` key under which a reload for a new build carries the
 * snapshot the app saved to the next load of the page.
 */
export const RELOAD_SNAPSHOT_KEY = 'wear-preview-snapshot'

/** A snapshot the app saved (`UiHost.saveSnapshot`), with the time it was saved. */
export interface SavedSnapshot {
  /** The snapshot as the runtime wrote it (JSON text). */
  text: string
  maxAgeSeconds: number
  /** `Date.now()` when it was saved. */
  savedAt: number
}

/** The text a reload stores under {@link RELOAD_SNAPSHOT_KEY}. */
export const encodeReloadSnapshot = (saved: SavedSnapshot): string => JSON.stringify(saved)

/**
 * The snapshot a stored entry carries, as a shell reads one at a launch: the
 * entry and the snapshot parsed, when it was saved no longer ago than its
 * window at `now`; `undefined` otherwise. Whether the snapshot fits the app
 * (its layout version, the screens on its stack) is the runtime's check.
 */
export const readReloadSnapshot = (
  entry: string | null | undefined,
  now: number,
): { saved: SavedSnapshot; snapshot: unknown } | undefined => {
  if (typeof entry !== 'string') {
    return undefined
  }
  let saved: unknown
  try {
    saved = JSON.parse(entry)
  } catch {
    return undefined
  }
  if (
    !isRecord(saved) ||
    typeof saved.text !== 'string' ||
    typeof saved.maxAgeSeconds !== 'number' ||
    typeof saved.savedAt !== 'number' ||
    saved.savedAt > now ||
    now - saved.savedAt > saved.maxAgeSeconds * 1000
  ) {
    return undefined
  }
  let snapshot: unknown
  try {
    snapshot = JSON.parse(saved.text)
  } catch {
    return undefined
  }
  return {
    saved: { text: saved.text, maxAgeSeconds: saved.maxAgeSeconds, savedAt: saved.savedAt },
    snapshot,
  }
}

export type EntryKind = 'action' | 'navigation' | 'bridge' | 'render' | 'log' | 'error'

/** One line of the console panel. */
export interface ConsoleEntry {
  kind: EntryKind
  text: string
  /** The error's stack as the engine printed it, for an `error` entry that has one. */
  stack?: string
}

export interface PageSession {
  /** Server-sent events stream that delivers `SessionMessage`s. */
  eventsUrl: string
  /** Endpoint that receives `log` and `error` entries as a JSON array. */
  logUrl: string
  /** Endpoint that maps positions of the served bundle to the developer's source. */
  resolveUrl?: string
  /** Endpoint that opens a source file in the editor. */
  openUrl?: string
  /** Id of the build the page was loaded with; a different id in a message reloads the page. */
  buildId?: string
  /**
   * Tool routes of the dev server's device sessions. A session's own URL is
   * made with `sessionUrl`.
   */
  relay?: { eventsUrl: string; commandsUrl: string }
  /**
   * Endpoint that takes the page's recording actions (`RecordingAction`) as a
   * JSON body. Present when the dev server keeps a device bundle, which a
   * recording needs; its state arrives as `recordings` messages.
   */
  recordingUrl?: string
  /**
   * Endpoint that starts the app on the target again (`{ action: 'relaunch' }`).
   * Present with `wear dev --target`; where the app is on its way arrives as
   * `target` messages.
   */
  targetUrl?: string
}

/** A device session the dev server relays. */
export interface DeviceTarget {
  id: string
  platform: string
  appId?: string
  name?: string
  status: 'connected' | 'idle'
  /** The session of a replay of a recording, not a device. */
  replay?: boolean
}

/** What the page shows: the app running in the page, or a mirror of a device session. */
export type PageTarget = { kind: 'web' } | { kind: 'device'; session: DeviceTarget }

export interface PreviewPageOptions {
  /** The app's name, shown first in the bar. */
  title?: string
  skin?: Skin
  size?: DeviceSizeName
  session?: PageSession
  /** URL prefix of bundled images (see `PreviewOptions.assetBase`); the dev page sets it. */
  assetBase?: string
  /** Entries kept in the console panel (default 200). */
  maxEntries?: number
  /**
   * `console` (default) builds the console column. `none` leaves that column
   * empty for the caller (`panelRoot`), for example to mount an inspector.
   */
  panel?: PanelMode
  /** Start with both skins side by side, or not; without it the stored choice applies. */
  compare?: boolean
  /**
   * Where the compare choice is remembered, for example the inspector's
   * storage (`createStorage()` of `@wearjs/devtools`). Defaults to the
   * page's own entry in `localStorage`.
   */
  storage?: PageStorage
  /**
   * Apply the shells' network policy to the app's `fetch`: `network.allow`
   * of the project, normalized. `wear dev` sets it; without it the app's
   * `fetch` is the browser's.
   */
  network?: NetworkPolicy
  /**
   * The page was served to a frame through the embed URL (`wear dev --embed`):
   * the parent may offer to save files (`createHostFiles`). Otherwise no
   * message of a parent about files is taken.
   */
  embedded?: boolean
}

export type PanelMode = 'console' | 'none'

export interface NormalizedPageOptions {
  title?: string
  skin: Skin
  size: DeviceSizeName
  /** The size of each frame in compare mode. */
  sizes: SkinSizes
  session?: PageSession
  assetBase?: string
  maxEntries: number
  panel: PanelMode
  network?: NetworkPolicy
  embedded: boolean
}

/** The policy of `options.network` when it is one: a list of host names and, optionally, a positive body limit. */
export const networkPolicyOf = (value: unknown): NetworkPolicy | undefined => {
  if (!isRecord(value) || !Array.isArray(value.allow)) {
    return undefined
  }
  const allow = value.allow.filter((entry): entry is string => typeof entry === 'string')
  const max = value.maxBodyBytes
  return typeof max === 'number' && Number.isFinite(max) && max > 0
    ? { allow, maxBodyBytes: Math.floor(max) }
    : { allow }
}

/**
 * A command an editor sends the page through the dev server, for the app on
 * show: the developer-tools protocol's `navigate` and `back`.
 */
export type PageCommand =
  { type: 'navigate'; screenId: string; params?: Record<string, unknown> } | { type: 'back' }

export type SessionMessage =
  | { type: 'reload'; id?: string }
  | { type: 'build-ok'; id?: string }
  | { type: 'build-error'; text: string }
  | { type: 'sessions'; sessions: DeviceTarget[] }
  | { type: 'command'; command: PageCommand }
  | { type: 'recordings'; state: RecordingsState }
  | { type: 'target'; state: RunState }

/** The command of a `command` message; null for anything else. */
export const pageCommandOf = (value: unknown): PageCommand | null => {
  if (!isRecord(value)) {
    return null
  }
  if (value.type === 'back') {
    return { type: 'back' }
  }
  if (value.type !== 'navigate' || typeof value.screenId !== 'string' || value.screenId === '') {
    return null
  }
  if (value.params === undefined) {
    return { type: 'navigate', screenId: value.screenId }
  }
  return isRecord(value.params) && !Array.isArray(value.params)
    ? { type: 'navigate', screenId: value.screenId, params: value.params }
    : null
}

/**
 * Where a page command goes: to the app in the page through its hook, or to
 * the device session on show through the relay's commands URL.
 */
export const pageCommandRoute = (
  target: PageTarget,
  relay: PageSession['relay'],
): { kind: 'hook' } | { kind: 'relay'; url: string } =>
  target.kind === 'device' && relay
    ? { kind: 'relay', url: sessionUrl(relay.commandsUrl, target.session.id) }
    : { kind: 'hook' }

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

export const MAX_STACK_TEXT = 3000

/** A stack kept to a size a log request can carry. */
export const cutStack = (stack: string): string =>
  stack.length > MAX_STACK_TEXT ? stack.slice(0, MAX_STACK_TEXT) : stack

/** A position in a script, as a browser stack prints it. */
export interface StackLocation {
  file: string
  line: number
  column: number
}

const STACK_LOCATION = /(https?:\/\/[^\s()]+?):(\d+):(\d+)\)?\s*$/

/**
 * The script positions of a stack in a browser's format: Chromium
 * (`at fn (http://host/app.js:12:5)`, `at http://host/app.js:12:5`) and
 * WebKit or Gecko (`fn@http://host/app.js:12:5`). Lines without a position,
 * such as the message and native frames, are skipped.
 */
export const parseStackLocations = (stack: string | undefined, limit = 100): StackLocation[] => {
  const found: StackLocation[] = []
  for (const line of (stack ?? '').split(/\r?\n/)) {
    const match = STACK_LOCATION.exec(line.trim())
    if (match) {
      found.push({ file: match[1], line: Number(match[2]), column: Number(match[3]) })
      if (found.length >= limit) {
        break
      }
    }
  }
  return found
}

/** A position in the script a device runs, as its engine printed it. */
export interface DeviceStackLocation {
  file: string
  line: number
  /** Absent for an engine that prints lines only. */
  column?: number
}

/**
 * The body of a request to map positions of a device session's script.
 * `script` is the content id the session's app reported in its latest hello,
 * so the server answers only while the session still runs that script; it is
 * left out when the page has not seen one.
 */
export const deviceResolveBody = (
  session: string,
  script: string | undefined,
  positions: readonly DeviceStackLocation[],
): { session: string; script?: string; frames: DeviceStackLocation[] } => ({
  session,
  ...(script === undefined ? {} : { script }),
  frames: positions.map(position => ({
    file: position.file,
    line: position.line,
    ...(position.column === undefined ? {} : { column: position.column }),
  })),
})

/** Whether `url` is the script the dev server serves for the app, on the page's own origin. */
export const isBundleUrl = (url: string, origin: string, route = '/__wear/app.js'): boolean =>
  url === `${origin}${route}`

/** What the log request carries per entry, in batches that stay under the server's body limit. */
export const chunkEntries = <T>(entries: readonly T[], maxChars = 20000): T[][] => {
  const chunks: T[][] = []
  let size = 0
  for (const entry of entries) {
    const length = JSON.stringify(entry).length + 1
    if (chunks.length === 0 || (size + length > maxChars && chunks[chunks.length - 1].length > 0)) {
      chunks.push([])
      size = 0
    }
    chunks[chunks.length - 1].push(entry)
    size += length
  }
  return chunks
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
        ...(typeof event.stack === 'string' && event.stack !== ''
          ? { stack: cutStack(event.stack) }
          : {}),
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

/** Keep the well-formed entries of a session list; the rest are dropped. */
export const parseTargets = (value: unknown): DeviceTarget[] => {
  if (!Array.isArray(value)) {
    return []
  }
  const targets: DeviceTarget[] = []
  for (const item of value) {
    if (!isRecord(item) || typeof item.id !== 'string' || typeof item.platform !== 'string') {
      continue
    }
    const target: DeviceTarget = {
      id: item.id,
      platform: item.platform,
      status: item.status === 'idle' ? 'idle' : 'connected',
    }
    if (typeof item.appId === 'string') {
      target.appId = item.appId
    }
    if (typeof item.name === 'string') {
      target.name = item.name
    }
    if (item.replay === true) {
      target.replay = true
    }
    targets.push(target)
  }
  return targets
}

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
    case 'sessions':
      return { type: 'sessions', sessions: parseTargets(value.sessions) }
    case 'command': {
      const command = pageCommandOf(value.command)
      return command ? { type: 'command', command } : null
    }
    case 'recordings': {
      const state = parseRecordingsState(value.state)
      return state ? { type: 'recordings', state } : null
    }
    case 'target':
      return { type: 'target', state: parseRunState(value) }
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
  const network = networkPolicyOf(options.network)
  return {
    ...(typeof options.title === 'string' && options.title !== '' ? { title: options.title } : {}),
    skin,
    size,
    sizes: initialSizes(saved.sizes, size),
    session: options.session,
    assetBase: typeof options.assetBase === 'string' ? options.assetBase : undefined,
    maxEntries: typeof max === 'number' && max >= 1 ? Math.floor(max) : DEFAULT_MAX_ENTRIES,
    panel: options.panel === 'none' ? 'none' : 'console',
    ...(network ? { network } : {}),
    embedded: options.embedded === true,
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

// ---------------------------------------------------------------------------
// Targets: the app in the page, or a mirror of a device session.

export const WEB_TARGET_LABEL = 'Copy on this computer'

/** The sessions on offer and the id of the chosen one (`null` is the web preview). */
export interface TargetState {
  sessions: readonly DeviceTarget[]
  selected: string | null
  /** The user chose the app in the page while a session was listed: a session that connects does not take over. */
  keepWeb: boolean
}

export const initialTargets = (keepWeb = false): TargetState => ({
  sessions: [],
  selected: null,
  keepWeb,
})

/** `<platform> · <name, app id or id> (<status>)` */
export const targetLabel = (target: DeviceTarget): string =>
  `${target.platform} · ${target.name ?? target.appId ?? target.id} (${target.status})`

/** The selector is offered only while a device session exists. */
export const showTargetSelector = (state: TargetState): boolean => state.sessions.length > 0

const targetName = (target: DeviceTarget): string => target.name ?? target.appId ?? target.id

/**
 * What the page's bar offers: a session by its name, with its platform and
 * then its id where names are the same, and the app in the page last. The
 * value of the app in the page is the empty string.
 */
export const targetOptions = (
  state: TargetState,
): { value: string; label: string; title: string }[] => {
  const label = (session: DeviceTarget): string => {
    const name = targetName(session)
    const same = state.sessions.filter(item => targetName(item) === name)
    if (same.length === 1) {
      return name
    }
    const platforms = same.filter(item => item.platform === session.platform)
    return `${name} · ${platforms.length === 1 ? session.platform : session.id}`
  }
  return [
    ...state.sessions.map(session => ({
      value: session.id,
      label: label(session),
      title: targetLabel(session),
    })),
    { value: '', label: WEB_TARGET_LABEL, title: 'The app running in this page' },
  ]
}

export const currentTarget = (state: TargetState): PageTarget => {
  const session = state.sessions.find(item => item.id === state.selected)
  return session ? { kind: 'device', session } : { kind: 'web' }
}

/** Choose a target by selector value; a value that matches no session keeps the choice. */
export const selectTarget = (state: TargetState, value: string): TargetState =>
  value === ''
    ? { ...state, selected: null, keepWeb: true }
    : state.sessions.some(item => item.id === value)
      ? { ...state, selected: value, keepWeb: false }
      : state

/**
 * Apply a new session list. A device that connects is chosen by itself, unless
 * the user chose the app in the page or follows another session; the session
 * of a replay is not. When the chosen session is gone the page returns to the
 * app in the page and `notice` says so.
 */
export const updateTargets = (
  state: TargetState,
  sessions: readonly DeviceTarget[],
): { state: TargetState; notice?: string } => {
  const lost = state.sessions.find(item => item.id === state.selected)
  if (state.selected !== null && !sessions.some(item => item.id === state.selected)) {
    return {
      state: { ...state, sessions, selected: null },
      notice: `${lost ? targetName(lost) : 'The device'} disconnected`,
    }
  }
  if (state.selected !== null || state.keepWeb) {
    return { state: { ...state, sessions } }
  }
  const connected = (list: readonly DeviceTarget[], id: string): boolean =>
    list.some(item => item.id === id && item.status === 'connected')
  const arrived = sessions.find(
    item => !item.replay && connected(sessions, item.id) && !connected(state.sessions, item.id),
  )
  return { state: { ...state, sessions, selected: arrived?.id ?? null } }
}

export type AdapterKind = 'page-hook' | 'relay'

/** The inspector reads the app in the page directly, a device session through the relay. */
export const adapterKind = (target: PageTarget): AdapterKind =>
  target.kind === 'device' ? 'relay' : 'page-hook'

/** The preview skin a device platform is drawn with; `undefined` keeps the current one. */
export const skinForPlatform = (platform: string): Skin | undefined =>
  isSkin(platform) ? platform : undefined

/** Skin and size of the mirror of a session, given the page's current choice. */
export const mirrorOptions = (
  platform: string,
  current: { skin: Skin; size: DeviceSizeName },
): { skin: Skin; size: DeviceSizeName } => {
  const skin = skinForPlatform(platform) ?? current.skin
  return skin === current.skin ? { skin, size: current.size } : { skin, size: defaultSize(skin) }
}

export type MirrorCommand =
  | { type: 'dispatchAction'; handlerId: string; value?: unknown; renderId?: number }
  | { type: 'back' }

/** The command a tap in the mirror sends to the device. */
export const mirrorCommand = (action: {
  handlerId: string
  value?: unknown
  renderId?: number
}): MirrorCommand => {
  if (action.handlerId === BACK_HANDLER) {
    return { type: 'back' }
  }
  const command: MirrorCommand = { type: 'dispatchAction', handlerId: action.handlerId }
  if (action.value !== undefined) {
    command.value = action.value
  }
  if (action.renderId !== undefined) {
    command.renderId = action.renderId
  }
  return command
}

/** The render payload of a `render` protocol event, if it carries one. */
export const renderPayloadOf = (event: unknown): Parameters<PreviewHandle['render']>[0] | null =>
  isRecord(event) && event.type === 'render' && isRecord(event.payload)
    ? (event.payload as unknown as Parameters<PreviewHandle['render']>[0])
    : null

/**
 * Wrap a `connect` function so the `render` events it delivers are drawn in
 * `mirror` and a tap in the mirror is sent through the same connection.
 * Every event is still passed on.
 */
export const withMirror =
  <C extends { send(command: MirrorCommand): void; disconnect(): void }, E>(
    mirror: Pick<PreviewHandle, 'render' | 'onAction'>,
    connect: (onEvent: (event: E) => void) => C,
  ) =>
  (onEvent: (event: E) => void): C => {
    const connection = connect(event => {
      const payload = renderPayloadOf(event)
      if (payload) {
        mirror.render(payload)
      }
      onEvent(event)
    })
    const stop = mirror.onAction(action => connection.send(mirrorCommand(action)))
    return {
      ...connection,
      disconnect() {
        stop()
        connection.disconnect()
      },
    }
  }

/** `base` with the session id added as a query parameter. */
export const sessionUrl = (base: string, id: string): string =>
  `${base}${base.includes('?') ? '&' : '?'}session=${encodeURIComponent(id)}`
