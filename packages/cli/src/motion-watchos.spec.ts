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

const motionOn = {
  ...base,
  capabilities: { motion: true },
  watchos: { motionUsageDescription: 'A counts your steps.' },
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

describe('motion capability off, watchOS', () => {
  it.each([[undefined], [{ motion: false }]])('generates nothing (%p)', caps => {
    const files = generate(caps === undefined ? base : { ...base, capabilities: caps })
    expect(find(files, 'WearMotion.swift')).toBeUndefined()
    const runtime = text(files, 'WearRuntime.swift')
    expect(runtime).not.toContain('registerMotionPlugin')
    expect(runtime).not.toContain('WearMotion')
    expect(runtime).toContain(DISABLED_LOOKUP.watchos)
    expect(text(files, 'WearGenerated.swift')).toContain(
      disabledEntry('watchos', 'Motion', 'motion'),
    )
    expect(text(files, 'project.yml')).not.toContain('NSMotionUsageDescription')
    for (const file of files.filter(f => f.path.endsWith('.swift'))) {
      expect(file.content.toString()).not.toContain('CMMotionManager')
    }
  })

  it('does not require the usage description', () => {
    expect(() => generate(base)).not.toThrow()
  })
})

describe('motion capability on, watchOS', () => {
  const files = generate(motionOn)
  const source = text(files, 'Sources/WearMotion.swift')

  it('registers the handler from its own file, and the runtime does not disable it', () => {
    const plugin = text(files, 'Sources/WearMotionPlugin.swift')
    expect(text(files, 'WearPlugins.swift')).toContain('  WearMotionPlugin.register(runtime)\n')
    expect(plugin).toContain('runtime.registerPlugin("Motion")')
    expect(plugin).toContain('runtime?.emitPluginEvent("Motion", event')
    expect(text(files, 'WearRuntime.swift')).not.toContain('Motion')
    expect(text(files, 'WearGenerated.swift')).not.toContain('"Motion"')
  })

  it('puts the usage description in the Info.plist', () => {
    expect(text(files, 'project.yml')).toContain('NSMotionUsageDescription: "A counts your steps."')
  })

  it('requires the usage description', () => {
    expect(() => generate({ ...base, capabilities: { motion: true } })).toThrow(
      'capabilities.motion needs watchos.motionUsageDescription: the text the motion permission prompt shows',
    )
  })

  it('uses one motion manager, the pedometer and the altimeter', () => {
    expect(source.match(/CMMotionManager\(\)/g)).toHaveLength(2) // the shared one and the availability probe
    expect(source).toContain('private let manager = CMMotionManager()')
    expect(source).toContain('startAccelerometerUpdates(to: queue)')
    expect(source).toContain('startGyroUpdates(to: queue)')
    expect(source).toContain('startDeviceMotionUpdates(to: queue)')
    expect(source).toContain('pedometer.startUpdates(from: stepsFrom)')
    expect(source).toContain('startRelativeAltitudeUpdates(to: queue)')
  })

  it('sends the events of the contract', () => {
    expect(source).toContain('static let flushInterval: TimeInterval = 0.1')
    expect(source).toContain('emitter?(sensor, ["samples": samples])')
    expect(source).toContain('["x": x, "y": y, "z": z, "t": Self.epochMillis(timestamp)]')
    expect(source).toContain('emitter?("steps", ["steps": steps, "t": t])')
    expect(source).toContain(
      '["relativeAltitude": self.altitudeLast, "pressure": pressure, "t": t]',
    )
    expect(source).toContain('for sensor in ["accelerometer", "gyroscope"]')
  })

  it('converts sample times from seconds since boot to epoch milliseconds', () => {
    expect(source).toContain('ProcessInfo.processInfo.systemUptime')
    expect(source).toContain('Date().timeIntervalSince1970 - ProcessInfo.processInfo.systemUptime')
  })

  it('passes acceleration through in g', () => {
    expect(source).toContain('let a = data.acceleration')
    expect(source).toContain('self?.record("accelerometer", a.x, a.y, a.z, data.timestamp)')
    expect(source).not.toContain('9.8')
    expect(source).not.toContain('gravity')
  })

  it('rejects with the messages of the contract', () => {
    expect(source).toContain('Motion.startUpdates failed: this watch has no \\(sensor) sensor')
    expect(source).toContain('Motion.startUpdates failed: call requestPermissions first')
  })

  it('answers the permission call from the pedometer authorization', () => {
    expect(source).toContain('CMPedometer.authorizationStatus() == .notDetermined')
    expect(source).toContain(
      'pedometer.queryPedometerData(from: now.addingTimeInterval(-60), to: now)',
    )
    expect(source).toContain('case .authorized: return "granted"')
    expect(source).toContain('case .denied, .restricted: return "denied"')
    expect(source).toContain('default: return "prompt"')
  })

  it('pauses with the app and resumes on return', () => {
    expect(source).toContain('WKApplication.willResignActiveNotification')
    expect(source).toContain('WKApplication.didBecomeActiveNotification')
    expect(source).toContain('if inFront { startSensor(sensor) }')
  })

  // A call to the pedometer or the altimeter, also one that stops updates,
  // makes watchOS ask for motion access. The plugin is attached at every
  // start and stops its sensors then, so it must not stop one it never started.
  it('stops only the sensors it started', () => {
    expect(source).toContain('private var running: Set<String> = []')
    expect(source).toContain(
      '    let hz = wanted[sensor] ?? Self.defaultHz\n    running.insert(sensor)\n    switch sensor {',
    )
    const stop = source.slice(
      source.indexOf('private func stopSensor('),
      source.indexOf('// MARK: - batching'),
    )
    const guarded = stop.slice(
      stop.indexOf('if running.remove(sensor) != nil {'),
      stop.indexOf('lock.lock()'),
    )
    expect(guarded.startsWith('if running.remove(sensor) != nil {')).toBe(true)
    for (const call of [
      'manager.stopAccelerometerUpdates()',
      'manager.stopGyroUpdates()',
      'manager.stopDeviceMotionUpdates()',
      'pedometer.stopUpdates()',
      'altimeter.stopRelativeAltitudeUpdates()',
    ]) {
      expect(guarded).toContain(call)
      // Nowhere else in the plugin.
      expect(source.split(call)).toHaveLength(2)
    }
    // The pedometer and the altimeter are otherwise used only to ask for
    // access and to start updates the app asked for.
    expect(source.match(/\b(pedometer|altimeter)\.\w+/g)?.sort()).toEqual([
      'altimeter.startRelativeAltitudeUpdates',
      'altimeter.stopRelativeAltitudeUpdates',
      'pedometer.queryPedometerData',
      'pedometer.startUpdates',
      'pedometer.stopUpdates',
    ])
  })
})
