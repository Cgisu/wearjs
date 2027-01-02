import { inputText, type ActionPayload, type RenderPayload } from '@wearjs/ui'
import { PREVIEW_CSS } from './css'
import { BACK_HANDLER, renderPreview } from './render'
import { MOTION_ATTR, MOVED_CLASS, movedPaths, type MotionFrame, type MovingValue } from './motion'
import { rowPlan } from './layout'
import type { PreviewOptions } from './devices'
import type { PreviewAction, PreviewEntry, PreviewNode, PreviewWheel } from './vnode'

const STYLE_ATTR = 'data-wear-preview-style'

export interface PreviewHandle {
  /** Draw a payload; successive calls reuse the same frame. */
  render(payload: RenderPayload): void
  /** Subscribe to actions; each carries the `renderId` of the payload it came from. */
  onAction(listener: (action: ActionPayload) => void): () => void
  /** Change skin or size; redraws the last payload. */
  setOptions(options: Partial<PreviewOptions>): void
  /** Outline the element for a payload path (or clear with `null`). */
  highlight(path: string | null): void
  /**
   * While a picker is set, a click on a rendered node calls `listener` with the
   * node's payload path instead of activating it, and the node under the
   * pointer is outlined. `null` clears it. Escape clears it without a pick and
   * calls `onCancel`; it does not go back while picking.
   */
  setPicker(listener: ((path: string) => void) | null, onCancel?: () => void): void
  destroy(): void
}

const injectStyles = (doc: Document): void => {
  if (doc.head.querySelector(`style[${STYLE_ATTR}]`)) {
    return
  }
  const style = doc.createElement('style')
  style.setAttribute(STYLE_ATTR, '')
  style.textContent = PREVIEW_CSS
  doc.head.appendChild(style)
}

// Applied through the CSSOM rather than the attribute so a page with a strict
// Content-Security-Policy still gets sized frames and theme colors.
const applyStyle = (el: HTMLElement, css: string): void => {
  for (const declaration of css.split(';')) {
    const at = declaration.indexOf(':')
    if (at > 0) {
      el.style.setProperty(declaration.slice(0, at).trim(), declaration.slice(at + 1).trim())
    }
  }
}

const SVG_NS = 'http://www.w3.org/2000/svg'
const SVG_TAGS = new Set(['svg', 'circle', 'path'])

/** What the elements of a frame call back into the mount. */
interface Hooks {
  /**
   * Sends an element's action. `echoes`: the element is a control that
   * shows the change itself (a chip), as a control whose action carries a
   * value does, so the render that follows draws without motion.
   */
  activate(action: PreviewAction, echoes: boolean): void
  /** Makes an element with three children a turnable wheel. */
  wheel(el: HTMLElement, wheel: PreviewWheel): void
  /** Makes a text field send its confirmed text. */
  entry(el: HTMLInputElement, entry: PreviewEntry): void
  /** Opens the surface of the picker at a payload path. */
  open(path: string): void
  /** Sends the choice of the open surface and closes it. */
  confirm(): void
  /** Closes the open surface without an action. */
  close(): void
}

const build = (doc: Document, node: PreviewNode, hooks: Hooks): Element => {
  const onActivate = (action: PreviewAction): void =>
    hooks.activate(action, node.classes.includes('wear-chip'))
  const el = SVG_TAGS.has(node.tag)
    ? doc.createElementNS(SVG_NS, node.tag)
    : doc.createElement(node.tag)
  if (node.classes.length > 0) {
    el.setAttribute('class', node.classes.join(' '))
  }
  for (const name of Object.keys(node.attrs)) {
    if (name === 'style') {
      applyStyle(el as HTMLElement, node.attrs[name])
    } else {
      el.setAttribute(name, node.attrs[name])
    }
  }
  if (node.text !== undefined) {
    el.textContent = node.text
  }
  if (node.tag === 'img') {
    // A file the server does not have: show the alt text in a dashed box
    // instead of the browser's broken-image icon.
    el.addEventListener('error', () => el.classList.add('wear-image-missing'))
  }
  if (node.action) {
    const action = node.action
    el.addEventListener('click', () => onActivate(action))
  }
  const keys = node.keys
  if (keys) {
    // The arrow keys of a focused slider or stepper; other keys keep their meaning.
    el.addEventListener('keydown', event => {
      const key = (event as KeyboardEvent).key
      const action = Object.prototype.hasOwnProperty.call(keys, key) ? keys[key] : undefined
      if (action) {
        event.preventDefault()
        event.stopPropagation()
        onActivate(action)
      }
    })
  }
  const opens = node.opens
  if (opens !== undefined) {
    el.addEventListener('click', () => hooks.open(opens))
  }
  if (node.confirms) {
    el.addEventListener('click', () => hooks.confirm())
  }
  if (node.closes) {
    el.addEventListener('click', () => hooks.close())
  }
  for (const child of node.children) {
    el.appendChild(build(doc, child, hooks))
  }
  if (node.wheel) {
    hooks.wheel(el as HTMLElement, node.wheel)
  }
  if (node.entry) {
    hooks.entry(el as HTMLInputElement, node.entry)
  }
  return el
}

/** The elements of a tree that only sends the actions of its clicks. */
export const buildButtons = (
  doc: Document,
  tree: PreviewNode,
  onAction: (action: PreviewAction) => void,
): Element =>
  build(doc, tree, {
    activate: onAction,
    wheel: () => undefined,
    entry: () => undefined,
    open: () => undefined,
    confirm: () => undefined,
    close: () => undefined,
  })

const ARRANGEMENTS = ['start', 'center', 'end']

/**
 * Decides, as each shell does at layout time, whether a row fits on one line:
 * rowPlan over the width of each child on one line, measured with the row
 * laid out side by side and every child at its own width (`wear-row-measure`).
 * A row that does not fit is drawn top to bottom (`wear-row-stacked`).
 */
const planRow = (row: HTMLElement): void => {
  row.classList.remove('wear-row-stacked')
  row.classList.add('wear-row-measure')
  const children = Array.from(row.children).map(child => ({
    width: child.getBoundingClientRect().width,
    spacer: child.classList.contains('wear-spacer'),
  }))
  row.classList.remove('wear-row-measure')
  const style = row.ownerDocument.defaultView?.getComputedStyle(row)
  const gap = parseFloat(style?.columnGap ?? '') || 0
  const arrange = ARRANGEMENTS.find(name => row.classList.contains(`wear-arrange-${name}`))
  if (!rowPlan(row.clientWidth, gap, arrange, children)) {
    row.classList.add('wear-row-stacked')
  }
}

/** Plans every row of a frame, and a row again when a picture in it has loaded. */
const planRows = (frame: Element): void => {
  const rows = frame.querySelectorAll('.wear-layout-row')
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] as HTMLElement
    planRow(row)
    const images = row.querySelectorAll('img')
    for (let j = 0; j < images.length; j++) {
      if (!images[j].complete) {
        images[j].addEventListener('load', () => planRow(row), { once: true })
      }
    }
  }
}

/** Draw payloads into `container` with a device frame, back affordance and Escape-to-go-back. */
export const mountPreview = (container: HTMLElement, options: PreviewOptions): PreviewHandle => {
  const doc = container.ownerDocument
  injectStyles(doc)
  const root = doc.createElement('div')
  root.className = 'wear-preview'
  root.tabIndex = 0
  container.appendChild(root)

  let current: PreviewOptions = { ...options }
  let last: RenderPayload | undefined
  let shownDepth = 0
  /** The open surface of a picker: its payload path and level. */
  let surface: { path: string; depth: number } | null = null
  /** The value of each wheel the user has turned, by wheel id. */
  const holds = new Map<string, string>()
  let highlighted: string | null = null
  const scrollByDepth = new Map<number, number>()
  const listeners = new Set<(action: ActionPayload) => void>()
  /** The last draw as the motion gates see it ([movedPaths]). */
  let motion: MotionFrame | undefined
  /** An action carrying a control's value was sent after the payload drawn last. */
  let echo = false

  const screenEl = (): Element | null => root.querySelector('.wear-screen')

  const emit = (handlerId: string, value?: string, echoes = value !== undefined): void => {
    const action: ActionPayload = { handlerId }
    if (value !== undefined) {
      action.value = value
    }
    if (echoes) {
      echo = true
    }
    if (last?.renderId !== undefined) {
      action.renderId = last.renderId
    }
    for (const listener of Array.from(listeners)) {
      listener(action)
    }
  }

  const applyHighlight = (): void => {
    const marked = root.querySelectorAll('.wear-highlight')
    for (let i = 0; i < marked.length; i++) {
      marked[i].classList.remove('wear-highlight')
    }
    if (highlighted === null) {
      return
    }
    const candidates = root.querySelectorAll('[data-wear-path]')
    for (let i = 0; i < candidates.length; i++) {
      if (candidates[i].getAttribute('data-wear-path') === highlighted) {
        candidates[i].classList.add('wear-highlight')
      }
    }
  }

  /** The index a wheel shows: the value the user holds, else the payload's. */
  const shownIndex = (wheel: PreviewWheel): number => {
    const hold = holds.get(wheel.id)
    const held = hold === undefined ? -1 : wheel.values.indexOf(hold)
    return held >= 0 ? held : (wheel.index ?? 0)
  }

  const showWheel = (el: HTMLElement, wheel: PreviewWheel, k: number): void => {
    const count = wheel.texts.length
    const at = (i: number): string =>
      wheel.wrap ? wheel.texts[((i % count) + count) % count] : (wheel.texts[i] ?? '')
    const rows = el.children
    if (rows.length < 3 || count === 0) return
    rows[0].textContent = at(k - 1)
    rows[1].textContent = wheel.texts[k]
    rows[2].textContent = at(k + 1)
    if (el.getAttribute('role') === 'spinbutton') {
      el.setAttribute('aria-valuenow', wheel.values[k])
      el.setAttribute('aria-valuetext', wheel.texts[k])
    }
  }

  /** The wheels of the open surface, as the latest draw made them. */
  let surfaceWheels: PreviewWheel[] = []

  const closeSurface = (): void => {
    if (!surface) return
    holds.clear()
    surfaceWheels = []
    surface = null
  }

  /**
   * A wheel of the open surface: the arrow keys, the mouse wheel and a click
   * on the previous or next value move it one value. A wheel the user turned
   * keeps its value until the confirm button sends it or the surface closes.
   */
  const attachWheel = (el: HTMLElement, wheel: PreviewWheel): void => {
    surfaceWheels.push(wheel)
    showWheel(el, wheel, shownIndex(wheel))
    const move = (delta: number): void => {
      const count = wheel.values.length
      if (count < 2) return
      const from = shownIndex(wheel)
      const to = wheel.wrap
        ? (((from + delta) % count) + count) % count
        : Math.min(count - 1, Math.max(0, from + delta))
      if (to === from) return
      holds.set(wheel.id, wheel.values[to])
      showWheel(el, wheel, to)
    }
    el.addEventListener('keydown', event => {
      const key = (event as KeyboardEvent).key
      if (key === 'ArrowUp' || key === 'ArrowDown') {
        event.preventDefault()
        event.stopPropagation()
        move(key === 'ArrowUp' ? -1 : 1)
      }
    })
    el.addEventListener(
      'wheel',
      event => {
        const delta = (event as WheelEvent).deltaY
        if (delta !== 0) {
          event.preventDefault()
          move(delta < 0 ? -1 : 1)
        }
      },
      { passive: false },
    )
    const rows = el.children
    if (rows.length >= 3) {
      rows[0].addEventListener('click', () => move(-1))
      rows[2].addEventListener('click', () => move(1))
    }
  }

  /** The text typed into each input's field and not yet confirmed, by field id. */
  const drafts = new Map<string, string>()

  /**
   * An input's text field: Enter sends the typed text once, as `inputText`
   * makes it, and Escape or leaving the field puts the payload's value back
   * without an action. Typed text survives a redraw while the field has the
   * keyboard.
   */
  const attachEntry = (el: HTMLInputElement, entry: PreviewEntry): void => {
    const draft = drafts.get(entry.id)
    el.value = draft ?? entry.payload
    el.addEventListener('input', () => drafts.set(entry.id, el.value))
    el.addEventListener('keydown', event => {
      const key = (event as KeyboardEvent).key
      if (key === 'Enter') {
        event.preventDefault()
        // Read before blur: leaving the field puts the app's value back.
        const text = inputText(el.value, entry.maxLength)
        drafts.delete(entry.id)
        el.blur()
        emit(entry.handlerId, text)
      } else if (key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        drafts.delete(entry.id)
        el.value = entry.payload
        el.blur()
      }
    })
    el.addEventListener('blur', () => {
      // A redraw takes the element out first; only leaving the field drops the draft.
      if (!el.isConnected) return
      drafts.delete(entry.id)
      el.value = entry.payload
    })
  }

  const hooks: Hooks = {
    activate: (action, echoes) =>
      emit(action.handlerId, action.value, action.value !== undefined || echoes),
    wheel: attachWheel,
    entry: attachEntry,
    open: path => {
      surface = { path, depth: last?.depth ?? 0 }
      draw()
      const wheel = root.querySelector('.wear-surface .wear-wheel') as HTMLElement | null
      wheel?.focus()
    },
    confirm: () => {
      if (!surface) return
      // One action for each wheel of the surface that does not rest on its payload's value.
      for (const wheel of surfaceWheels) {
        if (wheel.values.length === 0) continue
        const resting = shownIndex(wheel)
        if (resting !== wheel.index) emit(wheel.handlerId, wheel.values[resting])
      }
      closeSurface()
      draw()
    },
    close: () => {
      closeSurface()
      draw()
    },
  }

  /**
   * Marks the hinted values of `frame` that changed since the last draw and
   * may move ([movedPaths]); `fromPayload` is true for the draw of a new
   * payload, which takes the pending echo.
   */
  const markMotion = (frame: Element, fromPayload: boolean): void => {
    const values = new Map<string, MovingValue>()
    const hinted = frame.querySelectorAll(`[${MOTION_ATTR}]`)
    for (let i = 0; i < hinted.length; i++) {
      values.set(hinted[i].getAttribute('data-wear-path') ?? '', {
        type: hinted[i].classList.contains('wear-metric') ? 'metric' : 'text',
        value: hinted[i].getAttribute(MOTION_ATTR) ?? '',
      })
    }
    const next: MotionFrame = { depth: shownDepth, dimmed: current.dimmed === true, values }
    const moved = new Set(movedPaths(motion, next, fromPayload && echo))
    if (fromPayload) echo = false
    motion = next
    for (let i = 0; i < hinted.length; i++) {
      if (moved.has(hinted[i].getAttribute('data-wear-path') ?? '')) {
        // A metric's value and unit move together; a text moves whole.
        ;(hinted[i].querySelector('.wear-metric-row') ?? hinted[i]).classList.add(MOVED_CLASS)
      }
    }
  }

  const draw = (fromPayload = false): void => {
    if (!last) {
      return
    }
    const screen = screenEl()
    if (screen) {
      scrollByDepth.set(shownDepth, screen.scrollTop)
    }
    shownDepth = last.depth ?? 0
    // A surface belongs to its level and its picker: another level, or a
    // payload without the picker, closes it without an action.
    if (surface && surface.depth !== shownDepth) closeSurface()
    const tree = renderPreview(last, current, surface ? { surface: surface.path } : {})
    surfaceWheels = []
    const frame = build(doc, tree, hooks)
    if (surface && !frame.querySelector('.wear-surface')) closeSurface()
    // A redraw replaces every element; keep the keyboard on the control that had it.
    const active = doc.activeElement
    const focused = active && root.contains(active) ? active.getAttribute('data-wear-focus') : null
    markMotion(frame, fromPayload)
    root.textContent = ''
    root.appendChild(frame)
    planRows(frame)
    if (focused) {
      const candidates = root.querySelectorAll('[data-wear-focus]')
      for (let i = 0; i < candidates.length; i++) {
        if (candidates[i].getAttribute('data-wear-focus') === focused) {
          ;(candidates[i] as HTMLElement).focus()
        }
      }
    }
    const next = screenEl()
    if (next) {
      next.scrollTop = scrollByDepth.get(shownDepth) ?? 0
    }
    applyHighlight()
  }

  let picker: ((path: string) => void) | null = null
  let cancelPicker: (() => void) | undefined

  const pathOf = (target: EventTarget | null): { el: Element; path: string } | null => {
    const el = target instanceof Element ? target.closest('[data-wear-path]') : null
    const path = el?.getAttribute('data-wear-path')
    return el && path ? { el, path } : null
  }
  const clearHover = (): void => {
    const marked = root.querySelectorAll('.wear-pick-hover')
    for (let i = 0; i < marked.length; i++) {
      marked[i].classList.remove('wear-pick-hover')
    }
  }
  const stopPicking = (): void => {
    picker = null
    cancelPicker = undefined
    clearHover()
    root.classList.remove('wear-picking')
  }

  // Capture phase, so a pick happens before the node's own click handler.
  const onClickCapture = (event: MouseEvent): void => {
    if (!picker) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    const hit = pathOf(event.target)
    if (hit) {
      picker(hit.path)
    }
  }
  const onPointerOver = (event: MouseEvent): void => {
    if (!picker) {
      return
    }
    clearHover()
    pathOf(event.target)?.el.classList.add('wear-pick-hover')
  }
  const onPointerLeave = (): void => clearHover()

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') {
      return
    }
    if (picker) {
      const cancel = cancelPicker
      stopPicking()
      cancel?.()
    } else if (surface) {
      // Back closes an open surface first, as on the watch.
      closeSurface()
      draw()
    } else if (last?.canGoBack) {
      emit(BACK_HANDLER)
    }
  }
  root.addEventListener('keydown', onKeyDown)
  root.addEventListener('click', onClickCapture, true)
  root.addEventListener('mouseover', onPointerOver)
  root.addEventListener('mouseleave', onPointerLeave)

  return {
    render(payload) {
      last = payload
      draw(true)
    },
    onAction(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    setOptions(partial) {
      current = { ...current, ...partial }
      draw()
    },
    highlight(path) {
      highlighted = path
      applyHighlight()
    },
    setPicker(listener, onCancel) {
      if (!listener) {
        stopPicking()
        return
      }
      picker = listener
      cancelPicker = onCancel
      root.classList.add('wear-picking')
      root.focus()
    },
    destroy() {
      stopPicking()
      root.removeEventListener('keydown', onKeyDown)
      root.removeEventListener('click', onClickCapture, true)
      root.removeEventListener('mouseover', onPointerOver)
      root.removeEventListener('mouseleave', onPointerLeave)
      listeners.clear()
      root.remove()
    },
  }
}
