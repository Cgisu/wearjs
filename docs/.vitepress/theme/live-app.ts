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

/** Puts a watch on the page and starts the app with the first one. */
export async function showOn(element: HTMLElement, skin: Skin): Promise<() => void> {
  const preview = mountPreview(element, { skin })
  const own = createPreviewHost(preview)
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
