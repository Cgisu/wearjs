import type { ActionPayload, RenderPayload } from '@wearjs/ui'
import { createPreviewHost } from './index'

const fakeHandle = () => {
  const rendered: RenderPayload[] = []
  let emit: (action: ActionPayload) => void = () => undefined
  let unsubscribed = false
  return {
    rendered,
    emit: (action: ActionPayload) => emit(action),
    get unsubscribed() {
      return unsubscribed
    },
    handle: {
      render: (p: RenderPayload) => void rendered.push(p),
      onAction: (listener: (action: ActionPayload) => void) => {
        emit = listener
        return () => {
          unsubscribed = true
        }
      },
    },
  }
}

const payload = (renderId?: number): RenderPayload => ({
  version: 1,
  screen: { type: 'screen', body: [] },
  canGoBack: false,
  renderId,
})

describe('createPreviewHost', () => {
  it('forwards payloads to the handle', () => {
    const fake = fakeHandle()
    const host = createPreviewHost(fake.handle)
    host.render(payload(1))
    expect(fake.rendered).toEqual([payload(1)])
  })

  it('stamps actions with the renderId of the last payload', () => {
    const fake = fakeHandle()
    const host = createPreviewHost(fake.handle)
    const seen: ActionPayload[] = []
    const off = host.onAction(a => seen.push(a))
    host.render(payload(1))
    host.render(payload(2))
    fake.emit({ handlerId: 'h', value: 'v' })
    fake.emit({ handlerId: 'g', renderId: 1 })
    expect(seen).toEqual([
      { handlerId: 'h', value: 'v', renderId: 2 },
      { handlerId: 'g', renderId: 1 },
    ])
    off()
    expect(fake.unsubscribed).toBe(true)
  })

  it('leaves actions alone when no payload carried a renderId', () => {
    const fake = fakeHandle()
    const host = createPreviewHost(fake.handle)
    const seen: ActionPayload[] = []
    host.onAction(a => seen.push(a))
    host.render(payload())
    fake.emit({ handlerId: 'h' })
    expect(seen).toEqual([{ handlerId: 'h' }])
  })
})
