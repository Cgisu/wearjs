import {
  BridgeGlobals,
  resetBridge,
  resetPlatform,
  setErrorReporter,
  setPlatform,
} from '@wearjs/core'
import {
  BridgePhoneLink,
  DevPhoneLink,
  MAX_PAYLOAD_BYTES,
  UNREACHABLE_MESSAGE,
  PhoneLink,
  type PhoneMessage,
  type ReachabilityState,
} from './index'

afterEach(() => {
  resetPlatform()
  resetBridge()
  delete (globalThis as BridgeGlobals).WearAndroidBridge
  delete (globalThis as BridgeGlobals).WearWatchosBridge
})

describe('DevPhoneLink', () => {
  it('records sends and the latest context, and reports reachability', async () => {
    const dev = new DevPhoneLink()
    await expect(dev.isReachable()).resolves.toEqual({ reachable: false })
    // As on a watch, a message needs a reachable phone; context does not.
    await expect(dev.send({ message: { kind: 'ping' } })).rejects.toThrow(UNREACHABLE_MESSAGE)
    expect(dev.sent).toEqual([])
    dev.reachable = true

    await dev.send({ message: { kind: 'ping', n: 1 } })
    await dev.send({ message: { kind: 'ping', n: 2 } })
    expect(dev.sent).toEqual([
      { kind: 'ping', n: 1 },
      { kind: 'ping', n: 2 },
    ])

    // Context is coalesced: only the most recent survives.
    await dev.updateContext({ context: { hr: 70 } })
    await dev.updateContext({ context: { hr: 72 } })
    expect(dev.context).toEqual({ hr: 72 })

    await expect(dev.isReachable()).resolves.toEqual({ reachable: true })
  })

  it('rejects what the transports cannot carry', async () => {
    const dev = new DevPhoneLink()
    dev.reachable = true
    for (const bad of [null, 'text', 3, ['a']]) {
      await expect(dev.send({ message: bad as never })).rejects.toThrow(
        'PhoneLink.send needs a message that is a JSON object',
      )
    }
    await expect(dev.updateContext({ context: [] as never })).rejects.toThrow(
      'PhoneLink.updateContext needs a context that is a JSON object',
    )
    // The limit counts UTF-8 bytes: 'é' is two, an emoji four.
    const fits = { t: 'x'.repeat(MAX_PAYLOAD_BYTES - '{"t":""}'.length) }
    await expect(dev.send({ message: fits })).resolves.toBeUndefined()
    const over = { t: 'é'.repeat(MAX_PAYLOAD_BYTES / 2) }
    await expect(dev.updateContext({ context: over })).rejects.toThrow(
      `PhoneLink.updateContext failed: the context is ${MAX_PAYLOAD_BYTES + 8} bytes as JSON; the limit is ${MAX_PAYLOAD_BYTES}`,
    )
    const emoji = { t: '\u{1F600}'.repeat(MAX_PAYLOAD_BYTES / 4) }
    await expect(dev.send({ message: emoji })).rejects.toThrow(
      `the message is ${MAX_PAYLOAD_BYTES + 8} bytes`,
    )
  })

  it('delivers simulated phone events to listeners and stops on remove', async () => {
    const dev = new DevPhoneLink()
    const messages: PhoneMessage[] = []
    const reach: ReachabilityState[] = []

    const handle = await dev.addListener('message', data => messages.push(data))
    await dev.addListener('reachabilityChange', data => reach.push(data))

    dev.emit('message', { kind: 'sync', items: 3 })
    dev.emit('reachabilityChange', { reachable: true })
    expect(messages).toEqual([{ kind: 'sync', items: 3 }])
    expect(reach).toEqual([{ reachable: true }])

    handle.remove()
    dev.emit('message', { kind: 'after-remove' })
    expect(messages).toHaveLength(1)
  })
})

// registerPlugin resolves an implementation once and caches it, so the
// PhoneLink singleton is exercised in exactly one test (registry selection).
// The bridge mechanics use fresh BridgePhoneLink instances, mirroring how
// the storage suite uses `new DevStorage()` directly.
describe('PhoneLink registry', () => {
  it('routes the singleton through the native bridge on a watch platform', async () => {
    const messages: string[] = []
    ;(globalThis as BridgeGlobals).WearAndroidBridge = {
      postMessage: message => messages.push(message),
    }
    setPlatform('wearos')

    const call = PhoneLink.send({ message: { kind: 'open', screen: 'detail' } })
    await new Promise(resolve => setTimeout(resolve, 0)) // registry resolves lazily
    const request = JSON.parse(messages[0])
    expect(request).toMatchObject({
      plugin: 'PhoneLink',
      method: 'send',
      args: { message: { kind: 'open', screen: 'detail' } },
    })
    ;(globalThis as BridgeGlobals).__wearNativeResponse?.(request.callbackId)
    await expect(call).resolves.toBeUndefined()
  })
})

describe('queued messages', () => {
  const flush = () => new Promise(resolve => setTimeout(resolve, 0))

  /** A shell stand-in: answers takeQueued from an inbox and removes acknowledged ids. */
  const fakeShell = (inbox: { id: string; message: PhoneMessage }[]) => {
    const calls: { method: string; args: unknown }[] = []
    ;(globalThis as BridgeGlobals).WearWatchosBridge = {
      postMessage: raw => {
        const request = JSON.parse(raw)
        calls.push({ method: request.method, args: request.args })
        let result: unknown
        if (request.method === 'takeQueued') result = { messages: inbox.slice() }
        if (request.method === 'ackQueued') {
          for (const id of request.args.ids) {
            const index = inbox.findIndex(entry => entry.id === id)
            if (index >= 0) inbox.splice(index, 1)
          }
        }
        setTimeout(() =>
          (globalThis as BridgeGlobals).__wearNativeResponse?.(
            request.callbackId,
            result === undefined ? undefined : JSON.stringify(result),
          ),
        )
      },
    }
    setPlatform('watchos')
    return calls
  }

  it('hands queued messages to a new message listener in order, then acknowledges them', async () => {
    const inbox = [
      { id: '1796157000000-aaaaaaaa', message: { n: 1 } },
      { id: '1796157000001-bbbbbbbb', message: { n: 2 } },
    ]
    const calls = fakeShell(inbox)
    const received: PhoneMessage[] = []
    await new BridgePhoneLink().addListener('message', data => received.push(data))
    for (let i = 0; i < 5; i++) await flush()
    expect(received).toEqual([{ n: 1 }, { n: 2 }])
    expect(calls.map(call => call.method)).toEqual(['takeQueued', 'ackQueued'])
    expect(calls[1].args).toEqual({
      ids: ['1796157000000-aaaaaaaa', '1796157000001-bbbbbbbb'],
    })
    expect(inbox).toEqual([])
  })

  it('pulls again when the shell signals that a queued message arrived', async () => {
    const inbox: { id: string; message: PhoneMessage }[] = []
    const calls = fakeShell(inbox)
    const received: PhoneMessage[] = []
    await new BridgePhoneLink().addListener('message', data => received.push(data))
    for (let i = 0; i < 5; i++) await flush()
    expect(received).toEqual([])
    inbox.push({ id: '1796157000002-cccccccc', message: { late: true } })
    ;(globalThis as BridgeGlobals).__wearNativeEvent?.('PhoneLink', 'queued', '{}')
    for (let i = 0; i < 5; i++) await flush()
    expect(received).toEqual([{ late: true }])
    expect(calls.filter(call => call.method === 'ackQueued')).toHaveLength(1)
  })

  it('reports a pull of queued messages that fails', async () => {
    const reported: [string, string][] = []
    setErrorReporter((error, context) => reported.push([(error as Error).message, context]))
    ;(globalThis as BridgeGlobals).WearWatchosBridge = {
      postMessage: raw => {
        const request = JSON.parse(raw)
        setTimeout(() =>
          (globalThis as BridgeGlobals).__wearNativeResponse?.(
            request.callbackId,
            undefined,
            'queue unreadable',
          ),
        )
      },
    }
    setPlatform('watchos')
    try {
      await new BridgePhoneLink().addListener('message', () => undefined)
      for (let i = 0; i < 3; i++) await flush()
      ;(globalThis as BridgeGlobals).__wearNativeEvent?.('PhoneLink', 'queued', '{}')
      for (let i = 0; i < 3; i++) await flush()
      expect(reported).toEqual([
        ['queue unreadable', 'PhoneLink queued messages'],
        ['queue unreadable', 'PhoneLink queued messages'],
      ])
    } finally {
      setErrorReporter()
    }
  })

  it('leaves queued messages in the shell while nothing listens for messages', async () => {
    const inbox = [{ id: '1796157000003-dddddddd', message: { n: 3 } }]
    const calls = fakeShell(inbox)
    await new BridgePhoneLink().addListener('context', () => undefined)
    ;(globalThis as BridgeGlobals).__wearNativeEvent?.('PhoneLink', 'queued', '{}')
    for (let i = 0; i < 5; i++) await flush()
    expect(calls.map(call => call.method)).toEqual([])
    expect(inbox).toHaveLength(1)
  })

  it('queues a transfer after checking the payload, and records it in development', async () => {
    const calls = fakeShell([])
    await expect(new BridgePhoneLink().transfer({ message: [] as never })).rejects.toThrow(
      'PhoneLink.transfer needs a message that is a JSON object',
    )
    const pending = new BridgePhoneLink().transfer({ message: { kind: 'lap', n: 4 } })
    await flush()
    expect(calls[0]).toEqual({ method: 'transfer', args: { message: { kind: 'lap', n: 4 } } })
    await pending
    const dev = new DevPhoneLink()
    await dev.transfer({ message: { offline: true } })
    expect(dev.transferred).toEqual([{ offline: true }])
  })
})

describe('BridgePhoneLink', () => {
  it('resolves isReachable from the native response', async () => {
    const messages: string[] = []
    ;(globalThis as BridgeGlobals).WearWatchosBridge = {
      postMessage: message => messages.push(message),
    }
    setPlatform('watchos')

    const call = new BridgePhoneLink().isReachable()
    await new Promise(resolve => setTimeout(resolve, 0))
    const request = JSON.parse(messages[0])
    expect(request).toMatchObject({ plugin: 'PhoneLink', method: 'isReachable' })
    ;(globalThis as BridgeGlobals).__wearNativeResponse?.(
      request.callbackId,
      JSON.stringify({ reachable: true }),
    )
    await expect(call).resolves.toEqual({ reachable: true })
  })

  it('checks a payload before it reaches the shell', async () => {
    const messages: string[] = []
    ;(globalThis as BridgeGlobals).WearWatchosBridge = {
      postMessage: message => messages.push(message),
    }
    setPlatform('watchos')
    const link = new BridgePhoneLink()
    await expect(link.send({ message: { t: 'x'.repeat(MAX_PAYLOAD_BYTES) } })).rejects.toThrow(
      'the limit is 65536',
    )
    await expect(link.updateContext({ context: null as never })).rejects.toThrow(
      'needs a context that is a JSON object',
    )
    expect(messages).toEqual([])
  })

  it('routes native events to addListener subscribers', async () => {
    ;(globalThis as BridgeGlobals).WearAndroidBridge = {
      postMessage: () => undefined,
    }
    setPlatform('wearos')

    const received: PhoneMessage[] = []
    // Subscribing creates the shared bridge and installs __wearNativeEvent.
    await new BridgePhoneLink().addListener('message', data => received.push(data))
    ;(globalThis as BridgeGlobals).__wearNativeEvent?.(
      'PhoneLink',
      'message',
      JSON.stringify({ kind: 'reply', ok: true }),
    )
    expect(received).toEqual([{ kind: 'reply', ok: true }])
  })
})

describe('error codes and handles', () => {
  it('rejects an unreachable send with UNAVAILABLE and a bad payload with INVALID_ARGUMENT', async () => {
    const dev = new DevPhoneLink()
    await expect(dev.send({ message: { a: 1 } })).rejects.toMatchObject({
      code: 'UNAVAILABLE',
      message: UNREACHABLE_MESSAGE,
    })
    await expect(dev.send({ message: [] as never })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
      plugin: 'PhoneLink',
      method: 'send',
    })
  })

  it('removes a message listener synchronously', async () => {
    ;(globalThis as BridgeGlobals).WearWatchosBridge = { postMessage: () => undefined }
    setPlatform('watchos')
    try {
      const handle = await new BridgePhoneLink().addListener('message', () => undefined)
      expect(handle.remove()).toBeUndefined()
    } finally {
      delete (globalThis as BridgeGlobals).WearWatchosBridge
    }
  })
})
