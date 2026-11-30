import { validateConfig, ConfigError } from './config'
import { allowEntryProblem, hostAllowed, normalizeAllowList } from './network-policy'
import { getPlatformDefinition } from './platforms'
import { wearShimC } from './platforms/watchos-shim'
import { wearRuntimeKt } from './platforms/wearos-kotlin'
import { wearRuntimeSwift } from './platforms/watchos-swift'

const base = { appId: 'com.example.a', appName: 'A', appDir: 'app' }

const generate = (platform: 'watchos' | 'wearos', network?: { allow?: string[] }) =>
  getPlatformDefinition(platform).generate({
    projectDir: '/p',
    platformDir: `/p/platforms/${platform}`,
    config: { ...base, ...(network ? { network } : {}) },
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
