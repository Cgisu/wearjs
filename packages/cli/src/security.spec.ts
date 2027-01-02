import { BRIDGE_FAILURES } from '@wearjs/core'
import * as path from 'path'
import { validateConfig, ConfigError } from './config'
import { allowEntryProblem, hostAllowed, normalizeAllowList } from './network-policy'
import { getPlatformDefinition } from './platforms'
import {
  MAX_FETCH_BODY_BYTES,
  networkPolicyCases,
  wearPolicySwift,
} from './platforms/watchos-policy'
import { wearShimC } from './platforms/watchos-shim'
import { readNativeFile, readRepoPluginFile } from './platforms/native-files'
import { wearRuntimeKt } from './platforms/wearos-kotlin'
import { wearQuickJsEngineKt } from './platforms/wearos-quickjs'
import {
  wearGeneratedKt,
  wearGeneratedSwift,
  type ShellConstants,
} from './platforms/shell-constants'
import { devConfigInput, devConfigShellCommand } from './platforms/wearos-devchannel'
import { wearRuntimeSwift } from './platforms/watchos-swift'
import { workspacePlugins } from '../test/workspace-plugins'

const base = { appId: 'com.example.a', appName: 'A', appDir: 'app' }

const generate = (
  platform: 'watchos' | 'wearos',
  network?: { allow?: string[] },
  capabilities?: Record<string, boolean>,
) =>
  getPlatformDefinition(platform).generate({
    plugins: workspacePlugins(),
    // The fixture's app folder declares the widgets that the widgets capability needs.
    projectDir: capabilities?.widgets
      ? path.join(__dirname, '../../../.github/fixtures/all-capabilities')
      : '/p',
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
  const engine = wearQuickJsEngineKt('com.example.a')

  it('gives the script no object of the host: one function takes and returns text', () => {
    // Text crosses the JNI layer as bytes; the script reaches no Java class.
    expect(engine).toContain('fun host(op: ByteArray, payloads: Array<ByteArray>): ByteArray? {')
    expect(engine).toContain('private val host: (String, List<String>) -> String?,')
    // The globals the shim adds beside the language are pinned by engine-surface.spec.ts.
    const jni = readNativeFile('wearos/quickjs/wear_jni.c')
    expect(jni).not.toMatch(/\bJS_/)
    expect(jni.match(/FindClass\([^)]*\)/g)).toEqual([
      'FindClass(env, WEAR_JNI_CLASS)',
      'FindClass(env, "[B")',
    ])
  })

  it('makes every engine with the time and heap limits of the shim', () => {
    expect(engine).toContain('const val EVAL_LIMIT_NANOS = 10_000_000_000L')
    expect(engine).toContain('const val MEMORY_LIMIT_BYTES = 64L * 1024 * 1024')
    expect(engine.match(/WearQuickJs\.newEngine\(/g)).toHaveLength(1)
    expect(engine).toContain('handle = WearQuickJs.newEngine(evalLimitNanos, memoryLimitBytes)')
    // The shell takes the defaults: only a test makes an engine with other limits.
    expect(kt.match(/WearScriptEngine\(/g)).toHaveLength(1)
    expect(kt).not.toMatch(/evalLimitNanos|memoryLimitBytes/)
  })

  it('enters the script only through a whole-file evaluation and a call by name', () => {
    expect(engine.match(/WearQuickJs\.eval\(/g)).toHaveLength(1)
    expect(engine.match(/WearQuickJs\.callInvoke\(/g)).toHaveLength(1)
    expect(kt).toContain('enter(filename, context) { engine.evaluate(code, filename) }')
    expect(kt).toContain('enter(name) { engine.call(name, args) }')
    expect(kt).not.toContain('WearQuickJs')
  })

  it('ships device tests of the limits and JVM tests of the policy', () => {
    const files = generate('wearos')
    const limits = files.find(file => file.path.endsWith('/WearEngineLimitsTest.kt'))
    // The engine is a native library, which does not run on the JVM.
    expect(limits?.path).toContain('app/src/androidTest/')
    for (const test of [
      'deepRecursionIsAnErrorTheScriptCatches',
      'anEndlessLoopStopsAtTheTimeLimit',
      'anEndlessAllocationStopsAtTheHeapLimit',
      'deeplyNestedJsonIsASyntaxErrorTheScriptCatches',
    ]) {
      expect(limits?.content).toContain(`fun ${test}()`)
    }
    expect(fileContent(files, '/WearPolicyTest.kt')).toContain(
      'fun aReleaseBuildLogsNoScriptText()',
    )
    expect(fileContent(files, '/WearPolicy.kt')).toContain('fun wearHostAllowed(')
  })

  it('logs script text only in a debuggable build', () => {
    expect(kt).toContain('FLAG_DEBUGGABLE')
    expect(kt).toContain(
      '"console" -> WearLogPolicy.console(debuggable, payload)?.let { android.util.Log.i("wear js", it) }',
    )
    expect(kt).toContain(
      'if (error != null) {\n      android.util.Log.e("wear", WearLogPolicy.error(debuggable, label, error))\n' +
        "      // After a protocol mismatch the shell's event of the mismatch stands for\n" +
        '      // the error the script throws because of it (handleIncompatible).\n' +
        '      if (debuggable && !incompatible) postErrorEvent(context ?: "uncaught error in $label", error)\n    }',
    )
    expect(kt).toContain(
      'android.util.Log.e("wear", WearLogPolicy.unhandledRejection(debuggable, report))',
    )
    expect(kt).not.toContain('android.util.Log.i("wear js", payload)')
    expect(kt).not.toMatch(/Log\.e\("wear", "js error in/)
  })

  it('sets connect and read timeouts on fetch', () => {
    expect(kt).toContain('connection.connectTimeout = 30_000')
    expect(kt).toContain('connection.readTimeout = 30_000')
  })

  it('bounds fetch response bodies', () => {
    expect(kt).toContain('body = wearReadBody(stream, connection.contentLengthLong)')
    expect(kt).not.toContain('readText() } ?: ""')
    expect(fileContent(generate('wearos'), '/WearPolicy.kt')).toContain(
      `const val WEAR_MAX_FETCH_BODY_BYTES = ${MAX_FETCH_BODY_BYTES}`,
    )
    expect(MAX_FETCH_BODY_BYTES).toBe(8 * 1024 * 1024)
  })
})

describe('watchos fetch bodies and logging', () => {
  const swift = wearRuntimeSwift()

  it('collects the body through a bounded delegate', () => {
    expect(swift).toContain(
      'private final class WearFetchDelegate: NSObject, URLSessionDataDelegate',
    )
    expect(swift).toContain('body.accept(expectedLength: response.expectedContentLength)')
    expect(swift).toContain('if !body.append(data) { dataTask.cancel() }')
    expect(swift).toContain('done(0, "", wearFetchLimitMessage(body.limit))')
    expect(swift).not.toMatch(/dataTask\(with: request\) \{/)
    expect(wearPolicySwift).toContain(`let wearMaxFetchBodyBytes = ${MAX_FETCH_BODY_BYTES}`)
  })

  it('prints script console output and error text in debug builds only', () => {
    expect(swift).toContain(
      'case "console":\n      // Script console output reaches standard output in debug builds only.\n#if DEBUG\n      print("[wear js] \\(payload)")\n#endif\n',
    )
    expect(swift).toContain(
      '#if DEBUG\n      print("[wear js error] \\(message)")\n' +
        "      // After a protocol mismatch the shell's event of the mismatch stands for\n" +
        '      // the error the script throws because of it (handleIncompatible).\n' +
        '      if !incompatible {\n' +
        '        postErrorEvent(context: context ?? "uncaught error in \\(label)", message: message)\n' +
        '      }\n#else\n      // Release builds print no script-provided text.\n      print("[wear js error] in \\(label)")\n#endif\n',
    )
    expect(swift).toContain(
      '#if DEBUG\n    print("[wear js error] \\(message)")\n    postErrorEvent(context: "unhandled promise rejection", message: message)\n#else\n    print("[wear js error] unhandled promise rejection")\n#endif\n',
    )
  })
})

describe('sign-in hosts', () => {
  it('holds the watchOS authorization URL to network.allow', () => {
    const swift = readRepoPluginFile('sign-in', 'watchos/WearSignIn.swift')
    expect(swift).toContain('if let reason = wearAllowListViolation(url) {')
    expect(swift).toContain('complete(.fail(.invalidArgument, "SignIn.signInWithWeb: \\(reason)"))')
    expect(swift.indexOf('wearAllowListViolation(url)')).toBeLessThan(
      swift.indexOf('ASWebAuthenticationSession(url: url'),
    )
    expect(wearRuntimeSwift()).toContain('func wearAllowListViolation(_ url: URL) -> String? {')
  })

  it('holds the Wear OS authorization URL to network.allow', () => {
    const files = generate('wearos', undefined, { signIn: true })
    const source = fileContent(files, '/WearSignInSource.kt')
    expect(source).toContain(
      'WearSignInModel.hostNotAllowed(parsed.authorizationUrl, WearGenerated.NETWORK_ALLOW)',
    )
    expect(source.indexOf('hostNotAllowed(')).toBeLessThan(source.indexOf('OAuthRequest.Builder'))
    expect(fileContent(files, '/WearSignInModelTest.kt')).toContain(
      'fun theProviderHostIsHeldToTheNetworkAllowList()',
    )
  })
})

describe('notification choices on wearos', () => {
  const files = generate('wearos', undefined, { notifications: true })
  const source = fileContent(files, '/WearNotifications.kt')

  it('puts this install’s secret in every notification intent and requires it', () => {
    expect(source).toContain('.putExtra(WearNotificationKeys.EXTRA_SECRET, secret(context))')
    expect(source).toContain('.putExtra(WearOpen.EXTRA_SECRET, secret(context))')
    expect(source).toContain(
      'if (!WearOpen.secretMatches(WearNotificationSystem.secret(context), presented)) {',
    )
    // The shell keeps the secret, under the preference key of earlier versions.
    expect(source).toContain('fun secret(context: Context): String = WearOpen.secret(context)')
    const holder = fileContent(files, '/WearOpen.kt')
    expect(holder).toContain(
      'context.getSharedPreferences(SECRET_PREFERENCES, Context.MODE_PRIVATE)',
    )
    expect(holder).toContain('MessageDigest.isEqual(')
    expect(holder).toContain('SecureRandom')
    expect(fileContent(files, '/WearNotificationsStoreTest.kt')).toContain(
      'fun aChoiceIsTakenOnlyWithThisInstallsSecret()',
    )
  })
})

describe('the Wear OS development channel', () => {
  it('reads its settings from a file in private storage, not from launch extras', () => {
    const debug = fileContent(
      generate('wearos'),
      'app/src/debug/java/wearjs/shell/WearDevChannel.kt',
    )
    expect(debug).not.toContain('getStringExtra')
    expect(debug).not.toContain('import android.content.Intent')
    expect(debug).toContain('fun start(runtime: WearRuntime, directory: File): WearDevChannel? {')
    expect(debug).toContain('file.delete()')
    expect(fileContent(generate('wearos'), '/WearRuntime.kt')).toContain(
      'WearDevChannel.start(this@WearRuntime, appContext.noBackupFilesDir)',
    )
  })

  it('writes the file from standard input, with values that cannot add a line', () => {
    const values = { server: 'http://127.0.0.1:5173', token: 'ab12', client: 'dev-1' }
    expect(devConfigShellCommand('com.example.a')).toBe(
      "run-as com.example.a sh -c 'umask 077; mkdir -p no_backup && cat > no_backup/wear-dev-channel.properties'",
    )
    expect(devConfigInput(values)).toBe('server=http://127.0.0.1:5173\ntoken=ab12\nclient=dev-1\n')
    for (const bad of ["a'b", 'a b', 'a;b', 'a$(id)', 'a`id`', 'a|b', 'a\nb', 'a\\b', '']) {
      expect(() => devConfigInput({ ...values, token: bad })).toThrow(
        'has characters the channel file cannot hold',
      )
    }
    expect(() => devConfigShellCommand("com.example.a'; id")).toThrow(
      'is not an Android application id',
    )
  })
})

/**
 * The text of a Swift file that a release build compiles: the lines outside
 * `#if DEBUG` branches (the `#else` branch of one is release code).
 */
const outsideDebug = (text: string): string => {
  const kept: string[] = []
  // For each open #if, whether its current branch is debug code.
  const open: boolean[] = []
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (/^#if\b/.test(trimmed)) open.push(trimmed === '#if DEBUG')
    else if (/^#(else|elseif)\b/.test(trimmed)) open[open.length - 1] = false
    else if (trimmed === '#endif') open.pop()
    else if (!open.includes(true)) kept.push(line)
  }
  return kept.join('\n')
}

describe('recordings in a release build', () => {
  // The recorder is script text that the dev server sends with a reload
  // (wear dev --record); the shells carry none of it, and only their debug
  // code takes a reload.
  const RECORDER = /__wearRecorder|__wearTrace|virtualDate/
  const RELOAD = /restartScript|device\/bundle|X-Wear-Bundle|"reload"/
  const all = { watchos: generate('watchos'), wearos: generate('wearos') }

  it('has no text of the recorder in any generated file', () => {
    for (const files of Object.values(all)) {
      for (const file of files) {
        expect(`${file.path}: ${RECORDER.test(file.content.toString())}`).toBe(
          `${file.path}: false`,
        )
      }
    }
  })

  it('has no reload route in the release source sets', () => {
    const swift = all.watchos.filter(file => file.path.endsWith('.swift'))
    expect(swift.some(file => RELOAD.test(file.content.toString()))).toBe(true)
    expect(outsideDebug('a\n#if DEBUG\nb\n#if os(watchOS)\nc\n#endif\n#else\nd\n#endif\ne')).toBe(
      'a\nd\ne',
    )
    for (const file of swift) {
      const text = outsideDebug(file.content.toString())
      expect(`${file.path}: ${RELOAD.test(text)}`).toBe(`${file.path}: false`)
    }
    const kotlin = all.wearos.filter(file => file.path.endsWith('.kt'))
    expect(kotlin.some(file => RELOAD.test(file.content.toString()))).toBe(true)
    for (const file of kotlin) {
      if (/\/src\/(debug|testDebug|androidTestDebug)\//.test(file.path)) continue
      expect(`${file.path}: ${RELOAD.test(file.content.toString())}`).toBe(`${file.path}: false`)
    }
  })
})

describe('the Gradle wrapper', () => {
  it('pins the distribution checksum gradle.org publishes for Gradle 9.8.1', () => {
    const properties = fileContent(generate('wearos'), 'gradle/wrapper/gradle-wrapper.properties')
    expect(properties).toContain(
      'distributionUrl=https\\://services.gradle.org/distributions/gradle-9.8.1-bin.zip\n',
    )
    expect(properties).toContain(
      'distributionSha256Sum=dce76f55f8e251a3a1f130eb120f30b3d271de2b76c9b0729d316b5a1b6dc01f\n',
    )
  })
})

describe('watchos engine limits', () => {
  it('sets a memory limit and an interrupt handler', () => {
    expect(wearShimC).toContain('JS_SetMemoryLimit(engine->rt, next_memory_limit_bytes)')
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
  /** The cases every shell and the preview are tested with. */
  const hosts = (
    JSON.parse(networkPolicyCases()) as {
      hosts: { host: string; allow: string[]; allowed: boolean }[]
    }
  ).hosts

  it.each(hosts)('matches $host with $allow as the shells do', ({ host, allow, allowed }) => {
    expect(hostAllowed(host, allow)).toBe(allowed)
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

  it('appears in each shell', () => {
    const swift = fileContent(generate('watchos', network), 'WearGenerated.swift')
    const kotlin = fileContent(generate('wearos', network), 'WearGenerated.kt')
    expect(swift).toContain(
      'static let networkAllow: [String] = ["api.example.com", "*.example.org"]',
    )
    expect(kotlin).toContain(
      'val NETWORK_ALLOW: List<String> = listOf("api.example.com", "*.example.org")',
    )
    // The runtime holds no list of its own; it reads the constant.
    expect(fileContent(generate('watchos', network), 'WearRuntime.swift')).toContain(
      'wearHostAllowed(host, WearGenerated.networkAllow)',
    )
    expect(fileContent(generate('wearos', network), 'WearRuntime.kt')).toContain(
      'wearHostAllowed(host, WearGenerated.NETWORK_ALLOW)',
    )
    for (const platform of ['watchos', 'wearos'] as const) {
      const runtime = fileContent(
        generate(platform, network),
        platform === 'watchos' ? 'WearRuntime.swift' : 'WearRuntime.kt',
      )
      expect(runtime).not.toContain('api.example.com')
    }
  })

  it('is empty when the config has none', () => {
    expect(fileContent(generate('watchos'), 'WearGenerated.swift')).toContain(
      'static let networkAllow: [String] = []',
    )
    expect(fileContent(generate('wearos'), 'WearGenerated.kt')).toContain(
      'val NETWORK_ALLOW: List<String> = listOf()',
    )
  })

  it('writes any text as a string literal, never as code', () => {
    // Configuration validation refuses such hosts; the constants file must
    // still quote whatever it is given.
    const hostile: ShellConstants = {
      errorCodes: [],
      versions: { bridge: 2, schema: 1, devtools: 1 },
      networkAllow: ['a"b', 'c\\d', 'e$f', 'g\nh', 'i\u0007j', 'k\\(l)', '${m}'],
      disabledPlugins: [['P"q', '"capabilities": { "x$y": true }']],
      plugins: {},
    }
    expect(wearGeneratedSwift(hostile)).toContain(
      'static let networkAllow: [String] = ["a\\"b", "c\\\\d", "e$f", "g\\u{a}h", "i\\u{7}j", "k\\\\(l)", "${m}"]',
    )
    expect(wearGeneratedSwift(hostile)).toContain(
      '"P\\"q": "\\"capabilities\\": { \\"x$y\\": true }",',
    )
    expect(wearGeneratedKt(hostile)).toContain(
      'val NETWORK_ALLOW: List<String> = listOf("a\\"b", "c\\\\d", "e\\$f", "g\\nh", "i\\u0007j", "k\\\\(l)", "\\${m}")',
    )
    expect(wearGeneratedKt(hostile)).toContain(
      '"P\\"q" to "\\"capabilities\\": { \\"x\\$y\\": true }",',
    )
    // No raw control character reaches either file.
    for (const text of [wearGeneratedSwift(hostile), wearGeneratedKt(hostile)]) {
      const controls = Array.from(text).filter(char => {
        const code = char.charCodeAt(0)
        return code < 0x20 && code !== 0x0a
      })
      expect(controls).toEqual([])
      expect(text).not.toContain('g\nh')
    }
  })

  it('blocks through the fetch completion path', () => {
    expect(wearRuntimeSwift()).toContain('blocked by network policy:')
    expect(wearRuntimeSwift()).toContain('#if DEBUG')
    expect(wearRuntimeKt('a.b')).toContain('blocked by network policy:')
    expect(wearRuntimeKt('a.b')).toContain('FLAG_DEBUGGABLE')
    expect(wearRuntimeKt('a.b')).toContain(
      'wearNetworkViolation(redirects.url, debuggable, WearGenerated.NETWORK_ALLOW)',
    )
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
  // The redirect step itself (count, policy, origin, credential headers) is
  // tested as behaviour by WearPolicyTests.swift and WearPolicyTest.kt.
  it('are vetted by the watchos session delegate with the policy step', () => {
    const swift = wearRuntimeSwift()
    expect(swift).toContain('willPerformHTTPRedirection')
    expect(swift).toMatch(
      /redirects\.follow\(location: location, to: url,[\s\S]*completionHandler\(nil\)/,
    )
    expect(swift).toContain(
      'for name in wearCredentialHeaders { next.setValue(nil, forHTTPHeaderField: name) }',
    )
    expect(swift).toContain(
      'URLSession(configuration: wearFetchConfiguration(), delegate: delegate',
    )
    expect(swift).not.toContain('URLSession.shared')
    expect(swift).not.toContain('URLSessionConfiguration.default')
    expect(swift).toContain('blocked by network policy: \\(reason)')
  })

  it('are followed manually on wearos, each through the policy step', () => {
    const kt = wearRuntimeKt()
    expect(kt).toContain('connection.instanceFollowRedirects = false')
    expect(kt).toContain('if (status in WEAR_REDIRECT_STATUSES && location != null) {')
    expect(kt).toContain('val refusal = redirects.follow(status, location)')
    expect(kt).toContain('redirects.sends(key)')
    expect(kt.indexOf('wearUrlFormViolation(text)')).toBeLessThan(kt.indexOf('URL(text)'))
    expect(kt.indexOf('wearNetworkViolation(redirects.url')).toBeLessThan(
      kt.indexOf('redirects.url.openConnection()'),
    )
    // No cookie store or response cache is installed for the process.
    expect(kt).not.toMatch(/CookieHandler|CookieManager|ResponseCache/)
  })
})

describe('capability-gated bridge', () => {
  const runtime = (platform: 'watchos' | 'wearos', caps?: Record<string, boolean>) =>
    fileContent(
      generate(platform, undefined, caps),
      platform === 'watchos' ? 'WearRuntime.swift' : 'WearRuntime.kt',
    )
  const constants = (platform: 'watchos' | 'wearos', caps?: Record<string, boolean>) =>
    fileContent(
      generate(platform, undefined, caps),
      platform === 'watchos' ? 'WearGenerated.swift' : 'WearGenerated.kt',
    )
  const setting = (key: string): string => `"capabilities": { "${key}": true }`
  const manifest = (caps?: Record<string, boolean>) =>
    fileContent(generate('wearos', undefined, caps), 'AndroidManifest.xml')

  /** The generated plugin registry of a shell. */
  const registry = (platform: 'watchos' | 'wearos', caps?: Record<string, boolean>) =>
    fileContent(
      generate(platform, undefined, caps),
      platform === 'watchos' ? 'WearPlugins.swift' : 'WearPlugins.kt',
    )

  it('generates haptics and storage handlers by default, health only on request', () => {
    for (const platform of ['watchos', 'wearos'] as const) {
      const source = runtime(platform)
      expect(registry(platform)).toMatch(/(wearjs\.shell\.)?WearHapticsPlugin\.register\(runtime\)/)
      expect(source).not.toContain('Haptics')
      expect(registry(platform)).toMatch(/(wearjs\.shell\.)?WearStoragePlugin\.register\(runtime\)/)
      expect(source).not.toContain('registerPlugin("Storage")')
      expect(source).not.toContain('registerHealthPlugin()')
    }
    expect(manifest()).toContain('android.permission.VIBRATE')
  })

  it('omits a handler, and the VIBRATE permission, when its capability is off', () => {
    for (const platform of ['watchos', 'wearos'] as const) {
      const source = runtime(platform, { haptics: false, storage: false })
      expect(registry(platform, { haptics: false, storage: false })).not.toContain('Haptics')
      expect(registry(platform, { haptics: false, storage: false })).not.toContain('Storage')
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
    expect(registry('watchos', { storage: false })).toContain('WearHapticsPlugin.register(runtime)')
    expect(registry('watchos', { storage: false })).not.toContain('WearStoragePlugin')
    expect(swift).not.toContain('UserDefaults')
  })

  it('names the fix when a known plugin is disabled', () => {
    const caps = { storage: false, health: true }
    const off = [
      ['Storage', 'storage'],
      ['SecureStorage', 'secureStorage'],
      ['PhoneLink', 'phoneLink'],
      ['Notifications', 'notifications'],
      ['Sessions', 'sessions'],
      ['Motion', 'motion'],
      ['Location', 'location'],
      ['Buttons', 'buttons'],
      ['Speech', 'speech'],
      ['SignIn', 'signIn'],
      ['Attestation', 'attestation'],
      ['Widgets', 'widgets'],
    ]
    expect(constants('watchos', caps)).toContain(
      `static let disabledPlugins: [String: String] = [\n${off.map(([plugin, key]) => `    ${JSON.stringify(plugin)}: ${JSON.stringify(setting(key))},`).join('\n')}\n  ]`,
    )
    expect(runtime('watchos', caps)).toContain(
      'result: .fail(.disabled, "\\(plugin) is disabled: set \\(setting) in wear.config.json and run wear sync"),',
    )
    expect(constants('wearos', caps)).toContain(
      `val DISABLED_PLUGINS: Map<String, String> = mapOf(\n${off.map(([plugin, key]) => `    ${JSON.stringify(plugin)} to ${JSON.stringify(setting(key))},`).join('\n')}\n  )`,
    )
    expect(runtime('wearos', caps)).toContain(
      'WearResult.fail(WearErrorCode.DISABLED, "$plugin is disabled: set $setting in wear.config.json and run wear sync")',
    )
    // The message equals the runtime's failure table entry once filled in.
    expect(
      BRIDGE_FAILURES.error('disabled', {
        plugin: 'Storage',
        setting: setting('storage'),
        method: 'get',
      }).message,
    ).toBe(
      'Storage is disabled: set "capabilities": { "storage": true } in wear.config.json and run wear sync',
    )
  })

  it('lists the opt-in plugins as disabled by default and nothing disabled when all are on', () => {
    const optIn = [
      ['Health', 'health'],
      ['SecureStorage', 'secureStorage'],
      ['PhoneLink', 'phoneLink'],
      ['Notifications', 'notifications'],
      ['Sessions', 'sessions'],
      ['Motion', 'motion'],
      ['Location', 'location'],
      ['Buttons', 'buttons'],
      ['Speech', 'speech'],
      ['SignIn', 'signIn'],
      ['Attestation', 'attestation'],
      ['Widgets', 'widgets'],
    ]
    expect(constants('watchos')).toContain(
      `static let disabledPlugins: [String: String] = [\n${optIn.map(([plugin, key]) => `    ${JSON.stringify(plugin)}: ${JSON.stringify(setting(key))},`).join('\n')}\n  ]`,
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
      widgets: true,
    }
    expect(constants('wearos', allOn)).toContain(
      'val DISABLED_PLUGINS: Map<String, String> = mapOf()',
    )
    expect(constants('watchos', allOn)).toContain(
      'static let disabledPlugins: [String: String] = [:]',
    )
  })

  it('keeps the plain not-implemented message for unknown plugins', () => {
    expect(runtime('watchos')).toContain(
      'result: .fail(.notImplemented, "\\(plugin).\\(method) is not implemented on \\(wearPlatformName)"),',
    )
    expect(runtime('watchos')).toContain('private let wearPlatformName = "watchos"')
    expect(runtime('wearos')).toContain(
      'WearResult.fail(WearErrorCode.NOT_IMPLEMENTED, "$plugin.$method is not implemented on $WEAR_PLATFORM")',
    )
    expect(runtime('wearos')).toContain('private const val WEAR_PLATFORM = "wearos"')
  })

  it('exposes registerPlugin to app-owned code in each shell', () => {
    expect(runtime('watchos')).toMatch(/\n {2}func registerPlugin\(/)
    expect(runtime('wearos')).toMatch(/\n {2}fun registerPlugin\(/)
    // The handler type moved to the bridge types file, with the result type.
    const types = fileContent(generate('wearos'), 'WearBridgeTypes.kt')
    expect(types).toMatch(/\ntypealias WearPluginHandler =/)
    expect(fileContent(generate('watchos'), 'WearBridgeTypes.swift')).toMatch(
      /\ntypealias WearPluginHandler =/,
    )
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
    expect(text(watchos, 'Sources/WearSignInPlugin.swift')).not.toMatch(LOGGING)
    const kotlin = text(wearos, 'WearSignInPlugin.kt')
    expect(kotlin).toContain('WearSignInSource(runtime.context) { runtime.activity }')
    expect(kotlin).not.toMatch(LOGGING)
    expect(kotlin).not.toContain('runtime::log')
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
    expect(text(watchos, 'Sources/WearAttestationPlugin.swift')).not.toMatch(LOGGING)
    const kotlin = text(wearos, 'WearAttestationPlugin.kt')
    expect(kotlin).toContain('WearAttestationSource(runtime.context)\n')
    expect(kotlin).not.toMatch(LOGGING)
    expect(kotlin).not.toContain('runtime::log')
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
