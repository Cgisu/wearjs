import {
  BridgeGlobals,
  BridgeRequest,
  createNativeBridge,
  getBridge,
  getBridgeInfo,
  BRIDGE_VERSION,
  NativeBridge,
  REDACTED,
  resetBridge,
} from './bridge'
import { resetDevtools } from './devtools/hook'
import { BridgeNotFoundError, WearError } from './errors'
import { resetPlatform, setPlatform } from './platform'

describe('NativeBridge', () => {
  const makeBridge = () => {
    const posted: BridgeRequest[] = []
    const bridge = new NativeBridge({ post: json => posted.push(JSON.parse(json)) })
    return { bridge, posted }
  }

  it('posts a JSON request and resolves with the parsed response', async () => {
    const { bridge, posted } = makeBridge()
    const call = bridge.call('Haptics', 'play', { type: 'success' })

    expect(posted).toHaveLength(1)
    expect(posted[0]).toMatchObject({
      plugin: 'Haptics',
      method: 'play',
      args: { type: 'success' },
    })

    bridge.handleResponse(posted[0].callbackId, JSON.stringify({ played: true }))
    await expect(call).resolves.toEqual({ played: true })
  })

  it('resolves undefined for empty responses', async () => {
    const { bridge, posted } = makeBridge()
    const call = bridge.call('Storage', 'clear')
    bridge.handleResponse(posted[0].callbackId)
    await expect(call).resolves.toBeUndefined()
  })

  it('rejects when the host reports an error', async () => {
    const { bridge, posted } = makeBridge()
    const call = bridge.call('Storage', 'get')
    bridge.handleResponse(posted[0].callbackId, undefined, 'not found')
    await expect(call).rejects.toThrow('not found')
  })

  it('rejects with the code the host sends, and NATIVE_ERROR for none or an unknown one', async () => {
    const { bridge, posted } = makeBridge()
    const coded = bridge.call('Location', 'getCurrentPosition')
    const plain = bridge.call('Storage', 'get')
    const unknown = bridge.call('Storage', 'set')
    bridge.handleResponse(posted[0].callbackId, undefined, 'Location failed', 'PERMISSION_DENIED')
    bridge.handleResponse(posted[1].callbackId, undefined, 'not found')
    bridge.handleResponse(posted[2].callbackId, undefined, 'odd', 'SOMETHING_ELSE')
    await expect(coded).rejects.toMatchObject({
      message: 'Location failed',
      code: 'PERMISSION_DENIED',
      plugin: 'Location',
      method: 'getCurrentPosition',
    })
    await expect(plain).rejects.toMatchObject({ code: 'NATIVE_ERROR', plugin: 'Storage' })
    await expect(unknown).rejects.toMatchObject({ message: 'odd', code: 'NATIVE_ERROR' })
    await expect(plain).rejects.toBeInstanceOf(WearError)
  })

  it('rejects on malformed response JSON', async () => {
    const { bridge, posted } = makeBridge()
    const call = bridge.call('Storage', 'get')
    bridge.handleResponse(posted[0].callbackId, '{nope')
    await expect(call).rejects.toBeInstanceOf(WearError)
  })

  it('rejects with TIMEOUT when the host never answers', async () => {
    jest.useFakeTimers()
    const { bridge } = makeBridge()
    const call = bridge.call('Storage', 'get', {}, { timeoutMs: 500 })
    jest.advanceTimersByTime(600)
    await expect(call).rejects.toMatchObject({ code: 'TIMEOUT' })
    jest.useRealTimers()
  })

  it('clears the timeout when the host answers in time', async () => {
    jest.useFakeTimers()
    const { bridge, posted } = makeBridge()
    const call = bridge.call('Storage', 'get', {}, { timeoutMs: 500 })
    bridge.handleResponse(posted[0].callbackId, JSON.stringify({ value: 'x' }))
    jest.advanceTimersByTime(1000)
    await expect(call).resolves.toEqual({ value: 'x' })
    jest.useRealTimers()
  })

  it('ignores responses for unknown callback ids', () => {
    const { bridge } = makeBridge()
    expect(() => bridge.handleResponse('missing', '{}')).not.toThrow()
  })

  it('rejects when the transport throws', async () => {
    const bridge = new NativeBridge({
      post: () => {
        throw new Error('bridge gone')
      },
    })
    await expect(bridge.call('Storage', 'get')).rejects.toThrow('bridge gone')
  })

  it('routes native events to plugin listeners and detaches on remove', () => {
    const { bridge } = makeBridge()
    const listener = jest.fn()
    const handle = bridge.addListener('Sensors', 'heartRate', listener)

    bridge.handleEvent('Sensors', 'heartRate', JSON.stringify({ bpm: 72 }))
    expect(listener).toHaveBeenCalledWith({ bpm: 72 })

    handle.remove()
    bridge.handleEvent('Sensors', 'heartRate', JSON.stringify({ bpm: 80 }))
    expect(listener).toHaveBeenCalledTimes(1)
  })
})

describe('createNativeBridge', () => {
  it('uses the watchos host bridge and installs the response globals', async () => {
    const messages: string[] = []
    const globals: BridgeGlobals = {
      WearWatchosBridge: { postMessage: message => messages.push(message) },
    }
    const bridge = createNativeBridge(globals, 'watchos')
    const call = bridge.call('Storage', 'get', { key: 'a' })

    const request = JSON.parse(messages[0]) as BridgeRequest
    expect(request.plugin).toBe('Storage')

    globals.__wearNativeResponse?.(request.callbackId, JSON.stringify({ value: '1' }))
    await expect(call).resolves.toEqual({ value: '1' })
  })

  it('uses the wearos host bridge and delivers host events', () => {
    const globals: BridgeGlobals = {
      WearAndroidBridge: { postMessage: () => undefined },
    }
    const bridge = createNativeBridge(globals, 'wearos')
    const listener = jest.fn()
    bridge.addListener('Buttons', 'press', listener)

    globals.__wearNativeEvent?.('Buttons', 'press', JSON.stringify({ id: 'crown' }))
    expect(listener).toHaveBeenCalledWith({ id: 'crown' })
  })

  it('throws when no host bridge exists for the platform', () => {
    expect(() => createNativeBridge({}, 'watchos')).toThrow(BridgeNotFoundError)
    expect(() => createNativeBridge({}, 'wearos')).toThrow(BridgeNotFoundError)
    expect(() =>
      createNativeBridge({ WearWatchosBridge: { postMessage: () => undefined } }, 'dev'),
    ).toThrow(BridgeNotFoundError)
  })
})

describe('NativeBridge developer-tools events', () => {
  const g = globalThis as { __WEAR_DEV__?: boolean; __WEAR_DEVTOOLS__?: unknown }
  type Hook = {
    buffered(): { type: string; [key: string]: unknown }[]
    send(command: unknown): void
  }
  const bridgeEvents = () =>
    (g.__WEAR_DEVTOOLS__ as Hook).buffered().filter(event => event.type === 'bridge')

  beforeEach(() => {
    g.__WEAR_DEV__ = true
  })
  afterEach(() => {
    resetDevtools()
    resetBridge()
    delete g.__WEAR_DEV__
    delete (globalThis as { WearWatchosBridge?: unknown }).WearWatchosBridge
  })

  const make = () => {
    const posted: BridgeRequest[] = []
    return { bridge: new NativeBridge({ post: json => posted.push(JSON.parse(json)) }), posted }
  }

  it('records a request and its successful response with a duration', async () => {
    const { bridge, posted } = make()
    const call = bridge.call('Haptics', 'play', { type: 'success' })
    bridge.handleResponse(posted[0].callbackId, JSON.stringify({ played: true }))
    await call

    const [request, response] = bridgeEvents()
    expect(request).toMatchObject({
      phase: 'request',
      plugin: 'Haptics',
      method: 'play',
      callbackId: posted[0].callbackId,
      args: { type: 'success' },
    })
    expect(response).toMatchObject({
      phase: 'response',
      plugin: 'Haptics',
      method: 'play',
      data: { played: true },
    })
    expect(typeof response.durationMs).toBe('number')
    expect(response.error).toBeUndefined()
  })

  it('records a failed response with its error', async () => {
    const { bridge, posted } = make()
    const call = bridge.call('Storage', 'get')
    bridge.handleResponse(posted[0].callbackId, undefined, 'not found')
    await expect(call).rejects.toThrow('not found')

    expect(bridgeEvents()[1]).toMatchObject({ phase: 'response', error: 'not found' })
  })

  it('records a redacted call without its arguments and result', async () => {
    const { bridge, posted } = make()
    const call = bridge.call('SignIn', 'signInWithPassword', { hint: 'a' }, { redact: true })
    expect(posted[0].args).toEqual({ hint: 'a' })
    bridge.handleResponse(posted[0].callbackId, JSON.stringify({ password: 'secret' }))
    await expect(call).resolves.toEqual({ password: 'secret' })
    const failed = bridge.call('SignIn', 'signInWithWeb', { clientId: 'c' }, { redact: true })
    bridge.handleResponse(posted[1].callbackId, undefined, 'SignIn.signInWithWeb failed: cancelled')
    await expect(failed).rejects.toThrow('cancelled')

    const events = bridgeEvents()
    expect(events.map(event => [event.phase, event.args, event.data, event.error])).toEqual([
      ['request', REDACTED, undefined, undefined],
      ['response', undefined, REDACTED, undefined],
      ['request', REDACTED, undefined, undefined],
      ['response', undefined, undefined, 'SignIn.signInWithWeb failed: cancelled'],
    ])
    expect(JSON.stringify(events)).not.toContain('secret')
    expect(typeof events[1].durationMs).toBe('number')
  })

  it('records a native event', () => {
    const { bridge } = make()
    bridge.handleEvent('Health', 'heartRate', JSON.stringify({ bpm: 70 }))

    expect(bridgeEvents()).toEqual([
      expect.objectContaining({
        phase: 'event',
        plugin: 'Health',
        event: 'heartRate',
        data: { bpm: 70 },
      }),
    ])
  })

  it('delivers emitPluginEvent like a native event', () => {
    ;(globalThis as { WearWatchosBridge?: unknown }).WearWatchosBridge = {
      postMessage: () => undefined,
    }
    setPlatform('watchos')
    const bridge = getBridge()
    resetPlatform()
    const listener = jest.fn()
    bridge.addListener('Health', 'heartRate', listener)

    ;(g.__WEAR_DEVTOOLS__ as Hook).send({
      type: 'emitPluginEvent',
      plugin: 'Health',
      event: 'heartRate',
      data: { bpm: 99 },
    })

    expect(listener).toHaveBeenCalledWith({ bpm: 99 })
    expect(bridgeEvents()[0]).toMatchObject({ phase: 'event', data: { bpm: 99 } })
  })

  it('records nothing when disabled', async () => {
    delete g.__WEAR_DEV__
    const { bridge, posted } = make()
    const call = bridge.call('Haptics', 'play')
    bridge.handleResponse(posted[0].callbackId)
    await call
    expect(g.__WEAR_DEVTOOLS__).toBeUndefined()
  })
})

describe('getBridgeInfo', () => {
  const g = globalThis as { __wearBridgeVersion?: unknown }
  afterEach(() => {
    delete g.__wearBridgeVersion
  })

  it('accepts a shell that declares no version', () => {
    expect(getBridgeInfo()).toEqual({
      version: BRIDGE_VERSION,
      shellVersion: undefined,
      compatible: true,
    })
  })

  it('reports a shell older than the runtime as incompatible', () => {
    g.__wearBridgeVersion = BRIDGE_VERSION - 1
    expect(getBridgeInfo()).toMatchObject({ shellVersion: BRIDGE_VERSION - 1, compatible: false })
    g.__wearBridgeVersion = BRIDGE_VERSION
    expect(getBridgeInfo().compatible).toBe(true)
    g.__wearBridgeVersion = 'two'
    expect(getBridgeInfo().shellVersion).toBeUndefined()
  })

  it('warns once in development when the shell is older', () => {
    const globals = globalThis as {
      __WEAR_DEV__?: unknown
      WearWatchosBridge?: unknown
    }
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      globals.__WEAR_DEV__ = true
      globals.WearWatchosBridge = { postMessage: () => undefined }
      g.__wearBridgeVersion = 0
      setPlatform('watchos')
      resetBridge()
      getBridge()
      getBridge()
      expect(warn).toHaveBeenCalledTimes(1)
      expect(String(warn.mock.calls[0][0])).toContain('bridge protocol 0')
    } finally {
      warn.mockRestore()
      resetBridge()
      resetPlatform()
      delete globals.__WEAR_DEV__
      delete globals.WearWatchosBridge
    }
  })
})
