import { getPlatformDefinition } from './platforms'
import { PLAY_SERVICES_LOCATION_VERSION } from './platforms/wearos'
import { workspacePlugins } from '../test/workspace-plugins'

const base = { appId: 'com.example.a', appName: 'A', appDir: 'app' }

type Files = ReturnType<ReturnType<typeof getPlatformDefinition>['generate']>

const generate = (capabilities?: object): Files =>
  getPlatformDefinition('wearos').generate({
    plugins: workspacePlugins(),
    projectDir: '/p',
    platformDir: '/p/platforms/wearos',
    config: {
      ...base,
      ...(capabilities === undefined ? {} : { capabilities }),
      wearos: { sessionDescription: 'A breathing timer that keeps counting' },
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
const GRADLE = 'app/build.gradle'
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

describe('location capability off, Wear OS', () => {
  it.each([[undefined], [{ location: false }]])('generates nothing for it (%p)', caps => {
    const files = generate(caps)
    expect(files.filter(f => /WearLocation/.test(f.path))).toEqual([])
    const manifest = text(files, MANIFEST)
    expect(manifest).not.toContain('LOCATION')
    expect(manifest).not.toContain('android.hardware.location')
    expect(manifest).toContain('android.hardware.type.watch')
    expect(text(files, GRADLE)).not.toContain('play-services-location')
    const runtime = text(files, 'WearRuntime.kt')
    expect(runtime).not.toContain('registerLocationPlugin')
    expect(runtime).not.toContain('locationSource')
    expect(runtime).toContain(DISABLED_LOOKUP.wearos)
    expect(text(files, 'WearGenerated.kt')).toContain(
      disabledEntry('wearos', 'Location', 'location'),
    )
  })
})

describe('location capability on, Wear OS', () => {
  const files = generate({ location: true })

  it('generates the sources and the JVM test as managed files', () => {
    for (const path of [
      `${SRC}WearLocationModel.kt`,
      `${SRC}WearLocationSource.kt`,
      `${TESTS}WearLocationModelTest.kt`,
    ]) {
      const file = find(files, path)!
      expect(file).toBeDefined()
      expect(file.scaffold).toBeFalsy()
    }
  })

  it('declares both permissions and the location features as not required', () => {
    const manifest = text(files, MANIFEST)
    expect(count(manifest, 'android.permission.ACCESS_FINE_LOCATION')).toBe(1)
    expect(count(manifest, 'android.permission.ACCESS_COARSE_LOCATION')).toBe(1)
    expect(manifest).not.toContain('ACCESS_BACKGROUND_LOCATION')
    expect(manifest).toContain(
      '<uses-feature android:name="android.hardware.location.gps" android:required="false" />',
    )
    expect(manifest).toContain(
      '<uses-feature android:name="android.hardware.location.network" android:required="false" />',
    )
    expect(manifest).toContain('<uses-feature android:name="android.hardware.type.watch" />')
  })

  it('depends on the fused location provider', () => {
    expect(PLAY_SERVICES_LOCATION_VERSION).toBe('21.3.0')
    expect(text(files, GRADLE)).toContain(
      `implementation 'com.google.android.gms:play-services-location:${PLAY_SERVICES_LOCATION_VERSION}'`,
    )
    expect(text(files, GRADLE)).not.toContain('kotlinx-coroutines-play-services')
  })

  it('registers the handler from its own file, tells it the phase and detaches it', () => {
    const plugin = text(files, `${SRC}WearLocationPlugin.kt`)
    expect(text(files, 'WearPlugins.kt')).toContain(
      'wearjs.shell.WearLocationPlugin.register(runtime)',
    )
    expect(plugin).toContain('runtime.registerPlugin("Location")')
    expect(plugin).toContain('runtime.onPhase(source::onPhase)')
    expect(plugin).toContain('runtime.onShutdown(source::detach)')
    // The prompt goes through the activity's launcher; without an activity the call fails.
    expect(plugin).toContain('runtime::requestPermissions')
    const runtime = text(files, 'WearRuntime.kt')
    expect(runtime).not.toContain('WearLocation')
    expect(runtime).not.toContain('locationSource')
    expect(runtime).not.toContain('registerPlugin("Location")')
    expect(text(files, 'WearGenerated.kt')).not.toContain('"Location"')
  })

  it('uses the fused provider with the documented priorities and request', () => {
    const source = text(files, `${SRC}WearLocationSource.kt`)
    expect(source).toContain('Priority.PRIORITY_HIGH_ACCURACY')
    expect(source).toContain('Priority.PRIORITY_BALANCED_POWER_ACCURACY')
    expect(source).toContain('.setDurationMillis(args.timeoutMs)')
    expect(source).toContain('.setMaxUpdateAgeMillis(args.maxAgeMs)')
    expect(source).toContain('.setMinUpdateDistanceMeters(args.distanceFilter)')
    expect(source).toContain('client.getCurrentLocation(request, token.token)')
    expect(source).toContain('client.requestLocationUpdates(request, callback, thread.looper)')
    expect(source).toContain('LocationManagerCompat.isLocationEnabled(locationManager)')
    expect(source).toContain('emit("position"')
    expect(source).toContain('emit("availability"')
    expect(source).toContain('arrayOf(FINE, COARSE)')
    expect(source).toContain('"android.permission.ACCESS_FINE_LOCATION"')
    expect(source).toContain('"android.permission.ACCESS_COARSE_LOCATION"')
  })

  it('checks that location is on before the permission', () => {
    const source = text(files, `${SRC}WearLocationSource.kt`)
    expect(source.indexOf('WearLocationModel.locationOff(method)')).toBeGreaterThan(0)
    expect(source.indexOf('WearLocationModel.locationOff(method)')).toBeLessThan(
      source.indexOf('WearLocationModel.needsPermission(method)'),
    )
  })

  it('has the documented messages and intervals', () => {
    const model = text(files, `${SRC}WearLocationModel.kt`)
    expect(model).toContain('"Location.$method failed: location is off"')
    expect(model).toContain('"Location.$method failed: call requestPermissions first"')
    expect(model).toContain(
      '"Location.getCurrentPosition failed: no position within $timeoutMs ms"',
    )
    expect(model).toContain('"Location.getCurrentPosition failed: the app left the front"')
    expect(model).toContain('"Location.$method failed: $reason"')
    expect(model).toContain('const val HIGH_INTERVAL_MS = 1_000L')
    expect(model).toContain('const val BALANCED_INTERVAL_MS = 60_000L')
    expect(model).toContain('fix.altitude?.let')
    const test = text(files, `${TESTS}WearLocationModelTest.kt`)
    expect(test).toContain('assertEquals(1_000L, WearLocationModel.intervalMs(true))')
    expect(test).toContain('assertEquals(60_000L, WearLocationModel.intervalMs(false))')
  })

  it('pauses on leaving the front and resumes when it returns', () => {
    const source = text(files, `${SRC}WearLocationSource.kt`)
    expect(source).toContain('inFront = phase == "active"')
    expect(source).toContain('rejectPending(WearLocationModel.LEFT_FRONT)')
    expect(source).toContain('call.token.cancel()')
    expect(source).toContain('if (inFront) {\n        requestWanted()')
  })
})

describe('permission launcher with location, Wear OS', () => {
  const activity = (caps: object) => text(generate(caps), 'MainActivity.kt')

  it('exists for location alone', () => {
    const kt = activity({ location: true })
    expect(kt).toContain('RequestMultiplePermissions')
    expect(kt).toContain('runtime.permissionPrompt')
  })

  it('exists once with motion and health', () => {
    const kt = activity({ location: true, motion: true, health: true })
    expect(count(kt, 'registerForActivityResult')).toBe(1)
  })
})

describe('location with the other capabilities, Wear OS', () => {
  it('generates next to motion, health and notifications', () => {
    const files = generate({ location: true, motion: true, health: true, notifications: true })
    expect(find(files, `${SRC}WearLocationSource.kt`)).toBeDefined()
    expect(find(files, `${SRC}WearMotion.kt`)).toBeDefined()
    const registry = text(files, 'WearPlugins.kt')
    expect(registry).toContain('WearLocationPlugin.register(runtime)')
    expect(registry).toContain('WearMotionPlugin.register(runtime)')
    expect(count(text(files, MANIFEST), 'android.permission.ACCESS_FINE_LOCATION')).toBe(1)
  })
})
