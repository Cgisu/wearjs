import { getPlatformDefinition } from './platforms'
import { workspacePlugins } from '../test/workspace-plugins'

const base = { appId: 'com.example.a', appName: 'A', appDir: 'app' }
const DESCRIPTION = 'A breathing timer that keeps counting with the wrist down'

type Files = ReturnType<ReturnType<typeof getPlatformDefinition>['generate']>

const generate = (capabilities?: object): Files =>
  getPlatformDefinition('wearos').generate({
    plugins: workspacePlugins(),
    projectDir: '/p',
    platformDir: '/p/platforms/wearos',
    config: {
      ...base,
      ...(capabilities === undefined ? {} : { capabilities }),
      wearos: { sessionDescription: DESCRIPTION },
    } as never,
  })

const find = (files: Files, suffix: string) => files.find(f => f.path.endsWith(suffix))
const text = (files: Files, suffix: string): string => {
  const file = find(files, suffix)
  if (!file) throw new Error(`missing ${suffix}`)
  return file.content.toString()
}

const SRC = 'app/src/main/java/wearjs/shell/'
const TESTS = 'app/src/test/java/wearjs/shell/'
const MANIFEST = 'app/src/main/AndroidManifest.xml'
const count = (haystack: string, needle: string): number => haystack.split(needle).length - 1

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

describe('motion capability off, Wear OS', () => {
  it.each([[undefined], [{ motion: false }]])('generates nothing for it (%p)', caps => {
    const files = generate(caps)
    expect(files.filter(f => /WearMotion/.test(f.path))).toEqual([])
    expect(text(files, MANIFEST)).not.toContain('ACTIVITY_RECOGNITION')
    const runtime = text(files, 'WearRuntime.kt')
    expect(runtime).not.toContain('registerMotionPlugin')
    expect(runtime).not.toContain('motionSource')
    expect(runtime).toContain(DISABLED_LOOKUP.wearos)
    expect(text(files, 'WearGenerated.kt')).toContain(disabledEntry('wearos', 'Motion', 'motion'))
  })
})

describe('motion capability on, Wear OS', () => {
  const files = generate({ motion: true })

  it('generates the sources and the JVM test as managed files', () => {
    for (const path of [
      `${SRC}WearMotionModel.kt`,
      `${SRC}WearMotion.kt`,
      `${TESTS}WearMotionModelTest.kt`,
    ]) {
      const file = find(files, path)!
      expect(file).toBeDefined()
      expect(file.scaffold).toBeFalsy()
    }
  })

  it('declares ACTIVITY_RECOGNITION once and nothing else for health', () => {
    const manifest = text(files, MANIFEST)
    expect(count(manifest, 'android.permission.ACTIVITY_RECOGNITION')).toBe(1)
    expect(manifest).not.toContain('BODY_SENSORS')
    expect(manifest).not.toContain('HIGH_SAMPLING_RATE_SENSORS')
  })

  it('does not repeat ACTIVITY_RECOGNITION when health adds it', () => {
    const both = generate({ motion: true, health: true })
    expect(count(text(both, MANIFEST), 'android.permission.ACTIVITY_RECOGNITION')).toBe(1)
  })

  it('registers the handler from its own file, tells it the phase and detaches it', () => {
    const plugin = text(files, `${SRC}WearMotionPlugin.kt`)
    expect(text(files, 'WearPlugins.kt')).toContain(
      'wearjs.shell.WearMotionPlugin.register(runtime)',
    )
    expect(plugin).toContain('runtime.registerPlugin("Motion")')
    expect(plugin).toContain('runtime.onPhase(source::onPhase)')
    expect(plugin).toContain('runtime.onShutdown(source::detach)')
    // The prompt goes through the activity's launcher; without an activity the call fails.
    expect(plugin).toContain('runtime::requestPermissions')
    const runtime = text(files, 'WearRuntime.kt')
    expect(runtime).not.toContain('Motion')
    expect(runtime).not.toContain('motionSource')
    expect(text(files, 'WearGenerated.kt')).not.toContain('"Motion"')
  })

  it('emits the sensor events and registers the platform sensors', () => {
    const source = text(files, `${SRC}WearMotion.kt`)
    expect(source).toContain('Sensor.TYPE_ACCELEROMETER')
    expect(source).toContain('Sensor.TYPE_GYROSCOPE')
    expect(source).toContain('Sensor.TYPE_STEP_COUNTER')
    expect(source).toContain('Sensor.TYPE_PRESSURE')
    expect(source).toContain('emit("steps"')
    expect(source).toContain('emit("altitude"')
    expect(source).toContain('emit(kind.wire, it)')
    expect(source).toContain('SensorManager.getAltitude(p0, p)')
    expect(source).toContain('sensors.getDefaultSensor(typeOf(kind))')
    expect(source).toContain('"android.permission.ACTIVITY_RECOGNITION"')
    for (const wire of ['accelerometer', 'gyroscope', 'steps', 'altitude']) {
      expect(text(files, `${SRC}WearMotionModel.kt`)).toContain(`("${wire}")`)
    }
    expect(text(files, `${SRC}WearMotionModel.kt`)).toContain('const val FLUSH_MS = 100L')
  })

  it('rejects with the documented messages', () => {
    const source = text(files, `${SRC}WearMotion.kt`)
    expect(source).toContain('"Motion.startUpdates failed: this watch has no ${kind.wire} sensor"')
    expect(source).toContain('"Motion.startUpdates failed: call requestPermissions first"')
    expect(source).toContain(
      '"Motion.startUpdates needs a sensor from accelerometer, gyroscope, steps, altitude"',
    )
  })

  it('pauses on leaving the front and answers each call once', () => {
    const source = text(files, `${SRC}WearMotion.kt`)
    expect(source).toContain('inFront = phase == "active"')
    expect(source).toContain('if (inFront) registerWanted() else unregisterAll()')
    expect(source).toContain('registerListener(listener, sensor, period, worker)')
    expect(source).not.toContain('HIGH_SAMPLING_RATE_SENSORS')
  })
})

describe('permission launcher, Wear OS', () => {
  const activity = (caps: object) => text(generate(caps), 'MainActivity.kt')

  it('exists for motion alone', () => {
    const kt = activity({ motion: true })
    expect(kt).toContain('RequestMultiplePermissions')
    expect(kt).toContain('runtime.permissionPrompt')
  })

  it('exists once for motion with health', () => {
    const kt = activity({ motion: true, health: true })
    expect(count(kt, 'registerForActivityResult')).toBe(1)
  })

  it('is kept for health and for notifications alone', () => {
    expect(activity({ health: true })).toContain('permissionLauncher')
    expect(activity({ notifications: true })).toContain('permissionLauncher')
  })

  it('is there with none of them, for the plugins of the app', () => {
    const kt = activity({})
    expect(count(kt, 'registerForActivityResult')).toBe(1)
    expect(kt).toContain('runtime.permissionPrompt')
  })
})

describe('motion with the other capabilities, Wear OS', () => {
  it('generates next to health, sessions and notifications', () => {
    const files = generate({ motion: true, health: true, sessions: true, notifications: true })
    expect(find(files, `${SRC}WearMotion.kt`)).toBeDefined()
    expect(find(files, `${SRC}WearHealth.kt`)).toBeDefined()
    expect(text(files, 'WearPlugins.kt')).toContain(
      'wearjs.shell.WearMotionPlugin.register(runtime)',
    )
    expect(text(files, 'WearPlugins.kt')).toContain(
      'wearjs.shell.WearSessionsPlugin.register(runtime)',
    )
    expect(count(text(files, MANIFEST), 'android.permission.ACTIVITY_RECOGNITION')).toBe(1)
  })
})
