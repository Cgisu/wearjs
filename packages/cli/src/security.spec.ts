import { validateConfig, ConfigError } from './config'
import { allowEntryProblem, hostAllowed, normalizeAllowList } from './network-policy'
import { getPlatformDefinition } from './platforms'
import { wearShimC } from './platforms/watchos-shim'
import { wearRuntimeKt } from './platforms/wearos-kotlin'
import { wearRuntimeSwift } from './platforms/watchos-swift'

const base = { appId: 'com.example.a', appName: 'A', appDir: 'app' }

const generate = (
  platform: 'watchos' | 'wearos',
  network?: { allow?: string[] },
  capabilities?: Record<string, boolean>,
) =>
  getPlatformDefinition(platform).generate({
    projectDir: '/p',
    platformDir: `/p/platforms/${platform}`,
    config: {
      ...base,
      ...(network ? { network } : {}),
      ...(capabilities ? { capabilities } : {}),
      watchos: {
        ...(capabilities?.health
          ? {
              healthShareUsageDescription: 'Reads your heart rate.',
              healthUpdateUsageDescription: 'Saves your workout.',
            }
          : {}),
        ...(capabilities?.sessions ? { sessionType: 'mindfulness' } : {}),
        ...(capabilities?.motion ? { motionUsageDescription: 'Counts your steps.' } : {}),
        ...(capabilities?.location
          ? { locationUsageDescription: 'Shows how far you walked.' }
          : {}),
      },
      ...(capabilities?.sessions
        ? { wearos: { sessionDescription: 'A breathing timer that runs with the wrist down' } }
        : {}),
    },
  })

const fileContent = (files: ReturnType<typeof generate>, suffix: string): string => {
  const file = files.find(f => f.path.endsWith(suffix))
  if (!file) throw new Error(`missing ${suffix}`)
  return file.content.toString()
}

describe('wearos engine sandbox and limits', () => {
  const kt = wearRuntimeKt('com.example.a')

  it('uses the safe standard objects', () => {
    expect(kt).toContain('initSafeStandardObjects()')
    expect(kt).not.toContain('initStandardObjects()')
  })

  it('has an instruction-count watchdog that is caught at the evaluation boundary', () => {
    expect(kt).toContain('class WearContextFactory : ContextFactory()')
    expect(kt).toContain('observeInstructionCount')
    expect(kt).toContain('instructionObserverThreshold')
    expect(kt).toContain('class WearScriptTimeout(message: String) : Error(message)')
    expect(kt).toContain('contextFactory.enterContext()')
    expect(kt).toContain('catch (error: WearScriptTimeout)')
    expect(kt.indexOf('contextFactory.beginEvaluation()')).toBeLessThan(
      kt.indexOf('rhino.evaluateString'),
    )
  })

  it('sets connect and read timeouts on fetch', () => {
    expect(kt).toContain('connection.connectTimeout = 30_000')
    expect(kt).toContain('connection.readTimeout = 30_000')
  })
})

describe('watchos engine limits', () => {
  it('sets a memory limit and an interrupt handler', () => {
    expect(wearShimC).toContain('JS_SetMemoryLimit(engine->rt, WEAR_MEMORY_LIMIT_BYTES)')
    expect(wearShimC).toContain('JS_SetInterruptHandler(')
    expect(wearShimC).toContain('CLOCK_MONOTONIC')
  })

  it('anchors the stack and the deadline before evaluating', () => {
    const stack = wearShimC.indexOf('JS_UpdateStackTop(engine->rt)')
    const deadline = wearShimC.indexOf('engine->deadline = monotonic_ns()')
    const evalAt = wearShimC.indexOf('JS_Eval(')
    expect(stack).toBeGreaterThan(-1)
    expect(stack).toBeLessThan(deadline)
    expect(deadline).toBeLessThan(evalAt)
  })

  it('never returns a null message for a failed evaluation', () => {
    expect(wearShimC).not.toContain('unknown js error')
    expect(wearShimC).toContain('execution limit')
  })
})

describe('network.allow validation', () => {
  const check = (allow: unknown) => () => validateConfig({ ...base, network: { allow } })

  it('accepts hosts and wildcards', () => {
    expect(check(['api.example.com', '*.example.org', 'localhost'])).not.toThrow()
  })

  it.each([
    'https://api.example.com',
    'api.example.com/v1',
    'api.example.com:8443',
    '*',
    'a b',
    '',
  ])('rejects %p', entry => {
    expect(check([entry])).toThrow(ConfigError)
    expect(check([entry])).toThrow('network.allow entry')
  })

  it('rejects a non-array', () => {
    expect(check('api.example.com')).toThrow(ConfigError)
  })

  it('names the bad entry', () => {
    expect(check(['ok.example.com', 'http://bad.example.com'])).toThrow('http://bad.example.com')
  })
})

describe('host matching rule', () => {
  it('allows every host with an empty list', () => {
    expect(hostAllowed('anything.test', [])).toBe(true)
  })

  it('matches exact entries only exactly', () => {
    expect(hostAllowed('api.example.com', ['api.example.com'])).toBe(true)
    expect(hostAllowed('x.api.example.com', ['api.example.com'])).toBe(false)
    expect(hostAllowed('example.com', ['api.example.com'])).toBe(false)
  })

  it('matches wildcards on subdomains but not the bare domain or lookalikes', () => {
    const allow = ['*.example.com']
    expect(hostAllowed('a.example.com', allow)).toBe(true)
    expect(hostAllowed('a.b.example.com', allow)).toBe(true)
    expect(hostAllowed('example.com', allow)).toBe(false)
    expect(hostAllowed('evilexample.com', allow)).toBe(false)
    expect(hostAllowed('example.com.evil.test', allow)).toBe(false)
  })

  it('ignores case and a trailing dot', () => {
    expect(hostAllowed('API.Example.com.', ['api.example.com'])).toBe(true)
  })

  it('normalizes entries', () => {
    expect(normalizeAllowList([' API.example.com ', 'api.example.com'])).toEqual([
      'api.example.com',
    ])
    expect(() => normalizeAllowList(['a.com/x'])).toThrow('invalid network.allow entry')
    expect(allowEntryProblem('a.com')).toBeUndefined()
  })
})

describe('generated allow list', () => {
  const network = { allow: ['api.example.com', '*.Example.org'] }

  it('appears in both shells', () => {
    const swift = fileContent(generate('watchos', network), 'WearRuntime.swift')
    const kotlin = fileContent(generate('wearos', network), 'WearRuntime.kt')
    expect(swift).toContain('wearNetworkAllow: [String] = ["api.example.com","*.example.org"]')
    expect(kotlin).toContain('listOf("api.example.com", "*.example.org")')
  })

  it('is empty when the config has none', () => {
    expect(fileContent(generate('watchos'), 'WearRuntime.swift')).toContain(
      'wearNetworkAllow: [String] = []',
    )
    expect(fileContent(generate('wearos'), 'WearRuntime.kt')).toContain('listOf()')
  })

  it('blocks through the fetch completion path', () => {
    expect(wearRuntimeSwift()).toContain('blocked by network policy:')
    expect(wearRuntimeSwift()).toContain('#if DEBUG')
    expect(wearRuntimeKt('a.b')).toContain('blocked by network policy:')
    expect(wearRuntimeKt('a.b')).toContain('FLAG_DEBUGGABLE')
    expect(wearRuntimeKt('a.b')).toContain('"10.0.2.2"')
  })
})

describe('cleartext traffic', () => {
  const files = generate('wearos')

  it('is a manifest placeholder set per build type', () => {
    expect(fileContent(files, 'AndroidManifest.xml')).toContain(
      'android:usesCleartextTraffic="${usesCleartextTraffic}"',
    )
    const gradle = fileContent(files, 'app/build.gradle')
    expect(gradle).toMatch(/debug \{\s+manifestPlaceholders = \[usesCleartextTraffic: 'true'\]/)
    expect(gradle).toMatch(/release \{\s+manifestPlaceholders = \[usesCleartextTraffic: 'false'\]/)
  })
})

describe('redirects', () => {
  it('are vetted by the watchos session delegate with the same policy function', () => {
    const swift = wearRuntimeSwift()
    expect(swift).toContain('willPerformHTTPRedirection')
    expect(swift).toMatch(/wearNetworkViolation\(url\)[\s\S]*completionHandler\(nil\)/)
    expect(swift).toContain('URLSession(configuration: .default, delegate: redirectGuard')
    expect(swift).not.toContain('URLSession.shared')
    expect(swift).toContain('blocked by network policy: \\(reason)')
  })

  it('are followed manually on wearos, checking every hop', () => {
    const kt = wearRuntimeKt()
    expect(kt).toContain('connection.instanceFollowRedirects = false')
    expect(kt).toContain('setOf(301, 302, 303, 307, 308)')
    expect(kt).toContain('MAX_REDIRECTS = 5')
    expect(kt).toContain('too many redirects')
    expect(kt.indexOf('networkViolation(url)')).toBeLessThan(kt.indexOf('url.openConnection()'))
    expect(kt).toContain('status == 303 ||')
    expect(kt).toContain('requestBody = null')
  })

  it('check the policy inside the redirect loop, not only before it', () => {
    const kt = wearRuntimeKt()
    expect(kt.indexOf('while (true)')).toBeLessThan(kt.indexOf('networkViolation(url)'))
  })
})

describe('capability-gated bridge', () => {
  const runtime = (platform: 'watchos' | 'wearos', caps?: Record<string, boolean>) =>
    fileContent(
      generate(platform, undefined, caps),
      platform === 'watchos' ? 'WearRuntime.swift' : 'WearRuntime.kt',
    )
  const manifest = (caps?: Record<string, boolean>) =>
    fileContent(generate('wearos', undefined, caps), 'AndroidManifest.xml')

  it('generates haptics and storage handlers by default, health only on request', () => {
    for (const platform of ['watchos', 'wearos'] as const) {
      const source = runtime(platform)
      expect(source).toContain('registerHapticsPlugin()')
      expect(source).toContain('registerStoragePlugin()')
      expect(source).toMatch(/private fun(c)? registerHapticsPlugin\(\)/)
      expect(source).toMatch(/private fun(c)? registerStoragePlugin\(\)/)
      expect(source).not.toContain('registerHealthPlugin()')
    }
    expect(manifest()).toContain('android.permission.VIBRATE')
  })

  it('omits a handler, and the VIBRATE permission, when its capability is off', () => {
    for (const platform of ['watchos', 'wearos'] as const) {
      const source = runtime(platform, { haptics: false, storage: false })
      expect(source).not.toMatch(/registerHapticsPlugin\(\)|registerStoragePlugin\(\)/)
      expect(source).not.toContain('Haptics.')
      expect(source).not.toContain('UserDefaults')
      expect(source).not.toContain('getSharedPreferences')
      expect(source).not.toContain('VIBRATOR_SERVICE')
    }
    expect(manifest({ haptics: false })).not.toContain('VIBRATE')
    expect(manifest({ storage: false })).toContain('VIBRATE')
    expect(manifest({ haptics: false })).toContain('android.permission.INTERNET')
  })

  it('keeps one handler when only the other is off', () => {
    const swift = runtime('watchos', { storage: false })
    expect(swift).toContain('registerHapticsPlugin()')
    expect(swift).not.toMatch(/registerStoragePlugin\(\)/)
  })

  it('names the fix when a known plugin is disabled', () => {
    const swift = runtime('watchos', { storage: false, health: true })
    expect(swift).toContain(
      'wearDisabledPlugins: [String: String] = ["Storage": "storage", "SecureStorage": "secureStorage", "PhoneLink": "phoneLink", "Notifications": "notifications", "Sessions": "sessions", "Motion": "motion", "Location": "location", "Buttons": "buttons", "Speech": "speech", "SignIn": "signIn", "Attestation": "attestation"]',
    )
    expect(swift).toContain(
      '\\(plugin) is disabled: set \\"capabilities\\": { \\"\\(capability)\\": true } in wear.config.json and run wear sync',
    )
    const kotlin = runtime('wearos', { storage: false, health: true })
    expect(kotlin).toContain(
      'mapOf("Storage" to "storage", "SecureStorage" to "secureStorage", "PhoneLink" to "phoneLink", "Notifications" to "notifications", "Sessions" to "sessions", "Motion" to "motion", "Location" to "location", "Buttons" to "buttons", "Speech" to "speech", "SignIn" to "signIn", "Attestation" to "attestation")',
    )
    expect(kotlin).toContain(
      '$plugin is disabled: set \\"capabilities\\": { \\"$capability\\": true } in wear.config.json and run wear sync',
    )
  })

  it('lists the opt-in plugins as disabled by default and nothing disabled when all are on', () => {
    expect(runtime('watchos')).toContain(
      'wearDisabledPlugins: [String: String] = ["Health": "health", "SecureStorage": "secureStorage", "PhoneLink": "phoneLink", "Notifications": "notifications", "Sessions": "sessions", "Motion": "motion", "Location": "location", "Buttons": "buttons", "Speech": "speech", "SignIn": "signIn", "Attestation": "attestation"]',
    )
    const allOn = {
      health: true,
      secureStorage: true,
      phoneLink: true,
      notifications: true,
      sessions: true,
      motion: true,
      location: true,
      buttons: true,
      speech: true,
      signIn: true,
      attestation: true,
    }
    expect(runtime('wearos', allOn)).toContain('mapOf()')
    expect(runtime('watchos', allOn)).toContain('wearDisabledPlugins: [String: String] = [:]')
  })

  it('keeps the plain not-implemented message for unknown plugins', () => {
    expect(runtime('watchos')).toContain('is not implemented on watchos')
    expect(runtime('wearos')).toContain('is not implemented on wearos')
  })

  it('exposes registerPlugin to app-owned code in both shells', () => {
    expect(runtime('watchos')).toMatch(/\n {2}func registerPlugin\(/)
    expect(runtime('wearos')).toMatch(/\n {2}fun registerPlugin\(/)
    expect(runtime('wearos')).toMatch(/\ntypealias WearPluginHandler/)
  })
})

describe('capabilities validation', () => {
  const check = (capabilities: unknown) => () =>
    validateConfig({
      ...base,
      capabilities,
      watchos: {
        healthShareUsageDescription: 'Reads your heart rate.',
        healthUpdateUsageDescription: 'Saves your workout.',
      },
    })

  it('accepts the known boolean flags', () => {
    expect(
      check({
        haptics: false,
        storage: true,
        health: true,
        secureStorage: true,
        phoneLink: true,
        notifications: true,
        push: true,
        sessions: true,
        motion: true,
        location: true,
        buttons: true,
        speech: true,
        signIn: true,
        attestation: true,
      }),
    ).not.toThrow()
    expect(check({})).not.toThrow()
  })

  it('rejects an unknown key and names it', () => {
    expect(check({ haptic: true })).toThrow(ConfigError)
    expect(check({ haptic: true })).toThrow('capabilities.haptic')
  })

  it.each([['yes'], [1], [null]])('rejects the non-boolean value %p and names the key', value => {
    expect(check({ storage: value })).toThrow(ConfigError)
    expect(check({ storage: value })).toThrow('capabilities.storage')
  })

  it.each([[true], ['x'], [['health']], [null]])('rejects a non-object %p', value => {
    expect(check(value)).toThrow(ConfigError)
  })
})

describe('sign-in credentials', () => {
  const text = (files: ReturnType<typeof generate>, suffix: string): string => {
    const file = files.find(f => f.path.endsWith(suffix))
    if (!file) throw new Error(`missing ${suffix}`)
    return file.content.toString()
  }
  const LOGGING =
    /\bprint\(|NSLog|os_log|\bLogger\b|debugPrint|dump\(|\bLog\.[a-z]\(|println|printStackTrace|System\.(out|err)/

  it('never prints or logs what the sign-in sources handle', () => {
    const watchos = generate('watchos', undefined, { signIn: true })
    const wearos = generate('wearos', undefined, { signIn: true })
    const sources = [
      text(watchos, 'Sources/WearSignIn.swift'),
      text(wearos, 'WearSignInSource.kt'),
      text(wearos, 'WearSignInModel.kt'),
    ]
    for (const source of sources) expect(source).not.toMatch(LOGGING)
    // The registrations hand the sources no logger either.
    const swift = text(watchos, 'WearRuntime.swift')
    const swiftBlock = swift.slice(swift.indexOf('private func registerSignInPlugin'))
    expect(swiftBlock.slice(0, swiftBlock.indexOf('\n  }\n'))).not.toMatch(LOGGING)
    const kotlin = text(wearos, 'WearRuntime.kt')
    expect(kotlin).toContain('WearSignInSource(appContext) { signInActivity }')
    const kotlinBlock = kotlin.slice(kotlin.indexOf('private fun registerSignInPlugin'))
    expect(kotlinBlock.slice(0, kotlinBlock.indexOf('\n  }\n'))).not.toMatch(LOGGING)
  })

  it('puts no exception text or response URL into an error message', () => {
    const kotlin = text(generate('wearos', undefined, { signIn: true }), 'WearSignInSource.kt')
    expect(kotlin).not.toMatch(/\.message\b|localizedMessage|errorMessage/)
    expect(kotlin).toContain('e.javaClass.simpleName')
    const swift = text(generate('watchos', undefined, { signIn: true }), 'Sources/WearSignIn.swift')
    expect(swift).not.toContain('localizedDescription')
    expect(swift).not.toMatch(/failed: \\\\\((callback|url)/)
  })
})

describe('attestation tokens', () => {
  const text = (files: ReturnType<typeof generate>, suffix: string): string => {
    const file = files.find(f => f.path.endsWith(suffix))
    if (!file) throw new Error(`missing ${suffix}`)
    return file.content.toString()
  }
  const LOGGING =
    /\bprint\(|NSLog|os_log|\bLogger\b|debugPrint|dump\(|\bLog\.[a-z]\(|println|printStackTrace|System\.(out|err)/

  it('never prints or logs what the attestation sources handle', () => {
    const watchos = generate('watchos', undefined, { attestation: true })
    const wearos = generate('wearos', undefined, { attestation: true })
    const sources = [
      text(watchos, 'Sources/WearAttestation.swift'),
      text(wearos, 'WearAttestationSource.kt'),
      text(wearos, 'WearAttestationModel.kt'),
    ]
    for (const source of sources) expect(source).not.toMatch(LOGGING)
    // The registrations hand the sources no logger either.
    const swift = text(watchos, 'WearRuntime.swift')
    const swiftBlock = swift.slice(swift.indexOf('private func registerAttestationPlugin'))
    expect(swiftBlock.slice(0, swiftBlock.indexOf('\n  }\n'))).not.toMatch(LOGGING)
    const kotlin = text(wearos, 'WearRuntime.kt')
    expect(kotlin).toContain('WearAttestationSource(appContext)\n')
    const kotlinBlock = kotlin.slice(kotlin.indexOf('private fun registerAttestationPlugin'))
    expect(kotlinBlock.slice(0, kotlinBlock.indexOf('\n  }\n'))).not.toMatch(LOGGING)
  })

  it('keeps tokens and key ids in memory and in results only', () => {
    const swift = text(
      generate('watchos', undefined, { attestation: true }),
      'Sources/WearAttestation.swift',
    )
    expect(swift).not.toMatch(/UserDefaults|FileManager|SecItem|write\(to/)
    const kotlin = text(
      generate('wearos', undefined, { attestation: true }),
      'WearAttestationSource.kt',
    )
    expect(kotlin).not.toMatch(/SharedPreferences|openFileOutput|File\(|Intent\(/)
  })

  it('puts an error code, never exception text, into an error message', () => {
    const wearos = generate('wearos', undefined, { attestation: true })
    for (const name of ['WearAttestationSource.kt', 'WearAttestationModel.kt']) {
      expect(text(wearos, name)).not.toMatch(/\.message\b|localizedMessage|errorMessage/)
    }
    expect(text(wearos, 'WearAttestationSource.kt')).toContain(
      'is StandardIntegrityException -> error.errorCode',
    )
    const swift = text(
      generate('watchos', undefined, { attestation: true }),
      'Sources/WearAttestation.swift',
    )
    expect(swift).not.toMatch(/localizedDescription|localizedFailureReason|userInfo/)
    expect(swift).toContain('default: return failed(method, code: failure.code)')
  })
})
