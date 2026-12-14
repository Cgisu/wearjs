import { getPlatformDefinition } from './platforms'
import { workspacePlugins } from '../test/workspace-plugins'

const base = { appId: 'com.example.a', appName: 'A', appDir: 'app' }

type Files = ReturnType<ReturnType<typeof getPlatformDefinition>['generate']>

const generate = (platform: 'watchos' | 'wearos', capabilities?: object, watchos?: object): Files =>
  getPlatformDefinition(platform).generate({
    plugins: workspacePlugins(),
    projectDir: '/p',
    platformDir: `/p/platforms/${platform}`,
    config: {
      ...base,
      ...(capabilities === undefined ? {} : { capabilities }),
      ...(watchos === undefined ? {} : { watchos }),
    } as never,
  })

const text = (files: Files, suffix: string): string => {
  const file = files.find(f => f.path.endsWith(suffix))
  if (!file) throw new Error(`missing ${suffix}`)
  return file.content.toString()
}

const SRC = 'app/src/main/java/wearjs/shell/'
const TESTS = 'app/src/test/java/wearjs/shell/'
const ENTITLEMENT = 'com.apple.developer.applesignin: [Default]'

/** The rejections each shell sends, as the plugin's REFERENCE.md lists them. */
const SHARED = [
  'SignIn.signInWithWeb failed: the state in the response does not match',
  'SignIn.signInWithWeb failed: the response has no code',
  'SignIn.signInWithWeb failed: ',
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

describe('signIn capability off', () => {
  it.each([[undefined], [{ signIn: false }]])('generates nothing for it (%p)', caps => {
    const wearos = generate('wearos', caps)
    expect(wearos.filter(f => /WearSignIn/.test(f.path))).toEqual([])
    const gradle = text(wearos, 'app/build.gradle')
    expect(gradle).not.toContain('androidx.credentials')
    expect(gradle).not.toContain('wear-phone-interactions')
    const runtime = text(wearos, 'WearRuntime.kt')
    expect(runtime).not.toContain('SignIn')
    expect(text(wearos, 'WearPlugins.kt')).not.toContain('SignIn')
    expect(runtime).toContain(DISABLED_LOOKUP.wearos)
    expect(text(wearos, 'WearGenerated.kt')).toContain(disabledEntry('wearos', 'SignIn', 'signIn'))
    expect(runtime).not.toContain('WearSignInSource')
    const watchos = generate('watchos', caps, { signInWithApple: true })
    expect(watchos.filter(f => /WearSignIn/.test(f.path))).toEqual([])
    expect(text(watchos, 'WearRuntime.swift')).toContain(DISABLED_LOOKUP.watchos)
    expect(text(watchos, 'WearRuntime.swift')).not.toContain('SignIn')
    expect(text(watchos, 'WearPlugins.swift')).not.toContain('SignIn')
    expect(text(watchos, 'WearGenerated.swift')).toContain(
      disabledEntry('watchos', 'SignIn', 'signIn'),
    )
    // watchos.signInWithApple alone adds no entitlement.
    expect(text(watchos, 'project.yml')).not.toContain('applesignin')
  })
})

describe('signIn capability on, watchOS', () => {
  const web = generate('watchos', { signIn: true })
  const apple = generate('watchos', { signIn: true }, { signInWithApple: true })
  const source = text(web, 'Sources/WearSignIn.swift')

  it('adds the entitlement only with watchos.signInWithApple', () => {
    expect(text(web, 'project.yml')).not.toContain('applesignin')
    expect(text(web, 'project.yml')).not.toContain('Watch.entitlements')
    const project = text(apple, 'project.yml')
    expect(project).toContain(`      properties:\n        ${ENTITLEMENT}\n`)
    expect(text(apple, '.gitignore')).toContain('Watch.entitlements')
    // The source is the same for every project; the value is a generated constant.
    expect(source).toContain('static let appleEnabled = WearGenerated.SignIn.appleEnabled')
    expect(text(apple, 'Sources/WearSignIn.swift')).toBe(source)
    expect(text(web, 'WearGenerated.swift')).toContain(
      '  enum SignIn {\n    static let appleEnabled = false\n  }',
    )
    expect(text(apple, 'WearGenerated.swift')).toContain(
      '  enum SignIn {\n    static let appleEnabled = true\n  }',
    )
  })

  it('registers the handler, the revoked event and the reset on reload from its own file', () => {
    expect(text(web, 'WearPlugins.swift')).toContain('  WearSignInPlugin.register(runtime)\n')
    expect(text(web, 'WearRuntime.swift')).not.toContain('SignIn')
    const plugin = text(web, 'Sources/WearSignInPlugin.swift')
    expect(plugin).toContain('source.attach { [weak runtime] in')
    expect(plugin).toContain('runtime?.emitPluginEvent("SignIn", "revoked", dataJson: "{}")')
    expect(plugin).toContain('runtime.onScriptReset { source.reset() }')
    expect(plugin).toContain(
      'runtime.registerPlugin("SignIn") { method, argsJson, complete in\n      source.handle(method: method, argsJson: argsJson, complete: complete)',
    )
    expect(source).toContain(
      'forName: ASAuthorizationAppleIDProvider.credentialRevokedNotification, object: nil',
    )
  })

  it('reports availability from the configuration and never asks for a password', () => {
    expect(source).toContain(
      'complete(.json(Self.json(["platform": Self.appleEnabled, "password": false, "web": true])))',
    )
    expect(source).toContain('complete(Self.passwordNotAvailable)')
    expect(source).toContain(
      'static let passwordNotAvailable = WearResult.fail(.unavailable, "SignIn.signInWithPassword failed: not available on watchOS")',
    )
    expect(source).not.toContain('ASAuthorizationPasswordProvider')
    // Without the entitlement the Apple request is not made at all.
    expect(source).toContain(
      'guard Self.appleEnabled else {\n      complete(Self.notSetUp("signInWithPlatform"))',
    )
  })

  it('maps the scopes and the errors of Sign in with Apple', () => {
    expect(source).toContain('case "email": return .email')
    expect(source).toContain('case "name": return .fullName')
    expect(source).toContain('request.nonce = nonce')
    expect(source).toContain('static let authorizationUnknown = 1000')
    expect(source).toContain('static let authorizationCanceled = 1001')
    expect(source).toContain('PersonNameComponentsFormatter().string(from: fullName)')
    expect(source).toContain('String(data: tokenData, encoding: .utf8)')
  })

  it('runs OAuth with PKCE S256 in a web session and checks the state first', () => {
    expect(source).toContain('ASWebAuthenticationSession(url: url, callbackURLScheme: scheme)')
    expect(source).toContain('let redirectUri = "\\(scheme):/oauth"')
    expect(source).toContain('SecRandomCopyBytes(kSecRandomDefault, count, &bytes)')
    expect(source).toContain('SHA256.hash(data: Data(verifier.utf8))')
    expect(source).toContain('("code_challenge_method", "S256")')
    expect(source).toContain('static let webCanceled = 1')
    const outcome = source.slice(source.indexOf('static func webOutcome'))
    expect(outcome.indexOf('stateMismatch')).toBeLessThan(outcome.indexOf('webError('))
    expect(outcome.indexOf('stateMismatch')).toBeLessThan(outcome.indexOf('guard let code'))
  })

  it('carries the documented messages', () => {
    for (const message of SHARED) expect(source).toContain(message)
    expect(source).toContain('"SignIn.\\(method) failed: cancelled"')
    expect(source).toContain('"SignIn.\\(method) failed: a sign-in is already in progress"')
    expect(source).toContain(
      'failed: Sign in with Apple is not set up for this app (set \\"watchos.signInWithApple\\": true in wear.config.json',
    )
    expect(source).toContain('SignIn.signInWithPassword failed: not available on watchOS')
    expect(source).toContain('SignIn.signInWithWeb needs callbackScheme on watchOS')
  })
})

describe('signIn capability on, Wear OS', () => {
  const files = generate('wearos', { signIn: true })
  const source = text(files, 'WearSignInSource.kt')
  const model = text(files, 'WearSignInModel.kt')

  it('adds the sources, the JVM test and the four libraries', () => {
    for (const name of ['WearSignInModel.kt', 'WearSignInSource.kt']) {
      expect(files.some(f => f.path === SRC + name)).toBe(true)
    }
    expect(files.some(f => f.path === `${TESTS}WearSignInModelTest.kt`)).toBe(true)
    const gradle = text(files, 'app/build.gradle')
    for (const line of [
      "implementation 'androidx.credentials:credentials:1.6.0'",
      "implementation 'androidx.credentials:credentials-play-services-auth:1.6.0'",
      "implementation 'com.google.android.libraries.identity.googleid:googleid:1.1.1'",
      "implementation 'androidx.wear:wear-phone-interactions:1.1.1'",
    ]) {
      expect(gradle).toContain(line)
    }
    expect(gradle).toContain('1.2.x carries Kotlin 2.4 metadata')
  })

  it('reaches the activity, resets on reload and detaches with the activity', () => {
    expect(text(files, 'MainActivity.kt')).toContain(
      '    runtime = WearRuntime(applicationContext, model)\n    runtime.activity = this\n',
    )
    expect(text(files, 'WearPlugins.kt')).toContain(
      '  wearjs.shell.WearSignInPlugin.register(runtime)\n',
    )
    const plugin = text(files, 'WearSignInPlugin.kt')
    expect(plugin).toContain('WearSignInSource(runtime.context) { runtime.activity }')
    expect(plugin).toContain('runtime.onScriptReset { source.reset() }')
    expect(plugin).toContain('runtime.onShutdown(source::detach)')
    const runtime = text(files, 'WearRuntime.kt')
    expect(runtime).not.toContain('SignIn')
    expect(runtime).not.toContain('signInSource')
    expect(runtime).toContain('    activity = null\n')
    expect(source).toContain('host.lifecycleScope.launch {')
    expect(source).toContain('credentialJob?.cancel()')
    expect(source).toContain('webClient?.close()')
  })

  it('asks Credential Manager for Google accounts and saved passwords', () => {
    expect(source).toContain('.setServerClientId(serverClientId)')
    expect(source).toContain('.setFilterByAuthorizedAccounts(false)')
    expect(source).toContain('parsed.nonce?.let { builder.setNonce(it) }')
    expect(source).toContain('GoogleIdTokenCredential.createFrom(credential.data)')
    expect(source).toContain('WearSignInModel.subject(google.idToken)')
    expect(source).toContain('addCredentialOption(GetPasswordOption())')
    expect(source).toContain('manager.clearCredentialState(ClearCredentialStateRequest())')
    expect(source).toContain(
      'is GetCredentialCancellationException -> WearSignInModel.Failure.CANCELLED',
    )
    expect(source).toContain('is NoCredentialException -> WearSignInModel.Failure.NO_CREDENTIAL')
  })

  it('hands OAuth to the phone with the state it adds itself', () => {
    expect(source).toContain('RemoteAuthClient.create(context)')
    expect(source).toContain('.setCodeChallenge(CodeChallenge(CodeVerifier(verifier)))')
    expect(source).toContain('val redirectUri = request.redirectUrl')
    expect(source).toContain('response.errorCode != RemoteAuthClient.NO_ERROR')
    expect(source).toContain(
      'WearSignInModel.providerUrl(parsed.authorizationUrl, state, parsed.scope)',
    )
    expect(model).toContain('const val REMOTE_ERROR_UNSUPPORTED = 0')
    expect(model).toContain('const val REMOTE_ERROR_PHONE_UNAVAILABLE = 1')
  })

  it('carries the same messages as the watchOS shell', () => {
    for (const message of SHARED) expect(model).toContain(message)
    for (const message of [
      'SignIn.signInWithPlatform needs googleServerClientId on Wear OS',
      'SignIn.getCredentialState failed: not available on Wear OS',
      'SignIn.signInWithWeb failed: the phone cannot open the sign-in page',
      '"SignIn.$method failed: cancelled"',
      '"SignIn.$method failed: no saved credential"',
      '"SignIn.$method failed: a sign-in is already in progress"',
    ]) {
      expect(model).toContain(message)
    }
    // "the phone is not reachable" is a failure of signInWithWeb, the one call
    // that hands sign-in to the phone.
    expect(model).toContain(
      'WearFailure(WearErrorCode.UNAVAILABLE, "SignIn.$method failed: the phone is not reachable")',
    )
    expect(model).toContain('REMOTE_ERROR_PHONE_UNAVAILABLE -> phoneUnreachable("signInWithWeb")')
    expect(model.match(/phoneUnreachable\(/g)).toHaveLength(2)
  })
})
