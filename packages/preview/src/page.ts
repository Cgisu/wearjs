import { DEVICE_SIZES } from './devices'
import type { DeviceSizeName, Skin } from './devices'
import {
  comparePanes,
  pairPreviews,
  paneCaption,
  readCompare,
  skinOfSize,
  withSize,
  writeCompare,
} from './compare'
import type { PageStorage, PairedPreview, SkinSizes } from './compare'
import { mountPreview } from './dom'
import type { PreviewHandle } from './dom'
import { createPreviewHost } from './host'
import { createPolicyFetch } from './network'
import { createHostFiles } from './page-files'
import { hostThemeFromMessage, pageThemeAttributes, resolvePageScheme } from './page-theme'
import type { PageColorScheme } from './page-theme'
import { recordingControls } from './page-recording'
import type { RecordingAction, RecordingsState } from './page-recording'
import {
  BoundedQueue,
  canInspect,
  chunkEntries,
  completePick,
  currentTarget,
  deviceResolveBody,
  eventToEntry,
  formatArgs,
  initialTargets,
  isBundleUrl,
  isSizeName,
  isSkin,
  mirrorOptions,
  normalizePageOptions,
  cutStack,
  pageCommandRoute,
  parseSessionMessage,
  parseStackLocations,
  selectTarget,
  showTargetSelector,
  targetOptions,
  togglePick,
  truncate,
  updateTargets,
  createPageLifecycle,
  encodeReloadSnapshot,
  readReloadSnapshot,
  RELOAD_SNAPSHOT_KEY,
} from './page-model'
import type {
  ConsoleEntry,
  DeviceStackLocation,
  DeviceTarget,
  PageCommand,
  PageTarget,
  PreviewPageOptions,
  SavedSnapshot,
  StackLocation,
} from './page-model'

/** Where a position of the served bundle comes from in the developer's source. */
export interface SourceLocation {
  /** Project-relative path, or package name and path for a library. */
  file: string
  line: number
  /** Absent when the engine of a device printed a line only. */
  column?: number
  name?: string
  inProject: boolean
}

export type StatusKind = 'info' | 'ok' | 'warn' | 'error'

export interface PreviewPage {
  /** The app running in this page. */
  readonly preview: PreviewHandle
  /**
   * The stage's second preview, shown instead of `preview` while a device
   * session is the target. Nothing is drawn in it until the caller renders
   * the session's payloads; its actions are the caller's to forward.
   */
  readonly mirror: PreviewHandle
  /** What the page shows now. */
  readonly target: PageTarget
  /**
   * Replace the list of device sessions (the page does this itself when the
   * dev server sends one). The target selector is shown while the list is
   * not empty; when the chosen session is no longer listed the page returns to
   * the web preview and says so in the status label.
   */
  setTargets(sessions: readonly DeviceTarget[]): void
  /** Called when the target changes, by the selector or by a lost session. */
  onTargetChange(listener: (target: PageTarget) => void): () => void
  /** Outline the element for a payload path in the active preview (both frames when comparing); `null` clears it. */
  highlight(path: string | null): void
  /** Whether both skins are shown side by side. */
  readonly compare: boolean
  /** Show both skins side by side (the toolbar's Compare toggle); the choice is remembered. */
  setCompare(on: boolean): void
  /**
   * The page's colour scheme: the system's, or the one the embedding frame
   * posted (see `hostThemeFromMessage`).
   */
  readonly colorScheme: PageColorScheme
  /** Called when the colour scheme changes. Returns an unsubscribe. */
  onColorSchemeChange(listener: (scheme: PageColorScheme) => void): () => void
  /**
   * With `panel: 'none'`, the empty element that fills the console column;
   * absent otherwise.
   */
  readonly panelRoot?: HTMLElement
  /**
   * Listen for a node picked with the toolbar's Inspect toggle; the callback
   * gets the node's payload path. The toggle is shown while a listener exists.
   */
  onPick(listener: (path: string) => void): () => void
  setStatus(text: string, kind?: StatusKind): void
  showBuildError(text: string): void
  clearBuildError(): void
  /** Add a line to the console panel. */
  log(entry: ConsoleEntry): void
  /**
   * Ask the dev server where positions of the served bundle come from in the
   * developer's source. One item per position, `null` for one the server does
   * not map (another script, an older build, a failed request). Answers are
   * kept, and requests of the same moment travel together.
   */
  resolveFrames(positions: readonly StackLocation[]): Promise<(SourceLocation | null)[]>
  /**
   * Ask the dev server where positions in the script of a device session come
   * from in the developer's source. `script` is the content id the session's
   * app reported in its latest hello, when the caller has seen one: the answer
   * is then given only while the session still runs that script. One item per
   * position, `null` for one the server does not map. Nothing is kept: the
   * same position means something else after the app reloads.
   */
  resolveDeviceFrames(
    session: string,
    positions: readonly DeviceStackLocation[],
    script?: string,
  ): Promise<(SourceLocation | null)[]>
  /**
   * Ask the dev server to open a project file in the editor. Resolves with a
   * `message` when the server says it cannot (no editor is set up).
   */
  openInEditor(file: string, line: number, column?: number): Promise<{ message?: string } | void>
  /**
   * The browser's own `fetch`, for the page's tools (the inspector's relay
   * routes): the global `fetch` is the app's, with the network policy, and
   * the runtime lists its calls as the app's requests.
   */
  readonly fetch?: typeof fetch
  /**
   * Hand a session file to the host that frames the page, once it has said it
   * can save (`wear-host-files`, embed mode only); resolves with the line the
   * inspector shows. Undefined when no host has offered: the caller then
   * saves another way, for example through the browser's download.
   */
  saveToHost(file: { name: string; text: string }): Promise<{ message: string }> | undefined
  destroy(): void
}

const STORAGE_KEY = 'wear-preview-page'
const FLUSH_INTERVAL_MS = 250
const QUEUE_LIMIT = 100

interface Hook {
  subscribe(listener: (event: unknown) => void): () => void
  buffered(): unknown[]
  send?(command: unknown): void
}

const asLocation = (value: unknown): SourceLocation | null => {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const item = value as Record<string, unknown>
  if (
    typeof item.file !== 'string' ||
    typeof item.line !== 'number' ||
    (item.column !== undefined && typeof item.column !== 'number') ||
    typeof item.inProject !== 'boolean'
  ) {
    return null
  }
  return {
    file: item.file,
    line: item.line,
    ...(typeof item.column === 'number' ? { column: item.column } : {}),
    inProject: item.inProject,
    ...(typeof item.name === 'string' ? { name: item.name } : {}),
  }
}

/** The page's own `localStorage` entry for choices that have no other storage. */
const ownStorage = (): PageStorage => ({
  get(key) {
    const stored = readStored()
    const value =
      typeof stored === 'object' && stored !== null
        ? (stored as Record<string, unknown>)[key]
        : undefined
    return typeof value === 'string' ? value : null
  },
  set(key, value) {
    const stored = readStored()
    const next = typeof stored === 'object' && stored !== null ? { ...stored } : {}
    try {
      globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify({ ...next, [key]: value }))
    } catch {
      // Storage can be blocked; the choice then lasts for this page load only.
    }
  },
})

const readStored = (): unknown => {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY)
    return raw ? JSON.parse(raw) : undefined
  } catch {
    return undefined
  }
}

const writeStored = (value: { skin: Skin; size: DeviceSizeName; sizes: SkinSizes }): void => {
  try {
    const stored = readStored()
    const kept = typeof stored === 'object' && stored !== null ? stored : {}
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify({ ...kept, ...value }))
  } catch {
    // Storage can be blocked; the choice then lasts for this page load only.
  }
}

/**
 * Build the development preview page inside `root`: a toolbar, the preview
 * stage and a console panel (or, with `panel: 'none'`, an empty `panelRoot`). It also injects `globalThis.__WEAR_HOST__`, so an
 * app bundle loaded afterwards renders into the page without code changes.
 * With `network`, the global `fetch` becomes the app's: it applies the shells'
 * network policy (`createPolicyFetch`), and the page keeps the browser's own
 * for itself and its tools (`PreviewPage.fetch`).
 */
export const createPreviewPage = (root: HTMLElement, options?: PreviewPageOptions): PreviewPage => {
  const doc = root.ownerDocument
  const win = doc.defaultView as Window & typeof globalThis
  const config = normalizePageOptions(options, readStored())
  // The browser's own fetch, for the page and the tools: the global one is the
  // app's, which a development build traces as the app's requests.
  const pageFetch: typeof win.fetch | undefined =
    typeof win.fetch === 'function' ? win.fetch.bind(win) : undefined
  const appFetch =
    pageFetch && config.network ? createPolicyFetch(pageFetch, config.network) : undefined
  if (appFetch) {
    win.fetch = appFetch
  }
  const storage = options?.storage ?? ownStorage()
  let skin = config.skin
  let size = config.size
  let sizes = config.sizes
  let comparing = readCompare(storage, options?.compare)

  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className?: string,
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag)
    if (className) {
      node.className = className
    }
    if (text !== undefined) {
      node.textContent = text
    }
    return node
  }

  const shell = el('div', 'wear-page')
  const toolbar = el('div', 'wear-toolbar')
  const skinSelect = el('select')
  skinSelect.setAttribute('aria-label', 'Skin')
  for (const [value, label] of [
    ['watchos', 'watchOS'],
    ['wearos', 'Wear OS'],
  ]) {
    const option = el('option', undefined, label)
    option.value = value
    skinSelect.appendChild(option)
  }
  const sizeSelect = el('select')
  sizeSelect.setAttribute('aria-label', 'Device size')
  for (const name of Object.keys(DEVICE_SIZES)) {
    const option = el('option', undefined, name)
    option.value = name
    sizeSelect.appendChild(option)
  }
  const compareButton = el('button', undefined, 'Compare')
  compareButton.type = 'button'
  compareButton.title = 'Show the watchOS and Wear OS skins side by side'
  const reloadButton = el('button', undefined, 'Reload')
  reloadButton.type = 'button'
  const inspectButton = el('button', undefined, 'Inspect')
  inspectButton.type = 'button'
  inspectButton.hidden = true
  inspectButton.setAttribute('aria-pressed', 'false')
  const dimButton = el('button', undefined, 'Dim')
  dimButton.type = 'button'
  dimButton.title = 'Dim the screen as the always-on display does when the wrist is lowered'
  dimButton.setAttribute('aria-pressed', 'false')
  // Recording: shown while the dev server keeps a device bundle (the state
  // arrives as a `recordings` message), and only the controls the state allows.
  const recordButton = el('button', undefined, 'Record')
  recordButton.type = 'button'
  recordButton.title = 'Record each script start of the device sessions to .wear/recordings/'
  recordButton.hidden = true
  const stopButton = el('button', undefined, 'Stop')
  stopButton.type = 'button'
  stopButton.title = 'Stop recording; the devices load the script without the recorder'
  stopButton.hidden = true
  const recordingSelect = el('select', 'wear-recordings')
  recordingSelect.setAttribute('aria-label', 'Recording')
  recordingSelect.hidden = true
  const replayButton = el('button', undefined, 'Replay')
  replayButton.type = 'button'
  replayButton.title = 'Run the recording again as a session of this page'
  replayButton.hidden = true
  const debugButton = el('button', undefined, 'Replay with debugger')
  debugButton.type = 'button'
  debugButton.title =
    'Run the recording again under Node, waiting for a debugger before the entry that failed'
  debugButton.hidden = true
  const recordingNote = el('span', 'wear-recording-note')
  recordingNote.setAttribute('role', 'status')
  const status = el('span', 'wear-status')
  const targetSelect = el('select', 'wear-target')
  targetSelect.setAttribute('aria-label', 'Target')
  targetSelect.hidden = true
  toolbar.append(
    targetSelect,
    skinSelect,
    sizeSelect,
    compareButton,
    reloadButton,
    inspectButton,
    dimButton,
    recordButton,
    stopButton,
    recordingSelect,
    replayButton,
    debugButton,
    recordingNote,
    status,
  )

  const main = el('div', 'wear-main')
  const stage = el('div', 'wear-stage')
  const watch = el('div', 'wear-watch')
  const mirrorWatch = el('div', 'wear-watch')
  mirrorWatch.hidden = true
  // The second frame of each target, shown in compare mode with the other skin.
  const watchTwin = el('div', 'wear-watch wear-watch-twin')
  watchTwin.hidden = true
  const mirrorTwin = el('div', 'wear-watch wear-watch-twin')
  mirrorTwin.hidden = true
  const overlay = el('pre', 'wear-build-error')
  overlay.hidden = true
  const banner = el('div', 'wear-runtime-error')
  banner.setAttribute('role', 'alert')
  banner.hidden = true
  const bannerText = el('pre', 'wear-runtime-error-text')
  const bannerFrame = el('button', 'wear-runtime-error-frame')
  bannerFrame.type = 'button'
  bannerFrame.hidden = true
  const bannerNote = el('span', 'wear-runtime-error-note')
  const bannerClose = el('button', 'wear-runtime-error-close', 'Dismiss')
  bannerClose.type = 'button'
  banner.append(bannerText, bannerFrame, bannerNote, bannerClose)
  stage.append(watch, mirrorWatch, watchTwin, mirrorTwin, overlay, banner)

  const hasConsole = config.panel === 'console'
  const panelRoot = hasConsole ? undefined : el('div', 'wear-panel-root')
  const panel = el('div', 'wear-console')
  const panelHead = el('div', 'wear-console-head')
  const title = el('span', 'wear-console-title', 'Console')
  const errorCount = el('span', 'wear-console-errors', '0 errors')
  const clearButton = el('button', undefined, 'Clear')
  clearButton.type = 'button'
  panelHead.append(title, errorCount, clearButton)
  const list = el('ol', 'wear-console-list')
  panel.append(panelHead, list)
  main.append(stage, panelRoot ?? panel)
  if (panelRoot) {
    shell.classList.add('wear-has-panel-root')
  }
  shell.append(toolbar, main)
  root.appendChild(shell)

  skinSelect.value = skin
  sizeSelect.value = size

  const frame = (container: HTMLElement): { handle: PreviewHandle; caption: HTMLElement } => {
    const handle = mountPreview(container, { skin, size, assetBase: config.assetBase })
    const caption = el('p', 'wear-watch-caption')
    caption.hidden = true
    container.appendChild(caption)
    return { handle, caption }
  }
  const frames = {
    web: [frame(watch), frame(watchTwin)],
    device: [frame(mirrorWatch), frame(mirrorTwin)],
  } as const
  const preview: PairedPreview = pairPreviews(frames.web[0].handle, frames.web[1].handle)
  const mirror: PairedPreview = pairPreviews(frames.device[0].handle, frames.device[1].handle)

  // The app's place across a reload for a new build: the snapshot the runtime
  // saves when the app leaves the front (`restore`) is carried to the next
  // load in `sessionStorage` and offered to the new script before it runs, as
  // a shell offers one at a launch. It is used once.
  const snapshotStore = ((): Storage | undefined => {
    try {
      return win.sessionStorage ?? undefined
    } catch {
      return undefined
    }
  })()
  const takeStored = (): string | null => {
    try {
      const entry = snapshotStore?.getItem(RELOAD_SNAPSHOT_KEY) ?? null
      snapshotStore?.removeItem(RELOAD_SNAPSHOT_KEY)
      return entry
    } catch {
      return null
    }
  }
  const offered = readReloadSnapshot(takeStored(), Date.now())
  if (offered) {
    ;(globalThis as { __WEAR_RESTORE__?: unknown }).__WEAR_RESTORE__ = offered.snapshot
  }
  // The snapshot a reload carries: the one the app saved last, or the one it
  // was offered while it has not been in front since. As on a watch, being in
  // front again drops it.
  let saved: SavedSnapshot | undefined = offered?.saved
  const lifecycle = createPageLifecycle(doc)
  lifecycle.subscribe(phase => {
    if (phase === 'active') {
      saved = undefined
    }
  })
  const host = {
    ...createPreviewHost(preview),
    onLifecycle: lifecycle.subscribe,
    onDisplay: lifecycle.onDisplay,
    saveSnapshot: (text: string, maxAgeSeconds: number) => {
      saved = { text, maxAgeSeconds, savedAt: Date.now() }
    },
  }
  ;(globalThis as { __WEAR_HOST__?: unknown }).__WEAR_HOST__ = host
  // Dim: the app hears the display event, then `inactive`, and the page's
  // frames draw the dimmed screen with the nodes' hints; again: on, then the
  // page's own phase.
  dimButton.addEventListener('click', () => {
    lifecycle.setDimmed(!lifecycle.dimmed)
    dimButton.setAttribute('aria-pressed', String(lifecycle.dimmed))
    dimButton.classList.toggle('wear-active', lifecycle.dimmed)
    for (const pane of frames.web) pane.handle.setOptions({ dimmed: lifecycle.dimmed })
  })
  // A reload for a new build: an app in front leaves it first, so it runs
  // `onPause` and saves its snapshot; a hidden page's app did that when it was
  // hidden. The toolbar's Reload starts the app again without one. A new
  // build is announced twice (`build-ok`, then `reload`); the first one reloads.
  let reloading = false
  const reloadForBuild = (): void => {
    if (reloading) {
      return
    }
    reloading = true
    if (lifecycle.visible) {
      saved = undefined
      lifecycle.leave()
    }
    try {
      if (saved) {
        snapshotStore?.setItem(RELOAD_SNAPSHOT_KEY, encodeReloadSnapshot(saved))
      } else {
        snapshotStore?.removeItem(RELOAD_SNAPSHOT_KEY)
      }
    } catch {
      // Storage can be blocked; the app then starts at its first screen.
    }
    win.location.reload()
  }

  // Activity panel and the bounded log queue the terminal reads.
  let errors = 0
  const forward = new BoundedQueue<ConsoleEntry>(QUEUE_LIMIT)
  let flushTimer: ReturnType<typeof setTimeout> | undefined
  let lastFlush = 0
  let destroyed = false

  const flush = (): void => {
    flushTimer = undefined
    const session = config.session
    const batch = forward.drain()
    if (!session || batch.length === 0 || !pageFetch) {
      return
    }
    lastFlush = Date.now()
    // The build id tells the server which bundle a stack belongs to.
    const body = batch.map(entry =>
      entry.stack !== undefined && session.buildId !== undefined
        ? { ...entry, build: session.buildId }
        : entry,
    )
    for (const part of chunkEntries(body)) {
      pageFetch(session.logUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(part),
        keepalive: true,
      }).catch(() => undefined)
    }
  }

  const scheduleFlush = (): void => {
    if (flushTimer !== undefined || destroyed) {
      return
    }
    flushTimer = setTimeout(flush, Math.max(0, FLUSH_INTERVAL_MS - (Date.now() - lastFlush)))
  }

  const log = (entry: ConsoleEntry): void => {
    if (hasConsole) {
      const item = el('li', `wear-entry wear-entry-${entry.kind}`, entry.text)
      list.appendChild(item)
      while (list.childElementCount > config.maxEntries) {
        list.firstElementChild?.remove()
      }
      list.scrollTop = list.scrollHeight
      if (entry.kind === 'error') {
        errors++
        errorCount.textContent = `${errors} error${errors === 1 ? '' : 's'}`
        errorCount.classList.add('wear-has-errors')
      }
    }
    if (config.session && (entry.kind === 'log' || entry.kind === 'error')) {
      forward.push(entry)
      scheduleFlush()
    }
  }

  clearButton.addEventListener('click', () => {
    list.textContent = ''
    errors = 0
    errorCount.textContent = '0 errors'
    errorCount.classList.remove('wear-has-errors')
  })

  // Positions of the served bundle are mapped by the dev server and kept.
  const resolved = new Map<string, Promise<SourceLocation | null>>()
  let queued: { position: StackLocation; settle: (value: SourceLocation | null) => void }[] = []
  let resolveTimer: ReturnType<typeof setTimeout> | undefined
  const MAX_FRAMES = 100
  const flushResolve = (): void => {
    resolveTimer = undefined
    const session = config.session
    const wanted = queued
    queued = []
    for (let from = 0; from < wanted.length; from += MAX_FRAMES) {
      const group = wanted.slice(from, from + MAX_FRAMES)
      const none = (): void => group.forEach(item => item.settle(null))
      if (!session?.resolveUrl || session.buildId === undefined || !pageFetch) {
        none()
        continue
      }
      pageFetch(session.resolveUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          build: session.buildId,
          frames: group.map(({ position }) => ({
            url: position.file,
            line: position.line,
            column: position.column,
          })),
        }),
      })
        .then(response => (response.ok ? response.json() : null))
        .then((answer: { frames?: unknown } | null) => {
          const frames = Array.isArray(answer?.frames) ? (answer?.frames as unknown[]) : []
          group.forEach((item, index) => item.settle(asLocation(frames[index])))
        })
        .catch(none)
    }
  }
  const resolveFrames = (positions: readonly StackLocation[]): Promise<(SourceLocation | null)[]> =>
    Promise.all(
      positions.map(position => {
        const session = config.session
        if (
          !session?.resolveUrl ||
          session.buildId === undefined ||
          !pageFetch ||
          !isBundleUrl(position.file, win.location.origin)
        ) {
          return Promise.resolve(null)
        }
        const key = `${position.file}:${position.line}:${position.column}`
        const known = resolved.get(key)
        if (known) {
          return known
        }
        if (resolved.size > 2000) {
          resolved.clear()
        }
        const answer = new Promise<SourceLocation | null>(settle => {
          queued.push({ position, settle })
        })
        resolved.set(key, answer)
        void answer.then(value => {
          if (value === null) {
            // A failed or unmapped position may be asked again later.
            resolved.delete(key)
          }
        })
        if (resolveTimer === undefined) {
          resolveTimer = setTimeout(flushResolve, 10)
        }
        return answer
      }),
    )

  const resolveDeviceFrames = async (
    session: string,
    positions: readonly DeviceStackLocation[],
    script?: string,
  ): Promise<(SourceLocation | null)[]> => {
    const url = config.session?.resolveUrl
    const none = positions.map(() => null)
    if (!url || !pageFetch) {
      return none
    }
    const answers: (SourceLocation | null)[] = []
    for (let from = 0; from < positions.length; from += MAX_FRAMES) {
      const group = positions.slice(from, from + MAX_FRAMES)
      try {
        const response = await pageFetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(deviceResolveBody(session, script, group)),
        })
        const answer: { frames?: unknown } | null = response.ok ? await response.json() : null
        const frames = Array.isArray(answer?.frames) ? (answer?.frames as unknown[]) : []
        group.forEach((_, index) => answers.push(asLocation(frames[index])))
      } catch {
        group.forEach(() => answers.push(null))
      }
    }
    return answers
  }

  const openInEditor = async (
    file: string,
    line: number,
    column?: number,
  ): Promise<{ message?: string } | void> => {
    const session = config.session
    if (!session?.openUrl || !pageFetch) {
      return { message: 'This page is not connected to a dev server that can open files.' }
    }
    try {
      const response = await pageFetch(session.openUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ file, line, ...(column === undefined ? {} : { column }) }),
      })
      if (response.status === 501) {
        return { message: (await response.text()).trim() }
      }
    } catch {
      // The dev server is gone; the status label already says so.
    }
  }

  // An uncaught error: a banner over the preview with the message and the
  // first frame of the developer's own source. The page reloading after the
  // next build clears it.
  let bannerFor = 0
  const hideBanner = (): void => {
    bannerFor++
    banner.hidden = true
  }
  const showRuntimeError = (message: string, stack: string | undefined): void => {
    const mine = ++bannerFor
    bannerText.textContent = message
    bannerFrame.hidden = true
    bannerNote.textContent = ''
    banner.hidden = false
    const positions = parseStackLocations(stack)
    if (positions.length === 0) {
      return
    }
    void resolveFrames(positions).then(found => {
      const frame = found.find(item => item?.inProject)
      if (mine !== bannerFor || !frame) {
        return
      }
      bannerFrame.textContent = `${frame.file}:${frame.line}${frame.column === undefined ? '' : `:${frame.column}`}`
      bannerFrame.title = 'Open in the editor'
      bannerFrame.onclick = () => {
        void openInEditor(frame.file, frame.line, frame.column).then(result => {
          if (result && result.message && mine === bannerFor) {
            bannerNote.textContent = result.message
          }
        })
      }
      bannerFrame.hidden = false
    })
  }
  bannerClose.addEventListener('click', hideBanner)

  const onError = (event: ErrorEvent): void => {
    const error = event.error as { stack?: unknown } | null | undefined
    const stack = typeof error?.stack === 'string' ? cutStack(error.stack) : undefined
    // With a stack the position is in it; without one, the event's own is all there is.
    const where = !stack && event.filename ? ` (${event.filename}:${event.lineno})` : ''
    log({
      kind: 'error',
      text: truncate(`${event.message}${where}`),
      ...(stack === undefined ? {} : { stack }),
    })
    showRuntimeError(truncate(event.message || 'Uncaught error'), stack)
  }
  const onRejection = (event: PromiseRejectionEvent): void => {
    const reason = event.reason
    const text =
      reason instanceof Error ? `${reason.name}: ${reason.message}` : formatArgs([reason])
    const stack = reason instanceof Error && reason.stack ? cutStack(reason.stack) : undefined
    log({
      kind: 'error',
      text: `Unhandled rejection: ${text}`,
      ...(stack === undefined ? {} : { stack }),
    })
    showRuntimeError(truncate(`Unhandled rejection: ${text}`), stack)
  }
  win.addEventListener('error', onError)
  win.addEventListener('unhandledrejection', onRejection)

  // Console output arrives as `log` events from the runtime hook. The hook
  // exists once the app script has run; attach as soon as it does and replay
  // what it buffered.
  let unsubscribeHook: (() => void) | undefined
  const onHookEvent = (event: unknown): void => {
    const entry = eventToEntry(event)
    if (entry) {
      log(entry)
    }
  }
  const attachHook = (): void => {
    const hook = (globalThis as { __WEAR_DEVTOOLS__?: Hook }).__WEAR_DEVTOOLS__
    if (unsubscribeHook || !hook || typeof hook.subscribe !== 'function') {
      return
    }
    for (const event of hook.buffered()) {
      onHookEvent(event)
    }
    unsubscribeHook = hook.subscribe(onHookEvent)
  }
  attachHook()
  win.addEventListener('load', attachHook)

  // A command an editor sent through the dev server, for the app on show:
  // the app in this page through its hook, or the device session on show
  // through the relay. The hook exists once the app script has run; until
  // then the latest command waits for it.
  let waitingCommand: PageCommand | undefined
  const sendWaitingCommand = (): void => {
    const hook = (globalThis as { __WEAR_DEVTOOLS__?: Hook }).__WEAR_DEVTOOLS__
    if (waitingCommand && hook && typeof hook.send === 'function') {
      const command = waitingCommand
      waitingCommand = undefined
      hook.send(command)
    }
  }
  const sendPageCommand = (command: PageCommand): void => {
    const route = pageCommandRoute(currentTarget(targets), config.session?.relay)
    if (route.kind === 'hook') {
      waitingCommand = command
      sendWaitingCommand()
      return
    }
    if (pageFetch) {
      pageFetch(route.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(command),
      }).catch(() => undefined)
    }
  }
  win.addEventListener('load', sendWaitingCommand)

  // Inspect: arm the preview's picker for one pick and report the path.
  const pickListeners = new Set<(path: string) => void>()
  let pick = completePick()
  const syncInspect = (): void => {
    inspectButton.hidden = !canInspect(pickListeners.size)
    inspectButton.setAttribute('aria-pressed', String(pick.armed))
    inspectButton.classList.toggle('wear-active', pick.armed)
  }
  let targets = initialTargets()
  const active = (): PreviewHandle => (currentTarget(targets).kind === 'device' ? mirror : preview)
  const disarm = (): void => {
    pick = completePick()
    preview.setPicker(null)
    mirror.setPicker(null)
    syncInspect()
  }
  inspectButton.addEventListener('click', () => {
    pick = togglePick(pick)
    if (pick.armed) {
      active().setPicker(path => {
        disarm()
        for (const listener of Array.from(pickListeners)) {
          listener(path)
        }
      }, disarm)
    } else {
      disarm()
    }
    syncInspect()
  })
  const onPick = (listener: (path: string) => void): (() => void) => {
    pickListeners.add(listener)
    syncInspect()
    return () => {
      pickListeners.delete(listener)
      if (pickListeners.size === 0 && pick.armed) {
        disarm()
      }
      syncInspect()
    }
  }

  // Toolbar. While a device is the target the skin and size selectors drive
  // the mirror and are not stored; the web preview keeps its own choice.
  const persist = (): void => writeStored({ skin, size, sizes })
  let mirrorChoice = { skin, size }
  const isDevice = (): boolean => currentTarget(targets).kind === 'device'

  // Compare mode: each target's frames show the chosen skin and the other
  // one, each at the size last chosen for its skin. Leaving it restores the
  // single frame's own skin and size.
  const layout = (): void => {
    const device = isDevice()
    for (const kind of ['web', 'device'] as const) {
      const pair = kind === 'device' ? mirror : preview
      const choice = kind === 'device' ? mirrorChoice : { skin, size }
      const on = comparing && (kind === 'device') === device
      const panes = comparePanes(choice.skin, sizes)
      const [first, second] = frames[kind]
      first.handle.setOptions(on ? panes[0] : choice)
      second.handle.setOptions(panes[1])
      pair.setCompare(on)
      first.caption.textContent = paneCaption(panes[0])
      second.caption.textContent = paneCaption(panes[1])
      first.caption.hidden = !on
      second.caption.hidden = !on
    }
    watchTwin.hidden = !comparing || device
    mirrorTwin.hidden = !comparing || !device
    skinSelect.hidden = comparing
    compareButton.setAttribute('aria-pressed', String(comparing))
    compareButton.classList.toggle('wear-active', comparing)
    stage.classList.toggle('wear-comparing', comparing)
  }
  const setCompare = (on: boolean): void => {
    if (on === comparing) {
      return
    }
    comparing = on
    writeCompare(storage, on)
    disarm()
    layout()
  }
  compareButton.addEventListener('click', () => setCompare(!comparing))

  skinSelect.addEventListener('change', () => {
    if (!isSkin(skinSelect.value)) {
      return
    }
    if (isDevice()) {
      mirrorChoice = { ...mirrorChoice, skin: skinSelect.value }
    } else {
      skin = skinSelect.value
      persist()
    }
    layout()
  })
  sizeSelect.addEventListener('change', () => {
    if (!isSizeName(sizeSelect.value)) {
      return
    }
    const chosen = sizeSelect.value
    sizes = withSize(sizes, chosen)
    if (isDevice()) {
      // In compare mode a size applies to the frame of its own skin.
      if (!comparing || skinOfSize(chosen) === mirrorChoice.skin) {
        mirrorChoice = { ...mirrorChoice, size: chosen }
      }
    } else {
      if (!comparing || skinOfSize(chosen) === skin) {
        size = chosen
      }
      persist()
    }
    layout()
  })

  // Target: the app in this page, or the mirror of a device session.
  const targetListeners = new Set<(target: PageTarget) => void>()
  const renderTargets = (): void => {
    targetSelect.textContent = ''
    for (const item of targetOptions(targets)) {
      const option = el('option', undefined, item.label)
      option.value = item.value
      targetSelect.appendChild(option)
    }
    targetSelect.value = targets.selected ?? ''
    targetSelect.hidden = !showTargetSelector(targets)
  }
  // Recording controls: what the dev server last said, shown as it allows.
  let recordings: RecordingsState | undefined
  const renderRecording = (): void => {
    const controls = recordingControls(recordings, currentTarget(targets))
    recordButton.hidden = !controls.record
    stopButton.hidden = !controls.stop
    replayButton.hidden = !controls.replay
    debugButton.hidden = !controls.replay
    recordingSelect.hidden = !controls.replay
    if (controls.replay && recordings) {
      const chosen = recordingSelect.value
      recordingSelect.textContent = ''
      for (const item of recordings.list) {
        const option = el(
          'option',
          undefined,
          `${item.name} (${item.entries} ${item.entries === 1 ? 'entry' : 'entries'})`,
        )
        option.value = item.name
        recordingSelect.appendChild(option)
      }
      recordingSelect.value = recordings.list.some(item => item.name === chosen)
        ? chosen
        : (recordings.list[0]?.name ?? '')
    }
    const recording = recordings !== undefined && (recordings.on || recordings.active.length > 0)
    recordingNote.textContent = controls.note
    recordingNote.title = recording && recordings ? recordings.statement : ''
    if (recording && recordings) {
      recordingNote.textContent = `${controls.note}. ${recordings.statement}`
    }
  }
  const postRecording = (action: RecordingAction): void => {
    const url = config.session?.recordingUrl
    if (!url || !pageFetch) {
      return
    }
    pageFetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(action),
    })
      .then(async response => {
        if (!response.ok) {
          setStatus((await response.text()).trim() || 'the dev server refused the action', 'error')
        }
      })
      .catch(() => setStatus('the dev server did not answer', 'error'))
  }
  recordButton.addEventListener('click', () => postRecording({ action: 'start' }))
  stopButton.addEventListener('click', () => postRecording({ action: 'stop' }))
  const replayChosen = (debug: boolean): void => {
    if (recordingSelect.value !== '') {
      postRecording({
        action: 'replay',
        name: recordingSelect.value,
        ...(debug ? { debug: true } : {}),
      })
    }
  }
  replayButton.addEventListener('click', () => replayChosen(false))
  debugButton.addEventListener('click', () => replayChosen(true))

  const applyTarget = (): void => {
    const target = currentTarget(targets)
    disarm()
    preview.highlight(null)
    mirror.highlight(null)
    watch.hidden = target.kind === 'device'
    mirrorWatch.hidden = target.kind !== 'device'
    if (target.kind === 'device') {
      mirrorChoice = mirrorOptions(target.session.platform, { skin, size })
    }
    layout()
    const shown = target.kind === 'device' ? mirrorChoice : { skin, size }
    skinSelect.value = shown.skin
    sizeSelect.value = shown.size
    renderTargets()
    renderRecording()
    for (const listener of Array.from(targetListeners)) {
      listener(target)
    }
  }
  const setTargets = (sessions: readonly DeviceTarget[]): void => {
    const before = targets.selected
    const next = updateTargets(targets, sessions)
    targets = next.state
    if (targets.selected !== before) {
      applyTarget()
      if (next.notice) {
        setStatus(next.notice, 'warn')
      }
    } else {
      renderTargets()
    }
  }
  targetSelect.addEventListener('change', () => {
    targets = selectTarget(targets, targetSelect.value)
    applyTarget()
  })
  reloadButton.addEventListener('click', () => win.location.reload())

  const setStatus = (text: string, kind: StatusKind = 'info'): void => {
    status.textContent = text
    status.className = `wear-status wear-status-${kind}`
  }
  const showBuildError = (text: string): void => {
    overlay.textContent = text
    overlay.hidden = false
  }
  const clearBuildError = (): void => {
    overlay.textContent = ''
    overlay.hidden = true
  }

  // Colour scheme: the system's, or the one the embedding frame posts (an
  // editor's webview relays its theme). Only the direct parent is listened to.
  const query = (text: string): MediaQueryList | undefined =>
    typeof win.matchMedia === 'function' ? win.matchMedia(text) : undefined
  const darkMedia = query('(prefers-color-scheme: dark)')
  const contrastMedia = query('(prefers-contrast: more)')
  const schemeListeners = new Set<(scheme: PageColorScheme) => void>()
  let hostScheme: PageColorScheme | null = null
  let scheme: PageColorScheme = 'dark'
  function applyScheme(): void {
    const next = resolvePageScheme(hostScheme, {
      dark: darkMedia?.matches ?? true,
      moreContrast: contrastMedia?.matches ?? false,
    })
    const attributes = pageThemeAttributes(next)
    shell.setAttribute('data-scheme', attributes.scheme)
    shell.setAttribute('data-contrast', attributes.contrast)
    doc.documentElement.style.colorScheme = attributes.scheme
    if (next !== scheme) {
      scheme = next
      for (const listener of Array.from(schemeListeners)) {
        listener(next)
      }
    }
  }
  // Session files through the host that frames the page, after its offer.
  const hostFiles = createHostFiles({
    parent: win.parent === win ? null : win.parent,
    embedded: config.embedded,
  })
  const onHostMessage = (event: MessageEvent): void => {
    if (win.parent === win || event.source !== win.parent) {
      return
    }
    if (hostFiles.receive(event)) {
      return
    }
    const posted = hostThemeFromMessage(event.data)
    if (posted) {
      hostScheme = posted
      applyScheme()
    }
  }
  scheme = resolvePageScheme(null, {
    dark: darkMedia?.matches ?? true,
    moreContrast: contrastMedia?.matches ?? false,
  })
  applyScheme()
  darkMedia?.addEventListener?.('change', applyScheme)
  contrastMedia?.addEventListener?.('change', applyScheme)
  win.addEventListener('message', onHostMessage)
  layout()

  // Development session: reload, build errors and log forwarding.
  let source: EventSource | undefined
  const session = config.session
  if (session && typeof win.EventSource === 'function') {
    setStatus('connecting', 'warn')
    source = new win.EventSource(session.eventsUrl)
    source.onopen = () => setStatus('connected', 'ok')
    source.onerror = () => setStatus('disconnected, retrying', 'warn')
    source.onmessage = message => {
      const parsed = parseSessionMessage(message.data)
      if (!parsed) {
        return
      }
      if (parsed.type === 'reload') {
        reloadForBuild()
      } else if (parsed.type === 'build-error') {
        showBuildError(parsed.text)
        setStatus('build failed', 'error')
      } else if (parsed.type === 'sessions') {
        setTargets(parsed.sessions)
      } else if (parsed.type === 'command') {
        sendPageCommand(parsed.command)
      } else if (parsed.type === 'recordings') {
        recordings = parsed.state
        renderRecording()
      } else {
        clearBuildError()
        setStatus('connected', 'ok')
        if (
          parsed.id !== undefined &&
          session.buildId !== undefined &&
          parsed.id !== session.buildId
        ) {
          reloadForBuild()
        }
      }
    }
  }

  return {
    preview,
    mirror,
    get target() {
      return currentTarget(targets)
    },
    setTargets,
    onTargetChange(listener) {
      targetListeners.add(listener)
      return () => {
        targetListeners.delete(listener)
      }
    },
    highlight: path => active().highlight(path),
    get compare() {
      return comparing
    },
    setCompare,
    get colorScheme() {
      return scheme
    },
    onColorSchemeChange(listener) {
      schemeListeners.add(listener)
      return () => {
        schemeListeners.delete(listener)
      }
    },
    panelRoot,
    onPick,
    setStatus,
    showBuildError,
    clearBuildError,
    log,
    resolveFrames,
    resolveDeviceFrames,
    openInEditor,
    fetch: pageFetch,
    saveToHost: file => hostFiles.save(file),
    destroy() {
      destroyed = true
      if (appFetch && win.fetch === appFetch && pageFetch) {
        win.fetch = pageFetch
      }
      if (resolveTimer !== undefined) {
        clearTimeout(resolveTimer)
      }
      if (flushTimer !== undefined) {
        clearTimeout(flushTimer)
      }
      source?.close()
      unsubscribeHook?.()
      win.removeEventListener('error', onError)
      win.removeEventListener('unhandledrejection', onRejection)
      win.removeEventListener('load', attachHook)
      win.removeEventListener('load', sendWaitingCommand)
      win.removeEventListener('message', onHostMessage)
      darkMedia?.removeEventListener?.('change', applyScheme)
      contrastMedia?.removeEventListener?.('change', applyScheme)
      schemeListeners.clear()
      if ((globalThis as { __WEAR_HOST__?: unknown }).__WEAR_HOST__ === host) {
        delete (globalThis as { __WEAR_HOST__?: unknown }).__WEAR_HOST__
      }
      pickListeners.clear()
      targetListeners.clear()
      mirror.destroy()
      preview.destroy()
      shell.remove()
    },
  }
}
