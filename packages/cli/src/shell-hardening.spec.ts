import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { CONFIG_SPEC } from './config-spec'
import { loadConfig } from './config'
import { getPlatformDefinition } from './platforms'
import { DEV_BUNDLE_MARKER } from './platforms/marker'
import { makeBootstrapJs } from './platforms/shell-bootstrap'
import { APP_YML, releaseBundleCheckScript } from './platforms/watchos'
import { readRepoPluginFile, renderRepoPluginFile } from './platforms/native-files'
import { renderTreeViewSwift, wearRuntimeSwift } from './platforms/watchos-swift'
import { ACTIVITY_CONFIG_CHANGES, APP_GRADLE, APP_MANIFEST } from './platforms/wearos'
import { mainActivityKt, wearEngineKt, wearRuntimeKt } from './platforms/wearos-kotlin'
import { bundleIdLine } from './commands/sync'
import { STORAGE_FAILURES } from '../../plugins/storage/src/failures'
import { workspacePlugins } from '../test/workspace-plugins'

type Files = ReturnType<ReturnType<typeof getPlatformDefinition>['generate']>

const FIXTURE = path.join(__dirname, '..', '..', '..', '.github', 'fixtures', 'all-capabilities')
const base = { appId: 'com.example.a', appName: 'A', appDir: 'app' }

const generate = (platform: string, config: object, projectDir = '/p'): Files =>
  getPlatformDefinition(platform).generate({
    plugins: workspacePlugins(),
    projectDir,
    platformDir: path.join(projectDir, 'platforms', platform),
    config: config as never,
  })

const text = (files: Files, suffix: string): string => {
  const file = files.find(f => f.path.endsWith(suffix))
  if (!file) throw new Error(`missing ${suffix}`)
  return file.content.toString()
}

const ALL = Object.fromEntries(Object.keys(CONFIG_SPEC.capabilities.fields).map(key => [key, true]))

describe('the all-capabilities fixture of CI', () => {
  it('turns on every capability the CLI knows and validates', () => {
    const config = loadConfig(FIXTURE)
    expect(config.capabilities).toEqual(ALL)
    expect(config.network?.allow?.length).toBeGreaterThan(0)
  })

  it('generates each shell, with a google-services.json for the app id and no real key', () => {
    const config = loadConfig(FIXTURE)
    expect(text(generate('watchos', config, FIXTURE), 'WearPlugins.swift')).toContain(
      'WearAttestationPlugin.register(runtime)',
    )
    const wearos = generate('wearos', config, FIXTURE)
    expect(text(wearos, 'WearPlugins.kt')).toContain('WearAttestationPlugin.register(runtime)')
    const services = JSON.parse(text(wearos, 'app/google-services.json'))
    expect(services.client[0].client_info.android_client_info.package_name).toBe(config.appId)
    expect(services.client[0].api_key[0].current_key).toMatch(/^fake-/)
  })
})

describe('fetch on watchOS', () => {
  const swift = wearRuntimeSwift()

  it('rejects a URL that Foundation cannot parse instead of leaving the promise open', () => {
    expect(swift).toContain(
      'guard let urlString = spec["url"] as? String, let url = URL(string: urlString) else {\n      fetchDone(id, 0, "", "invalid URL", generation: generation)\n      return',
    )
    // fetchDone answers through __wearFetchDone with values, for the same script only.
    expect(swift).toContain(
      'callGlobal(\n      "__wearFetchDone", [.number(Double(id)), .number(Double(status)), .string(body), .string(error)],\n      generation: generation)',
    )
  })

  it('keeps every header, converting a value that is not text', () => {
    expect(swift).not.toContain('as? [String: String]')
    expect(swift).toContain('(value as? String) ?? String(describing: value)')
    // bootstrap.js sends every value as its string, as a browser's Headers does.
    for (const platform of ['watchos', 'wearos'] as const) {
      expect(makeBootstrapJs(platform)).toContain('out[name] = String(headers[name])')
      expect(makeBootstrapJs(platform)).toContain('headers: headerText(options.headers),')
    }
  })

  it('times out after 30 seconds, follows five redirects and drops credentials at another host', () => {
    expect(swift).toContain('configuration.timeoutIntervalForRequest = wearFetchTimeoutSeconds')
    expect(swift).toContain('request.timeoutInterval = wearFetchTimeoutSeconds')
    expect(swift).toContain('guard redirects.follow(to: url) else {')
    expect(swift).toContain('done(0, "", "too many redirects")')
    expect(swift).toContain('next.setValue(nil, forHTTPHeaderField: "Authorization")')
    expect(swift).toContain('next.setValue(nil, forHTTPHeaderField: "Cookie")')
  })
})

describe('storage', () => {
  const storageSwift = (): string => text(generate('watchos', base), 'WearStoragePlugin.swift')

  it('refuses a missing key or a value that is not text on Wear OS, as on watchOS', () => {
    const kotlin = text(generate('wearos', base), 'WearStoragePlugin.kt')
    expect(kotlin).toContain('val key = args.opt("key") as? String')
    expect(kotlin).toContain('val value = args.opt("value") as? String')
    for (const id of ['getNeedsKey', 'setNeedsKeyAndValue', 'removeNeedsKey'] as const) {
      const { code, message } = STORAGE_FAILURES.error(id)
      expect(code).toBe('INVALID_ARGUMENT')
      expect(kotlin).toContain(
        `complete(WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "${message}"))`,
      )
      expect(storageSwift()).toContain(`complete(.fail(.invalidArgument, "${message}"))`)
    }
    expect(kotlin).not.toContain('optString("key"')
  })

  it('keeps the shell own keys out of the prefix that Storage.clear() removes', () => {
    const swift = renderRepoPluginFile('notifications', 'watchos/WearNotifications.swift', {
      flags: { push: false },
    })
    expect(swift).toContain('static let categoriesKey = "wearjs.notifications.categories"')
    // The key under "wear." of an earlier unreleased shell is neither written
    // nor migrated any more, so the shell has no key inside the app's prefix.
    expect(swift).not.toMatch(/(= |forKey: )"wear\./)
    expect(swift).not.toContain('legacyCategoriesKey')
    expect(swift).not.toContain('migrateCategories')
    expect(storageSwift()).toContain('let prefix = "wear."')
  })
})

describe('release builds refuse a development bundle', () => {
  it('starts with the marker in development bundles only', () => {
    expect(bundleIdLine('0123456789abcdef').startsWith(DEV_BUNDLE_MARKER)).toBe(true)
  })

  it('checks the bundle in a Release build of the watch app only', () => {
    const yml = text(generate('watchos', base), 'project.yml')
    expect(yml).toContain('    preBuildScripts:\n      # A Release build')
    expect(yml).toContain('          - $(SRCROOT)/app/app.js\n')
    expect(releaseBundleCheckScript).toContain(
      'if [ "$CONFIGURATION" = "Release" ] || [ "$CONFIGURATION" = "Measure" ]; then',
    )
    expect(releaseBundleCheckScript).toContain(
      `if [ "$(head -c ${DEV_BUNDLE_MARKER.length} "$SRCROOT/app/app.js")" = "${DEV_BUNDLE_MARKER}" ]; then`,
    )
    expect(releaseBundleCheckScript).toContain(
      'Run \\"wear sync watchos\\" or \\"wear build watchos --release\\" first.',
    )
  })

  it('wires a check into the release variant assets on Wear OS through the Variant API', () => {
    const gradle = text(generate('wearos', base), 'app/build.gradle')
    expect(gradle).toContain("onVariants(selector().withBuildType('release')) { variant ->")
    expect(gradle).toContain(
      'variant.sources.assets?.addGeneratedSourceDirectory(wearReleaseBundleCheck) { it.outputDir }',
    )
    expect(gradle).toContain(`new String(head, 'UTF-8') == '${DEV_BUNDLE_MARKER}'`)
    expect(gradle).not.toContain('afterEvaluate')
  })
})

describe('app-owned include points', () => {
  it('applies app.gradle and merges app-manifest.xml on Wear OS when they exist', () => {
    const gradle = text(generate('wearos', base), 'app/build.gradle')
    expect(gradle).toContain(
      `if (file('${APP_GRADLE}').exists()) {\n  apply from: '${APP_GRADLE}'\n}`,
    )
    expect(gradle).toContain(`variant.sources.manifests.addStaticManifestFile('${APP_MANIFEST}')`)
  })

  it('includes app.yml in project.yml once the file exists', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-include-'))
    try {
      expect(text(generate('watchos', base, dir), 'project.yml')).not.toContain('include:')
      fs.mkdirSync(path.join(dir, 'platforms', 'watchos'), { recursive: true })
      fs.writeFileSync(path.join(dir, 'platforms', 'watchos', APP_YML), 'targets: {}\n')
      expect(text(generate('watchos', base, dir), 'project.yml')).toContain(
        `include:\n  - path: ${APP_YML}\n    relativePaths: true\noptions:`,
      )
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('the Wear OS runtime lifetime', () => {
  it('gives the runtime the application context, never the activity', () => {
    const activity = mainActivityKt()
    expect(activity).toContain('runtime = WearRuntime(applicationContext, model)')
    expect(activity).not.toContain('WearRuntime(this, model)')
  })

  it('handles configuration changes in the activity rather than being recreated', () => {
    const manifest = text(generate('wearos', base), 'app/src/main/AndroidManifest.xml')
    expect(manifest).toContain(`android:configChanges="${ACTIVITY_CONFIG_CHANGES}"`)
    expect(ACTIVITY_CONFIG_CHANGES.split('|')).toEqual(
      expect.arrayContaining(['orientation', 'screenSize', 'fontScale', 'uiMode', 'locale']),
    )
  })

  it('clears every process-wide hook the runtime set when it shuts down', () => {
    const runtime = wearRuntimeKt()
    const shutdown = runtime.slice(runtime.indexOf('  fun shutdown('))
    // A plugin with a file of its own clears its hooks in a shutdown hook.
    const plugins = generate('wearos', loadConfig(FIXTURE), FIXTURE)
    expect(text(plugins, 'WearSessionsPlugin.kt')).toContain(
      '    runtime.onShutdown(source::detach)\n',
    )
    expect(text(plugins, 'WearNotificationsPlugin.kt')).toContain(
      '    runtime.onShutdown { if (WearNotificationActions.onArrive === arrive) WearNotificationActions.onArrive = null }\n',
    )
    expect(shutdown).toContain('    for (hook in shutdownHooks) hook()\n')
    expect(shutdown).toContain('    activity = null\n')
    expect(shutdown).toContain('    permissionPrompt = null\n')
    expect(readRepoPluginFile('sessions', 'wearos/WearSessions.kt')).toContain(
      'if (WearSessionHost.emit === emit) WearSessionHost.emit = null',
    )
  })
})

describe('bundled images', () => {
  it('log a failure in debug builds only, on each platform', () => {
    const swiftLog = renderTreeViewSwift.indexOf('print("[wear] image')
    expect(renderTreeViewSwift.lastIndexOf('#if DEBUG', swiftLog)).toBeGreaterThan(
      renderTreeViewSwift.lastIndexOf('#endif', swiftLog),
    )
    const kotlin = text(generate('wearos', base), 'RenderTreeScreen.kt')
    expect(kotlin).toContain('WearLogPolicy.image(debuggable, src, problem)')
    expect(kotlin).not.toContain('android.util.Log.e("wear", "image " + src')
  })
})

describe('native permission checks', () => {
  it('reads the motion permission without asking, on each platform', () => {
    expect(readRepoPluginFile('motion', 'watchos/WearMotion.swift')).toContain(
      'case "checkPermissions":\n        complete(.json(Self.json(["display": Self.display(CMPedometer.authorizationStatus())])))',
    )
    expect(readRepoPluginFile('motion', 'wearos/WearMotion.kt')).toContain(
      '"checkPermissions" -> complete(WearResult.json(display()))',
    )
  })

  it('reports every health permission by name on Wear OS', () => {
    const kotlin = readRepoPluginFile('health', 'wearos/WearHealth.kt')
    expect(kotlin).toContain('"checkPermissions" -> complete(WearResult.json(checkPermissions()))')
    expect(kotlin).toContain('askedPrefs.edit().putStringSet("asked", asked() + missing).apply()')
  })
})

describe('script text is never built from data', () => {
  const config = loadConfig(FIXTURE)
  const sources = [
    ...generate('watchos', config, FIXTURE),
    ...generate('wearos', config, FIXTURE),
  ].filter(f => /\.(swift|kt|c|h)$/.test(f.path))
  const swift = sources.filter(f => f.path.endsWith('.swift'))
  const kotlin = sources.filter(f => f.path.endsWith('.kt'))
  const swiftRuntime = text(generate('watchos', config, FIXTURE), 'WearRuntime.swift')
  const kotlinRuntime = text(generate('wearos', config, FIXTURE), 'WearRuntime.kt')
  const engine = wearEngineKt()

  it('evaluates only whole script files, never text with an interpolated value', () => {
    expect(swiftRuntime).not.toMatch(/evaluateScript\("[^\n]*\\\(/)
    expect(swiftRuntime).not.toContain('typeof \\(')
    expect(kotlinRuntime).not.toMatch(/evaluateOnJsThread\("[^\n]*\$/)
    expect(engine).not.toMatch(/evaluateOnJsThread\("[^\n]*\$/)
    // In every generated source, the code evaluated is a file or the fixed
    // developer-tools transport, never a string literal.
    const firstArgs = (files: typeof sources, call: string): string[] =>
      Array.from(
        new Set(
          files.flatMap(f =>
            Array.from(f.content.toString().matchAll(new RegExp(`${call}\\(([^,)]+),`, 'g')), m =>
              m[1].trim(),
            ),
          ),
        ),
      ).sort()
    expect(firstArgs(swift, 'evaluateScript')).toEqual(
      ['_ source: String', 'source', 'WearDevChannel.bootstrapScript'].sort(),
    )
    expect(firstArgs(kotlin, 'evaluateOnJsThread')).toEqual(
      ['code: String', 'source', 'WearDevChannel.TRANSPORT_SCRIPT'].sort(),
    )
    for (const file of sources) {
      expect(file.content.toString()).not.toContain('restoreScript')
    }
  })

  it('calls the script by function name with values, always queued on the JS thread', () => {
    const swiftCall = swiftRuntime.slice(
      swiftRuntime.indexOf(
        '  func callGlobal(_ name: String, _ args: [WearArg], generation: Int? = nil) {',
      ),
    )
    expect(
      swiftCall.startsWith(
        '  func callGlobal(_ name: String, _ args: [WearArg], generation: Int? = nil) {\n    jsQueue.async { [self] in\n',
      ),
    ).toBe(true)
    expect(swiftRuntime).toContain(
      'guard let call = wear_call_begin(engine, name) else { return nil }',
    )
    const kotlinCall = kotlinRuntime.slice(
      kotlinRuntime.indexOf(
        '  private fun callGlobal(name: String, args: List<WearArg>, forGeneration: Int? = null) {',
      ),
    )
    expect(
      kotlinCall.startsWith(
        '  private fun callGlobal(name: String, args: List<WearArg>, forGeneration: Int? = null) {\n    jsHandler.post {\n',
      ),
    ).toBe(true)
    expect(engine).toContain(
      'target.call(cx, scope, scope, Array(args.size) { args[it].toScript() })',
    )
  })
})

describe('links of the app schemes on Wear OS', () => {
  const linked = generate('wearos', { ...base, links: { schemes: ['myapp', 'my-app.dev'] } })
  const links = text(linked, 'WearLinks.kt')
  const open = text(linked, 'WearOpen.kt')

  it('reach the script only as an open request of the source url', () => {
    expect(links).not.toMatch(/evaluateOnJsThread|evaluateScript|callGlobal|WearRuntime/)
    expect(links).toContain(
      'return WearOpen.submit("url", link.route, link.params, JSONObject().put("url", url))',
    )
    expect(links).toContain('val SCHEMES: Set<String> = setOf("myapp", "my-app.dev")')
  })

  it('read a VIEW intent by its URL alone, never by the request extras', () => {
    const view = open.indexOf('if (intent.action == Intent.ACTION_VIEW) {')
    const extras = open.indexOf('intent.getStringExtra(EXTRA_REQUEST)')
    expect(view).toBeGreaterThan(0)
    expect(view).toBeLessThan(extras)
    expect(open.slice(view, extras)).toContain(
      'WearLinks.receive(intent.dataString, fresh)\n      return\n    }',
    )
  })

  it('declare one VIEW filter per scheme, for the host open', () => {
    const manifest = text(linked, 'AndroidManifest.xml')
    for (const scheme of ['myapp', 'my-app.dev']) {
      expect(manifest).toContain(
        [
          '      <intent-filter>',
          '        <action android:name="android.intent.action.VIEW" />',
          '        <category android:name="android.intent.category.DEFAULT" />',
          '        <category android:name="android.intent.category.BROWSABLE" />',
          `        <data android:scheme="${scheme}" android:host="open" />`,
          '      </intent-filter>',
        ].join('\n'),
      )
    }
    expect(manifest.match(/android\.intent\.action\.VIEW/g)).toHaveLength(2)
  })

  it('are not read without schemes, and an empty list is no schemes', () => {
    for (const config of [base, { ...base, links: { schemes: [] } }, { ...base, links: {} }]) {
      const files = generate('wearos', config)
      expect(files.some(f => f.path.endsWith('/WearLinks.kt'))).toBe(false)
      expect(files.some(f => f.path.endsWith('/WearLinksTest.kt'))).toBe(false)
      expect(text(files, 'WearOpen.kt')).not.toContain('ACTION_VIEW')
      expect(text(files, 'AndroidManifest.xml')).not.toContain('android.intent.action.VIEW')
    }
  })
})
