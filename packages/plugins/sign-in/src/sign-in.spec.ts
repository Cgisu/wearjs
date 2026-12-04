import { BridgeGlobals, REDACTED, resetBridge, resetPlatform, setPlatform } from '@wearjs/core'
import { fakeHost, type HostRequest } from '../../../../test-support/fake-host'
import {
  BridgeSignIn,
  DevSignIn,
  MAX_ID_LENGTH,
  MAX_URL_LENGTH,
  RESERVED_PARAMETERS,
  SIGN_IN_FAILURES,
  SignIn,
} from './index'

const g = globalThis as BridgeGlobals & { __WEAR_DEV__?: boolean; __WEAR_DEVTOOLS__?: unknown }

afterEach(() => {
  resetPlatform()
  resetBridge()
  delete g.WearAndroidBridge
  delete g.WearWatchosBridge
})

const fakeShell = (platform: 'watchos' | 'wearos', results: Record<string, unknown> = {}) => {
  const calls: { method: string; args: unknown }[] = []
  const bridge = fakeHost(request => {
    calls.push({ method: request.method, args: request.args })
    const result = results[request.method]
    setTimeout(() =>
      g.__wearNativeResponse?.(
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

const WEB = {
  authorizationUrl: 'https://auth.example.com/authorize',
  clientId: 'watch-app',
  callbackScheme: 'com.example.app',
}

describe('BridgeSignIn', () => {
  // registerPlugin resolves once and caches, so the singleton is exercised here only.
  it('routes the singleton through the native bridge on a watch', async () => {
    const calls = fakeShell('watchos', {
      getAvailability: { platform: true, password: false, web: true },
    })
    await expect(SignIn.getAvailability()).resolves.toEqual({
      platform: true,
      password: false,
      web: true,
    })
    expect(calls).toEqual([{ method: 'getAvailability', args: {} }])
  })

  it('sends checked platform arguments', async () => {
    const result = { provider: 'apple', userId: 'u1', idToken: 't' }
    const calls = fakeShell('watchos', { signInWithPlatform: result })
    const plugin = new BridgeSignIn()
    await expect(plugin.signInWithPlatform()).resolves.toEqual(result)
    await plugin.signInWithPlatform({ scopes: ['name', 'email'], nonce: 'n-1' })
    expect(calls).toEqual([
      { method: 'signInWithPlatform', args: { scopes: [] } },
      { method: 'signInWithPlatform', args: { scopes: ['name', 'email'], nonce: 'n-1' } },
    ])
  })

  it('needs googleServerClientId on Wear OS only', async () => {
    const calls = fakeShell('wearos', { signInWithPlatform: { provider: 'google' } })
    const plugin = new BridgeSignIn()
    await expect(plugin.signInWithPlatform({ scopes: ['email'] })).rejects.toThrow(
      'SignIn.signInWithPlatform needs googleServerClientId on Wear OS',
    )
    expect(calls).toEqual([])
    await plugin.signInWithPlatform({ googleServerClientId: 'server.apps.example.com' })
    expect(calls).toEqual([
      {
        method: 'signInWithPlatform',
        args: { scopes: [], googleServerClientId: 'server.apps.example.com' },
      },
    ])
  })

  it('rejects platform arguments outside the limits before calling the watch', async () => {
    const calls = fakeShell('watchos')
    const plugin = new BridgeSignIn()
    const scopes = 'SignIn.signInWithPlatform scopes must list email and name, each at most once'
    await expect(plugin.signInWithPlatform({ scopes: ['phone'] as never })).rejects.toThrow(scopes)
    await expect(plugin.signInWithPlatform({ scopes: ['email', 'email'] })).rejects.toThrow(scopes)
    await expect(plugin.signInWithPlatform({ scopes: 'email' as never })).rejects.toThrow(scopes)
    const nonce = 'SignIn.signInWithPlatform nonce must be 1 to 256 characters without spaces'
    await expect(plugin.signInWithPlatform({ nonce: '' })).rejects.toThrow(nonce)
    await expect(plugin.signInWithPlatform({ nonce: 'a b' })).rejects.toThrow(nonce)
    await expect(plugin.signInWithPlatform({ nonce: 'x'.repeat(257) })).rejects.toThrow(nonce)
    await expect(plugin.signInWithPlatform({ googleServerClientId: 7 } as never)).rejects.toThrow(
      'SignIn.signInWithPlatform googleServerClientId must be 1 to 256 characters without spaces',
    )
    expect(calls).toEqual([])
  })

  it('checks the user id of getCredentialState', async () => {
    const calls = fakeShell('watchos', { getCredentialState: { state: 'revoked' } })
    const plugin = new BridgeSignIn()
    await expect(plugin.getCredentialState({ userId: 'u1' })).resolves.toEqual({
      state: 'revoked',
    })
    const message = `SignIn.getCredentialState userId must be 1 to ${MAX_ID_LENGTH} characters`
    await expect(plugin.getCredentialState({ userId: '' })).rejects.toThrow(message)
    await expect(plugin.getCredentialState(undefined as never)).rejects.toThrow(message)
    expect(calls).toEqual([{ method: 'getCredentialState', args: { userId: 'u1' } }])
  })

  it('sends checked web arguments', async () => {
    const calls = fakeShell('watchos', { signInWithWeb: { code: 'c' } })
    const plugin = new BridgeSignIn()
    await plugin.signInWithWeb({ ...WEB, scope: 'openid profile' })
    await plugin.signInWithWeb({
      ...WEB,
      authorizationUrl: 'https://auth.example.com:8443/o/authorize?prompt=login&audience=api',
    })
    expect(calls).toEqual([
      { method: 'signInWithWeb', args: { ...WEB, scope: 'openid profile' } },
      {
        method: 'signInWithWeb',
        args: {
          ...WEB,
          authorizationUrl: 'https://auth.example.com:8443/o/authorize?prompt=login&audience=api',
        },
      },
    ])
  })

  it('needs callbackScheme on watchOS only', async () => {
    const watch = fakeShell('watchos')
    const plugin = new BridgeSignIn()
    await expect(
      plugin.signInWithWeb({ authorizationUrl: WEB.authorizationUrl, clientId: 'c' }),
    ).rejects.toThrow('SignIn.signInWithWeb needs callbackScheme on watchOS')
    expect(watch).toEqual([])
    resetBridge()
    resetPlatform()
    const wear = fakeShell('wearos', { signInWithWeb: { code: 'c' } })
    await plugin.signInWithWeb({ authorizationUrl: WEB.authorizationUrl, clientId: 'c' })
    expect(wear).toEqual([
      {
        method: 'signInWithWeb',
        args: { authorizationUrl: WEB.authorizationUrl, clientId: 'c' },
      },
    ])
  })

  it('rejects web arguments outside the limits before calling the watch', async () => {
    const calls = fakeShell('watchos')
    const plugin = new BridgeSignIn()
    const url = `SignIn.signInWithWeb authorizationUrl must be an https URL without a fragment, at most ${MAX_URL_LENGTH} characters`
    for (const authorizationUrl of [
      'http://auth.example.com/authorize',
      'https://auth.example.com/authorize#top',
      'https://auth.example.com/a b',
      'https:///authorize',
      'auth.example.com',
      `https://auth.example.com/${'x'.repeat(MAX_URL_LENGTH)}`,
    ]) {
      await expect(plugin.signInWithWeb({ ...WEB, authorizationUrl })).rejects.toThrow(url)
    }
    for (const name of RESERVED_PARAMETERS) {
      await expect(
        plugin.signInWithWeb({
          ...WEB,
          authorizationUrl: `https://auth.example.com/authorize?a=1&${name}=x`,
        }),
      ).rejects.toThrow(
        `SignIn.signInWithWeb authorizationUrl must not carry ${name}; the plugin adds them`,
      )
    }
    await expect(
      plugin.signInWithWeb({
        ...WEB,
        authorizationUrl: 'https://auth.example.com/authorize?client%5Fid=x&state=y',
      }),
    ).rejects.toThrow('must not carry client_id, state; the plugin adds them')
    await expect(plugin.signInWithWeb({ ...WEB, clientId: 'a b' })).rejects.toThrow(
      'SignIn.signInWithWeb clientId must be 1 to 256 characters without spaces',
    )
    const scope =
      'SignIn.signInWithWeb scope must be OAuth scopes separated by single spaces, at most 1024 characters'
    for (const bad of ['', 'a  b', ' a', 'a"b', 'a\\b']) {
      await expect(plugin.signInWithWeb({ ...WEB, scope: bad })).rejects.toThrow(scope)
    }
    const scheme =
      'SignIn.signInWithWeb callbackScheme must be a custom URL scheme such as com.example.app, not http or https'
    for (const bad of ['https', 'HTTP', '1app', 'my app', '', 'app:']) {
      await expect(plugin.signInWithWeb({ ...WEB, callbackScheme: bad })).rejects.toThrow(scheme)
    }
    await expect(plugin.signInWithWeb(undefined as never)).rejects.toThrow(url)
    expect(calls).toEqual([])
  })

  it('passes signInWithPassword and signOut through', async () => {
    const calls = fakeShell('wearos', { signInWithPassword: { username: 'a', password: 'b' } })
    const plugin = new BridgeSignIn()
    await expect(plugin.signInWithPassword()).resolves.toEqual({ username: 'a', password: 'b' })
    await plugin.signOut()
    expect(calls).toEqual([
      { method: 'signInWithPassword', args: {} },
      { method: 'signOut', args: {} },
    ])
  })

  it('delivers revoked from the shell and refuses other events', async () => {
    fakeShell('watchos')
    const plugin = new BridgeSignIn()
    const listener = jest.fn()
    await plugin.addListener('revoked', listener)
    g.__wearNativeEvent?.('SignIn', 'revoked', '{}')
    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledWith({})
    await expect(plugin.addListener('changed' as never, jest.fn())).rejects.toThrow(
      'SignIn.addListener needs revoked',
    )
  })

  describe('with developer tools attached', () => {
    beforeEach(() => {
      g.__WEAR_DEV__ = true
    })
    afterEach(() => {
      delete g.__WEAR_DEV__
    })

    it('keeps credentials out of the recorded bridge events', async () => {
      fakeShell('wearos', {
        signInWithPassword: { username: 'ada', password: 'p4ss' },
        signInWithWeb: { code: 'c0de', codeVerifier: 'v3rifier', redirectUri: 'r', state: 's' },
        signInWithPlatform: { provider: 'google', userId: 'u', idToken: 'id.t0ken' },
        getCredentialState: { state: 'authorized' },
        getAvailability: { platform: true, password: true, web: true },
      })
      const plugin = new BridgeSignIn()
      await plugin.signInWithPassword()
      await plugin.signInWithWeb({ ...WEB })
      await plugin.signInWithPlatform({ googleServerClientId: 'server', nonce: 'n0nce' })
      await plugin.getCredentialState({ userId: 'us3r' })
      await plugin.getAvailability()
      const hook = g.__WEAR_DEVTOOLS__ as { buffered(): { type: string; [k: string]: unknown }[] }
      const events = hook.buffered().filter(event => event.type === 'bridge')
      const text = JSON.stringify(events)
      for (const secret of ['p4ss', 'c0de', 'v3rifier', 'id.t0ken', 'n0nce', 'us3r', 'watch-app']) {
        expect(text).not.toContain(secret)
      }
      const methods = events.map(event => [event.phase, event.method])
      expect(methods).toHaveLength(10)
      expect(events.filter(event => event.args === REDACTED)).toHaveLength(4)
      // Availability carries nothing secret and stays readable.
      expect(events[9]).toMatchObject({ method: 'getAvailability', data: { platform: true } })
    })
  })
})

describe('DevSignIn', () => {
  it('returns the results set on it', async () => {
    const dev = new DevSignIn()
    await expect(dev.getAvailability()).resolves.toEqual({
      platform: true,
      password: true,
      web: true,
    })
    await expect(dev.signInWithPlatform()).resolves.toEqual({
      provider: 'apple',
      userId: 'dev-user',
      idToken: 'dev-id-token',
      authorizationCode: 'dev-authorization-code',
    })
    await expect(dev.signInWithPlatform({ scopes: ['email'] })).resolves.toMatchObject({
      email: 'dev@example.com',
    })
    dev.platformResult = { provider: 'google', userId: 'g1', idToken: 't', name: 'Ada' }
    await expect(dev.signInWithPlatform({ scopes: ['name'] })).resolves.toEqual({
      provider: 'google',
      userId: 'g1',
      idToken: 't',
      name: 'Ada',
    })
    await expect(dev.signInWithPassword()).resolves.toEqual({
      username: 'dev@example.com',
      password: 'dev',
    })
    dev.webCode = 'abc'
    await expect(dev.signInWithWeb(WEB)).resolves.toEqual({
      code: 'abc',
      codeVerifier: 'dev-code-verifier',
      redirectUri: 'com.example.app:/oauth',
      state: 'dev-state',
    })
    await expect(dev.getCredentialState({ userId: 'dev-user' })).resolves.toEqual({
      state: 'authorized',
    })
    await dev.signOut()
    expect(dev.signOuts).toBe(1)
  })

  it('fails the next call with the native message, once', async () => {
    const dev = new DevSignIn()
    dev.nextFailure = 'cancelled'
    await expect(dev.signInWithPlatform()).rejects.toThrow(
      'SignIn.signInWithPlatform failed: cancelled',
    )
    await expect(dev.signInWithPlatform()).resolves.toMatchObject({ provider: 'apple' })
    dev.nextFailure = 'phoneUnreachable'
    await expect(dev.signInWithWeb(WEB)).rejects.toThrow(
      'SignIn.signInWithWeb failed: the phone is not reachable',
    )
    dev.nextFailure = 'notSetUp'
    await expect(dev.signInWithPlatform()).rejects.toThrow(
      'SignIn.signInWithPlatform failed: Sign in with Apple is not set up for this app (set "watchos.signInWithApple": true',
    )
    dev.passwordResult = null
    await expect(dev.signInWithPassword()).rejects.toThrow(
      'SignIn.signInWithPassword failed: no saved credential',
    )
  })

  it('checks its arguments like the bridge', async () => {
    const dev = new DevSignIn()
    dev.nextFailure = 'cancelled'
    await expect(dev.signInWithWeb({ ...WEB, clientId: '' })).rejects.toThrow(
      'SignIn.signInWithWeb clientId must be',
    )
    await expect(dev.getCredentialState({ userId: '' })).rejects.toThrow(
      'SignIn.getCredentialState userId must be',
    )
    // A rejected argument does not use up the failure.
    expect(dev.nextFailure).toBe('cancelled')
  })

  it('emits revoked and marks the credential revoked', async () => {
    const dev = new DevSignIn()
    const listener = jest.fn()
    const handle = await dev.addListener('revoked', listener)
    dev.emit('revoked')
    expect(listener).toHaveBeenCalledTimes(1)
    await expect(dev.getCredentialState({ userId: 'dev-user' })).resolves.toEqual({
      state: 'revoked',
    })
    handle.remove()
    dev.emit('revoked')
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('names every message the shells send', () => {
    expect(SIGN_IN_FAILURES.error('inProgress', { method: 'signInWithWeb' }).message).toBe(
      'SignIn.signInWithWeb failed: a sign-in is already in progress',
    )
    expect(SIGN_IN_FAILURES.error('webError', { error: 'access_denied' }).message).toBe(
      'SignIn.signInWithWeb failed: access_denied',
    )
    expect(SIGN_IN_FAILURES.error('passwordNotOnWatchos').message).toBe(
      'SignIn.signInWithPassword failed: not available on watchOS',
    )
    expect(SIGN_IN_FAILURES.error('credentialStateNotOnWearos').message).toBe(
      'SignIn.getCredentialState failed: not available on Wear OS',
    )
  })
})

describe('error codes', () => {
  it('rejects a simulated failure with the code its message tells', async () => {
    const dev = new DevSignIn()
    dev.nextFailure = 'cancelled'
    await expect(
      dev.signInWithWeb({ authorizationUrl: 'https://example.com/auth', clientId: 'c' }),
    ).rejects.toMatchObject({
      code: 'CANCELLED',
      plugin: 'SignIn',
      method: 'signInWithWeb',
      message: SIGN_IN_FAILURES.error('cancelled', { method: 'signInWithWeb' }).message,
    })
    dev.nextFailure = 'notSetUp'
    await expect(dev.signInWithPlatform()).rejects.toMatchObject({ code: 'DISABLED' })
    dev.passwordResult = null
    await expect(dev.signInWithPassword()).rejects.toMatchObject({ code: 'UNAVAILABLE' })
    await expect(dev.signInWithPlatform({ scopes: ['phone' as never] })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    })
  })

  it('reads the code of a shell rejection from its message', async () => {
    const posted: HostRequest[] = []
    ;(globalThis as BridgeGlobals).WearWatchosBridge = fakeHost(request => posted.push(request))
    setPlatform('watchos')
    try {
      const call = new BridgeSignIn().signInWithPlatform()
      await new Promise(resolve => setTimeout(resolve, 0))
      ;(globalThis as BridgeGlobals).__wearNativeResponse?.(
        posted[0].callbackId,
        undefined,
        'CANCELLED',
        SIGN_IN_FAILURES.error('cancelled', { method: 'signInWithPlatform' }).message,
      )
      await expect(call).rejects.toMatchObject({ code: 'CANCELLED', method: 'signInWithPlatform' })
    } finally {
      delete (globalThis as BridgeGlobals).WearWatchosBridge
    }
  })
})

describe('in the browser preview', () => {
  it('keeps credentials out of the developer-tools events, as on a watch', async () => {
    const dev = globalThis as { __WEAR_DEV__?: boolean; __WEAR_DEVTOOLS__?: unknown }
    dev.__WEAR_DEV__ = true
    try {
      // A copy of the plugin and of the runtime of its own, resolved in the
      // preview whatever the tests before it resolved the exported one to.
      let fresh: typeof SignIn | undefined
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        fresh = (require('./index') as { SignIn: typeof SignIn }).SignIn
      })
      const preview = fresh as typeof SignIn
      await preview.getCredentialState({ userId: 'canary-user' })
      await preview.signInWithPassword()
      const hook = dev.__WEAR_DEVTOOLS__ as {
        buffered(): { type: string; fallback?: boolean; [key: string]: unknown }[]
      }
      const events = hook.buffered().filter(event => event.type === 'bridge' && event.fallback)
      expect(events.map(event => [event.phase, event.method])).toEqual([
        ['request', 'getCredentialState'],
        ['response', 'getCredentialState'],
        ['request', 'signInWithPassword'],
        ['response', 'signInWithPassword'],
      ])
      // A value is shown as REDACTED; a call without arguments or a result shows none.
      const shown = events.map(event => (event.phase === 'request' ? event.args : event.data))
      expect(shown.filter(value => value !== undefined && value !== REDACTED)).toEqual([])
      expect(shown).toContain(REDACTED)
      for (const secret of ['canary-user', 'dev@example.com']) {
        expect(JSON.stringify(events)).not.toContain(secret)
      }
    } finally {
      delete dev.__WEAR_DEV__
    }
  })
})
