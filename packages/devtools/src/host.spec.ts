import type { DevtoolsCommand, DevtoolsEvent, DevtoolsGlobalHook } from '@wearjs/core/devtools'
import {
  createBrowserFiles,
  createPageHookAdapter,
  createRelayAdapter,
  createPlaybackAdapter,
  createStorage,
} from './host'
import type { EventSourceLike, FileDocument, RelayProblem } from './host'

const g = globalThis as { __WEAR_DEVTOOLS__?: DevtoolsGlobalHook }

const event = (n: number): DevtoolsEvent => ({
  type: 'log',
  level: 'info',
  message: `m${n}`,
  at: n,
})

const makeHook = (buffer: DevtoolsEvent[] = []) => {
  const listeners = new Set<(event: DevtoolsEvent) => void>()
  const sent: DevtoolsCommand[] = []
  const hook: DevtoolsGlobalHook = {
    version: 1,
    subscribe: listener => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    buffered: () => buffer.slice(),
    send: command => {
      sent.push(command)
    },
  }
  return { hook, listeners, sent, emit: (e: DevtoolsEvent) => listeners.forEach(l => l(e)) }
}

describe('page hook adapter', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => {
    jest.useRealTimers()
    delete g.__WEAR_DEVTOOLS__
  })

  it('attaches to a hook that appears after connect, replays the buffer once and follows', () => {
    const adapter = createPageHookAdapter({ retryDelayMs: 100, maxAttempts: 10 })
    const received: number[] = []
    const connection = adapter.connect(e => received.push(e.at))
    jest.advanceTimersByTime(250)
    expect(received).toEqual([])

    const { hook, emit, listeners } = makeHook([event(1), event(2)])
    g.__WEAR_DEVTOOLS__ = hook
    jest.advanceTimersByTime(100)
    expect(received).toEqual([1, 2])
    expect(listeners.size).toBe(1)

    jest.advanceTimersByTime(1000)
    expect(received).toEqual([1, 2])
    emit(event(3))
    expect(received).toEqual([1, 2, 3])
    connection.disconnect()
  })

  it('attaches at once when the hook is already there', () => {
    const { hook } = makeHook([event(1)])
    g.__WEAR_DEVTOOLS__ = hook
    const received: number[] = []
    createPageHookAdapter().connect(e => received.push(e.at))
    expect(received).toEqual([1])
  })

  it('forwards commands and stops after disconnect', () => {
    const { hook, sent, emit, listeners } = makeHook()
    g.__WEAR_DEVTOOLS__ = hook
    const received: number[] = []
    const connection = createPageHookAdapter().connect(e => received.push(e.at))

    connection.send({ type: 'back' })
    expect(sent).toEqual([{ type: 'back' }])

    connection.disconnect()
    connection.send({ type: 'requestSnapshot' })
    emit(event(5))
    expect(sent).toHaveLength(1)
    expect(received).toEqual([])
    expect(listeners.size).toBe(0)
  })

  it('stops looking after disconnect and after the attempt limit', () => {
    const early = createPageHookAdapter({ retryDelayMs: 100, maxAttempts: 3 })
    const received: number[] = []
    const connection = early.connect(e => received.push(e.at))
    connection.disconnect()
    g.__WEAR_DEVTOOLS__ = makeHook([event(1)]).hook
    jest.advanceTimersByTime(1000)
    expect(received).toEqual([])
    expect(jest.getTimerCount()).toBe(0)

    delete g.__WEAR_DEVTOOLS__
    const late = createPageHookAdapter({ retryDelayMs: 100, maxAttempts: 3 })
    late.connect(e => received.push(e.at))
    jest.advanceTimersByTime(1000)
    expect(jest.getTimerCount()).toBe(0)
    g.__WEAR_DEVTOOLS__ = makeHook([event(2)]).hook
    jest.advanceTimersByTime(1000)
    expect(received).toEqual([])
  })

  it('passes the optional features through', () => {
    const highlight = jest.fn()
    const adapter = createPageHookAdapter({ highlight, colorScheme: 'dark' })
    adapter.highlight?.('body.0')
    expect(highlight).toHaveBeenCalledWith('body.0')
    expect(adapter.colorScheme).toBe('dark')
    expect(adapter.openInEditor).toBeUndefined()
    expect(adapter.resolveFrames).toBeUndefined()
    expect(adapter.onColorSchemeChange).toBeUndefined()
  })

  it('passes a theme subscription through as a plain function', () => {
    const listeners: ((scheme: 'light' | 'high-contrast') => void)[] = []
    const adapter = createPageHookAdapter({
      colorScheme: 'high-contrast',
      onColorSchemeChange: listener => {
        listeners.push(listener)
        return () => undefined
      },
    })
    // Hosts copy adapters with spread; the function must not depend on `this`.
    const { onColorSchemeChange } = { ...adapter }
    const seen: string[] = []
    onColorSchemeChange?.(scheme => seen.push(scheme))
    listeners.forEach(listener => listener('light'))
    expect(adapter.colorScheme).toBe('high-contrast')
    expect(seen).toEqual(['light'])
  })

  it('passes the editor and frame features of a host through', async () => {
    const openInEditor = jest.fn().mockResolvedValue({ message: 'no editor' })
    const resolveFrames = jest.fn().mockResolvedValue([null])
    const adapter = createPageHookAdapter({ openInEditor, resolveFrames })
    await expect(adapter.openInEditor?.('app/app.js', 3, 4)).resolves.toEqual({
      message: 'no editor',
    })
    expect(openInEditor).toHaveBeenCalledWith('app/app.js', 3, 4)
    await expect(adapter.resolveFrames?.([{ file: 'u', line: 1, column: 1 }])).resolves.toEqual([
      null,
    ])
  })
})

describe('storage', () => {
  afterEach(() => {
    delete (globalThis as { localStorage?: unknown }).localStorage
  })

  it('works without localStorage', () => {
    const storage = createStorage()
    expect(storage.get('tab')).toBeNull()
    storage.set('tab', 'console')
    expect(storage.get('tab')).toBe('console')
  })

  it('uses localStorage under a prefix and survives one that throws', () => {
    const data = new Map<string, string>()
    ;(globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
    }
    const storage = createStorage('p:')
    storage.set('tab', 'tree')
    expect(data.get('p:tab')).toBe('tree')
    expect(createStorage('p:').get('tab')).toBe('tree')
    ;(globalThis as { localStorage?: unknown }).localStorage = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
    }
    const blocked = createStorage('p:')
    blocked.set('tab', 'console')
    expect(blocked.get('tab')).toBe('console')
  })
})

describe('playback adapter', () => {
  it('feeds the recorded events on connect and records commands', () => {
    const adapter = createPlaybackAdapter([event(1), event(2)])
    const received: number[] = []
    const connection = adapter.connect(e => received.push(e.at))
    expect(received).toEqual([1, 2])

    connection.send({ type: 'back' })
    connection.send({ type: 'requestSnapshot' })
    expect(adapter.commands).toEqual([{ type: 'back' }, { type: 'requestSnapshot' }])
  })

  it('delivers the events a responder returns and stops after disconnect', () => {
    const adapter = createPlaybackAdapter([], { respond: () => [event(9)] })
    const received: number[] = []
    const connection = adapter.connect(e => received.push(e.at))
    connection.send({ type: 'back' })
    expect(received).toEqual([9])
    connection.disconnect()
    connection.send({ type: 'back' })
    expect(received).toEqual([9])
    expect(adapter.commands).toHaveLength(2)
  })

  it('records editor opens and highlights, and simulates a preview pick', () => {
    const adapter = createPlaybackAdapter([])
    adapter.openInEditor?.('app.js', 3)
    adapter.openInEditor?.('app.js', 4, 7)
    adapter.highlight?.('body.1')
    adapter.highlight?.(null)
    expect(adapter.opened).toEqual([
      { file: 'app.js', line: 3 },
      { file: 'app.js', line: 4, column: 7 },
    ])
    expect(adapter.highlights).toEqual(['body.1', null])

    const picks: string[] = []
    const off = adapter.onPreviewSelect?.(path => picks.push(path))
    adapter.pickInPreview('body.2')
    off?.()
    adapter.pickInPreview('body.3')
    expect(picks).toEqual(['body.2'])
    expect(adapter.storage.get('x')).toBeNull()
    adapter.storage.set('x', '1')
    expect(adapter.storage.get('x')).toBe('1')

    const schemes: string[] = []
    const stop = adapter.onColorSchemeChange?.(scheme => schemes.push(scheme))
    adapter.changeColorScheme('high-contrast-light')
    stop?.()
    adapter.changeColorScheme('dark')
    expect(schemes).toEqual(['high-contrast-light'])
  })
})

describe('relay adapter', () => {
  class FakeSource implements EventSourceLike {
    static instances: FakeSource[] = []
    onmessage: ((message: { data: unknown }) => void) | null = null
    onerror: ((event: unknown) => void) | null = null
    closed = false
    constructor(readonly url: string) {
      FakeSource.instances.push(this)
    }
    close(): void {
      this.closed = true
    }
    emit(data: unknown): void {
      this.onmessage?.({ data })
    }
  }

  const make = (
    fetchImpl: (url: string, init: unknown) => Promise<{ ok: boolean; status: number }> = () =>
      Promise.resolve({ ok: true, status: 204 }),
    problems: RelayProblem[] = [],
  ) => {
    const calls: {
      url: string
      init: { method: string; headers: Record<string, string>; body: string }
    }[] = []
    const adapter = createRelayAdapter({
      eventsUrl: '/__wear/sessions/events?token=t&session=s',
      commandsUrl: '/__wear/sessions/commands?token=t&session=s',
      EventSource: FakeSource,
      fetch: (url, init) => {
        calls.push({ url, init })
        return fetchImpl(url, init)
      },
      onProblem: problem => problems.push(problem),
      colorScheme: 'dark',
    })
    return { adapter, calls, problems }
  }

  beforeEach(() => {
    FakeSource.instances = []
  })

  it('opens the events stream on connect and forwards events in order', () => {
    const { adapter } = make()
    const received: DevtoolsEvent[] = []
    adapter.connect(e => received.push(e))
    expect(FakeSource.instances).toHaveLength(1)
    const [source] = FakeSource.instances
    expect(source.url).toBe('/__wear/sessions/events?token=t&session=s')
    source.emit(JSON.stringify(event(1)))
    source.emit(JSON.stringify(event(2)))
    source.emit(JSON.stringify({ type: 'future', at: 3, extra: true }))
    expect(received.map(e => e.at)).toEqual([1, 2, 3])
    expect(received[2]).toEqual({ type: 'future', at: 3, extra: true })
  })

  it('ignores malformed frames', () => {
    const { adapter } = make()
    const received: DevtoolsEvent[] = []
    adapter.connect(e => received.push(e))
    const [source] = FakeSource.instances
    for (const data of ['{nope', '', 'null', '7', '"text"', '[]', '{"at":1}', undefined, 5]) {
      source.emit(data)
    }
    source.emit(JSON.stringify(event(1)))
    expect(received.map(e => e.at)).toEqual([1])
  })

  it('posts each command as exact JSON to the commands URL', async () => {
    const { adapter, calls, problems } = make()
    const connection = adapter.connect(() => undefined)
    connection.send({ type: 'back' })
    connection.send({ type: 'dispatchAction', handlerId: 'h1', value: { n: 1 }, renderId: 7 })
    await Promise.resolve()
    expect(calls.map(call => call.url)).toEqual([
      '/__wear/sessions/commands?token=t&session=s',
      '/__wear/sessions/commands?token=t&session=s',
    ])
    expect(calls.map(call => call.init.method)).toEqual(['POST', 'POST'])
    expect(calls[0].init.headers).toEqual({ 'content-type': 'application/json' })
    expect(calls[0].init.body).toBe('{"type":"back"}')
    expect(calls[1].init.body).toBe(
      '{"type":"dispatchAction","handlerId":"h1","value":{"n":1},"renderId":7}',
    )
    expect(problems).toEqual([])
  })

  it('reports failed and refused sends instead of throwing', async () => {
    const problems: RelayProblem[] = []
    let mode: 'reject' | 'refuse' | 'throw' = 'reject'
    const { adapter } = make(() => {
      if (mode === 'throw') {
        throw new Error('sync failure')
      }
      return mode === 'reject'
        ? Promise.reject(new Error('offline'))
        : Promise.resolve({ ok: false, status: 404 })
    }, problems)
    const connection = adapter.connect(() => undefined)
    connection.send({ type: 'back' })
    await Promise.resolve()
    await Promise.resolve()
    mode = 'refuse'
    connection.send({ type: 'back' })
    await Promise.resolve()
    await Promise.resolve()
    mode = 'throw'
    expect(() => connection.send({ type: 'back' })).not.toThrow()
    expect(problems).toEqual([
      { kind: 'send', message: 'offline' },
      { kind: 'send', message: 'command refused (404)' },
      { kind: 'send', message: 'sync failure' },
    ])
  })

  it('reports an interrupted stream and keeps the source open for its own reconnect', () => {
    const { adapter, problems } = make()
    adapter.connect(() => undefined)
    const [source] = FakeSource.instances
    source.onerror?.({})
    expect(problems).toEqual([{ kind: 'stream', message: 'event stream interrupted' }])
    expect(source.closed).toBe(false)
  })

  it('closes the source on disconnect and stops delivering and sending', async () => {
    const { adapter, calls } = make()
    const received: DevtoolsEvent[] = []
    const connection = adapter.connect(e => received.push(e))
    const [source] = FakeSource.instances
    connection.disconnect()
    expect(source.closed).toBe(true)
    source.emit(JSON.stringify(event(1)))
    connection.send({ type: 'back' })
    await Promise.resolve()
    expect(received).toEqual([])
    expect(calls).toEqual([])
  })

  it('carries the host features and storage, and survives a failing problem observer', () => {
    const highlight = jest.fn()
    const adapter = createRelayAdapter({
      eventsUrl: 'e',
      commandsUrl: 'c',
      EventSource: FakeSource,
      highlight,
      colorScheme: 'dark',
      onProblem: () => {
        throw new Error('observer')
      },
    })
    adapter.highlight?.('0.1')
    expect(highlight).toHaveBeenCalledWith('0.1')
    expect(adapter.colorScheme).toBe('dark')
    expect(adapter.resolveFrames).toBeUndefined()
    const unsubscribe = jest.fn()
    const onColorSchemeChange = jest.fn(() => unsubscribe)
    const themed = createRelayAdapter({
      eventsUrl: 'e',
      commandsUrl: 'c',
      EventSource: FakeSource,
      onColorSchemeChange,
    })
    const listener = (): void => undefined
    themed.onColorSchemeChange?.(listener)()
    expect(onColorSchemeChange).toHaveBeenCalledWith(listener)
    expect(unsubscribe).toHaveBeenCalled()
    const resolveFrames = jest.fn(() => Promise.resolve([null]))
    const mapping = createRelayAdapter({
      eventsUrl: 'e',
      commandsUrl: 'c',
      EventSource: FakeSource,
      resolveFrames,
      openInEditor: () => undefined,
    })
    void mapping.resolveFrames?.([{ file: 'app.js', line: 3 }])
    expect(resolveFrames).toHaveBeenCalledWith([{ file: 'app.js', line: 3 }])
    expect(mapping.openInEditor).toBeDefined()
    adapter.storage.set('k', 'v')
    expect(adapter.storage.get('k')).toBe('v')
    adapter.connect(() => undefined)
    expect(() => FakeSource.instances[0].onerror?.({})).not.toThrow()
  })

  it('reports a missing EventSource and fetch', () => {
    const problems: RelayProblem[] = []
    const saved = { es: (globalThis as { EventSource?: unknown }).EventSource, f: globalThis.fetch }
    delete (globalThis as { EventSource?: unknown }).EventSource
    ;(globalThis as { fetch?: unknown }).fetch = undefined
    try {
      const connection = createRelayAdapter({
        eventsUrl: 'e',
        commandsUrl: 'c',
        onProblem: p => problems.push(p),
      }).connect(() => undefined)
      connection.send({ type: 'back' })
      connection.disconnect()
    } finally {
      ;(globalThis as { EventSource?: unknown }).EventSource = saved.es
      ;(globalThis as { fetch?: unknown }).fetch = saved.f
    }
    expect(problems.map(p => p.message)).toEqual([
      'EventSource is not available',
      'fetch is not available',
    ])
  })
})

describe('session files in the host adapters', () => {
  /** A document with the two elements the browser's file features create. */
  const fakeDocument = () => {
    const appended: Record<string, unknown>[] = []
    const listeners = new Map<string, () => void>()
    const make = (): Record<string, unknown> => {
      const element: Record<string, unknown> = {
        hidden: false,
        removed: false,
        clicks: 0,
        click() {
          element.clicks = (element.clicks as number) + 1
        },
        remove() {
          element.removed = true
        },
        addEventListener(type: string, listener: () => void) {
          listeners.set(type, listener)
        },
      }
      return element
    }
    return {
      appended,
      fire: (type: string) => listeners.get(type)?.(),
      doc: {
        createElement: () => make(),
        body: {
          appendChild(element: Record<string, unknown>) {
            appended.push(element)
            return element
          },
        },
      } as unknown as FileDocument,
    }
  }

  it('saves by a download of the text under the given name', async () => {
    jest.useFakeTimers()
    const page = fakeDocument()
    const created: Blob[] = []
    const revoked: string[] = []
    const create = jest.spyOn(URL, 'createObjectURL').mockImplementation(blob => {
      created.push(blob as Blob)
      return 'blob:session'
    })
    const revoke = jest.spyOn(URL, 'revokeObjectURL').mockImplementation(url => {
      revoked.push(url)
    })
    try {
      void createBrowserFiles(page.doc).saveFile({
        name: 'run.wear-session.json',
        text: '{"a":1}',
      })
      expect(page.appended[0]).toMatchObject({
        href: 'blob:session',
        download: 'run.wear-session.json',
        clicks: 1,
        removed: true,
      })
      expect(created[0].type).toBe('application/json')
      await expect(created[0].text()).resolves.toBe('{"a":1}')
      jest.advanceTimersByTime(10_000)
      expect(revoked).toEqual(['blob:session'])
    } finally {
      create.mockRestore()
      revoke.mockRestore()
      jest.useRealTimers()
    }
  })

  it('opens through the file chooser, and resolves with nothing when it is cancelled', async () => {
    const page = fakeDocument()
    const files = createBrowserFiles(page.doc)
    const chosen = files.openFile()
    const input = page.appended[0]
    expect(input).toMatchObject({ type: 'file', accept: '.json,application/json', clicks: 1 })
    input.files = [{ name: 'a.json', text: () => Promise.resolve('{"x":1}') }]
    page.fire('change')
    await expect(chosen).resolves.toEqual({ name: 'a.json', text: '{"x":1}' })
    expect(input.removed).toBe(true)

    const cancelled = files.openFile()
    page.fire('cancel')
    await expect(cancelled).resolves.toBeUndefined()

    const unreadable = files.openFile()
    page.appended[2].files = [{ name: 'b.json', text: () => Promise.reject(new Error('gone')) }]
    page.fire('change')
    await expect(unreadable).rejects.toThrow('gone')
  })

  it('gives the page adapters no file features without a document, and passes a host’s own', () => {
    expect(createPageHookAdapter().saveFile).toBeUndefined()
    expect(createRelayAdapter({ eventsUrl: 'e', commandsUrl: 'c' }).openFile).toBeUndefined()
    const saveFile = jest.fn()
    const openFile = jest.fn()
    const adapter = createPageHookAdapter({ saveFile, openFile })
    expect(adapter.saveFile).toBe(saveFile)
    expect(adapter.openFile).toBe(openFile)
    const relay = createRelayAdapter({ eventsUrl: 'e', commandsUrl: 'c', saveFile })
    expect(relay.saveFile).toBe(saveFile)
    expect(relay.openFile).toBeUndefined()
  })

  it('uses the browser’s file features in a page unless the host turns them off', () => {
    const page = fakeDocument()
    const scope = globalThis as { document?: unknown }
    scope.document = page.doc
    try {
      expect(typeof createPageHookAdapter().saveFile).toBe('function')
      expect(typeof createRelayAdapter({ eventsUrl: 'e', commandsUrl: 'c' }).openFile).toBe(
        'function',
      )
      expect(createPageHookAdapter({ files: false }).saveFile).toBeUndefined()
      expect(
        createRelayAdapter({ eventsUrl: 'e', commandsUrl: 'c', files: false }).openFile,
      ).toBeUndefined()
    } finally {
      delete scope.document
    }
  })

  it('answers frames from a saved table in playback, and leaves unknown positions as printed', async () => {
    const mapped = { file: 'app/app.js', line: 3, column: 1, inProject: true }
    const adapter = createPlaybackAdapter([], {
      frames: [
        { file: 'http://h/__wear/app.js', line: 10, column: 2, resolved: mapped },
        { file: 'app.js', line: 4, resolved: null },
      ],
    })
    await expect(
      adapter.resolveFrames?.([
        { file: 'http://h/__wear/app.js', line: 10, column: 2 },
        { file: 'app.js', line: 4 },
        { file: 'app.js', line: 5 },
      ]),
    ).resolves.toEqual([mapped, null, undefined])
    expect(createPlaybackAdapter([]).resolveFrames).toBeUndefined()
  })

  it('records an editor open in playback and passes it to the host', async () => {
    const openInEditor = jest.fn().mockResolvedValue({ message: 'opened' })
    const adapter = createPlaybackAdapter([], { openInEditor })
    await expect(adapter.openInEditor?.('app/app.js', 3, 1)).resolves.toEqual({
      message: 'opened',
    })
    expect(openInEditor).toHaveBeenCalledWith('app/app.js', 3, 1)
    expect(adapter.opened).toEqual([{ file: 'app/app.js', line: 3, column: 1 }])
  })
})
