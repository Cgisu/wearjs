import type { ActionPayload, RenderPayload } from '@wearjs/ui'
import { PREVIEW_CSS } from './css'
import { BACK_HANDLER, renderPreview } from './render'
import { rowPlan } from './layout'
import type { PreviewOptions } from './devices'
import type { PreviewAction, PreviewNode } from './vnode'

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

const build = (
  doc: Document,
  node: PreviewNode,
  onActivate: (action: PreviewAction) => void,
): Element => {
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
  for (const child of node.children) {
    el.appendChild(build(doc, child, onActivate))
  }
  return el
}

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
  let highlighted: string | null = null
  const scrollByDepth = new Map<number, number>()
  const listeners = new Set<(action: ActionPayload) => void>()

  const screenEl = (): Element | null => root.querySelector('.wear-screen')

  const emit = (handlerId: string, value?: string): void => {
    const action: ActionPayload = { handlerId }
    if (value !== undefined) {
      action.value = value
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

  const draw = (): void => {
    if (!last) {
      return
    }
    const screen = screenEl()
    if (screen) {
      scrollByDepth.set(shownDepth, screen.scrollTop)
    }
    shownDepth = last.depth ?? 0
    const tree = renderPreview(last, current)
    const frame = build(doc, tree, action => emit(action.handlerId, action.value))
    // A redraw replaces every element; keep the keyboard on the control that had it.
    const active = doc.activeElement
    const focused = active && root.contains(active) ? active.getAttribute('data-wear-focus') : null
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
      draw()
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
