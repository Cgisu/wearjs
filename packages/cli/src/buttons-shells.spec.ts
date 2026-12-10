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

describe('buttons capability off', () => {
  it.each([[undefined], [{ buttons: false }]])('generates nothing for it (%p)', caps => {
    const wearos = generate('wearos', caps)
    expect(wearos.filter(f => /WearButtons/.test(f.path))).toEqual([])
    // The shell declares wear-input itself, for the input node.
    expect(text(wearos, 'app/build.gradle').match(/androidx\.wear:wear-input:/g)).toHaveLength(1)
    const runtime = text(wearos, 'WearRuntime.kt')
    expect(runtime).not.toContain('Buttons')
    expect(text(wearos, 'WearPlugins.kt')).not.toContain('Buttons')
    expect(runtime).toContain(DISABLED_LOOKUP.wearos)
    expect(text(wearos, 'WearGenerated.kt')).toContain(
      disabledEntry('wearos', 'Buttons', 'buttons'),
    )
    const activity = text(wearos, 'MainActivity.kt')
    expect(runtime).not.toContain('source.onKey(')
    // The primary action keeps the first multifunction button without the plugin.
    expect(activity).toContain('KeyEvent.KEYCODE_STEM_1')
    const watchos = generate('watchos', caps)
    expect(watchos.filter(f => /WearButtons/.test(f.path))).toEqual([])
    expect(text(watchos, 'WearRuntime.swift')).not.toContain('Buttons')
    expect(text(watchos, 'WearPlugins.swift')).not.toContain('Buttons')
  })
})

describe('buttons capability on, Wear OS', () => {
  const files = generate('wearos', { buttons: true })

  it('adds the sources and the JVM test, and wear-input stays declared once', () => {
    for (const name of ['WearButtonsPlugin.kt', 'WearButtonsModel.kt', 'WearButtonsSource.kt']) {
      expect(files.some(f => f.path === SRC + name)).toBe(true)
    }
    expect(files.some(f => f.path === `${TESTS}WearButtonsModelTest.kt`)).toBe(true)
    const gradle = text(files, 'app/build.gradle')
    expect(gradle).toContain("implementation 'androidx.wear:wear-input:1.2.0'")
    expect(gradle.match(/androidx\.wear:wear-input:/g)).toHaveLength(1)
  })

  it('registers the handler from its own file and detaches it with the activity', () => {
    const plugin = text(files, `${SRC}WearButtonsPlugin.kt`)
    expect(text(files, 'WearPlugins.kt')).toContain(
      '  wearjs.shell.WearButtonsPlugin.register(runtime)\n',
    )
    expect(plugin).toContain(
      'runtime.registerPlugin("Buttons") { method, argsJson, complete -> source.handle(method, argsJson, complete) }',
    )
    expect(plugin).toContain('runtime.emitPluginEvent("Buttons", event, dataJson)')
    expect(plugin).toContain('runtime.onShutdown(source::detach)')
    const runtime = text(files, 'WearRuntime.kt')
    expect(runtime).not.toContain('Buttons')
    expect(runtime).not.toContain('buttonsSource')
  })

  it('stops capturing when a development reload replaces the script', () => {
    expect(text(files, `${SRC}WearButtonsPlugin.kt`)).toContain(
      'runtime.onScriptReset { source.detach() }',
    )
    expect(text(files, 'WearDevChannel.kt')).toContain('scriptResetHooks.forEach { it() }')
  })

  it('asks the plugin first, then the primary action, then the system', () => {
    const activity = text(files, 'MainActivity.kt')
    expect(text(files, `${SRC}WearButtonsPlugin.kt`)).toContain(
      'runtime.onKeyDown { keyCode, event -> source.onKey(keyCode, event) }',
    )
    const plugin = activity.indexOf('if (runtime.keyDown(keyCode, event)) return true')
    const primary = activity.indexOf('KeyEvent.KEYCODE_STEM_1 && event.repeatCount == 0')
    const system = activity.indexOf('return super.onKeyDown(keyCode, event)')
    expect(plugin).toBeGreaterThan(0)
    expect(primary).toBeGreaterThan(plugin)
    expect(system).toBeGreaterThan(primary)
  })

  it('reads the buttons through WearableButtons and sends presses only while captured', () => {
    const source = text(files, 'WearButtonsSource.kt')
    expect(source).toContain('WearableButtons.getButtonInfo(context, keyCode)')
    expect(source).toContain('WearableButtons.getButtonLabel(context, keyCode)')
    expect(source).toContain('if (!capture || event.repeatCount != 0) return false')
    expect(source).toContain('emit("press", WearButtonsModel.pressJson(id))')
    const model = text(files, 'WearButtonsModel.kt')
    expect(model).toContain('const val KEYCODE_STEM_1 = 265')
    expect(model).toContain('const val KEYCODE_STEM_3 = 267')
  })
})

describe('buttons capability on, watchOS', () => {
  it('answers with no buttons and accepts capture, from its own file', () => {
    const files = generate('watchos', { buttons: true })
    expect(text(files, 'WearPlugins.swift')).toContain('  WearButtonsPlugin.register(runtime)\n')
    expect(text(files, 'WearRuntime.swift')).not.toContain('Buttons')
    const plugin = text(files, 'Sources/WearButtonsPlugin.swift')
    expect(plugin).toContain('runtime.registerPlugin("Buttons")')
    expect(plugin).toContain('case "getButtons": complete(.json("{\\"buttons\\":[]}"))')
    expect(plugin).toContain('case "setCapture": complete(.ok)')
  })
})
