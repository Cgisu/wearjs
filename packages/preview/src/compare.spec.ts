import type { ActionPayload, RenderPayload } from '@wearjs/ui'
import {
  COMPARE_KEY,
  comparePanes,
  initialSizes,
  otherSkin,
  pairPreviews,
  paneCaption,
  readCompare,
  skinOfSize,
  withSize,
  writeCompare,
} from './compare'
import type { PageStorage } from './compare'
import type { PreviewHandle } from './dom'

const fakePreview = () => {
  const calls: string[] = []
  const listeners = new Set<(action: ActionPayload) => void>()
  let picker: ((path: string) => void) | null = null
  const handle: PreviewHandle = {
    render: payload => calls.push(`render ${payload.screen.title}`),
    onAction: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    setOptions: options => calls.push(`options ${JSON.stringify(options)}`),
    highlight: path => calls.push(`highlight ${path}`),
    setPicker: listener => {
      picker = listener
      calls.push(`picker ${listener ? 'on' : 'off'}`)
    },
    destroy: () => calls.push('destroy'),
  }
  return {
    handle,
    calls,
    tap: (handlerId: string) => listeners.forEach(listener => listener({ handlerId })),
    pick: (path: string) => picker?.(path),
  }
}

const payload = (title: string): RenderPayload => ({
  version: 1,
  screen: { type: 'screen', title, body: [] },
  canGoBack: false,
})

describe('sizes per skin', () => {
  it('names the skin of a size and the other skin', () => {
    expect(skinOfSize('watchos-41')).toBe('watchos')
    expect(skinOfSize('wearos-small')).toBe('wearos')
    expect(otherSkin('watchos')).toBe('wearos')
    expect(otherSkin('wearos')).toBe('watchos')
  })

  it('starts from the stored sizes, the current size and the defaults', () => {
    expect(initialSizes(undefined, 'watchos-45')).toEqual({
      watchos: 'watchos-45',
      wearos: 'wearos-large',
    })
    expect(initialSizes(undefined, 'wearos-small')).toEqual({
      watchos: 'watchos-45',
      wearos: 'wearos-small',
    })
    expect(initialSizes({ watchos: 'watchos-41', wearos: 'wearos-small' }, 'watchos-45')).toEqual({
      watchos: 'watchos-41',
      wearos: 'wearos-small',
    })
    // A size of the wrong skin, or an unknown one, is dropped.
    expect(initialSizes({ watchos: 'wearos-small', wearos: 'huge' }, 'watchos-49')).toEqual({
      watchos: 'watchos-49',
      wearos: 'wearos-large',
    })
  })

  it('applies a size choice to the frame of its own skin', () => {
    const sizes = { watchos: 'watchos-45', wearos: 'wearos-large' } as const
    expect(withSize(sizes, 'wearos-small')).toEqual({
      watchos: 'watchos-45',
      wearos: 'wearos-small',
    })
    expect(withSize(sizes, 'watchos-41')).toEqual({ watchos: 'watchos-41', wearos: 'wearos-large' })
  })

  it('puts the chosen skin first and captions each frame', () => {
    const sizes = { watchos: 'watchos-41', wearos: 'wearos-small' } as const
    const panes = comparePanes('wearos', sizes)
    expect(panes).toEqual([
      { skin: 'wearos', size: 'wearos-small' },
      { skin: 'watchos', size: 'watchos-41' },
    ])
    expect(panes.map(paneCaption)).toEqual(['Wear OS · wearos-small', 'watchOS · watchos-41'])
  })
})

describe('the remembered compare choice', () => {
  const memory = (): PageStorage & { map: Map<string, string> } => {
    const map = new Map<string, string>()
    return { map, get: key => map.get(key) ?? null, set: (key, value) => void map.set(key, value) }
  }

  it('is off until turned on, and an explicit option wins', () => {
    const storage = memory()
    expect(readCompare(storage)).toBe(false)
    writeCompare(storage, true)
    expect(storage.map.get(COMPARE_KEY)).toBe('on')
    expect(readCompare(storage)).toBe(true)
    expect(readCompare(storage, false)).toBe(false)
    writeCompare(storage, false)
    expect(readCompare(storage)).toBe(false)
  })

  it('survives a storage that throws', () => {
    const broken: PageStorage = {
      get: () => {
        throw new Error('blocked')
      },
      set: () => {
        throw new Error('blocked')
      },
    }
    expect(readCompare(broken)).toBe(false)
    expect(() => writeCompare(broken, true)).not.toThrow()
  })
})

describe('paired previews', () => {
  it('draws only in the primary until compare is on, then in both', () => {
    const a = fakePreview()
    const b = fakePreview()
    const pair = pairPreviews(a.handle, b.handle)
    pair.render(payload('One'))
    expect(a.calls).toEqual(['render One'])
    expect(b.calls).toEqual([])
    pair.highlight('body.1')
    pair.setCompare(true)
    expect(pair.comparing).toBe(true)
    // The second frame catches up with the last payload and the highlight.
    expect(b.calls).toEqual(['highlight null', 'render One', 'highlight body.1'])
    pair.render(payload('Two'))
    expect(b.calls[b.calls.length - 1]).toBe('render Two')
  })

  it('sends options to the primary only', () => {
    const a = fakePreview()
    const b = fakePreview()
    pairPreviews(a.handle, b.handle).setOptions({ skin: 'wearos' })
    expect(a.calls).toEqual(['options {"skin":"wearos"}'])
    expect(b.calls).toEqual([])
  })

  it('reports actions from both frames and stops on unsubscribe', () => {
    const a = fakePreview()
    const b = fakePreview()
    const pair = pairPreviews(a.handle, b.handle)
    const seen: string[] = []
    const stop = pair.onAction(action => seen.push(action.handlerId))
    a.tap('h1')
    b.tap('h2')
    stop()
    a.tap('h3')
    expect(seen).toEqual(['h1', 'h2'])
  })

  it('arms the picker in both frames while comparing, the primary last', () => {
    const a = fakePreview()
    const b = fakePreview()
    const pair = pairPreviews(a.handle, b.handle)
    const picked: string[] = []
    pair.setPicker(path => picked.push(path))
    expect(b.calls).toEqual(['picker off'])
    pair.setCompare(true)
    pair.setPicker(path => picked.push(path))
    b.pick('body.2')
    a.pick('body.0')
    expect(picked).toEqual(['body.2', 'body.0'])
    pair.setCompare(false)
    expect(b.calls[b.calls.length - 1]).toBe('picker off')
  })

  it('clears the highlight of the second frame when compare goes off, and destroys both', () => {
    const a = fakePreview()
    const b = fakePreview()
    const pair = pairPreviews(a.handle, b.handle)
    pair.setCompare(true)
    pair.highlight('body.0')
    pair.setCompare(false)
    pair.highlight('body.1')
    pair.destroy()
    expect(b.calls).toEqual([
      'highlight null',
      'highlight body.0',
      'highlight null',
      'picker off',
      'highlight null',
      'destroy',
    ])
    expect(a.calls).toEqual(['highlight body.0', 'highlight body.1', 'destroy'])
  })
})
