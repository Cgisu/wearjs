/**
 * Runs `docs/example/app.ts`, the file the home page shows, unchanged: it is
 * given a host that draws each render into every watch on the page and hears
 * the taps of all of them.
 */
import { shallowRef } from 'vue'
import { createPreviewHost, mountPreview, type Skin } from '@wearjs/preview'
import type { ActionPayload, RenderPayload, UiHost } from '@wearjs/ui'

export interface AppEvent {
  id: number
  kind: 'start' | 'tap' | 'render'
  text: string
}

/** The latest events, newest first. */
export const events = shallowRef<AppEvent[]>([])
/** The last render's payload, for a watch that is put on the page later. */
export const screen = shallowRef<RenderPayload>()

const KEPT_EVENTS = 4
let count = 0
const tell = (kind: AppEvent['kind'], text: string): void => {
  events.value = [{ id: count++, kind, text }, ...events.value].slice(0, KEPT_EVENTS)
}

const hosts = new Set<UiHost>()
let onAction: ((action: ActionPayload) => void) | undefined
let started = false

/** The label of the node a tap came from. */
const labelOf = (handlerId: string): string => {
  const node = screen.value?.screen.body.find(item => Object.values(item).includes(handlerId))
  return node && 'label' in node ? String(node.label) : handlerId
}

const host: UiHost = {
  render(payload) {
    screen.value = payload
    const ring = payload.screen.body.find(node => node.type === 'progressRing')
    tell('render', `home, ${ring?.label ?? ''}`)
    for (const each of hosts) each.render(payload)
  },
  onAction(listener) {
    onAction = listener
    return () => {
      onAction = undefined
    }
  },
}

const RING_MS = 600
/** A ring without a value, in the 100 units of its circle. */
const EMPTY_RING = '0px, 100px'
const ringIn = (element: HTMLElement): Element | null => element.querySelector('.wear-ring-value')

/**
 * Turns the ring of a watch from the value it showed to the one it shows now.
 * The preview draws each render with new elements, so a style alone cannot.
 */
function turnRing(element: HTMLElement, from: string): void {
  const ring = ringIn(element)
  if (!ring || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const to = getComputedStyle(ring).strokeDasharray
  if (to === from) return
  ring.animate([{ strokeDasharray: from }, { strokeDasharray: to }], {
    duration: RING_MS,
    easing: 'ease-out',
  })
}

/** Puts a watch on the page and starts the app with the first one. */
export async function showOn(element: HTMLElement, skin: Skin): Promise<() => void> {
  const preview = mountPreview(element, { skin })
  const drawn = createPreviewHost(preview)
  const own: UiHost = {
    ...drawn,
    render(payload) {
      const ring = ringIn(element)
      const from = ring ? getComputedStyle(ring).strokeDasharray : EMPTY_RING
      drawn.render(payload)
      turnRing(element, from)
    },
  }
  hosts.add(own)
  own.onAction(action => {
    tell('tap', labelOf(action.handlerId))
    onAction?.(action)
  })
  if (screen.value) own.render(screen.value)
  if (!started) {
    started = true
    tell('start', 'app.ts')
    ;(globalThis as { __WEAR_HOST__?: UiHost }).__WEAR_HOST__ = host
    await import('../../example/app')
  }
  return () => {
    hosts.delete(own)
    preview.destroy()
  }
}
