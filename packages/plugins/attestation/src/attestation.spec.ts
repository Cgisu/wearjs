import {
  BridgeGlobals,
  REDACTED,
  resetBridge,
  resetPlatform,
  setPlatform,
  type WearError,
} from '@wearjs/core'
import { fakeHost } from '../../../../test-support/fake-host'
import {
  ATTESTATION_FAILURES,
  Attestation,
  BridgeAttestation,
  DevAttestation,
  MAX_CHALLENGE_LENGTH,
  MAX_CLIENT_DATA_LENGTH,
  MAX_KEY_ID_LENGTH,
  MAX_PROJECT_NUMBER_DIGITS,
  MIN_CHALLENGE_LENGTH,
} from './index'

const g = globalThis as BridgeGlobals & { __WEAR_DEV__?: boolean; __WEAR_DEVTOOLS__?: unknown }

afterEach(() => {
  resetPlatform()
  resetBridge()
  delete g.WearAndroidBridge
  delete g.WearWatchosBridge
})

const fakeShell = (
  platform: 'watchos' | 'wearos',
  results: Record<string, unknown> = {},
  errors: Record<string, WearError> = {},
) => {
  const calls: { method: string; args: unknown }[] = []
  const bridge = fakeHost(request => {
    calls.push({ method: request.method, args: request.args })
    const result = results[request.method]
    const error = errors[request.method]
    setTimeout(() =>
      error
        ? g.__wearNativeResponse?.(request.callbackId, undefined, error.code, error.message)
        : g.__wearNativeResponse?.(
            request.callbackId,
            result === undefined ? undefined : JSON.stringify(result),
          ),
    )
  })
  if (platform === 'watchos') g.WearWatchosBridge = bridge
  else g.WearAndroidBridge = bridge
  setPlatform(platform)
  return calls
}

const CHALLENGE = 'c'.repeat(MIN_CHALLENGE_LENGTH)

describe('BridgeAttestation', () => {
  // registerPlugin resolves once and caches, so the singleton is exercised here only.
  it('routes the singleton through the native bridge on a watch', async () => {
    const calls = fakeShell('watchos', { getAvailability: { supported: true } })
    await expect(Attestation.getAvailability()).resolves.toEqual({ supported: true })
    expect(calls).toEqual([{ method: 'getAvailability', args: {} }])
  })

  it('runs the watchOS flow: key, attestation, assertion, device token', async () => {
    const calls = fakeShell('watchos', {
      createKey: { keyId: 'k1' },
      attestKey: { attestation: 'YXR0' },
      assert: { platform: 'apple', token: 'YXNzZXJ0' },
      getDeviceToken: { token: 'ZGM=' },
    })
    const plugin = new BridgeAttestation()
    await expect(plugin.prepare()).resolves.toBeUndefined()
    await expect(plugin.createKey()).resolves.toEqual({ keyId: 'k1' })
    await expect(plugin.attestKey({ keyId: 'k1', challenge: CHALLENGE })).resolves.toEqual({
      attestation: 'YXR0',
    })
    await expect(plugin.assert({ keyId: 'k1', clientData: '{"c":"1"}' })).resolves.toEqual({
      platform: 'apple',
      token: 'YXNzZXJ0',
    })
    await expect(plugin.getDeviceToken()).resolves.toEqual({ token: 'ZGM=' })
    expect(calls).toEqual([
      { method: 'prepare', args: {} },
      { method: 'createKey', args: {} },
      { method: 'attestKey', args: { keyId: 'k1', challenge: CHALLENGE } },
      { method: 'assert', args: { clientData: '{"c":"1"}', keyId: 'k1' } },
      { method: 'getDeviceToken', args: {} },
    ])
  })

  it('needs keyId for assert on watchOS only, and keeps it off the Wear OS bridge', async () => {
    const watch = fakeShell('watchos')
    const plugin = new BridgeAttestation()
    await expect(plugin.assert({ clientData: 'x' })).rejects.toThrow(
      'Attestation.assert needs keyId on watchOS',
    )
    expect(watch).toEqual([])
    resetBridge()
    resetPlatform()
    const wear = fakeShell('wearos', { assert: { platform: 'google', token: 'tok' } })
    await expect(plugin.assert({ clientData: 'x' })).resolves.toEqual({
      platform: 'google',
      token: 'tok',
    })
    await plugin.assert({ clientData: 'y', keyId: 'k1' })
    expect(wear).toEqual([
      { method: 'assert', args: { clientData: 'x' } },
      { method: 'assert', args: { clientData: 'y' } },
    ])
  })

  it('needs cloudProjectNumber for prepare on Wear OS only', async () => {
    const wear = fakeShell('wearos')
    const plugin = new BridgeAttestation()
    await expect(plugin.prepare()).rejects.toThrow(
      'Attestation.prepare needs cloudProjectNumber on Wear OS',
    )
    await expect(plugin.prepare({})).rejects.toThrow(
      'Attestation.prepare needs cloudProjectNumber on Wear OS',
    )
    expect(wear).toEqual([])
    await expect(plugin.prepare({ cloudProjectNumber: '123456789012' })).resolves.toBeUndefined()
    expect(wear).toEqual([{ method: 'prepare', args: { cloudProjectNumber: '123456789012' } }])
    resetBridge()
    resetPlatform()
    const watch = fakeShell('watchos')
    await plugin.prepare({ cloudProjectNumber: '7' })
    expect(watch).toEqual([{ method: 'prepare', args: { cloudProjectNumber: '7' } }])
  })

  it('rejects arguments outside the limits before calling the watch', async () => {
    const calls = fakeShell('watchos')
    const plugin = new BridgeAttestation()
    const number = `Attestation.prepare cloudProjectNumber must be a string of 1 to ${MAX_PROJECT_NUMBER_DIGITS} digits`
    for (const bad of ['', '12a', ' 12', '-1', '1.5', '1'.repeat(21), 123456789012, null]) {
      await expect(plugin.prepare({ cloudProjectNumber: bad as never })).rejects.toThrow(number)
    }
    const challenge = `Attestation.attestKey challenge must be ${MIN_CHALLENGE_LENGTH} to ${MAX_CHALLENGE_LENGTH} characters`
    for (const bad of ['', 'c'.repeat(15), 'c'.repeat(513), 16, undefined]) {
      await expect(plugin.attestKey({ keyId: 'k', challenge: bad as never })).rejects.toThrow(
        challenge,
      )
    }
    const attestKeyId = `Attestation.attestKey keyId must be 1 to ${MAX_KEY_ID_LENGTH} characters`
    for (const bad of ['', 'k'.repeat(257), 7, undefined]) {
      await expect(plugin.attestKey({ keyId: bad as never, challenge: CHALLENGE })).rejects.toThrow(
        attestKeyId,
      )
    }
    await expect(plugin.attestKey(undefined as never)).rejects.toThrow(attestKeyId)
    const clientData = `Attestation.assert clientData must be 1 to ${MAX_CLIENT_DATA_LENGTH} characters`
    for (const bad of ['', 'd'.repeat(4097), {}, undefined]) {
      await expect(plugin.assert({ keyId: 'k', clientData: bad as never })).rejects.toThrow(
        clientData,
      )
    }
    await expect(plugin.assert(undefined as never)).rejects.toThrow(clientData)
    const assertKeyId = `Attestation.assert keyId must be 1 to ${MAX_KEY_ID_LENGTH} characters`
    for (const bad of ['', 'k'.repeat(257), 7]) {
      await expect(plugin.assert({ keyId: bad as never, clientData: 'x' })).rejects.toThrow(
        assertKeyId,
      )
    }
    expect(calls).toEqual([])
  })

  it('accepts the values at the limits', async () => {
    const calls = fakeShell('watchos', { attestKey: { attestation: 'a' }, assert: { token: 't' } })
    const plugin = new BridgeAttestation()
    await plugin.prepare({ cloudProjectNumber: '9'.repeat(20) })
    await plugin.attestKey({ keyId: 'k'.repeat(256), challenge: 'c'.repeat(512) })
    await plugin.assert({ keyId: 'k', clientData: 'd'.repeat(4096) })
    expect(calls.map(call => call.method)).toEqual(['prepare', 'attestKey', 'assert'])
  })

  it('passes the shell rejections on', async () => {
    fakeShell(
      'wearos',
      {},
      {
        createKey: ATTESTATION_FAILURES.error('notOnWearos', { method: 'createKey' }),
        assert: ATTESTATION_FAILURES.error('notPrepared'),
      },
    )
    const plugin = new BridgeAttestation()
    await expect(plugin.createKey()).rejects.toThrow(
      'Attestation.createKey failed: not available on Wear OS',
    )
    await expect(plugin.assert({ clientData: 'x' })).rejects.toThrow(
      'Attestation.assert failed: call prepare first',
    )
  })

  describe('with developer tools attached', () => {
    beforeEach(() => {
      g.__WEAR_DEV__ = true
    })
    afterEach(() => {
      delete g.__WEAR_DEV__
    })

    it('keeps key ids, challenges and tokens out of the recorded bridge events', async () => {
      fakeShell('watchos', {
        createKey: { keyId: 'k3y-id' },
        attestKey: { attestation: 'att3station' },
        assert: { platform: 'apple', token: 'ass3rtion' },
        getDeviceToken: { token: 'd3vice-token' },
        getAvailability: { supported: true },
      })
      const plugin = new BridgeAttestation()
      await plugin.createKey()
      await plugin.attestKey({ keyId: 'k3y-id', challenge: 'chall3nge-chall3nge' })
      await plugin.assert({ keyId: 'k3y-id', clientData: 'cli3nt-data' })
      await plugin.getDeviceToken()
      await plugin.prepare({ cloudProjectNumber: '123456789012' })
      await plugin.getAvailability()
      const hook = g.__WEAR_DEVTOOLS__ as { buffered(): { type: string; [k: string]: unknown }[] }
      const events = hook.buffered().filter(event => event.type === 'bridge')
      const text = JSON.stringify(events)
      for (const secret of [
        'k3y-id',
        'att3station',
        'ass3rtion',
        'd3vice-token',
        'chall3nge',
        'cli3nt-data',
      ]) {
        expect(text).not.toContain(secret)
      }
      expect(events).toHaveLength(12)
      expect(events.filter(event => event.args === REDACTED)).toHaveLength(4)
      expect(events.filter(event => event.data === REDACTED)).toHaveLength(4)
      // The project number and the availability carry nothing secret and stay readable.
      expect(events[8]).toMatchObject({
        method: 'prepare',
        args: { cloudProjectNumber: '123456789012' },
      })
      expect(events[11]).toMatchObject({ method: 'getAvailability', data: { supported: true } })
    })
  })
})

describe('DevAttestation', () => {
  it('returns the results set on it, like a watchOS watch by default', async () => {
    const dev = new DevAttestation()
    await expect(dev.getAvailability()).resolves.toEqual({ supported: true })
    await expect(dev.prepare()).resolves.toBeUndefined()
    await expect(dev.createKey()).resolves.toEqual({ keyId: 'dev-key-id' })
    await expect(dev.attestKey({ keyId: 'dev-key-id', challenge: CHALLENGE })).resolves.toEqual({
      attestation: 'ZGV2LWF0dGVzdGF0aW9u',
    })
    await expect(dev.assert({ clientData: 'x' })).rejects.toThrow(
      'Attestation.assert needs keyId on watchOS',
    )
    dev.token = 'abc'
    await expect(dev.assert({ keyId: 'dev-key-id', clientData: 'x' })).resolves.toEqual({
      platform: 'apple',
      token: 'abc',
    })
    dev.deviceToken = 'def'
    await expect(dev.getDeviceToken()).resolves.toEqual({ token: 'def' })
    dev.availability = { supported: false }
    await expect(dev.getAvailability()).resolves.toEqual({ supported: false })
  })

  it('behaves like a Wear OS watch with platform set to google', async () => {
    const dev = new DevAttestation()
    dev.platform = 'google'
    await expect(dev.prepare()).rejects.toThrow(
      'Attestation.prepare needs cloudProjectNumber on Wear OS',
    )
    await expect(dev.assert({ clientData: 'x' })).rejects.toThrow(
      'Attestation.assert failed: call prepare first',
    )
    await dev.prepare({ cloudProjectNumber: '123456789012' })
    expect(dev.prepared).toBe(true)
    await expect(dev.assert({ clientData: 'x' })).resolves.toEqual({
      platform: 'google',
      token: 'ZGV2LXRva2Vu',
    })
    await expect(dev.createKey()).rejects.toThrow(
      'Attestation.createKey failed: not available on Wear OS',
    )
    await expect(dev.attestKey({ keyId: 'k', challenge: CHALLENGE })).rejects.toThrow(
      'Attestation.attestKey failed: not available on Wear OS',
    )
    await expect(dev.getDeviceToken()).rejects.toThrow(
      'Attestation.getDeviceToken failed: not available on Wear OS',
    )
  })

  it('fails the next call with the native message, once', async () => {
    const dev = new DevAttestation()
    dev.nextFailure = 'invalidKey'
    await expect(dev.attestKey({ keyId: 'k', challenge: CHALLENGE })).rejects.toThrow(
      'Attestation.attestKey failed: the key is not valid, create a new one',
    )
    await expect(dev.attestKey({ keyId: 'k', challenge: CHALLENGE })).resolves.toEqual({
      attestation: 'ZGV2LWF0dGVzdGF0aW9u',
    })
    dev.nextFailure = 'unreachable'
    await expect(dev.assert({ keyId: 'k', clientData: 'x' })).rejects.toThrow(
      'Attestation.assert failed: the attestation service is not reachable, try again',
    )
    dev.nextFailure = 'notSupported'
    await expect(dev.createKey()).rejects.toThrow(
      'Attestation.createKey failed: not supported on this watch',
    )
    dev.platform = 'google'
    dev.nextFailure = 'projectNumber'
    await expect(dev.prepare({ cloudProjectNumber: '1' })).rejects.toThrow(
      'Attestation.prepare failed: the cloud project number is not valid',
    )
    expect(dev.prepared).toBe(false)
  })

  it('checks its arguments like the bridge, without using up the failure', async () => {
    const dev = new DevAttestation()
    dev.nextFailure = 'tooManyRequests'
    await expect(dev.attestKey({ keyId: 'k', challenge: 'short' })).rejects.toThrow(
      'Attestation.attestKey challenge must be 16 to 512 characters',
    )
    await expect(dev.assert({ keyId: 'k', clientData: '' })).rejects.toThrow(
      'Attestation.assert clientData must be 1 to 4096 characters',
    )
    await expect(dev.prepare({ cloudProjectNumber: 'x' })).rejects.toThrow(
      'Attestation.prepare cloudProjectNumber must be a string of 1 to 20 digits',
    )
    expect(dev.nextFailure).toBe('tooManyRequests')
  })

  it('names every message the shells send', () => {
    const named = (
      [
        ['notSupported', 'not supported on this watch'],
        ['invalidKey', 'the key is not valid, create a new one'],
        ['unreachable', 'the attestation service is not reachable, try again'],
        ['tooManyRequests', 'too many requests, try again later'],
        ['playStore', 'Google Play Store is missing or out of date'],
        ['playServices', 'Google Play services is missing or out of date'],
        ['projectNumber', 'the cloud project number is not valid'],
        ['appNotRecognized', 'the app is not recognized on this watch'],
        ['invalidArguments', 'invalid arguments'],
        ['cancelled', 'cancelled'],
        ['notOnWearos', 'not available on Wear OS'],
      ] as const
    ).map(([name, text]) => [ATTESTATION_FAILURES.error(name, { method: 'assert' }).message, text])
    for (const [message, text] of named) {
      expect(message).toBe(`Attestation.assert failed: ${text}`)
    }
    expect(ATTESTATION_FAILURES.error('notPrepared').message).toBe(
      'Attestation.assert failed: call prepare first',
    )
  })
})

describe('in the browser preview', () => {
  it('keeps keys and tokens out of the developer-tools events, as on a watch', async () => {
    const dev = globalThis as { __WEAR_DEV__?: boolean; __WEAR_DEVTOOLS__?: unknown }
    dev.__WEAR_DEV__ = true
    try {
      // A copy of the plugin and of the runtime of its own, resolved in the
      // preview whatever the tests before it resolved the exported one to.
      let fresh: typeof Attestation | undefined
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        fresh = (require('./index') as { Attestation: typeof Attestation }).Attestation
      })
      const preview = fresh as typeof Attestation
      await preview.createKey()
      await preview.getDeviceToken()
      const hook = dev.__WEAR_DEVTOOLS__ as {
        buffered(): { type: string; fallback?: boolean; [key: string]: unknown }[]
      }
      const events = hook.buffered().filter(event => event.type === 'bridge' && event.fallback)
      expect(events.map(event => [event.phase, event.method])).toEqual([
        ['request', 'createKey'],
        ['response', 'createKey'],
        ['request', 'getDeviceToken'],
        ['response', 'getDeviceToken'],
      ])
      // A value is shown as REDACTED; a call without arguments or a result shows none.
      const shown = events.map(event => (event.phase === 'request' ? event.args : event.data))
      expect(shown.filter(value => value !== undefined && value !== REDACTED)).toEqual([])
      expect(shown).toContain(REDACTED)
      for (const secret of ['dev-key-id', 'ZGV2LWRldmljZS10b2tlbg==']) {
        expect(JSON.stringify(events)).not.toContain(secret)
      }
    } finally {
      delete dev.__WEAR_DEV__
    }
  })
})
