import { getPlatformDefinition } from './platforms'
import { workspacePlugins } from '../test/workspace-plugins'

const base = { appId: 'com.example.a', appName: 'A', appDir: 'app' }
const health = {
  healthShareUsageDescription: 'A reads your heart rate during a workout.',
  healthUpdateUsageDescription: 'A saves your finished workouts to Health.',
}

type Files = ReturnType<ReturnType<typeof getPlatformDefinition>['generate']>

const generate = (config: object): Files =>
  getPlatformDefinition('watchos').generate({
    plugins: workspacePlugins(),
    projectDir: '/p',
    platformDir: '/p/platforms/watchos',
    config: config as never,
  })

/** The entry of WearGenerated.disabledPlugins that names the setting enabling a plugin. */
const disabledEntry = (plugin: string, key: string): string =>
  `${JSON.stringify(plugin)}: ${JSON.stringify(`"capabilities": { "${key}": true }`)},`
/** The runtime answers a call of a disabled plugin from the generated table. */
const READS_DISABLED = 'if let setting = WearGenerated.disabledPlugins[plugin] {'

const find = (files: Files, suffix: string) => files.find(f => f.path.endsWith(suffix))
const text = (files: Files, suffix: string): string => {
  const file = find(files, suffix)
  if (!file) throw new Error(`missing ${suffix}`)
  return file.content.toString()
}

const sessionsOn = {
  ...base,
  capabilities: { sessions: true },
  watchos: { sessionType: 'mindfulness' },
}

describe('sessions capability off, watchOS', () => {
  it.each([[undefined], [{ sessions: false }]])('generates nothing (%p)', caps => {
    const files = generate(caps === undefined ? base : { ...base, capabilities: caps })
    expect(find(files, 'WearSessions.swift')).toBeUndefined()
    const runtime = text(files, 'WearRuntime.swift')
    expect(runtime).not.toContain('registerSessionsPlugin')
    expect(runtime).not.toContain('WearSessions')
    expect(text(files, 'WearGenerated.swift')).toContain(disabledEntry('Sessions', 'sessions'))
    expect(runtime).toContain(READS_DISABLED)
    expect(text(files, 'project.yml')).not.toContain('WKBackgroundModes')
    for (const file of files.filter(f => f.path.endsWith('.swift'))) {
      expect(file.content.toString()).not.toContain('WKExtendedRuntimeSession')
    }
  })

  it('does not require a session type', () => {
    expect(() => generate(base)).not.toThrow()
  })
})

describe('sessions capability on, watchOS', () => {
  const files = generate(sessionsOn)
  const source = text(files, 'Sources/WearSessions.swift')

  it('generates the source, owned by the app rather than the runtime', () => {
    expect(source).toContain('final class WearSessions: NSObject, WKExtendedRuntimeSessionDelegate')
    expect(source).toContain('static let shared = WearSessions()')
  })

  it('registers the handler from its own file, and the runtime does not disable it', () => {
    const plugin = text(files, 'Sources/WearSessionsPlugin.swift')
    expect(text(files, 'WearPlugins.swift')).toContain('  WearSessionsPlugin.register(runtime)\n')
    expect(plugin).toContain('runtime.registerPlugin("Sessions")')
    expect(plugin).toContain('runtime?.emitPluginEvent("Sessions", event')
    expect(text(files, 'WearRuntime.swift')).not.toContain('Sessions')
    expect(text(files, 'WearGenerated.swift')).not.toContain('"Sessions":')
  })

  it('rejects with the messages of the contract', () => {
    expect(source).toContain('Sessions.start failed: the app must be in front')
    expect(source).toContain('Sessions.start failed: a session is already running')
    expect(source).toContain('Sessions.update failed: no session is running')
    expect(source).toContain('WKApplication.shared().applicationState == .active')
  })

  it('maps an invalidation to a reason', () => {
    expect(source).toContain('if endRequested { return ("ended", nil) }')
    expect(source).toContain('now >= expiresAt.addingTimeInterval(-expirySlack)')
    expect(source).toContain('static let expirySlack: TimeInterval = 2')
    expect(source).toContain('case .resignedFrontmost: return ("left", nil)')
    expect(source).toContain('case .suppressedBySystem, .sessionInProgress: return ("system", nil)')
    expect(source).toContain('case .error: return ("error"')
    // The expiry check comes before the system's own reason.
    expect(source.indexOf('return ("expired", nil)')).toBeLessThan(source.indexOf('switch reason'))
  })

  it('emits expiring and ended, and ends at endsAt', () => {
    expect(source).toContain('self.emitter?("expiring", [:])')
    expect(source).toContain('self.emitter?("ended", data)')
    expect(source).toContain('func extendedRuntimeSessionWillExpire')
    expect(source).toContain('DispatchQueue.main.asyncAfter')
    expect(source).toContain('endRequested = true')
  })

  it('answers every call once and keeps WatchKit calls on the main queue', () => {
    expect(source).toContain('DispatchQueue.main.async {\n      switch method')
    expect(source).toContain('case "end":')
    expect(source).toContain(
      'default: complete(.fail(.notImplemented, "Sessions.\\(method) is not supported"))',
    )
  })
})

describe('the background modes', () => {
  /** The keys and values of the watch app's Info.plist, in the order of the project file. */
  const modes = (config: object): string | undefined =>
    /(?: +(?:WK|UI)BackgroundModes:\n(?: +- .+\n)+)+/.exec(
      text(generate(config), 'project.yml'),
    )?.[0]
  const under = (key: string, ...names: string[]): string =>
    `        ${key}:\n${names.map(name => `          - ${name}\n`).join('')}`

  it('names the session type with sessions only', () => {
    expect(modes(sessionsOn)).toBe(under('WKBackgroundModes', 'mindfulness'))
  })

  it('adds workout-processing and audio with health, once each', () => {
    const both = modes({
      ...sessionsOn,
      capabilities: { sessions: true, health: true },
      watchos: { sessionType: 'self-care', ...health },
    })
    expect(both).toBe(
      under('WKBackgroundModes', 'self-care', 'workout-processing') +
        under('UIBackgroundModes', 'audio'),
    )
  })

  it('has workout-processing and audio with health and the default haptics', () => {
    expect(modes({ ...base, capabilities: { health: true }, watchos: health })).toBe(
      under('WKBackgroundModes', 'workout-processing') + under('UIBackgroundModes', 'audio'),
    )
  })

  it('has audio with health and speech when haptics are off', () => {
    expect(
      modes({
        ...base,
        capabilities: { health: true, haptics: false, speech: true },
        watchos: health,
      }),
    ).toBe(under('WKBackgroundModes', 'workout-processing') + under('UIBackgroundModes', 'audio'))
  })

  it('has workout-processing only with health when neither haptics nor speech is on', () => {
    expect(
      modes({ ...base, capabilities: { health: true, haptics: false }, watchos: health }),
    ).toBe(under('WKBackgroundModes', 'workout-processing'))
  })

  it('has no audio without health', () => {
    expect(modes({ ...base, capabilities: { speech: true } })).toBeUndefined()
  })

  it('has none with neither', () => {
    expect(modes(base)).toBeUndefined()
  })

  it('refuses sessions without a session type, naming the key and the values', () => {
    expect(() => generate({ ...base, capabilities: { sessions: true } })).toThrow(
      'capabilities.sessions needs watchos.sessionType for watchOS: one of self-care, mindfulness, physical-therapy',
    )
  })
})
