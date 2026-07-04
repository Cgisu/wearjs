import { BridgeGlobals, BridgeRequest, createNativeBridge, NativeBridge } from './bridge'
import { BridgeNotFoundError, WearError } from './errors'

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
