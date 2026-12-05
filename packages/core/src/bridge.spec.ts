import { fakeHost, type HostRequest } from '../../../test-support/fake-host'
import {
  BridgeGlobals,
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
import { setErrorReporter } from './report'
import { WEAR_VERSIONS } from './versions'

interface Posted {
  callbackId: string
  plugin: string
  method: string
  argsJson: string
}

describe('NativeBridge', () => {
  const makeBridge = () => {
    const posted: Posted[] = []
    const bridge = new NativeBridge({
      post: (callbackId, plugin, method, argsJson) =>
        posted.push({ callbackId, plugin, method, argsJson }),
    })
    return { bridge, posted }
  }

  it('posts four strings and resolves with the parsed response', async () => {
    const { bridge, posted } = makeBridge()
    const call = bridge.call('Haptics', 'play', { type: 'success' })

    expect(posted).toEqual([
      {
        callbackId: 'Haptics.play.1',
        plugin: 'Haptics',
        method: 'play',
        argsJson: '{"type":"success"}',
      },
    ])

    bridge.handleResponse(posted[0].callbackId, JSON.stringify({ played: true }))
    await expect(call).resolves.toEqual({ played: true })
  })

  it('sends the arguments as JSON.stringify writes them, and {} when there are none', () => {
    const { bridge, posted } = makeBridge()
    const args = { text: 'a\u2028b\u2029c \ud83d\ude00 \u0000 "q" \\ </script>' }
    void bridge.call('Speech', 'speak', args)
    void bridge.call('Storage', 'clear')
    expect(posted[0].argsJson).toBe(JSON.stringify(args))
    expect(posted[0].argsJson).not.toContain('\u0000')
    expect(posted[1].argsJson).toBe('{}')
  })

  it('resolves undefined for a success without data', async () => {
    const { bridge, posted } = makeBridge()
    const call = bridge.call('Storage', 'clear')
    bridge.handleResponse(posted[0].callbackId)
    await expect(call).resolves.toBeUndefined()
  })

  it('rejects with the code and the message of a failure', async () => {
    const { bridge, posted } = makeBridge()
    const call = bridge.call('Location', 'getCurrentPosition')
    bridge.handleResponse(posted[0].callbackId, undefined, 'PERMISSION_DENIED', 'Location failed')
    await expect(call).rejects.toMatchObject({
      message: 'Location failed',
      code: 'PERMISSION_DENIED',
      plugin: 'Location',
      method: 'getCurrentPosition',
    })
    await expect(call).rejects.toBeInstanceOf(WearError)
  })

  it('reads a failure from its code alone: an empty or missing message is still a failure', async () => {
    const { bridge, posted } = makeBridge()
    const empty = bridge.call('Storage', 'get')
    const missing = bridge.call('Storage', 'set')
    bridge.handleResponse(posted[0].callbackId, undefined, 'NATIVE_ERROR', '')
    bridge.handleResponse(posted[1].callbackId, undefined, 'TIMEOUT')
    await expect(empty).rejects.toMatchObject({ code: 'NATIVE_ERROR', message: '' })
    await expect(missing).rejects.toMatchObject({ code: 'TIMEOUT', message: '' })
  })

  it('rejects with INVALID_RESPONSE for a code outside the bridge codes', async () => {
    const { bridge, posted } = makeBridge()
    const unknown = bridge.call('Storage', 'get')
    const local = bridge.call('Storage', 'set')
    const empty = bridge.call('Storage', 'remove')
    bridge.handleResponse(posted[0].callbackId, undefined, 'SOMETHING_ELSE', 'odd')
    bridge.handleResponse(posted[1].callbackId, undefined, 'INCOMPATIBLE_SHELL', 'odd')
    bridge.handleResponse(posted[2].callbackId, undefined, '', 'odd')
    await expect(unknown).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
      message: 'Malformed response for Storage.get.1: unknown code SOMETHING_ELSE',
      plugin: 'Storage',
      method: 'get',
    })
    await expect(local).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })
    await expect(empty).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })
  })

  it('treats an answer without a code as a success, whatever the message', async () => {
    const { bridge, posted } = makeBridge()
    const call = bridge.call('Storage', 'get')
    bridge.handleResponse(posted[0].callbackId, '{"value":"1"}', undefined, 'ignored')
    await expect(call).resolves.toEqual({ value: '1' })
  })

  it('rejects on malformed response JSON', async () => {
    const { bridge, posted } = makeBridge()
    const call = bridge.call('Storage', 'get')
    bridge.handleResponse(posted[0].callbackId, '{nope')
    await expect(call).rejects.toMatchObject({ code: 'INVALID_RESPONSE' })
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
    expect(() => bridge.handleResponse('missing', undefined, 'NATIVE_ERROR', 'x')).not.toThrow()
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
    const requests: HostRequest[] = []
    const globals: BridgeGlobals = {
      WearWatchosBridge: fakeHost(request => requests.push(request)),
    }
    const bridge = createNativeBridge(globals, 'watchos')
    const call = bridge.call('Storage', 'get', { key: 'a' })

    expect(requests[0]).toMatchObject({ plugin: 'Storage', method: 'get', argsJson: '{"key":"a"}' })

    globals.__wearNativeResponse?.(requests[0].callbackId, JSON.stringify({ value: '1' }))
    await expect(call).resolves.toEqual({ value: '1' })
  })

  it('passes a failure to the call in the order callbackId, data, code, message', async () => {
    const requests: HostRequest[] = []
    const globals: BridgeGlobals = {
      WearAndroidBridge: fakeHost(request => requests.push(request)),
    }
    const bridge = createNativeBridge(globals, 'wearos')
    const call = bridge.call('Motion', 'startUpdates')
    globals.__wearNativeResponse?.(requests[0].callbackId, undefined, 'UNAVAILABLE', 'no sensor')
    await expect(call).rejects.toMatchObject({ code: 'UNAVAILABLE', message: 'no sensor' })
  })

  it('uses the wearos host bridge and delivers host events', () => {
    const globals: BridgeGlobals = { WearAndroidBridge: fakeHost(() => undefined) }
    const bridge = createNativeBridge(globals, 'wearos')
    const listener = jest.fn()
    bridge.addListener('Buttons', 'press', listener)

    globals.__wearNativeEvent?.('Buttons', 'press', JSON.stringify({ id: 'crown' }))
    expect(listener).toHaveBeenCalledWith({ id: 'crown' })
  })

  it("installs the reporter the bootstrap hands a timer callback's error to", () => {
    const globals: BridgeGlobals = { WearWatchosBridge: fakeHost(() => undefined) }
    createNativeBridge(globals, 'watchos')
    const reports: [unknown, string][] = []
    setErrorReporter((error, context) => reports.push([error, context]))
    try {
      const error = new Error('thrown by a timer')
      globals.__wearReportError?.(error, 'timer callback')
      expect(reports).toEqual([[error, 'timer callback']])
    } finally {
      setErrorReporter()
    }
  })

  it('throws when no host bridge exists for the platform', () => {
    expect(() => createNativeBridge({}, 'watchos')).toThrow(BridgeNotFoundError)
    expect(() => createNativeBridge({}, 'wearos')).toThrow(BridgeNotFoundError)
    expect(() =>
      createNativeBridge({ WearWatchosBridge: fakeHost(() => undefined) }, 'dev'),
    ).toThrow(BridgeNotFoundError)
  })

  it.each([[BRIDGE_VERSION - 1], [BRIDGE_VERSION + 1], [String(BRIDGE_VERSION)], [null]])(
    'refuses a shell that speaks bridge protocol %p, and tells it first',
    version => {
      const host = fakeHost(() => undefined, version)
      const globals: BridgeGlobals = { WearWatchosBridge: host }
      let caught: unknown
      try {
        createNativeBridge(globals, 'watchos')
      } catch (error) {
        caught = error
      }
      expect(caught).toBeInstanceOf(WearError)
      expect(caught).toMatchObject({
        code: 'INCOMPATIBLE_SHELL',
        message:
          `The app script speaks bridge protocol ${BRIDGE_VERSION} and the native shell speaks ${String(version)}. ` +
          'They were built by different wear.js versions: install one version of every @wearjs package, run "wear sync" and build the app again.',
      })
      expect(host.incompatibleCalls).toEqual([['bridge', String(BRIDGE_VERSION)]])
      expect(globals.__wearNativeResponse).toBeUndefined()
    },
  )

  it('refuses a shell that declares no version, or has no incompatible operation', () => {
    const silent: BridgeGlobals = { WearAndroidBridge: { postMessage: () => undefined } }
    expect(() => createNativeBridge(silent, 'wearos')).toThrow(
      'The app script speaks bridge protocol 2 and the native shell speaks undefined.',
    )
    const older: BridgeGlobals = {
      WearAndroidBridge: { version: 1, postMessage: () => undefined },
    }
    expect(() => createNativeBridge(older, 'wearos')).toThrow(
      expect.objectContaining({ code: 'INCOMPATIBLE_SHELL' }),
    )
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
    const posted: { callbackId: string; args: unknown }[] = []
    return {
      bridge: new NativeBridge({
        post: (callbackId, _plugin, _method, argsJson) =>
          posted.push({ callbackId, args: JSON.parse(argsJson) }),
      }),
      posted,
    }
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
    bridge.handleResponse(posted[0].callbackId, undefined, 'NATIVE_ERROR', 'not found')
    await expect(call).rejects.toThrow('not found')

    expect(bridgeEvents()[1]).toMatchObject({ phase: 'response', error: 'not found' })
  })

  it('records the code a failed call rejects with, and none for a success', async () => {
    const { bridge, posted } = make()
    const answers: [string | undefined, string, string?][] = [
      ['PERMISSION_DENIED', '', 'denied'],
      ['MELTED', '', 'a code no shell sends'],
      [undefined, '{nope'],
      [undefined, '{}'],
    ]
    const calls = answers.map(() =>
      bridge.call('Storage', 'get').catch((error: WearError) => error),
    )
    answers.forEach(([code, data, message], i) =>
      bridge.handleResponse(posted[i].callbackId, data === '' ? undefined : data, code, message),
    )
    const settled = await Promise.all(calls)
    expect(settled.map(value => (value instanceof WearError ? value.code : 'ok'))).toEqual([
      'PERMISSION_DENIED',
      'INVALID_RESPONSE',
      'INVALID_RESPONSE',
      'ok',
    ])
    const responses = bridgeEvents().filter(event => event.phase === 'response')
    expect(responses.map(event => event.code)).toEqual([
      'PERMISSION_DENIED',
      'INVALID_RESPONSE',
      'INVALID_RESPONSE',
      undefined,
    ])
    expect(Object.keys(responses[3])).not.toContain('code')
    expect(responses.some(event => 'simulated' in event)).toBe(false)
  })

  it('records TIMEOUT as the code of a call that timed out', async () => {
    jest.useFakeTimers()
    try {
      const { bridge } = make()
      const call = bridge.call('Storage', 'get', {}, { timeoutMs: 500 })
      jest.advanceTimersByTime(600)
      await expect(call).rejects.toMatchObject({ code: 'TIMEOUT' })
      expect(bridgeEvents()[1]).toMatchObject({
        phase: 'response',
        error: 'timed out',
        code: 'TIMEOUT',
      })
    } finally {
      jest.useRealTimers()
    }
  })

  it('records a redacted call without its arguments and result', async () => {
    const { bridge, posted } = make()
    const call = bridge.call('SignIn', 'signInWithPassword', { hint: 'a' }, { redact: true })
    expect(posted[0].args).toEqual({ hint: 'a' })
    bridge.handleResponse(posted[0].callbackId, JSON.stringify({ password: 'secret' }))
    await expect(call).resolves.toEqual({ password: 'secret' })
    const failed = bridge.call('SignIn', 'signInWithWeb', { clientId: 'c' }, { redact: true })
    bridge.handleResponse(
      posted[1].callbackId,
      undefined,
      'CANCELLED',
      'SignIn.signInWithWeb failed: cancelled',
    )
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
    expect(events.map(event => event.redacted)).toEqual([true, true, true, true])
  })

  it('marks no event of a call made without redact', async () => {
    const { bridge, posted } = make()
    const call = bridge.call('Storage', 'get', { key: 'goal' })
    bridge.handleResponse(posted[0].callbackId, JSON.stringify({ value: '5' }))
    await call
    expect(bridgeEvents().map(event => 'redacted' in event)).toEqual([false, false])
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
    ;(globalThis as BridgeGlobals).WearWatchosBridge = fakeHost(() => undefined)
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
  const globals = globalThis as BridgeGlobals
  afterEach(() => {
    resetBridge()
    resetPlatform()
    delete globals.WearWatchosBridge
  })

  it('takes its version from WEAR_VERSIONS', () => {
    expect(BRIDGE_VERSION).toBe(WEAR_VERSIONS.bridge)
    expect(BRIDGE_VERSION).toBe(2)
  })

  it('reports no shell version without a bridge object', () => {
    setPlatform('watchos')
    expect(getBridgeInfo()).toEqual({ version: BRIDGE_VERSION, shellVersion: undefined })
  })

  it('reports the version of the platform bridge object', () => {
    globals.WearWatchosBridge = fakeHost(() => undefined, 7)
    setPlatform('watchos')
    expect(getBridgeInfo()).toEqual({ version: BRIDGE_VERSION, shellVersion: 7 })
    globals.WearWatchosBridge = fakeHost(() => undefined, 'two')
    expect(getBridgeInfo().shellVersion).toBeUndefined()
  })

  it('makes getBridge fail on every call while the shell speaks another version', () => {
    const host = fakeHost(() => undefined, BRIDGE_VERSION + 1)
    globals.WearWatchosBridge = host
    setPlatform('watchos')
    expect(() => getBridge()).toThrow(expect.objectContaining({ code: 'INCOMPATIBLE_SHELL' }))
    expect(() => getBridge()).toThrow(expect.objectContaining({ code: 'INCOMPATIBLE_SHELL' }))
    expect(host.incompatibleCalls).toHaveLength(2)
  })
})
