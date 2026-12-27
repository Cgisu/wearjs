import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { transformSync } from 'esbuild'
import { ConfigError, loadConfig, validateConfig } from './config'
import { runCommand, spawnPlan } from './exec'
import { initProject } from './commands/init'
import { addedPlatforms, addPlatform } from './commands/add'
import { syncProject } from './commands/sync'
import {
  AppNotInstalledError,
  installFailure,
  buildPlatform,
  doctor,
  listDevices,
  MIN_NODE_MAJOR,
  openPlatform,
  runPlatform,
} from './commands/vendor'
import { getPlatformDefinition } from './platforms'
import { readNativeFile } from './platforms/native-files'
import { parallelJobsArgs } from './platforms/watchos'
import {
  isLostConnection,
  isNotConnected,
  describeWatch,
  parseDevicectlDevices,
  pickPhysicalWatch,
} from './platforms/watchos-device'
import { GRADLE_WRAPPER_ARGS, parseAdbDevices } from './platforms/wearos'
import { buildProgram } from './index'
import { log } from './log'
import { cliVersion } from './version'
import { workspacePlugins } from '../test/workspace-plugins'

/** What "gradle wrapper" leaves behind for a fake runner: the script the next step runs. */
const createsWrapper = (command: string, args: string[], options?: { cwd?: string }): void => {
  if (command === 'gradle' && args[0] === 'wrapper' && options?.cwd) {
    fs.writeFileSync(path.join(options.cwd, 'gradlew'), '#!/bin/sh\n')
  }
}

const makeProject = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-proj-'))
  initProject({ projectDir: dir, appName: 'My Watch App', appId: 'com.example.mywatch' })
  return dir
}

/** Overwrite the starter (which imports @wearjs/ui) with a dependency-free app. */
const selfContainedApp = (dir: string) => {
  fs.writeFileSync(path.join(dir, 'app/app.js'), 'console.log("hello watch")\n')
}

describe('config', () => {
  const valid = { appId: 'com.example.watch', appName: 'W', appDir: 'app' }

  it('validates required fields and reverse-DNS appId', () => {
    expect(validateConfig(valid)).toEqual(valid)
    expect(() => validateConfig({ ...valid, appId: 'nope' })).toThrow(/reverse-DNS/)
    expect(() => validateConfig({ ...valid, appDir: '' })).toThrow(ConfigError)
  })

  it('accepts a 10-character team id and rejects anything else', () => {
    expect(validateConfig({ ...valid, watchos: { teamId: 'ABCDE12345' } }).watchos?.teamId).toBe(
      'ABCDE12345',
    )
    for (const teamId of ['abcde12345', 'ABCDE1234', 'ABCDE-12345', '']) {
      expect(() => validateConfig({ ...valid, watchos: { teamId } })).toThrow(/teamId/)
    }
  })

  it('round-trips through init and loadConfig', () => {
    const dir = makeProject()
    expect(loadConfig(dir).appName).toBe('My Watch App')
    expect(fs.readFileSync(path.join(dir, 'app/app.js'), 'utf8')).toContain('@wearjs/ui')
  })

  it('init refuses to overwrite an existing config', () => {
    const dir = makeProject()
    expect(() =>
      initProject({ projectDir: dir, appName: 'Other', appId: 'com.example.other' }),
    ).toThrow(/already exists/)
  })
})

describe('watchos template', () => {
  const ctx = () => ({
    projectDir: '/project',
    platformDir: '/project/platforms/watchos',
    config: { appId: 'com.example.mywatch', appName: 'My Watch App', appDir: 'app' },
    plugins: workspacePlugins(),
  })

  it('generates the swift shell, c shim, and vendored quickjs', () => {
    const files = getPlatformDefinition('watchos').generate(ctx())
    const paths = files.map(f => f.path)

    for (const expected of [
      'project.yml',
      'Sources/WearApp.swift',
      'Sources/RenderTree.swift',
      'Sources/RenderModel.swift',
      'Sources/WearRuntime.swift',
      'Sources/RenderTreeView.swift',
      'Sources/WearShim.h',
      'Sources/WearShim.c',
      'Sources/WearQuickJS.c',
      'Sources/WearBridging.h',
      'Resources/bootstrap.js',
      'UITests/RenderInteractionUITests.swift',
      'UITests/RenderShellUITests.swift',
      'UnitTests/RenderTreeDecodeTests.swift',
      'Vendor/quickjs/quickjs.c',
      'Vendor/quickjs/quickjs.h',
      'Vendor/quickjs/libregexp.c',
      'Vendor/quickjs/LICENSE',
    ]) {
      expect(paths).toContain(expected)
    }

    const quickjs = files.find(f => f.path === 'Vendor/quickjs/quickjs.c')!
    expect(Buffer.isBuffer(quickjs.content)).toBe(true)
    expect((quickjs.content as Buffer).length).toBeGreaterThan(1_000_000)
  })

  it('re-anchors the quickjs stack top on every eval', () => {
    const files = getPlatformDefinition('watchos').generate(ctx())
    const shim = files.find(f => f.path === 'Sources/WearShim.c')!.content as string
    // The JS queue is serial, not single-threaded: without this an eval that
    // lands on another thread trips the engine's stack-overflow check.
    const anchor = shim.indexOf('JS_UpdateStackTop(engine->rt);')
    expect(anchor).toBeGreaterThan(-1)
    expect(anchor).toBeLessThan(shim.indexOf('JS_Eval('))
  })

  it('renders project.yml with bridging header and quickjs flags', () => {
    const files = getPlatformDefinition('watchos').generate(ctx())
    const yml = files.find(f => f.path === 'project.yml')!.content as string
    expect(yml).toContain('platform: watchOS')
    expect(yml).toContain('PRODUCT_BUNDLE_IDENTIFIER: com.example.mywatch')
    expect(yml).toContain('SWIFT_OBJC_BRIDGING_HEADER: Sources/WearBridging.h')
    // The flag carries the release named in the vendored VERSION file, and
    // nothing enables the bignum extensions, which newer releases removed.
    expect(yml).toMatch(/-DCONFIG_VERSION=\\"\d{4}-\d{2}-\d{2}\\" -D_GNU_SOURCE\n/)
    expect(yml).not.toContain('CONFIG_BIGNUM')
    expect(yml).toContain('WKApplication: true')
    // Independent watch app; installer rejects the bundle without it.
    expect(yml).toContain('WKWatchOnly: true')
    // xcodegen has no top-level resources key — it must be a sources
    // entry with buildPhase: resources or the bundle ships without JS.
    expect(yml).toContain('buildPhase: resources')
  })

  it('keeps swift interpolation intact through template escaping', () => {
    const files = getPlatformDefinition('watchos').generate(ctx())
    const runtime = files.find(f => f.path === 'Sources/WearRuntime.swift')!.content as string
    expect(runtime).toContain('print("[wear js error] \\(message)")')
    expect(runtime).toContain('__wearNativeResponse')

    const bootstrap = files.find(f => f.path === 'Resources/bootstrap.js')!.content as string
    expect(bootstrap).toContain("WEAR_PLATFORM = 'watchos'")
    expect(bootstrap).toContain('WearWatchosBridge')
    expect(bootstrap).toContain('__wearHost')
  })

  it('scrolls a screen in a list so the Digital Crown ticks per row', () => {
    const files = getPlatformDefinition('watchos').generate(ctx())
    const view = files.find(f => f.path === 'Sources/RenderTreeView.swift')!.content as string
    const screen = view.slice(
      view.indexOf('private struct ScreenScroll'),
      view.indexOf('private struct ListItemButton'),
    )
    // The system plays crown detents for list rows, not for a scroll view.
    expect(screen).toContain('List {')
    expect(screen).not.toContain('ScrollView {')
    // The items of a top-level list are rows of their own.
    expect(view).toContain(
      'for entry in identifiedItems(items) {\n' +
        '        rows.append(\n' +
        '          (\n' +
        '            run.identity + "/" + entry.identity,\n' +
        '            .item(entry.item, onSelect: onSelect, hint: run.nodes[0].dimmed)\n' +
        '          ))\n' +
        '      }',
    )
    // Rows are identified by their identity, and the key path survives the
    // template escaping.
    expect(screen).toContain('ForEach(rows, id: \\.identity) { row in')
    expect(screen).not.toContain('id: \\.offset')
    // Rows keep their own backgrounds and heights.
    expect(screen).toContain('.listRowBackground(Color.clear)')
    expect(screen).toContain('.environment(\\.defaultMinListRowHeight, 1)')
    // A button keeps its own style inside a list row.
    expect(view).toContain('.buttonStyle(.bordered)')
  })

  it('lets app-owned native code send plugin events in each shell', () => {
    const swift = getPlatformDefinition('watchos')
      .generate(ctx())
      .find(f => f.path === 'Sources/WearRuntime.swift')!.content as string
    // Not private, and it goes through callGlobal, which always hops to the
    // JS queue, so any thread may call it.
    expect(swift).toMatch(
      /\n {2}func emitPluginEvent\(_ plugin: String, _ event: String, dataJson: String\) \{\n {4}callGlobal\("__wearNativeEvent", \[\.string\(plugin\), \.string\(event\), \.string\(dataJson\)\]\)\n {2}\}/,
    )
    expect(swift).toMatch(
      /\n {2}func callGlobal\(_ name: String, _ args: \[WearArg\], generation: Int\? = nil\) \{\n {4}jsQueue\.async \{/,
    )
    const kotlin = getPlatformDefinition('wearos')
      .generate(ctx())
      .find(f => f.path.endsWith('WearRuntime.kt'))!.content as string
    expect(kotlin).toMatch(
      /\n {2}fun emitPluginEvent\(plugin: String, event: String, dataJson: String\) \{\n {4}callGlobal\("__wearNativeEvent", listOf\(WearArg\.Str\(plugin\), WearArg\.Str\(event\), WearArg\.Str\(dataJson\)\)\)\n {2}\}/,
    )
    expect(kotlin).toMatch(
      /\n {2}private fun callGlobal\(name: String, args: List<WearArg>, forGeneration: Int\? = null\) \{\n {4}jsHandler\.post \{/,
    )
    for (const source of [swift, kotlin]) {
      expect(source).toContain('"__wearNativeEvent"')
    }
  })

  it('ships an on-device UI interaction test with a UI-testing target', () => {
    const files = getPlatformDefinition('watchos').generate(ctx())
    const yml = files.find(f => f.path === 'project.yml')!.content as string
    // A dedicated ui-testing target + a scheme whose test action runs it, or
    // `xcodebuild test` has nothing to launch.
    expect(yml).toContain('MyWatchAppUITests:')
    expect(yml).toContain('type: bundle.ui-testing')
    expect(yml).toContain('TEST_TARGET_NAME: MyWatchApp')
    // The ui-testing target has no Info.plist of its own; codesign needs one.
    expect(yml).toContain('GENERATE_INFOPLIST_FILE: YES')
    expect(yml).toContain('schemes:')

    const uitest = files.find(f => f.path === 'UITests/RenderInteractionUITests.swift')!
      .content as string
    expect(uitest).toContain('XCUIApplication()')
    // Drives the starter app's navigation round-trip through the bridge to JS.
    expect(uitest).toContain('Outdoor Run')
    expect(uitest).toContain('list tap did not round-trip to JS')
  })

  it('rejects unknown platforms', () => {
    expect(() => getPlatformDefinition('fitbit')).toThrow(/Unknown platform/)
  })
})

describe('wearos template', () => {
  const ctx = () => ({
    projectDir: '/project',
    platformDir: '/project/platforms/wearos',
    config: { appId: 'com.example.mywatch', appName: 'My Watch App', appDir: 'app' },
    plugins: workspacePlugins(),
  })

  it('generates a standalone compose project', () => {
    const files = getPlatformDefinition('wearos').generate(ctx())
    const paths = files.map(f => f.path)

    expect(paths).toContain('app/src/main/java/wearjs/shell/MainActivity.kt')
    expect(paths).toContain('app/src/main/java/wearjs/shell/WearRuntime.kt')
    expect(paths).toContain('app/src/main/java/wearjs/shell/RenderTreeScreen.kt')
    expect(paths).toContain('app/src/main/assets/bootstrap.js')

    const manifest = files.find(f => f.path.endsWith('AndroidManifest.xml'))!.content as string
    expect(manifest).toContain('com.google.android.wearable.standalone')
    expect(manifest).toContain('android.hardware.type.watch')
    expect(manifest).toContain('android:name="wearjs.shell.MainActivity"')
    expect(paths).toContain('app/src/main/java/wearjs/app/AppPlugins.kt')

    const gradle = files.find(f => f.path === 'app/build.gradle')!.content as string
    expect(gradle).toContain('androidx.wear.compose:compose-material')
    expect(gradle).toContain("applicationId = 'com.example.mywatch'")

    const bootstrap = files.find(f => f.path === 'app/src/main/assets/bootstrap.js')!
      .content as string
    expect(bootstrap).toContain("WEAR_PLATFORM = 'wearos'")
    expect(bootstrap).toContain('WearAndroidBridge')

    const runtime = files.find(f => f.path.endsWith('WearRuntime.kt'))!.content as string
    expect(runtime).toContain('package wearjs.shell')
    expect(runtime).toContain('__wearNativeResponse')
    // Kotlin string interpolation must survive template escaping.
    expect(runtime).toContain('"host ${host.lowercase()} is not in network.allow"')
    // Without this wiring, Compose taps silently never reach JS.
    expect(runtime).toContain('model.runtime = this')

    // Ships native render-tree parser tests (run by `gradle testDebugUnitTest`).
    expect(paths).toContain('app/src/test/java/wearjs/shell/RenderTreeParseTest.kt')
    expect(gradle).toContain("testImplementation 'junit:junit:")
    expect(gradle).toContain("testImplementation 'org.json:json:")
    const parseTest = files.find(f => f.path.endsWith('RenderTreeParseTest.kt'))!.content as string
    expect(parseTest).toContain('RenderPayload.parse')
    expect(parseTest).toContain('parsesEveryNodeType')

    // Ships the on-device interaction test (gradle connectedDebugAndroidTest).
    expect(paths).toContain('app/src/androidTest/java/wearjs/shell/RenderInteractionTest.kt')
    expect(paths).toContain('app/src/androidTest/java/wearjs/shell/RenderShellTest.kt')
    expect(gradle).toContain('testInstrumentationRunner')
    expect(gradle).toContain("androidTestImplementation 'androidx.compose.ui:ui-test-junit4:")
    const interaction = files.find(f => f.path.endsWith('RenderInteractionTest.kt'))!
      .content as string
    expect(interaction).toContain('createAndroidComposeRule<MainActivity>')
    expect(interaction).toContain('performClick')
  })

  it('generates QuickJS with prebuilt libraries', () => {
    const files = getPlatformDefinition('wearos').generate(ctx())
    const paths = files.map(f => f.path)
    const text = (file: string): string => files.find(f => f.path === file)!.content.toString()
    const gradle = text('app/build.gradle')
    // No native build: no NDK, no CMake, no C sources in the project.
    expect(gradle).not.toMatch(/ndkVersion|externalNativeBuild|cmake/i)
    expect(gradle).toContain("abiFilters 'arm64-v8a', 'armeabi-v7a', 'x86_64'")
    expect(gradle).toContain('useLegacyPackaging = false')
    expect(paths.filter(p => /\/cpp\/|CMakeLists|\.(c|h)$/.test(p))).toEqual([])

    // The engine of the shell: the Kotlin side of the prebuilt library.
    const engine = text('app/src/main/java/wearjs/shell/WearEngine.kt')
    expect(engine).toContain('System.loadLibrary("wearjs")')
    expect(engine).toContain('class WearScriptEngine(')
    for (const abi of ['arm64-v8a', 'armeabi-v7a', 'x86_64']) {
      const library = files.find(f => f.path === `app/src/main/jniLibs/${abi}/libwearjs.so`)
      expect(Buffer.isBuffer(library?.content)).toBe(true)
      expect(library?.scaffold).toBeUndefined()
    }
    expect(paths).toContain('app/engine/provenance.json')
    expect(paths).toContain('app/engine/quickjs-LICENSE')
    // The JNI layer the libraries are built from.
    const jni = readNativeFile('wearos/quickjs/wear_jni.c')
    expect(jni).toContain('"wearjs/shell/WearQuickJs"')
    // A failed JNI allocation leaves no exception pending while the script
    // runs or calls the host: in the host callback, before an evaluation,
    // and for a string argument, whose call still ends.
    expect(jni.match(/\(\*env\)->ExceptionClear\(env\)/g)).toHaveLength(5)
    expect(jni).toContain('if (size > 0 && bytes == NULL) (*env)->ExceptionClear(env);')
    expect(jni).toContain('{"callCancel", "(J)V", (void *)n_call_cancel}')
    // A call whose arguments throw on the Kotlin side is cancelled, not left open.
    expect(engine).toContain('} finally {\n      if (!ended) WearQuickJs.callCancel(call)\n    }')

    // The engine does not run on the JVM: its tests are instrumented ones.
    expect(paths.filter(p => /WearEngine\w*Test|WearBundleSmokeTest/.test(p))).toEqual([
      'app/src/androidTest/java/wearjs/shell/WearBundleSmokeTest.kt',
      'app/src/androidTest/java/wearjs/shell/WearEngineLimitsTest.kt',
    ])
    expect(paths).toContain('app/src/test/java/wearjs/shell/RenderTreeParseTest.kt')
    expect(text('app/proguard-rules.pro')).toContain('-keep class wearjs.shell.WearQuickJs { *; }')
    // Nothing of the engine that shells of earlier versions could run is left.
    for (const file of files.filter(f => typeof f.content === 'string')) {
      expect(file.content).not.toMatch(/rhino|mozilla/i)
    }
  })

  it('the shells share one bootstrap contract', () => {
    const watchosBootstrap = getPlatformDefinition('watchos')
      .generate({ ...ctx(), platformDir: '/project/platforms/watchos' })
      .find(f => f.path === 'Resources/bootstrap.js')!.content as string
    const wearosBootstrap = getPlatformDefinition('wearos')
      .generate(ctx())
      .find(f => f.path === 'app/src/main/assets/bootstrap.js')!.content as string

    // Identical except platform name and bridge global.
    const normalize = (s: string) =>
      s.replace(/watchos|wearos/g, 'X').replace(/WearWatchosBridge|WearAndroidBridge/g, 'B')
    expect(normalize(wearosBootstrap)).toBe(normalize(watchosBootstrap))
  })
})

describe('health capability', () => {
  const config = (health?: boolean) => ({
    appId: 'com.example.mywatch',
    appName: 'My Watch App',
    appDir: 'app',
    ...(health === undefined ? {} : { capabilities: { health } }),
    ...(health
      ? {
          watchos: {
            healthShareUsageDescription: 'Reads your heart rate during a workout.',
            healthUpdateUsageDescription: 'Saves your workout to Health.',
          },
        }
      : {}),
  })
  const wearosFile = (health: boolean | undefined, path: string) =>
    getPlatformDefinition('wearos')
      .generate({
        projectDir: '/p',
        platformDir: '/p/platforms/wearos',
        config: config(health),
        plugins: workspacePlugins(),
      })
      .find(f => f.path === path)!.content as string
  const watchosFile = (health: boolean | undefined, path: string) =>
    getPlatformDefinition('watchos')
      .generate({
        projectDir: '/p',
        platformDir: '/p/platforms/watchos',
        config: config(health),
        plugins: workspacePlugins(),
      })
      .find(f => f.path === path)!.content as string

  it('is off by default: no handler, permission, or usage string', () => {
    expect(wearosFile(undefined, 'app/src/main/java/wearjs/shell/WearPlugins.kt')).not.toContain(
      'WearHealthPlugin',
    )
    expect(wearosFile(undefined, 'app/src/main/AndroidManifest.xml')).not.toContain('BODY_SENSORS')
    expect(watchosFile(undefined, 'project.yml')).not.toContain('NSHealthShareUsageDescription')
  })

  it('wires the wearos handler and BODY_SENSORS permission when enabled', () => {
    expect(wearosFile(true, 'app/src/main/java/wearjs/shell/WearPlugins.kt')).toContain(
      'wearjs.shell.WearHealthPlugin.register(runtime)',
    )
    expect(wearosFile(true, 'app/src/main/java/wearjs/shell/WearHealthPlugin.kt')).toContain(
      'WearHealthSource(',
    )
    expect(wearosFile(true, 'app/src/main/AndroidManifest.xml')).toContain(
      'android.permission.BODY_SENSORS',
    )
  })

  it('wires the watchos handler and HealthKit usage string when enabled', () => {
    expect(watchosFile(true, 'Sources/WearPlugins.swift')).toContain(
      'WearHealthPlugin.register(runtime)',
    )
    expect(watchosFile(true, 'Sources/WearHealthPlugin.swift')).toContain('WearHealthSource.shared')
    expect(watchosFile(true, 'project.yml')).toContain('NSHealthShareUsageDescription')
  })

  it('keeps the watchos sample timestamp 64-bit for arm64_32 watches', () => {
    const model = watchosFile(true, 'Sources/WearHealthModel.swift')
    // Int is 32 bits on arm64_32; epoch milliseconds overflow it and trap.
    expect(model).toContain('Int64((date.timeIntervalSince1970 * 1000).rounded())')
    expect(model).not.toMatch(/[^A-Za-z0-9]Int\(Date\(\)/)
  })
})

describe('add and sync', () => {
  it('generates the watchos project and bundles the app into it', () => {
    const dir = makeProject()
    selfContainedApp(dir)
    addPlatform(dir, 'watchos')

    expect(addedPlatforms(dir)).toEqual(['watchos'])
    expect(fs.existsSync(path.join(dir, 'platforms/watchos/Vendor/quickjs/quickjs.c'))).toBe(true)

    const [result] = syncProject(dir)
    expect(result.platform).toBe('watchos')
    expect(result.bundleBytes).toBeGreaterThan(0)
    const bundled = fs.readFileSync(path.join(dir, 'platforms/watchos/app/app.js'), 'utf8')
    expect(bundled).toContain('hello watch')
  })

  it('reports what the engine lacks, which fails when it runs', () => {
    const dir = makeProject()
    addPlatform(dir, 'wearos')
    fs.writeFileSync(path.join(dir, 'app/app.js'), 'queueMicrotask(() => {})\n')
    const [result] = syncProject(dir)
    expect(result.engineWarnings).toEqual([
      expect.stringMatching(/^warning: QuickJS \(Wear OS\) has no queueMicrotask/),
    ])
    expect(fs.existsSync(path.join(dir, 'platforms/wearos/app/src/main/assets/app/app.js'))).toBe(
      true,
    )
  })

  it('stops before anything is written when wear.config.json names another engine', () => {
    const dir = makeProject()
    selfContainedApp(dir)
    addPlatform(dir, 'wearos')
    const bundle = path.join(dir, 'platforms/wearos/app/src/main/assets/app/app.js')
    const file = path.join(dir, 'wear.config.json')
    const config = JSON.parse(fs.readFileSync(file, 'utf8')) as object
    const write = (wearos: object): void =>
      fs.writeFileSync(file, JSON.stringify({ ...config, wearos }))
    write({ engine: 'rhino' })
    expect(() => syncProject(dir)).toThrow(/^wearos\.engine "rhino" is not supported/)
    expect(fs.existsSync(bundle)).toBe(false)
    write({ engine: 'quickjs' })
    expect(syncProject(dir)[0].engineWarnings).toEqual([])
    expect(fs.existsSync(bundle)).toBe(true)
  })

  it('writes the bundle in the syntax of the bundler, which QuickJS parses', () => {
    const dir = makeProject()
    fs.writeFileSync(
      path.join(dir, 'app/app.js'),
      [
        'const make = (value, props = {}) => Object.assign({ value }, props)',
        'const pick = ({ state, set }) => set(state?.selected ?? make(1))',
        'pick({ state: {}, set: x => console.log(`got ${x.value}`) })',
        'console.log(/a/u.test("a"), [1].findLast(n => n))',
      ].join('\n'),
    )
    addPlatform(dir, 'wearos')
    const [result] = syncProject(dir)
    expect(result.engineWarnings).toEqual([])
    const bundled = fs.readFileSync(
      path.join(dir, 'platforms/wearos/app/src/main/assets/app/app.js'),
      'utf8',
    )
    expect(bundled).toContain('=>')
    expect(bundled).toContain('`got ${')
    expect(bundled).toContain('/a/u')
    expect(() => transformSync(bundled, { target: 'es2017' })).not.toThrow()
  })

  it('refuses to regenerate and reports missing platforms', () => {
    const dir = makeProject()
    selfContainedApp(dir)
    addPlatform(dir, 'watchos')
    expect(() => addPlatform(dir, 'watchos')).toThrow(/already exists/)

    const empty = makeProject()
    selfContainedApp(empty)
    expect(() => syncProject(empty)).toThrow(/No platforms added/)
    expect(() => syncProject(empty, 'watchos')).toThrow(/wear add watchos/)
  })
})

describe('mixed @wearjs versions', () => {
  const install = (dir: string, name: string, version: string): void => {
    const pkgDir = path.join(dir, 'node_modules', ...name.split('/'))
    fs.mkdirSync(pkgDir, { recursive: true })
    fs.writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify({ name, version }))
  }
  const mixedProject = (): string => {
    const dir = makeProject()
    selfContainedApp(dir)
    addPlatform(dir, 'wearos')
    install(dir, '@wearjs/core', cliVersion())
    install(dir, '@wearjs/ui', '0.0.1')
    return dir
  }
  const wear = (dir: string, ...args: string[]): Promise<unknown> =>
    buildProgram(dir)
      .exitOverride()
      .parseAsync(['node', 'wear', ...args])
  const MESSAGE = `@wearjs packages of different versions are installed: @wearjs/ui@0.0.1 with @wearjs/cli@${cliVersion()}.`
  const bundleOf = (dir: string): string =>
    path.join(dir, 'platforms/wearos/app/src/main/assets/app/app.js')

  it('stop wear sync, wear build and wear run before anything is bundled', async () => {
    const dir = mixedProject()
    await expect(wear(dir, 'sync')).rejects.toThrow(MESSAGE)
    await expect(wear(dir, 'sync', '--dev')).rejects.toThrow('npm install @wearjs/ui@')
    await expect(wear(dir, 'build', 'wearos', '--release')).rejects.toThrow(MESSAGE)
    await expect(wear(dir, 'run', 'wearos')).rejects.toThrow(MESSAGE)
    expect(fs.existsSync(bundleOf(dir))).toBe(false)

    install(dir, '@wearjs/ui', cliVersion())
    const success = vi.spyOn(log, 'success').mockImplementation(() => undefined)
    try {
      await wear(dir, 'sync')
    } finally {
      success.mockRestore()
    }
    expect(fs.existsSync(bundleOf(dir))).toBe(true)
  })

  it('are a warning in wear dev', async () => {
    const dir = mixedProject()
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => undefined)
    try {
      // An invalid port ends the command after the check, before a server starts.
      await expect(wear(dir, 'dev', '--port', 'none')).rejects.toThrow('Invalid port')
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(MESSAGE))
    } finally {
      warn.mockRestore()
    }
  })
})

const simctlJson = (state: string) =>
  JSON.stringify({
    devices: {
      'com.apple.CoreSimulator.SimRuntime.iOS-26-2': [
        { udid: 'PHONE-1', name: 'iPhone 17', state: 'Booted', isAvailable: true },
      ],
      'com.apple.CoreSimulator.SimRuntime.watchOS-26-2': [
        { udid: 'WATCH-1', name: 'Apple Watch Series 11 (46mm)', state, isAvailable: true },
      ],
    },
  })

describe('vendor commands', () => {
  const XCODE_DEVELOPER = '/Applications/Xcode.app/Contents/Developer'
  const okDeps = (captured: Record<string, string> = {}) => {
    const calls: { command: string; args: string[]; cwd?: string }[] = []
    return {
      calls,
      deps: {
        runner: async (command: string, args: string[], options?: { cwd?: string }) => {
          calls.push({ command, args, cwd: options?.cwd })
          createsWrapper(command, args, options)
          return { code: 0 }
        },
        checker: () => true,
        hostPlatform: 'darwin' as const,
        // The developer directory of an Xcode that has Simulator.app, unless a test says otherwise.
        capture: async (command: string, args: string[] = []) => {
          const key = `${command} ${args.join(' ')}`
          if (key in captured) return { code: Number(captured[key]), stdout: '' }
          const fallback = command === 'xcode-select' ? `${XCODE_DEVELOPER}\n` : ''
          return { code: 0, stdout: captured[command] ?? fallback }
        },
        freeDiskGb: () => 100,
      },
    }
  }

  it('builds watchos via xcodegen and xcodebuild in the platform dir', async () => {
    const dir = makeProject()
    selfContainedApp(dir)
    addPlatform(dir, 'watchos')
    const { calls, deps } = okDeps()

    await buildPlatform(dir, 'watchos', deps)

    expect(calls.map(c => c.command)).toEqual(['xcodegen', 'xcodebuild'])
    expect(calls[1].args).toContain('generic/platform=watchOS Simulator')
    expect(calls[0].cwd).toBe(path.join(dir, 'platforms/watchos'))
  })

  it('run watchos builds, installs, and launches on a booted simulator', async () => {
    const dir = makeProject()
    selfContainedApp(dir)
    addPlatform(dir, 'watchos')
    const { calls, deps } = okDeps({ xcrun: simctlJson('Booted') })

    const { executed } = await runPlatform(dir, 'watchos', deps)
    expect(executed.map(c => c.command)).toEqual([
      'xcodegen',
      'xcodebuild',
      'open',
      'xcrun',
      'xcrun',
    ])
    const xcodebuild = calls.find(c => c.command === 'xcodebuild')!
    expect(xcodebuild.args).toContain('platform=watchOS Simulator,id=WATCH-1')
    expect(xcodebuild.args).toContain('-derivedDataPath')
    const install = calls.filter(c => c.command === 'xcrun')[0]
    expect(install.args).toEqual([
      'simctl',
      'install',
      'WATCH-1',
      'build/Build/Products/Debug-watchsimulator/MyWatchApp.app',
    ])
    const launch = calls.filter(c => c.command === 'xcrun')[1]
    expect(launch.args).toEqual(['simctl', 'launch', 'WATCH-1', 'com.example.mywatch.watchkitapp'])
  })

  it('run watchos opens Simulator where the Xcode has it, by its path', async () => {
    const dir = makeProject()
    selfContainedApp(dir)
    addPlatform(dir, 'watchos')
    const { calls, deps } = okDeps({ xcrun: simctlJson('Booted') })

    const { notes } = await runPlatform(dir, 'watchos', deps)
    expect(calls.find(c => c.command === 'open')!.args).toEqual([
      `${XCODE_DEVELOPER}/Applications/Simulator.app`,
    ])
    expect(notes).toEqual([])
  })

  it('run watchos opens Device Hub where the Xcode has no Simulator app, and says how to see the screen', async () => {
    const dir = makeProject()
    selfContainedApp(dir)
    addPlatform(dir, 'watchos')
    const { calls, deps } = okDeps({
      xcrun: simctlJson('Booted'),
      [`test -d ${XCODE_DEVELOPER}/Applications/Simulator.app`]: '1',
    })

    const { notes } = await runPlatform(dir, 'watchos', deps)
    expect(calls.find(c => c.command === 'open')!.args).toEqual([
      '/Applications/Xcode.app/Contents/Applications/DeviceHub.app',
    ])
    expect(notes).toEqual(['Device Hub lists the simulator: choose it there to see its screen.'])
  })

  it('run watchos still installs and launches where the Xcode has neither app, and says there is no window', async () => {
    const dir = makeProject()
    selfContainedApp(dir)
    addPlatform(dir, 'watchos')
    const { deps } = okDeps({
      xcrun: simctlJson('Booted'),
      [`test -d ${XCODE_DEVELOPER}/Applications/Simulator.app`]: '1',
      'test -d /Applications/Xcode.app/Contents/Applications/DeviceHub.app': '1',
    })

    const { executed, notes } = await runPlatform(dir, 'watchos', deps)
    expect(executed.map(c => c.command)).toEqual(['xcodegen', 'xcodebuild', 'xcrun', 'xcrun'])
    expect(notes).toEqual([
      'The app runs on the simulator "Apple Watch Series 11 (46mm)", which has no window: this Xcode has neither Simulator nor Device Hub at its usual place.',
    ])
  })

  it('run watchos boots a shutdown simulator first and fails without one', async () => {
    const dir = makeProject()
    selfContainedApp(dir)
    addPlatform(dir, 'watchos')

    const shutdown = okDeps({ xcrun: simctlJson('Shutdown') })
    const { executed } = await runPlatform(dir, 'watchos', shutdown.deps)
    const boot = shutdown.calls.filter(c => c.command === 'xcrun')[0]
    expect(boot.args).toEqual(['simctl', 'boot', 'WATCH-1'])
    expect(executed).toHaveLength(6)

    const none = okDeps({ xcrun: JSON.stringify({ devices: {} }) })
    await expect(runPlatform(dir, 'watchos', none.deps)).rejects.toThrow(/No watchOS simulator/)
  })

  it('run wearos requires a connected device and then installs and launches', async () => {
    const dir = makeProject()
    selfContainedApp(dir)
    addPlatform(dir, 'wearos')

    const connected = okDeps({ adb: 'List of devices attached\nemulator-5554\tdevice\n' })
    const { executed } = await runPlatform(dir, 'wearos', connected.deps)
    expect(executed.map(c => c.command)).toEqual(['gradle', './gradlew', 'adb', 'adb'])
    expect(executed[0].args).toEqual(GRADLE_WRAPPER_ARGS)
    expect(executed[1].args).toEqual(['assembleDebug'])
    expect(executed[2].args.slice(0, 3)).toEqual(['-s', 'emulator-5554', 'install'])
    const start = connected.calls.filter(c => c.command === 'adb')[1]
    expect(start.args.join(' ')).toContain('com.example.mywatch/wearjs.shell.MainActivity')

    const offline = okDeps({ adb: 'List of devices attached\nemulator-5554\toffline\n' })
    await expect(runPlatform(dir, 'wearos', offline.deps)).rejects.toThrow(/No Wear OS device/)
  })

  it('open generates and opens the xcode project on macos', async () => {
    const dir = makeProject()
    selfContainedApp(dir)
    addPlatform(dir, 'watchos')
    const { calls, deps } = okDeps()

    await openPlatform(dir, 'watchos', deps, 'darwin')
    expect(calls.map(c => c.command)).toEqual(['xcodegen', 'open'])
    expect(calls[1].args).toEqual(['MyWatchApp.xcodeproj'])
  })

  it('fails with an install hint when a tool is missing', async () => {
    const dir = makeProject()
    selfContainedApp(dir)
    addPlatform(dir, 'watchos')
    const deps = {
      runner: async () => ({ code: 0 }),
      checker: () => false,
      capture: async () => ({ code: 0, stdout: '' }),
      freeDiskGb: () => 100,
      hostPlatform: 'darwin' as const,
    }

    await expect(buildPlatform(dir, 'watchos', deps)).rejects.toThrow(/XcodeGen/)
  })

  it('checks a tool before device discovery uses it, with the same install hint', async () => {
    const dir = makeProject()
    selfContainedApp(dir)
    addPlatform(dir, 'wearos')
    const captured: string[] = []
    const deps = {
      runner: async () => ({ code: 0 }),
      checker: (command: string) => command !== 'adb',
      capture: async (command: string) => {
        captured.push(command)
        throw Object.assign(new Error(`spawn ${command} ENOENT`), { code: 'ENOENT' })
      },
      freeDiskGb: () => 100,
    }
    await expect(runPlatform(dir, 'wearos', deps)).rejects.toThrow(
      /^"adb" was not found on your PATH\. Install it: Android SDK platform-tools/,
    )
    expect(captured).toEqual([])
  })

  it('stops watchOS commands on a host other than macOS before anything runs', async () => {
    const dir = makeProject()
    selfContainedApp(dir)
    addPlatform(dir, 'watchos')
    const { calls, deps } = okDeps()
    const message =
      'Apple watchOS projects are built with Xcode, which runs on macOS only; this computer runs linux. ' +
      '"wear sync watchos" works here; build, run and open the project on a Mac.'
    const linux = { ...deps, hostPlatform: 'linux' as const }
    await expect(buildPlatform(dir, 'watchos', linux)).rejects.toThrow(message)
    await expect(runPlatform(dir, 'watchos', linux)).rejects.toThrow(message)
    await expect(openPlatform(dir, 'watchos', deps, 'win32')).rejects.toThrow(
      /this computer runs win32/,
    )
    expect(calls).toEqual([])
    // Wear OS builds anywhere.
    addPlatform(dir, 'wearos')
    await expect(buildPlatform(dir, 'wearos', linux)).resolves.toEqual([
      { command: 'gradle', args: GRADLE_WRAPPER_ARGS },
      { command: './gradlew', args: ['assembleDebug'] },
    ])
  })

  it('starts a .bat file through cmd.exe on Windows with checked, quoted arguments', () => {
    expect(
      spawnPlan('./gradlew.bat', ['assembleDebug', ':app:compileReleaseKotlin'], 'win32'),
    ).toEqual({
      command: process.env.ComSpec ?? 'cmd.exe',
      args: ['/d', '/s', '/c', '"".\\gradlew.bat" "assembleDebug" ":app:compileReleaseKotlin""'],
      windowsVerbatimArguments: true,
    })
    expect(() => spawnPlan('./gradlew.bat', ['a & calc'], 'win32')).toThrow(
      /characters that the Windows command shell would interpret/,
    )
    expect(spawnPlan('adb', ['devices'], 'win32')).toEqual({ command: 'adb', args: ['devices'] })
    expect(spawnPlan('./gradlew', ['assembleDebug'], 'darwin')).toEqual({
      command: './gradlew',
      args: ['assembleDebug'],
    })
  })

  it("hands a step's input to the command on its standard input and closes it", async () => {
    // The command reads until its input is closed and exits 0 for the text it was given.
    const reader = [
      '-e',
      "let t = ''; process.stdin.on('data', c => (t += c)); process.stdin.on('end', () => process.exit(t === 'token=ab12\\n' ? 0 : 3))",
    ]
    await expect(runCommand(process.execPath, reader, { input: 'token=ab12\n' })).resolves.toEqual({
      code: 0,
    })
    await expect(runCommand(process.execPath, reader, { input: 'other\n' })).resolves.toEqual({
      code: 3,
    })
  })

  it('doctor reports node and per-platform tools', () => {
    const report = doctor(command => command === 'xcodebuild', 'v22.0.0')
    expect(report.node.ok).toBe(true)
    expect(report.checks.some(c => c.command === 'xcodebuild' && c.ok)).toBe(true)
    expect(report.checks.some(c => c.command === 'xcodegen' && !c.ok)).toBe(true)
    expect(doctor(() => true, 'v22.0.0').node.ok).toBe(true)
    expect(doctor(() => true, 'v20.19.0').node.ok).toBe(false)
    expect(doctor(() => true, 'v18.0.0').node.ok).toBe(false)
  })

  it('declares the Node.js floor of doctor in every package and in the guide', () => {
    const repo = path.resolve(__dirname, '../../..')
    const manifests: string[] = []
    for (const group of ['packages', 'packages/plugins']) {
      for (const entry of fs.readdirSync(path.join(repo, group))) {
        const manifest = path.join(group, entry, 'package.json')
        if (fs.existsSync(path.join(repo, manifest))) manifests.push(manifest)
      }
    }
    const engines = manifests.map(manifest => {
      const json = JSON.parse(fs.readFileSync(path.join(repo, manifest), 'utf8'))
      return [manifest, json.engines?.node]
    })
    expect(engines.filter(([, node]) => node !== undefined).length).toBeGreaterThan(20)
    for (const [manifest, node] of engines) {
      if (node !== undefined) expect([manifest, node]).toEqual([manifest, `>=${MIN_NODE_MAJOR}`])
    }
    // The workspace root states what working in the repository needs, which
    // its test runner raises within the same major version.
    const root = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'))
    expect(root.engines.node).toMatch(new RegExp(`^>=${MIN_NODE_MAJOR}(\\.\\d+)*$`))
    const guide = fs.readFileSync(path.join(repo, 'docs/guide/getting-started.md'), 'utf8')
    expect(guide).toContain(`Node.js ${MIN_NODE_MAJOR} or later`)
  })
})

/**
 * `xcrun devicectl list devices --json-output -`, trimmed to the fields the
 * CLI reads. The shape follows real devicectl output (a paired watch, an
 * iPhone, and a watch simulator); identifiers are
 * made up. The watch name carries the non-breaking space devicectl reports.
 */
const devicectlJson = (watch: { developerMode?: string; tunnel?: string } = {}) =>
  JSON.stringify({
    info: { jsonVersion: 2, outcome: 'success' },
    result: {
      devices: [
        {
          identifier: 'SIM-WATCH',
          connectionProperties: { pairingState: 'paired', tunnelState: 'disconnected' },
          deviceProperties: { name: 'Apple Watch Series 12 (46mm)', osVersionNumber: '27.2' },
          hardwareProperties: { platform: 'watchOS', reality: 'simulated', udid: 'SIM-WATCH' },
        },
        {
          identifier: 'CORE-WATCH',
          connectionProperties: {
            pairingState: 'paired',
            tunnelState: watch.tunnel ?? 'connected',
          },
          deviceProperties: {
            name: 'Developer’s Apple\u00a0Watch',
            developerModeStatus: watch.developerMode ?? 'enabled',
            osVersionNumber: '27.2.1',
          },
          hardwareProperties: { platform: 'watchOS', reality: 'physical', udid: 'UDID-WATCH' },
        },
        {
          identifier: 'CORE-PHONE',
          connectionProperties: { pairingState: 'paired', tunnelState: 'disconnected' },
          deviceProperties: { name: 'iPhone', developerModeStatus: 'enabled' },
          hardwareProperties: { platform: 'iOS', reality: 'physical', udid: 'UDID-PHONE' },
        },
      ],
    },
  })

describe('real Apple Watch targets', () => {
  it('parses devicectl JSON and tolerates unreadable output', () => {
    const devices = parseDevicectlDevices(devicectlJson())
    expect(devices).toHaveLength(3)
    expect(devices[1]).toMatchObject({
      id: 'CORE-WATCH',
      udid: 'UDID-WATCH',
      platform: 'watchOS',
      physical: true,
      paired: true,
      connected: true,
      developerMode: true,
      developerModeKnown: true,
    })
    expect(parseDevicectlDevices('not json')).toEqual([])
    expect(parseDevicectlDevices('{}')).toEqual([])
  })

  it('picks the paired physical watch, never the simulator or the phone', () => {
    expect(pickPhysicalWatch(parseDevicectlDevices(devicectlJson())).id).toBe('CORE-WATCH')
    // A name typed with an ordinary space still matches.
    expect(pickPhysicalWatch(parseDevicectlDevices(devicectlJson()), 'apple watch').id).toBe(
      'CORE-WATCH',
    )
  })

  it('says what to do when the watch is missing, misnamed, or not in Developer Mode', () => {
    const onlySimulator = parseDevicectlDevices(devicectlJson()).filter(d => !d.physical)
    expect(() => pickPhysicalWatch(onlySimulator)).toThrow(/Pair Nearby Device/)
    expect(() => pickPhysicalWatch(parseDevicectlDevices(devicectlJson()), 'Ultra 9')).toThrow(
      /No paired Apple Watch matches "Ultra 9"/,
    )
    expect(() =>
      pickPhysicalWatch(parseDevicectlDevices(devicectlJson({ developerMode: 'disabled' }))),
    ).toThrow(/Developer Mode is off.*Turn On/s)
  })

  it('tries a sleeping watch whose Developer Mode state is unknown, and says to wake it', () => {
    const asleep = parseDevicectlDevices(
      devicectlJson({ developerMode: 'unknown', tunnel: 'disconnected' }),
    )
    const watch = pickPhysicalWatch(asleep)
    expect(watch.id).toBe('CORE-WATCH')
    expect(watch.developerModeKnown).toBe(false)
    expect(describeWatch(watch)).toBe('paired (wake and unlock it)')
    expect(describeWatch({ ...watch, developerModeKnown: true })).toBe('developer mode off')
  })

  it('takes a watch by its whole identifier, which wins over a name', async () => {
    const watches = parseDevicectlDevices(devicectlJson())
    const [listed] = (
      await listDevices({ capture: async () => ({ code: 0, stdout: devicectlJson() }) })
    ).filter(d => d.platform === 'watchos' && d.kind === 'physical')
    // What `wear devices` prints, as it is and in the other case.
    for (const wanted of [listed.id, listed.id.toLowerCase(), 'udid-watch']) {
      expect(pickPhysicalWatch(watches, wanted).id).toBe('CORE-WATCH')
    }
    expect(() => pickPhysicalWatch(watches, 'CORE-WAT')).toThrow(/No paired Apple Watch matches/)
    const real = watches.find(d => d.id === 'CORE-WATCH')!
    const namesake = { ...real, id: 'OTHER', udid: '', name: 'Spare of core-watch' }
    expect(pickPhysicalWatch([namesake, real], 'CORE-WATCH').id).toBe('CORE-WATCH')
    expect(pickPhysicalWatch([namesake, real], 'spare').id).toBe('OTHER')
  })

  it('limits parallel compile jobs only on small Macs', () => {
    expect(parallelJobsArgs(8 * 1024 ** 3)).toEqual(['-jobs', '2'])
    expect(parallelJobsArgs(16 * 1024 ** 3)).toEqual([])
  })
})

describe('deploying to a real watch', () => {
  const recorder = (captured: Record<string, string>, freeGb = 100) => {
    const calls: { command: string; args: string[] }[] = []
    return {
      calls,
      deps: {
        runner: async (command: string, args: string[], options?: { cwd?: string }) => {
          calls.push({ command, args })
          createsWrapper(command, args, options)
          return { code: 0 }
        },
        checker: () => true,
        hostPlatform: 'darwin' as const,
        capture: async (command: string) => ({ code: 0, stdout: captured[command] ?? '' }),
        freeDiskGb: () => freeGb,
      },
    }
  }
  const projectWithTeam = (teamId?: string) => {
    const dir = makeProject()
    selfContainedApp(dir)
    if (teamId) {
      const config = loadConfig(dir)
      fs.writeFileSync(
        path.join(dir, 'wear.config.json'),
        JSON.stringify({ ...config, watchos: { teamId } }, null, 2),
      )
    }
    return dir
  }

  it('builds signed with the configured team, installs, and launches on the watch', async () => {
    const dir = projectWithTeam('ABCDE12345')
    addPlatform(dir, 'watchos')
    const { calls, deps } = recorder({ xcrun: devicectlJson() })

    const { executed } = await runPlatform(dir, 'watchos', deps, { device: true })

    expect(executed.map(c => c.command)).toEqual(['xcodegen', 'xcodebuild', 'xcrun', 'xcrun'])
    const build = calls.find(c => c.command === 'xcodebuild')!.args
    expect(build).toEqual(
      expect.arrayContaining([
        'id=UDID-WATCH',
        'build-device',
        '-allowProvisioningUpdates',
        '-allowProvisioningDeviceRegistration',
        'DEVELOPMENT_TEAM=ABCDE12345',
        'CODE_SIGN_STYLE=Automatic',
      ]),
    )
    const [install, launch] = calls.filter(c => c.command === 'xcrun').map(c => c.args)
    expect(install).toEqual([
      'devicectl',
      'device',
      'install',
      'app',
      '--device',
      'CORE-WATCH',
      'build-device/Build/Products/Debug-watchos/MyWatchApp.app',
    ])
    expect(launch).toEqual(
      expect.arrayContaining([
        'launch',
        '--terminate-existing',
        'CORE-WATCH',
        'com.example.mywatch.watchkitapp',
      ]),
    )
  })

  it('says that the app is being copied, between the build and the install', async () => {
    const dir = projectWithTeam('ABCDE12345')
    addPlatform(dir, 'watchos')
    const { deps } = recorder({ xcrun: devicectlJson() })
    const seen: string[] = []
    await runPlatform(
      dir,
      'watchos',
      {
        ...deps,
        runner: async (command: string, args: string[]) => {
          seen.push(args.includes('install') ? 'install' : command)
          return { code: 0 }
        },
        log: line => seen.push(line),
      },
      { device: true },
    )
    expect(seen).toEqual([
      'xcodegen',
      'xcodebuild',
      'Copying the app to the watch. This can take about half a minute; keep the watch unlocked with its screen on.',
      'install',
      'xcrun',
    ])
  })

  describe('when the connection drops during the install', () => {
    const LOST =
      'ERROR: The operation couldn’t be completed. (com.apple.dt.CoreDeviceError error 3002 (0xBBA))\n' +
      '       kAMDRemoteConnectError\n'

    // The first `failures` installs fail with `output`.
    const run = async (failures: number, output = LOST) => {
      const dir = projectWithTeam('ABCDE12345')
      addPlatform(dir, 'watchos')
      const { deps } = recorder({ xcrun: devicectlJson() })
      const steps: string[] = []
      const lines: string[] = []
      const pauses: number[] = []
      let left = failures
      const outcome = await runPlatform(
        dir,
        'watchos',
        {
          ...deps,
          runner: async (command, args, options) => {
            const step = args.includes('install')
              ? 'install'
              : args.includes('launch')
                ? 'launch'
                : command
            steps.push(step)
            expect(options?.captureOutput === true).toBe(step === 'install')
            return step === 'install' && left-- > 0 ? { code: 1, output } : { code: 0 }
          },
          log: line => lines.push(line),
          sleep: async ms => {
            pauses.push(ms)
          },
        },
        { device: true },
      ).then(
        () => undefined,
        (error: unknown) => error as Error,
      )
      return { steps, lines: lines.slice(1), pauses, outcome }
    }

    const retryLine = (retry: number): string =>
      'The connection to the watch was lost while the app was being copied. ' +
      `Unlock the watch and keep its screen on; trying again (retry ${retry} of 2).`

    it('installs again without building again, then starts the app', async () => {
      const { steps, lines, pauses, outcome } = await run(2)
      expect(outcome).toBeUndefined()
      expect(steps).toEqual(['xcodegen', 'xcodebuild', 'install', 'install', 'install', 'launch'])
      expect(lines).toEqual([retryLine(1), retryLine(2)])
      expect(pauses).toEqual([5000, 5000])
    })

    it('fails after the last retry and says that the app was not installed', async () => {
      const { steps, lines, outcome } = await run(3)
      expect(steps.filter(step => step === 'install')).toHaveLength(3)
      expect(steps).not.toContain('launch')
      expect(lines).toHaveLength(2)
      expect(outcome).toBeInstanceOf(AppNotInstalledError)
      expect(outcome).toMatchObject({ connectionLost: true })
      expect(outcome?.message).toMatch(/devicectl device install app .* failed with exit code 1\n/)
      expect(outcome?.message).toContain(
        'The app was not installed on the watch: the connection to it was lost. ' +
          'Unlock the watch, keep its screen on, and run the command again.',
      )
    })

    it('ends at once on any other failure', async () => {
      const { steps, lines, outcome } = await run(
        1,
        'ERROR: Failed to install the app on the device. (com.apple.dt.CoreDeviceError error 3002 (0xBBA))\n' +
          '       A valid provisioning profile for this executable was not found.\n',
      )
      expect(steps).toEqual(['xcodegen', 'xcodebuild', 'install'])
      expect(lines).toEqual([])
      expect(outcome).toBeInstanceOf(AppNotInstalledError)
      expect(outcome).toMatchObject({
        connectionLost: false,
        reason:
          'Failed to install the app on the device. A valid provisioning profile for this executable was not found.',
      })
      expect(outcome?.message).toMatch(/failed with exit code 1$/)
    })

    it.each([
      'NSLocalizedDescription = kAMDRemoteConnectError',
      'RemotePairing.ControlChannelConnectionError error 1',
      'NWError error 54 - Connection reset by peer',
      'The connection was interrupted.',
      'The connection was invalidated',
      'A connection to this device could not be established.',
      'A connection to this device has not been established.',
      'The device disconnected immediately after connecting. (com.apple.dt.CoreDeviceError error 4000 (0xFA0))',
      'Failed to allocate RSD device. (com.apple.mobiledevice error -402653181 (0xE8000003))',
      'Could not allocate a resource. (com.apple.mobiledevice error -402653181 (0xE8000003))',
      'The connection to the device was lost while we were accessing it.',
      'The operation failed since the network timed out.',
    ])('reads "%s" as a lost connection', output => {
      expect(isLostConnection(output)).toBe(true)
    })

    it.each([
      '',
      'com.apple.dt.CoreDeviceError error 3002',
      'A valid provisioning profile for this executable was not found.',
      'Unable to install: there is not enough storage.',
    ])('does not read "%s" as one', output => {
      expect(isLostConnection(output)).toBe(false)
    })

    it('tells a connection that never came up from one that ended', () => {
      expect(isNotConnected('The device disconnected immediately after connecting.')).toBe(true)
      expect(isNotConnected('kAMDRemoteConnectError')).toBe(true)
      expect(isNotConnected('The connection was interrupted.')).toBe(false)
      expect(isNotConnected('NWError error 54 - Connection reset by peer')).toBe(false)
    })

    it.each([
      [
        'ERROR: The device disconnected immediately after connecting. (com.apple.dt.CoreDeviceError error 4000 (0xFA0))\n' +
          '       DeviceIdentifier = 00000000-0000-0000-0000-000000000000\n',
        'The device disconnected immediately after connecting.',
      ],
      [
        'Acquired tunnel connection to device.\n' +
          'ERROR: Failed to install the app on the device. (com.apple.dt.CoreDeviceError error 3002 (0xBBA))\n' +
          '           The bundle is not signed. (com.apple.dt.MobileInstallation error -402620395)\n' +
          '           BundleIdentifier = com.example.app\n' +
          'more help is available\n',
        'Failed to install the app on the device. The bundle is not signed.',
      ],
      [
        'Performing Streamed Install\nadb: failed to install app.apk: Failure [INSTALL_FAILED_INSUFFICIENT_STORAGE]\n',
        'adb: failed to install app.apk: Failure [INSTALL_FAILED_INSUFFICIENT_STORAGE]',
      ],
      ['', ''],
    ])('reads why an install failed from %j', (output, reason) => {
      expect(installFailure(output)).toBe(reason)
    })

    it('shows a captured command’s output as it arrives and returns it', async () => {
      const shown: string[] = []
      const write = (chunk: unknown): boolean => shown.push(String(chunk)) > 0
      const out = vi.spyOn(process.stdout, 'write').mockImplementation(write)
      const err = vi.spyOn(process.stderr, 'write').mockImplementation(write)
      try {
        const result = await runCommand(
          process.execPath,
          ['-e', 'process.stdout.write("copying"); process.stderr.write("lost"); process.exit(3)'],
          { captureOutput: true },
        )
        expect(result.code).toBe(3)
        for (const text of ['copying', 'lost']) {
          expect(result.output).toContain(text)
          expect(shown.join('')).toContain(text)
        }
      } finally {
        out.mockRestore()
        err.mockRestore()
      }
    })
  })

  it('refuses to guess a signing team', async () => {
    const dir = projectWithTeam()
    addPlatform(dir, 'watchos')
    const { calls, deps } = recorder({ xcrun: devicectlJson() })
    await expect(runPlatform(dir, 'watchos', deps, { device: true })).rejects.toThrow(/teamId/)
    await expect(buildPlatform(dir, 'watchos', deps, { device: true })).rejects.toThrow(/teamId/)
    expect(calls).toHaveLength(0)
  })

  it('builds a signed device app without installing it', async () => {
    const dir = projectWithTeam('ABCDE12345')
    addPlatform(dir, 'watchos')
    const { calls, deps } = recorder({})
    await buildPlatform(dir, 'watchos', deps, { device: true })
    expect(calls.map(c => c.command)).toEqual(['xcodegen', 'xcodebuild'])
    expect(calls[1].args).toEqual(
      expect.arrayContaining(['generic/platform=watchOS', 'DEVELOPMENT_TEAM=ABCDE12345']),
    )
  })

  it('writes the team into the generated project so Xcode uses it too', () => {
    const files = (teamId?: string) =>
      getPlatformDefinition('watchos').generate({
        plugins: workspacePlugins(),
        projectDir: '/p',
        platformDir: '/p/platforms/watchos',
        config: {
          appId: 'com.example.mywatch',
          appName: 'My Watch App',
          appDir: 'app',
          ...(teamId ? { watchos: { teamId } } : {}),
        },
      })
    const yml = (teamId?: string) => files(teamId).find(f => f.path === 'project.yml')!.content
    // The watch app, its two test targets and the container are signed by the same team.
    expect((yml('ABCDE12345') as string).match(/DEVELOPMENT_TEAM: ABCDE12345/g)).toHaveLength(4)
    expect(yml()).not.toContain('DEVELOPMENT_TEAM')
    expect(files().find(f => f.path === '.gitignore')!.content).toContain('build-device/')
  })

  it('stops before building when the disk is nearly full, but still opens Xcode', async () => {
    const dir = projectWithTeam('ABCDE12345')
    addPlatform(dir, 'watchos')
    const { calls, deps } = recorder({ xcrun: devicectlJson() }, 2.5)
    await expect(runPlatform(dir, 'watchos', deps, { device: true })).rejects.toThrow(
      /Only 2\.5 GB free/,
    )
    expect(calls).toHaveLength(0)

    const nearly = recorder({ xcrun: devicectlJson() }, 3.96)
    await expect(runPlatform(dir, 'watchos', nearly.deps, { device: true })).rejects.toThrow(
      /Only 3\.9 GB free; a native build needs at least 4 GB/,
    )
    expect(nearly.calls).toHaveLength(0)

    await openPlatform(dir, 'watchos', deps, 'darwin')
    expect(calls.map(c => c.command)).toEqual(['xcodegen', 'open'])
  })

  it('targets a physical Wear OS watch by serial, never an emulator', async () => {
    const dir = makeProject()
    selfContainedApp(dir)
    addPlatform(dir, 'wearos')
    const adb = [
      'List of devices attached',
      'emulator-5554          device product:sdk model:sdk_gwear_x86_64 transport_id:1',
      'adb-R3CW-abc._adb-tls-connect._tcp device product:gw model:SM_R960 transport_id:2',
      '',
    ].join('\n')
    const { calls, deps } = recorder({ adb })

    await runPlatform(dir, 'wearos', deps, { device: true })
    const adbCalls = calls.filter(c => c.command === 'adb').map(c => c.args)
    expect(adbCalls[0]).toEqual([
      '-s',
      'adb-R3CW-abc._adb-tls-connect._tcp',
      'install',
      '-r',
      'app/build/outputs/apk/debug/app-debug.apk',
    ])
    expect(adbCalls[1].slice(0, 2)).toEqual(['-s', 'adb-R3CW-abc._adb-tls-connect._tcp'])

    const emulatorOnly = recorder({ adb: 'List of devices attached\nemulator-5554\tdevice\n' })
    await expect(runPlatform(dir, 'wearos', emulatorOnly.deps, { device: true })).rejects.toThrow(
      /No physical Wear OS watch/,
    )
    expect(parseAdbDevices(adb)[1].model).toBe('SM_R960')
  })

  it('lists targets on each platform and skips a platform whose tool is missing', async () => {
    const listed = await listDevices({
      capture: async command => {
        if (command === 'adb') throw new Error('spawn adb ENOENT')
        return { code: 0, stdout: devicectlJson({ tunnel: 'disconnected' }) }
      },
    })
    expect(listed).toEqual([
      expect.objectContaining({ platform: 'watchos', kind: 'simulator', state: 'shut down' }),
      expect.objectContaining({
        platform: 'watchos',
        kind: 'physical',
        state: 'paired (wake and unlock it)',
        id: 'CORE-WATCH',
      }),
    ])
  })
})
