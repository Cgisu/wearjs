import * as fs from 'fs'
import * as path from 'path'
import type { WearConfig } from '../config'
import { getPlatformDefinition } from './index'
import { wearPluginsKt, wearPluginsSwift } from './shell-registry'
import { workspacePlugins } from '../../test/workspace-plugins'

const plugin = (
  name: string,
  watchos?: { plugin?: string; launch?: boolean },
  wearos?: { plugin?: string },
) => ({ package: `@acme/${name.toLowerCase()}`, descriptor: { name, watchos, wearos } })

describe('the generated plugin registry', () => {
  const plugins = [
    plugin('First', { plugin: 'WearFirstPlugin' }, { plugin: 'wearjs.shell.WearFirstPlugin' }),
    plugin('Inline', {}, {}),
    plugin(
      'Second',
      { plugin: 'WearSecondPlugin', launch: true },
      { plugin: 'com.acme.wear.SecondPlugin' },
    ),
  ]

  it('registers each plugin that names its Swift type, in the given order, and launches those that ask', () => {
    expect(wearPluginsSwift(plugins)).toBe(`import Foundation

/// Registers the native half of every enabled plugin with the runtime, in the
/// order of the built-in plugin table. WearRuntime.init calls it before the
/// app-owned handlers (Native/AppPlugins.swift).
func registerWearPlugins(_ runtime: WearRuntime) {
  WearFirstPlugin.register(runtime)
  WearSecondPlugin.register(runtime)
}

/// Called once when the app process starts, before any view exists: the
/// plugins that receive what the system hands the app outside the views add
/// their hooks to WearAppEvents here.
func launchWearPlugins() {
  WearSecondPlugin.launch()
}
`)
  })

  it('registers each plugin that names its Kotlin object, fully qualified, in the given order', () => {
    expect(wearPluginsKt(plugins)).toBe(`package wearjs.shell

/**
 * Registers the native half of every enabled plugin with the runtime, in the
 * order of the built-in plugin table. WearRuntime calls it before the
 * app-owned handlers (wearjs/app/AppPlugins.kt).
 */
internal fun registerWearPlugins(runtime: WearRuntime) {
  wearjs.shell.WearFirstPlugin.register(runtime)
  com.acme.wear.SecondPlugin.register(runtime)
}
`)
  })

  it('has empty functions when no plugin takes part', () => {
    expect(wearPluginsSwift([])).toContain(
      'func registerWearPlugins(_ runtime: WearRuntime) {\n}\n',
    )
    expect(wearPluginsSwift([])).toContain('func launchWearPlugins() {\n}\n')
    expect(wearPluginsKt([])).toContain(
      'internal fun registerWearPlugins(runtime: WearRuntime) {\n}\n',
    )
  })

  it('refuses a type name the shell could not call', () => {
    expect(() => wearPluginsSwift([plugin('Bad', { plugin: 'Wear Bad()' })])).toThrow(
      '@acme/bad: watchos.plugin "Wear Bad()" is not a type name the shell can call',
    )
    expect(() => wearPluginsKt([plugin('Bad', undefined, { plugin: 'WearBadPlugin' })])).toThrow(
      '@acme/bad: wearos.plugin "WearBadPlugin" is not a type name the shell can call',
    )
  })

  it('accepts the type names of the built-in plugins', () => {
    expect(() => wearPluginsSwift(workspacePlugins())).not.toThrow()
    expect(() => wearPluginsKt(workspacePlugins())).not.toThrow()
  })
})

describe('the registration API of the shells', () => {
  const generate = (
    platform: 'watchos' | 'wearos',
    capabilities: WearConfig['capabilities'] = {},
  ) =>
    getPlatformDefinition(platform).generate({
      plugins: workspacePlugins(),
      projectDir: '/p',
      platformDir: `/p/platforms/${platform}`,
      config: { appId: 'com.example.a', appName: 'A', appDir: 'app', capabilities },
    })
  const text = (files: { path: string; content: string | Buffer }[], name: string): string =>
    String(files.find(file => file.path.endsWith(`/${name}`) || file.path === name)!.content)

  // Kotlin runs property initialisers and init blocks in the order they are
  // written. A plugin adds its hooks while it registers in the init block, so
  // a list declared after that block is not yet initialised then, and the app
  // ends at its start.
  it('declares every collection of the Wear OS runtime before the block that registers plugins', () => {
    const runtime = text(generate('wearos'), 'WearRuntime.kt')
    const init = runtime.indexOf('\n  init {')
    expect(init).toBeGreaterThan(0)
    expect(runtime.indexOf('registerWearPlugins(this)')).toBeGreaterThan(init)
    const collections = [
      ...runtime.matchAll(/^ {2}(?:private |internal )?val (\w+) = mutable(?:List|Map|Set)Of/gm),
    ]
    expect(collections.map(match => match[1])).toEqual(
      expect.arrayContaining([
        'scriptResetHooks',
        'phaseHooks',
        'shutdownHooks',
        'keyHooks',
        'intentHooks',
      ]),
    )
    for (const match of collections) expect(match.index).toBeLessThan(init)
  })

  it('writes the registry into each shell and calls it before the app-owned handlers', () => {
    const watchos = generate('watchos')
    expect(text(watchos, 'Sources/WearPlugins.swift')).toContain('func registerWearPlugins(')
    const swift = text(watchos, 'WearRuntime.swift')
    expect(swift.indexOf('    registerWearPlugins(self)\n')).toBeGreaterThan(0)
    expect(swift.indexOf('    registerAppPlugins(self)\n')).toBeGreaterThan(
      swift.indexOf('    registerWearPlugins(self)\n'),
    )
    expect(text(watchos, 'WearApp.swift')).toContain(
      '  init() {\n    WearPerf.launch()\n    launchWearPlugins()\n',
    )
    const wearos = generate('wearos')
    expect(text(wearos, 'WearPlugins.kt')).toContain('internal fun registerWearPlugins(')
    const kotlin = text(wearos, 'WearRuntime.kt')
    expect(kotlin.indexOf('    registerWearPlugins(this)\n')).toBeGreaterThan(0)
    expect(kotlin.indexOf('    wearjs.app.registerAppPlugins(this)\n')).toBeGreaterThan(
      kotlin.indexOf('    registerWearPlugins(this)\n'),
    )
  })

  it('offers native plugins the same runtime API in every project', () => {
    const swift = text(generate('watchos'), 'WearRuntime.swift')
    for (const signature of [
      'func registerPlugin(_ name: String, handler: @escaping WearPluginHandler)',
      'func emitPluginEvent(_ plugin: String, _ event: String, dataJson: String)',
      'func onScriptReset(_ hook: @escaping () -> Void)',
      'func onPhase(_ hook: @escaping (String) -> Void)',
      'func networkViolation(_ url: URL) -> String?',
    ]) {
      expect(swift).toContain(signature)
    }
    const kotlin = text(generate('wearos'), 'WearRuntime.kt')
    for (const signature of [
      'fun registerPlugin(name: String, handler: WearPluginHandler)',
      'fun emitPluginEvent(plugin: String, event: String, dataJson: String)',
      'fun onScriptReset(hook: () -> Unit)',
      'fun onPhase(hook: (String) -> Unit)',
      'fun onShutdown(hook: () -> Unit)',
      'fun onKeyDown(hook: (Int, android.view.KeyEvent) -> Boolean)',
      'fun onIntent(hook: (activity: androidx.activity.ComponentActivity, intent: Intent, fresh: Boolean) -> Unit)',
      'fun networkViolation(host: String): String?',
      'fun requestPermissions(names: Array<String>, done: () -> Unit): Boolean',
      'fun log(message: String)',
      'val context: Context get() = appContext',
      '@Volatile var activity: androidx.activity.ComponentActivity? = null',
    ]) {
      expect(kotlin).toContain(signature)
    }
  })

  it('gives every activity the permission launcher and hands it the keys and intents', () => {
    for (const capabilities of [{}, { health: true, notifications: true, buttons: true }]) {
      const activity = text(generate('wearos', capabilities), 'MainActivity.kt')
      expect(activity).toContain('private val permissionLauncher =')
      expect(activity).toContain('    runtime.activity = this\n')
      expect(activity).toContain('    runtime.deliverIntent(this, intent, fresh)\n')
      expect(activity).toContain('    if (runtime.keyDown(keyCode, event)) return true\n')
      expect(activity).not.toMatch(/Wear[A-Z][A-Za-z]*(Source|Actions)/)
    }
  })
})

describe('the shell sources every project gets', () => {
  // A plugin reaches the app entry, the runtimes and the activity only through
  // its own files, the registry and the hooks of the runtime, so no line of
  // them depends on a capability.
  it.each([
    'watchos/Sources/WearApp.swift',
    'watchos/Sources/WearRuntime.swift',
    'wearos/main/WearRuntime.kt',
    'wearos/main/MainActivity.kt',
  ])('%s holds no capability directive', file => {
    const source = fs.readFileSync(path.join(__dirname, '..', '..', 'native', file), 'utf8')
    expect(source).toContain('class ')
    expect(source).not.toMatch(/^\s*\/\/#wear /m)
  })
})

describe('the built-in plugins with a registration file', () => {
  const moved = workspacePlugins().filter(
    plugin =>
      'plugin' in (plugin.descriptor.watchos ?? {}) || 'plugin' in (plugin.descriptor.wearos ?? {}),
  )
  // The fixture's app folder declares the widgets that the widgets capability needs.
  const fixture = path.join(__dirname, '../../../../.github/fixtures/all-capabilities')
  const generate = (platform: 'watchos' | 'wearos', capabilities: Record<string, boolean>) =>
    getPlatformDefinition(platform).generate({
      plugins: workspacePlugins(),
      projectDir: fixture,
      platformDir: `/p/platforms/${platform}`,
      config: {
        appId: 'com.example.a',
        appName: 'A',
        appDir: 'app',
        capabilities,
        watchos: {
          motionUsageDescription: 'Counts steps.',
          locationUsageDescription: 'Shows where you are.',
          healthShareUsageDescription: 'Reads the heart rate.',
          healthUpdateUsageDescription: 'Saves workouts.',
          sessionType: 'mindfulness',
        },
        wearos: { sessionDescription: 'Keeps a breathing exercise running.' },
      },
    })
  const read = (files: ReturnType<typeof generate>, base: string): string =>
    String(files.find(file => file.path.split('/').pop() === base)?.content ?? '')
  const has = (files: ReturnType<typeof generate>, base: string): boolean =>
    files.some(file => file.path.split('/').pop() === base)

  it('covers every built-in plugin on each platform', () => {
    const missing = workspacePlugins().flatMap(plugin =>
      (['watchos', 'wearos'] as const)
        .filter(
          platform =>
            (plugin.descriptor[platform] as { plugin?: string } | undefined)?.plugin === undefined,
        )
        .map(platform => `${plugin.descriptor.name} on ${platform}`),
    )
    expect(missing).toEqual([])
    expect(moved).toHaveLength(workspacePlugins().length)
  })

  it.each(moved.map(plugin => [plugin.descriptor.name, plugin] as const))(
    '%s: registered from its own file when on, absent when off',
    (name, plugin) => {
      const key = plugin.descriptor.capabilities[0].key
      for (const platform of ['watchos', 'wearos'] as const) {
        const type = (plugin.descriptor[platform] as { plugin?: string } | undefined)?.plugin
        if (type === undefined) continue
        const file = `${type.split('.').pop()}.${platform === 'watchos' ? 'swift' : 'kt'}`
        const registry = platform === 'watchos' ? 'WearPlugins.swift' : 'WearPlugins.kt'
        const runtime = platform === 'watchos' ? 'WearRuntime.swift' : 'WearRuntime.kt'
        const withIt = generate(platform, { haptics: false, storage: false, [key]: true })
        expect(has(withIt, file)).toBe(true)
        expect(read(withIt, registry)).toContain(`  ${type}.register(runtime)\n`)
        if (platform === 'watchos') {
          const launch =
            (plugin.descriptor.watchos as { launch?: boolean } | undefined)?.launch === true
          expect(read(withIt, registry).includes(`  ${type}.launch()\n`)).toBe(launch)
        }
        expect(read(withIt, runtime)).not.toContain(`register${name}Plugin`)
        expect(read(withIt, runtime)).not.toContain(`registerPlugin("${name}")`)
        const without = generate(platform, { haptics: false, storage: false, [key]: false })
        expect(has(without, file)).toBe(false)
        expect(read(without, registry)).not.toContain(type)
      }
    },
  )
})
