import { getPlatformDefinition } from './platforms'
import { workspacePlugins } from '../test/workspace-plugins'

const base = { appId: 'com.example.a', appName: 'A', appDir: 'app' }

type Files = ReturnType<ReturnType<typeof getPlatformDefinition>['generate']>

const generate = (platform: 'watchos' | 'wearos', capabilities?: object): Files =>
  getPlatformDefinition(platform).generate({
    plugins: workspacePlugins(),
    projectDir: '/p',
    platformDir: `/p/platforms/${platform}`,
    config: { ...base, ...(capabilities === undefined ? {} : { capabilities }) } as never,
  })

const text = (files: Files, suffix: string): string => {
  const file = files.find(f => f.path.endsWith(suffix))
  if (!file) throw new Error(`missing ${suffix}`)
  return file.content.toString()
}

const SRC = 'app/src/main/java/wearjs/shell/'
const TESTS = 'app/src/test/java/wearjs/shell/'

/** What follows "Attestation.<method> failed: " in the rejections each shell sends. */
const SHARED = [
  'not supported on this watch',
  'the attestation service is not reachable, try again',
  'invalid arguments',
  'cancelled',
]

/**
 * The entry of the generated table of plugins the project could enable
 * (`WearGenerated.disabledPlugins` on watchOS, `WearGenerated.DISABLED_PLUGINS`
 * on Wear OS): the plugin and the setting its DISABLED message quotes.
 */
const disabledEntry = (platform: 'watchos' | 'wearos', plugin: string, key: string): string =>
  `${JSON.stringify(plugin)}${platform === 'watchos' ? ':' : ' to'} ${JSON.stringify(`"capabilities": { "${key}": true }`)},`

/** The runtime line that answers a call to a plugin of that table with DISABLED. */
const DISABLED_LOOKUP = {
  watchos: 'if let setting = WearGenerated.disabledPlugins[plugin] {',
  wearos: 'val setting = WearGenerated.DISABLED_PLUGINS[plugin]',
} as const

describe('attestation capability off', () => {
  it.each([[undefined], [{ attestation: false }]])('generates nothing for it (%p)', caps => {
    const wearos = generate('wearos', caps)
    expect(wearos.filter(f => /WearAttestation/.test(f.path))).toEqual([])
    expect(text(wearos, 'app/build.gradle')).not.toContain('com.google.android.play')
    const runtime = text(wearos, 'WearRuntime.kt')
    expect(runtime).not.toContain('Attestation')
    expect(runtime).not.toContain('attestationSource')
    expect(text(wearos, 'WearPlugins.kt')).not.toContain('Attestation')
    expect(runtime).toContain(DISABLED_LOOKUP.wearos)
    expect(text(wearos, 'WearGenerated.kt')).toContain(
      disabledEntry('wearos', 'Attestation', 'attestation'),
    )
    const watchos = generate('watchos', caps)
    expect(watchos.filter(f => /WearAttestation/.test(f.path))).toEqual([])
    const swift = text(watchos, 'WearRuntime.swift')
    expect(swift).not.toContain('Attestation')
    expect(text(watchos, 'WearPlugins.swift')).not.toContain('Attestation')
    expect(swift).toContain(DISABLED_LOOKUP.watchos)
    expect(text(watchos, 'WearGenerated.swift')).toContain(
      disabledEntry('watchos', 'Attestation', 'attestation'),
    )
  })
})

describe('attestation capability on, watchOS', () => {
  const files = generate('watchos', { attestation: true })
  const source = text(files, 'Sources/WearAttestation.swift')

  it('adds no entitlement, so the environment follows how the app was installed', () => {
    const project = text(files, 'project.yml')
    expect(project).not.toContain('appattest')
    expect(project).not.toContain('devicecheck')
    expect(project).not.toContain('Watch.entitlements')
    expect(source).toContain('import DeviceCheck')
  })

  it('registers the handler and the reset on reload from its own file', () => {
    expect(text(files, 'WearPlugins.swift')).toContain(
      '  WearAttestationPlugin.register(runtime)\n',
    )
    expect(text(files, 'WearRuntime.swift')).not.toContain('Attestation')
    const plugin = text(files, 'Sources/WearAttestationPlugin.swift')
    expect(plugin).toContain('let source = WearAttestation.shared')
    expect(plugin).toContain('runtime.onScriptReset { source.reset() }')
    expect(plugin).toContain(
      'runtime.registerPlugin("Attestation") { method, argsJson, complete in\n      source.handle(method: method, argsJson: argsJson, complete: complete)',
    )
  })

  it('answers availability from App Attest and prepare at once', () => {
    expect(source).toContain(
      'complete(.json(Self.json(["supported": DCAppAttestService.shared.isSupported])))',
    )
    const prepare = source.slice(source.indexOf('case "prepare":'))
    expect(prepare.slice(0, prepare.indexOf('case "createKey"'))).toContain('complete(.ok)')
  })

  it('hashes the challenge and the client data with SHA-256 over their UTF-8 bytes', () => {
    expect(source).toContain('Data(SHA256.hash(data: Data(text.utf8)))')
    expect(source).toContain('service.generateKey { keyId, error in')
    expect(source).toContain(
      'service.attestKey(keyId, clientDataHash: Self.clientDataHash(challenge))',
    )
    expect(source).toContain(
      'service.generateAssertion(keyId, clientDataHash: Self.clientDataHash(clientData))',
    )
    expect(source).toContain('Self.json(["attestation": attestation.base64EncodedString()])')
    expect(source).toContain(
      'Self.json(["platform": "apple", "token": assertion.base64EncodedString()])',
    )
  })

  it('asks for a DeviceCheck token only on a supported device', () => {
    const block = source.slice(source.indexOf('private func deviceToken'))
    expect(block.indexOf('guard device.isSupported')).toBeGreaterThan(0)
    expect(block.indexOf('guard device.isSupported')).toBeLessThan(
      block.indexOf('device.generateToken'),
    )
    expect(block).toContain('Self.json(["token": token.base64EncodedString()])')
  })

  it('checks support and the arguments before every App Attest call', () => {
    for (const method of ['createKey', 'attestKey', 'assert']) {
      expect(source).toContain(
        `guard service.isSupported else {\n      complete(Self.notSupported("${method}"))`,
      )
    }
    expect(source).toContain('let length = value.utf16.count')
    expect(source).toContain('static let minChallengeLength = 16')
    expect(source).toContain('static let maxChallengeLength = 512')
    expect(source).toContain('static let maxClientDataLength = 4096')
    expect(source).toContain('static let maxKeyIdLength = 256')
  })

  it('maps the DeviceCheck error codes to the documented messages', () => {
    expect(source).toContain('guard failure.domain == DCError.errorDomain')
    expect(source).toContain(
      'case DCError.Code.featureUnsupported.rawValue: return notSupported(method)',
    )
    expect(source).toContain('case DCError.Code.invalidInput.rawValue: return invalid(method)')
    expect(source).toContain('case DCError.Code.invalidKey.rawValue: return invalidKey(method)')
    expect(source).toContain(
      'case DCError.Code.serverUnavailable.rawValue: return unreachable(method)',
    )
    expect(source).toContain('default: return failed(method, code: failure.code)')
    // Each message with the code the plugin's failure table gives it.
    const codes: Record<string, string> = {
      'not supported on this watch': 'unavailable',
      'the attestation service is not reachable, try again': 'unavailable',
      'invalid arguments': 'invalidArgument',
      cancelled: 'cancelled',
      'the key is not valid, create a new one': 'nativeError',
      'error \\(code)': 'nativeError',
    }
    expect(SHARED.every(message => message in codes)).toBe(true)
    for (const [message, code] of Object.entries(codes)) {
      expect(source).toContain(`.fail(.${code}, "Attestation.\\(method) failed: ${message}")`)
    }
  })

  it('settles each waiting call once and drops them on reload', () => {
    const reset = source.slice(source.indexOf('func reset()'))
    const body = reset.slice(0, reset.indexOf('\n  }\n'))
    expect(body).toContain('self.waiting = [:]')
    expect(body).toContain('call.complete(Self.cancelled(call.method))')
    expect(source).toContain(
      'guard let entry = self.waiting.removeValue(forKey: call) else { return }',
    )
  })
})

describe('attestation capability on, Wear OS', () => {
  const files = generate('wearos', { attestation: true })
  const source = text(files, 'WearAttestationSource.kt')
  const model = text(files, 'WearAttestationModel.kt')
  const tests = text(files, 'WearAttestationModelTest.kt')

  it('adds the sources, the JVM test and the library', () => {
    for (const name of ['WearAttestationModel.kt', 'WearAttestationSource.kt']) {
      expect(files.some(f => f.path === SRC + name)).toBe(true)
    }
    expect(files.some(f => f.path === `${TESTS}WearAttestationModelTest.kt`)).toBe(true)
    const gradle = text(files, 'app/build.gradle')
    expect(gradle).toContain("implementation 'com.google.android.play:integrity:1.6.0'")
    // The toolchain is the shell's own.
    expect(gradle).toBe(
      text(generate('wearos'), 'app/build.gradle').replace(
        '  // Local JVM tests',
        "  // Attestation plugin: Play Integrity standard requests (a token provider,\n  // then one token for each request the app's server protects).\n  implementation 'com.google.android.play:integrity:1.6.0'\n  // play-services-basement brings Fragment 1.1.0, which release lint rejects next\n  // to Activity 1.9 (InvalidFragmentVersionForActivityResult).\n  implementation 'androidx.fragment:fragment:1.8.5'\n\n  // Local JVM tests",
      ),
    )
  })

  it('registers the handler, resets on reload and detaches with the activity', () => {
    expect(text(files, 'WearPlugins.kt')).toContain(
      '  wearjs.shell.WearAttestationPlugin.register(runtime)\n',
    )
    const runtime = text(files, 'WearRuntime.kt')
    expect(runtime).not.toContain('Attestation')
    expect(runtime).not.toContain('attestationSource')
    const plugin = text(files, `${SRC}WearAttestationPlugin.kt`)
    expect(plugin).toContain('val source = WearAttestationSource(runtime.context)')
    expect(plugin).toContain('runtime.onScriptReset { source.reset() }')
    expect(plugin).toContain('runtime.onShutdown(source::detach)')
    const drop = source.slice(source.indexOf('private fun drop()'))
    const body = drop.slice(0, drop.indexOf('\n  }\n'))
    for (const line of [
      'generation++',
      'provider = null',
      'projectNumber = null',
      'calls.dropAll()',
    ]) {
      expect(body).toContain(line)
    }
  })

  it('prepares a provider with the project number as a Long and keeps it in memory', () => {
    expect(source).toContain('IntegrityManagerFactory.createStandard(context)')
    expect(source).toContain(
      'PrepareIntegrityTokenRequest.builder().setCloudProjectNumber(number).build()',
    )
    expect(model).toContain('fun projectNumber(digits: String): Long? = digits.toLongOrNull()')
    // A provider that arrives after a reload is not kept.
    const prepare = source.slice(source.indexOf('private fun startPrepare'))
    expect(prepare).toContain(
      'if (started == generation) {\n            provider = ready\n            projectNumber = number\n            onReady()',
    )
    expect(source).not.toMatch(/SharedPreferences|File\(|openFileOutput/)
  })

  it('asks for a token bound to the hash of the client data', () => {
    expect(source).toContain(
      'current.request(StandardIntegrityTokenRequest.builder().setRequestHash(hash).build())',
    )
    expect(source).toContain('val hash = WearAttestationModel.requestHash(clientData)')
    expect(model).toContain('Base64.getUrlEncoder().withoutPadding()')
    expect(model).toContain(
      'MessageDigest.getInstance("SHA-256").digest(clientData.toByteArray(Charsets.UTF_8))',
    )
    expect(model).toContain('JSONObject().put("platform", "google").put("token", token)')
    expect(source).toContain('complete(WearResult.Failure(WearAttestationModel.NOT_PREPARED))')
    expect(model).toContain(
      'val NOT_PREPARED = WearFailure(WearErrorCode.NATIVE_ERROR, "Attestation.assert failed: call prepare first")',
    )
    expect(source.indexOf('WearAttestationModel.NOT_PREPARED')).toBeLessThan(
      source.indexOf('AttestationAssertFlow('),
    )
  })

  it('prepares again once after an invalid provider, with the remembered project number', () => {
    expect(model).toContain(
      'if (code == WearAttestationModel.INTEGRITY_TOKEN_PROVIDER_INVALID && !retried) {\n        retried = true\n        prepare({ attempt() }) { prepareCode -> fail(prepareCode) }',
    )
    expect(source).toContain(
      'if (started == generation && number != null) startPrepare(number, onReady, onError)',
    )
    expect(tests).toContain('fun anInvalidProviderIsPreparedAgainOnceAndTheRequestRetriedOnce()')
    expect(tests).toContain('"ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0"')
  })

  it('reads the error code of a failed task, never its text', () => {
    expect(source).toContain('is StandardIntegrityException -> error.errorCode')
    expect(source).toContain('is ApiException -> error.statusCode')
    expect(source).not.toMatch(/\.message\b|localizedMessage|errorMessage|toString\(\)/)
  })

  it('rejects the watchOS-only calls by name', () => {
    expect(source).toContain(
      '"createKey", "attestKey", "getDeviceToken" -> complete(WearResult.Failure(WearAttestationModel.notAvailable(method)))',
    )
    expect(model).toContain(
      'WearFailure(WearErrorCode.UNAVAILABLE, "Attestation.$method failed: not available on Wear OS")',
    )
  })

  it('carries the documented messages', () => {
    // The error code of a failed Play Integrity call decides the message and
    // the code the call is rejected with.
    const start = model.indexOf(
      'fun failure(method: String, code: Int?): WearFailure = when (code) {',
    )
    expect(start).toBeGreaterThan(0)
    const table = model
      .slice(start, model.indexOf('\n  }\n', start))
      .replace(/\(\n\s+/g, '(')
      .replace(/,\n\s+/g, ', ')
      .replace(/\n\s+\)/g, ')')
    for (const [code, message] of [
      ['UNAVAILABLE', 'not supported on this watch'],
      ['UNAVAILABLE', 'the attestation service is not reachable, try again'],
      ['UNAVAILABLE', 'too many requests, try again later'],
      ['UNAVAILABLE', 'Google Play Store is missing or out of date'],
      ['UNAVAILABLE', 'Google Play services is missing or out of date'],
      ['INVALID_ARGUMENT', 'the cloud project number is not valid'],
      ['NATIVE_ERROR', 'the app is not recognized on this watch'],
      ['NATIVE_ERROR', 'error unknown'],
      ['NATIVE_ERROR', 'error $code'],
    ]) {
      expect(table).toContain(
        `WearFailure(WearErrorCode.${code}, "Attestation.$method failed: ${message}")`,
      )
    }
    expect(table).toContain('REQUEST_HASH_TOO_LONG -> invalid(method)')
    expect(model).toContain(
      'WearFailure(WearErrorCode.INVALID_ARGUMENT, "Attestation.$method failed: invalid arguments")',
    )
    expect(model).toContain(
      'WearFailure(WearErrorCode.CANCELLED, "Attestation.$method failed: cancelled")',
    )
  })
})
