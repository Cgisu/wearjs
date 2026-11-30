import { DEVICE_SIZES } from './devices'
import type { DeviceSizeName, Skin } from './devices'
import { mountPreview } from './dom'
import type { PreviewHandle } from './dom'
import { createPreviewHost } from './host'
import {
  BoundedQueue,
  canInspect,
  completePick,
  currentTarget,
  eventToEntry,
  formatArgs,
  initialTargets,
  isSizeName,
  isSkin,
  mirrorOptions,
  normalizePageOptions,
  parseSessionMessage,
  selectTarget,
  showTargetSelector,
  targetOptions,
  togglePick,
  truncate,
  updateTargets,
} from './page-model'
import type { ConsoleEntry, DeviceTarget, PageTarget, PreviewPageOptions } from './page-model'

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
  /** Outline the element for a payload path in the active preview; `null` clears it. */
  highlight(path: string | null): void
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
  destroy(): void
}

const STORAGE_KEY = 'wear-preview-page'
const FLUSH_INTERVAL_MS = 250
const QUEUE_LIMIT = 100

interface Hook {
  subscribe(listener: (event: unknown) => void): () => void
  buffered(): unknown[]
}

const readStored = (): unknown => {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY)
    return raw ? JSON.parse(raw) : undefined
  } catch {
    return undefined
  }
}

const writeStored = (value: { skin: Skin; size: DeviceSizeName }): void => {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(value))
  } catch {
    // Storage can be blocked; the choice then lasts for this page load only.
  }
}

/**
 * Build the development preview page inside `root`: a toolbar, the preview
 * stage and a console panel (or, with `panel: 'none'`, an empty `panelRoot`). It also injects `globalThis.__WEAR_HOST__`, so an
 * app bundle loaded afterwards renders into the page without code changes.
 */
export const createPreviewPage = (root: HTMLElement, options?: PreviewPageOptions): PreviewPage => {
  const doc = root.ownerDocument
  const win = doc.defaultView as Window & typeof globalThis
  const config = normalizePageOptions(options, readStored())
  let skin = config.skin
  let size = config.size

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
  const reloadButton = el('button', undefined, 'Reload')
  reloadButton.type = 'button'
  const inspectButton = el('button', undefined, 'Inspect')
  inspectButton.type = 'button'
  inspectButton.hidden = true
  inspectButton.setAttribute('aria-pressed', 'false')
  const status = el('span', 'wear-status')
  const targetSelect = el('select', 'wear-target')
  targetSelect.setAttribute('aria-label', 'Target')
  targetSelect.hidden = true
  toolbar.append(targetSelect, skinSelect, sizeSelect, reloadButton, inspectButton, status)

  const main = el('div', 'wear-main')
  const stage = el('div', 'wear-stage')
  const watch = el('div', 'wear-watch')
  const mirrorWatch = el('div', 'wear-watch')
  mirrorWatch.hidden = true
  const overlay = el('pre', 'wear-build-error')
  overlay.hidden = true
  stage.append(watch, mirrorWatch, overlay)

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

  const preview = mountPreview(watch, { skin, size, assetBase: config.assetBase })
  const mirror = mountPreview(mirrorWatch, { skin, size, assetBase: config.assetBase })
  const host = createPreviewHost(preview)
  ;(globalThis as { __WEAR_HOST__?: unknown }).__WEAR_HOST__ = host

  // Console panel and the bounded log queue the terminal reads.
  let errors = 0
  const forward = new BoundedQueue<ConsoleEntry>(QUEUE_LIMIT)
  let flushTimer: ReturnType<typeof setTimeout> | undefined
  let lastFlush = 0
  let destroyed = false

  const flush = (): void => {
    flushTimer = undefined
    const session = config.session
    const batch = forward.drain()
    if (!session || batch.length === 0 || typeof win.fetch !== 'function') {
      return
    }
    lastFlush = Date.now()
    win
      .fetch(session.logUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(batch),
        keepalive: true,
      })
      .catch(() => undefined)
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

  const onError = (event: ErrorEvent): void => {
    const where = event.filename ? ` (${event.filename}:${event.lineno})` : ''
    log({ kind: 'error', text: truncate(`${event.message}${where}`) })
  }
  const onRejection = (event: PromiseRejectionEvent): void => {
    const reason = event.reason
    const text =
      reason instanceof Error ? `${reason.name}: ${reason.message}` : formatArgs([reason])
    log({ kind: 'error', text: `Unhandled rejection: ${text}` })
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
  const persist = (): void => writeStored({ skin, size })
  let mirrorChoice = { skin, size }
  const isDevice = (): boolean => currentTarget(targets).kind === 'device'
  skinSelect.addEventListener('change', () => {
    if (!isSkin(skinSelect.value)) {
      return
    }
    if (isDevice()) {
      mirrorChoice = { ...mirrorChoice, skin: skinSelect.value }
      mirror.setOptions({ skin: mirrorChoice.skin })
    } else {
      skin = skinSelect.value
      preview.setOptions({ skin })
      persist()
    }
  })
  sizeSelect.addEventListener('change', () => {
    if (!isSizeName(sizeSelect.value)) {
      return
    }
    if (isDevice()) {
      mirrorChoice = { ...mirrorChoice, size: sizeSelect.value }
      mirror.setOptions({ size: mirrorChoice.size })
    } else {
      size = sizeSelect.value
      preview.setOptions({ size })
      persist()
    }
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
  const applyTarget = (): void => {
    const target = currentTarget(targets)
    disarm()
    preview.highlight(null)
    mirror.highlight(null)
    watch.hidden = target.kind === 'device'
    mirrorWatch.hidden = target.kind !== 'device'
    if (target.kind === 'device') {
      mirrorChoice = mirrorOptions(target.session.platform, { skin, size })
      mirror.setOptions(mirrorChoice)
    }
    const shown = target.kind === 'device' ? mirrorChoice : { skin, size }
    skinSelect.value = shown.skin
    sizeSelect.value = shown.size
    renderTargets()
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
        win.location.reload()
      } else if (parsed.type === 'build-error') {
        showBuildError(parsed.text)
        setStatus('build failed', 'error')
      } else if (parsed.type === 'sessions') {
        setTargets(parsed.sessions)
      } else {
        clearBuildError()
        setStatus('connected', 'ok')
        if (
          parsed.id !== undefined &&
          session.buildId !== undefined &&
          parsed.id !== session.buildId
        ) {
          win.location.reload()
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
    panelRoot,
    onPick,
    setStatus,
    showBuildError,
    clearBuildError,
    log,
    destroy() {
      destroyed = true
      if (flushTimer !== undefined) {
        clearTimeout(flushTimer)
      }
      source?.close()
      unsubscribeHook?.()
      win.removeEventListener('error', onError)
      win.removeEventListener('unhandledrejection', onRejection)
      win.removeEventListener('load', attachHook)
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
