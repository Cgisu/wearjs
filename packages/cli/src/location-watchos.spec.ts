import { validateConfig } from './config'
import { getPlatformDefinition } from './platforms'
import { workspacePlugins } from '../test/workspace-plugins'

const base = { appId: 'com.example.a', appName: 'A', appDir: 'app' }

type Files = ReturnType<ReturnType<typeof getPlatformDefinition>['generate']>

const generate = (config: object): Files =>
  getPlatformDefinition('watchos').generate({
    plugins: workspacePlugins(),
    projectDir: '/p',
    platformDir: '/p/platforms/watchos',
    config: config as never,
  })

const find = (files: Files, suffix: string) => files.find(f => f.path.endsWith(suffix))
const text = (files: Files, suffix: string): string => {
  const file = find(files, suffix)
  if (!file) throw new Error(`missing ${suffix}`)
  return file.content.toString()
}

const KEY = 'NSLocationWhenInUseUsageDescription'

const locationOn = {
  ...base,
  capabilities: { location: true },
  watchos: { locationUsageDescription: 'A shows where you are.' },
}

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

describe('location capability off, watchOS', () => {
  it.each([[undefined], [{ location: false }]])('generates nothing (%p)', caps => {
    const files = generate(caps === undefined ? base : { ...base, capabilities: caps })
    expect(find(files, 'WearLocation.swift')).toBeUndefined()
    const runtime = text(files, 'WearRuntime.swift')
    expect(runtime).not.toContain('registerLocationPlugin')
    expect(runtime).not.toContain('WearLocation')
    expect(runtime).toContain(DISABLED_LOOKUP.watchos)
    expect(text(files, 'WearGenerated.swift')).toContain(
      disabledEntry('watchos', 'Location', 'location'),
    )
    expect(text(files, 'project.yml')).not.toContain(KEY)
    for (const file of files.filter(f => f.path.endsWith('.swift'))) {
      expect(file.content.toString()).not.toContain('CLLocationManager')
    }
  })

  it('does not require the usage description', () => {
    expect(() => generate(base)).not.toThrow()
  })
})

describe('location capability on, watchOS', () => {
  const files = generate(locationOn)
  const source = text(files, 'Sources/WearLocation.swift')

  it('registers the handler from its own file, and the runtime does not disable it', () => {
    const plugin = text(files, 'Sources/WearLocationPlugin.swift')
    expect(text(files, 'WearPlugins.swift')).toContain('  WearLocationPlugin.register(runtime)\n')
    expect(plugin).toContain('runtime.registerPlugin("Location")')
    expect(plugin).toContain('runtime?.emitPluginEvent("Location", event')
    expect(text(files, 'WearRuntime.swift')).not.toContain('Location')
    expect(text(files, 'WearGenerated.swift')).not.toContain('"Location"')
  })

  it('puts the usage description in the watch target only', () => {
    const yml = text(files, 'project.yml')
    expect(yml.split(KEY)).toHaveLength(2)
    expect(yml).toContain(`${KEY}: "A shows where you are."`)
    // The watch target is declared before the iOS container.
    const container = yml.indexOf('type: application.watchapp2-container')
    expect(container).toBeGreaterThan(0)
    expect(yml.indexOf(KEY)).toBeLessThan(container)
  })

  it('keeps the usage description off the iOS container', () => {
    const yml = text(files, 'project.yml')
    const start = yml.indexOf('type: application.watchapp2-container')
    const end = yml.indexOf('\n  A', start + 1)
    const container = yml.slice(start, end > start ? end : undefined)
    expect(container).not.toContain(KEY)
    const phone = text(
      generate({ ...locationOn, capabilities: { location: true, phoneLink: true } }),
      'project.yml',
    )
    const phoneContainer = phone.slice(phone.indexOf('platform: iOS'))
    expect(phoneContainer.slice(0, phoneContainer.indexOf('settings:'))).not.toContain(KEY)
    expect(phone.split(KEY)).toHaveLength(2)
  })

  it.each([[undefined], ['   ']])('requires the usage description (%p)', description => {
    const watchos = description === undefined ? {} : { locationUsageDescription: description }
    expect(() => generate({ ...base, capabilities: { location: true }, watchos })).toThrow(
      'capabilities.location needs watchos.locationUsageDescription: the text the location permission prompt shows',
    )
  })

  it('coexists with motion and health', () => {
    const files = generate({
      ...base,
      capabilities: { location: true, motion: true, health: true },
      watchos: {
        locationUsageDescription: 'Where.',
        motionUsageDescription: 'Steps.',
        healthShareUsageDescription: 'Read.',
        healthUpdateUsageDescription: 'Write.',
      },
    })
    const registry = text(files, 'WearPlugins.swift')
    expect(registry).toContain('WearLocationPlugin.register(runtime)')
    expect(registry).toContain('WearMotionPlugin.register(runtime)')
    expect(find(files, 'WearLocation.swift')).toBeDefined()
    expect(find(files, 'WearMotion.swift')).toBeDefined()
  })

  it('uses two managers, with the delegate set on the main thread', () => {
    expect(source.match(/CLLocationManager\(\)/g)).toHaveLength(2)
    expect(source).toContain('private lazy var updatesManager: CLLocationManager')
    expect(source).toContain('private lazy var currentManager: CLLocationManager')
    expect(source).toContain('manager.delegate = self')
    expect(source).toContain('currentManager.startUpdatingLocation()')
    expect(source).not.toContain('requestLocation')
  })

  it('maps the permission', () => {
    expect(source).toContain('manager.authorizationStatus')
    expect(source).toContain('case .denied, .restricted: return ["location": "denied"')
    expect(source).toContain('case .authorizedWhenInUse, .authorizedAlways:')
    expect(source).toContain('manager.accuracyAuthorization == .fullAccuracy')
    expect(source).toContain('default: return ["location": "prompt"')
    expect(source).toContain('updatesManager.requestWhenInUseAuthorization()')
    expect(source).toContain('func locationManagerDidChangeAuthorization')
    expect(source).toContain('manager.authorizationStatus != .notDetermined')
  })

  it('checks that location is on first, off the main thread, then the permission', () => {
    expect(source).toContain('DispatchQueue.global().async')
    expect(source).toContain('CLLocationManager.locationServicesEnabled()')
    expect(source).toContain('Location.\\(method) failed: location is off')
    expect(source).toContain('Location.\\(method) failed: call requestPermissions first')
    expect(source.indexOf('location is off')).toBeLessThan(
      source.indexOf('call requestPermissions first'),
    )
  })

  it('rejects with the messages of the contract', () => {
    expect(source).toContain(
      'Location.getCurrentPosition failed: no position within \\(timeoutMs) ms',
    )
    expect(source).toContain('Location.getCurrentPosition failed: the app left the front')
    expect(source).toContain('guard inFront else {')
    expect(source).toContain('applicationState != .background')
    // A denial while a one-shot call waits fails every waiting getCurrentPosition.
    expect(source).toContain(
      'let method = "getCurrentPosition"\n        for id in Array(pending.keys) {\n          finish(id, .fail(.permissionDenied, "Location.\\(method) failed: call requestPermissions first"))',
    )
    expect(source).toContain('code == .denied')
    expect(source).toContain('code == .locationUnknown')
  })

  it('maps accuracy and the distance filter', () => {
    expect(source).toContain(
      'accuracy == "high" ? kCLLocationAccuracyBest : kCLLocationAccuracyHundredMeters',
    )
    expect(source).toContain(
      'options.distanceFilter > 0 ? options.distanceFilter : kCLDistanceFilterNone',
    )
  })

  it('answers from a position the watch has when maxAgeMs allows', () => {
    expect(source).toContain('if maxAgeMs > 0')
    expect(source).toContain('[updatesManager.location, currentManager.location]')
    expect(source).toContain('Date().timeIntervalSince($0.timestamp) * 1000 <= maxAgeMs')
  })

  it('takes the first valid fix newer than the call', () => {
    expect(source).toContain('$0.horizontalAccuracy >= 0')
    expect(source).toContain('fixes.last(where: { $0.timestamp >= call.start })')
  })

  it('sends positions and availability changes', () => {
    expect(source).toContain('emitter?("position", Self.position(fix))')
    expect(source).toContain('emitter?("availability", ["available": value])')
    expect(source).toContain('guard updatesOptions != nil, available != value else { return }')
    expect(source).toContain('setAvailable(false)')
    expect(source).toContain('setAvailable(true)')
  })

  it('leaves out the fields without a valid value', () => {
    expect(source).toContain('if location.verticalAccuracy > 0 {')
    expect(source).toContain('position["altitudeAccuracy"] = location.verticalAccuracy')
    expect(source).toContain('if location.speed >= 0 { position["speed"] = location.speed }')
    expect(source).toContain('if location.course >= 0 { position["heading"] = location.course }')
    expect(source).toContain(
      '"timestamp": Int64((location.timestamp.timeIntervalSince1970 * 1000).rounded())',
    )
  })

  it('pauses with the app and resumes on return', () => {
    expect(source).toContain('WKApplication.willResignActiveNotification')
    expect(source).toContain('WKApplication.didBecomeActiveNotification')
    expect(source).toContain('updatesManager.stopUpdatingLocation()')
    expect(source).toContain('    if front {\n      runUpdates()')
    expect(source).toContain('if inFront { runUpdates() }')
  })
})

describe('watchos.locationUsageDescription', () => {
  it('must not be blank', () => {
    expect(() => validateConfig({ ...base, watchos: { locationUsageDescription: '  ' } })).toThrow(
      'watchos.locationUsageDescription must be a non-empty string',
    )
  })
})
