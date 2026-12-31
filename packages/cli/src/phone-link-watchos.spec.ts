import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { addPlatform } from './commands/add'
import { initProject } from './commands/init'
import { syncProject } from './commands/sync'
import { runPlatform } from './commands/vendor'
import { loadConfig, writeConfig } from './config'
import { getPlatformDefinition } from './platforms'
import { PHONE_LINK_FAILURES } from '../../plugins/phone-link/src/failures'
import { pickPhysicalPhone, parseDevicectlDevices } from './platforms/watchos-device'
import { installWorkspacePlugins, workspacePlugins } from '../test/workspace-plugins'

const base = { appId: 'com.example.a', appName: 'A', appDir: 'app' }
const withLink = { ...base, capabilities: { phoneLink: true } }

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
const containerOf = (yml: string): string =>
  yml.slice(yml.indexOf('AContainer:\n'), yml.indexOf('schemes:'))

const PHONE_FILES = [
  'Sources/WearPhoneLink.swift',
  'Companion/WearPhoneLink.swift',
  'Companion/WearPhoneLinkInbox.swift',
  'Companion/CompanionApp.swift',
  'Companion/Assets.xcassets/Contents.json',
  'Companion/Assets.xcassets/AppIcon.appiconset/Contents.json',
  'Companion/Assets.xcassets/AppIcon.appiconset/icon.png',
]

describe('phone link capability off, watchOS', () => {
  it.each([[undefined], [{ phoneLink: false }]])('keeps the watch-only shell (%p)', caps => {
    const files = generate(caps === undefined ? base : { ...base, capabilities: caps })
    for (const file of PHONE_FILES) {
      expect(find(files, file)).toBeUndefined()
    }
    const yml = text(files, 'project.yml')
    expect(yml).toContain('WKWatchOnly: true')
    expect(yml).not.toContain('WKCompanionAppBundleIdentifier')
    expect(yml).not.toContain('WKRunsIndependentlyOfCompanionApp')
    const container = containerOf(yml)
    expect(container).toContain('type: application.watchapp2-container')
    expect(container).not.toContain('Companion')
    const runtime = text(files, 'WearRuntime.swift')
    expect(runtime).not.toContain('registerPhoneLinkPlugin')
    expect(text(files, 'WearGenerated.swift')).toContain(disabledEntry('PhoneLink', 'phoneLink'))
    expect(runtime).toContain(READS_DISABLED)
    expect(text(files, 'WearApp.swift')).not.toContain('WearPhoneLink')
    expect(text(files, 'WearPlugins.swift')).not.toContain('WearPhoneLinkPlugin')
    for (const file of files.filter(f => f.path.endsWith('.swift'))) {
      expect(file.content.toString()).not.toContain('WatchConnectivity')
    }
  })

  it('names only the watch export in the release summary', () => {
    const summary = getPlatformDefinition('watchos').releaseSummary!({
      projectDir: '/p',
      platformDir: '/p/platforms/watchos',
      config: base as never,
      plugins: workspacePlugins(),
    })
    expect(summary.join('\n')).not.toContain('iPhone app')
  })
})

describe('phone link capability on, watchOS', () => {
  const files = generate(withLink)
  const yml = text(files, 'project.yml')

  it('declares the companion on the watch app and drops watch-only', () => {
    expect(yml).not.toContain('WKWatchOnly')
    expect(yml).not.toContain('Independent watch app with no iOS companion')
    expect(yml).toContain('WKCompanionAppBundleIdentifier: com.example.a\n')
    expect(yml).toContain('WKRunsIndependentlyOfCompanionApp: true')
  })

  it('makes the container an iPhone app that embeds the watch app', () => {
    const container = containerOf(yml)
    expect(container).toContain('type: application\n')
    expect(container).not.toContain('watchapp2-container')
    expect(container).toContain('platform: iOS')
    expect(container).toMatch(/sources:\n\s+- Companion\n/)
    expect(container).toMatch(/dependencies:\n\s+- target: A\n/)
    expect(container).toContain('INFOPLIST_KEY_UILaunchScreen_Generation: YES')
    expect(container).toContain('INFOPLIST_KEY_UIApplicationSceneManifest_Generation: YES')
    expect(container).toContain('ASSETCATALOG_COMPILER_APPICON_NAME: AppIcon')
    expect(container).toContain('PRODUCT_BUNDLE_IDENTIFIER: com.example.a\n')
    expect(container).toContain('PRODUCT_NAME: A\n')
    expect(container).toContain('INFOPLIST_KEY_ITSAppUsesNonExemptEncryption: NO')
    expect(container).toContain('INFOPLIST_KEY_CFBundleDisplayName: "A"')
  })

  it('generates the files, the sample app as a scaffold and the rest managed', () => {
    for (const file of PHONE_FILES) {
      expect(find(files, file)).toBeDefined()
    }
    expect(find(files, 'Companion/CompanionApp.swift')!.scaffold).toBe(true)
    for (const file of PHONE_FILES.filter(f => !f.endsWith('CompanionApp.swift'))) {
      expect(find(files, file)!.scaffold).toBeFalsy()
    }
    const icon = JSON.parse(
      text(files, 'Companion/Assets.xcassets/AppIcon.appiconset/Contents.json'),
    )
    expect(icon.images).toEqual([
      { filename: 'icon.png', idiom: 'universal', platform: 'ios', size: '1024x1024' },
    ])
  })

  it('registers the handler from its own file and activates the session at launch', () => {
    const plugin = text(files, 'Sources/WearPhoneLinkPlugin.swift')
    const registry = text(files, 'WearPlugins.swift')
    expect(registry).toContain('  WearPhoneLinkPlugin.register(runtime)\n')
    expect(registry).toContain('  WearPhoneLinkPlugin.launch()\n')
    expect(plugin).toContain('runtime.registerPlugin("PhoneLink")')
    expect(plugin).toContain('runtime?.emitPluginEvent("PhoneLink", event, dataJson:')
    expect(plugin).toContain(
      '  static func launch() {\n    // The phone link is activated at launch, so a message that wakes the app\n    // is delivered once the runtime has registered the plugin.\n    WearPhoneLinkSource.shared.activate()\n',
    )
    expect(text(files, 'WearRuntime.swift')).not.toContain('PhoneLink')
    expect(text(files, 'WearApp.swift')).not.toContain('WearPhoneLink')
    expect(text(files, 'WearGenerated.swift')).not.toContain('"PhoneLink":')
  })

  it('rejects an unreachable phone and an oversized payload on the watch', () => {
    const source = text(files, 'Sources/WearPhoneLink.swift')
    const unreachable = PHONE_LINK_FAILURES.error('unreachable')
    expect(unreachable.code).toBe('UNAVAILABLE')
    expect(source).toContain(
      `complete(.fail(.unavailable, ${JSON.stringify(unreachable.message)}))`,
    )
    expect(source).toContain('guard session.isReachable')
    expect(source).toContain('static let maxPayloadBytes = 65536')
    expect(source).toContain(
      'PhoneLink.\\(method) failed: the \\(noun) is \\(data.count) bytes as JSON; the limit is \\(maxPayloadBytes)',
    )
    expect(source).toContain('needs a \\(noun) that is a JSON object')
    expect(source).toContain('sendMessageData(')
    expect(source).toContain('updateApplicationContext(["json": text])')
    expect(source).toContain(
      'complete(.fail(Self.code(of: error), "PhoneLink.updateContext failed: \\(error.localizedDescription)"))',
    )
    expect(source).toContain('"reachable": session.isReachable')
    for (const event of ['"message"', '"context"', '"reachabilityChange"']) {
      expect(source).toContain(`emit(${event}`)
    }
    expect(source).toContain('receivedApplicationContext["json"]')
  })

  it('answers every message of the watch with an empty reply on the iPhone', () => {
    const phone = text(files, 'Companion/WearPhoneLink.swift')
    expect(phone).toMatch(
      /didReceiveMessageData messageData: Data,\n\s+replyHandler: @escaping \(Data\) -> Void\n\s+\) \{\n\s+replyHandler\(Data\(\)\)/,
    )
    expect(phone).toContain('func sessionDidBecomeInactive')
    expect(phone).toMatch(/func sessionDidDeactivate\(_ session: WCSession\) \{\n\s+activate\(\)/)
    expect(phone).toContain('static let maxPayloadBytes = 65536')
    for (const api of ['onMessage', 'onContext', 'onReachabilityChange', 'latestContext']) {
      expect(phone).toContain(api)
    }
  })

  it('keeps what arrived before a screen listened on the iPhone', () => {
    const phone = text(files, 'Companion/WearPhoneLink.swift')
    // A message can wake the app in the background before any callback is set.
    // It waits in the inbox until it is taken and is stored nowhere else.
    expect(phone).toContain('public private(set) var latestMessage: [String: Any]?\n')
    expect(phone).toContain('} else if self.inbox.add(id: id, json: text) {')
    expect(phone).not.toContain('UserDefaults')
    expect(phone).toMatch(
      /self\.latestMessage = object\n\s+if let handler = self\.onMessage \{\n\s+handler\(object\)/,
    )
    // The stored context exists only once the session is active, so it is
    // reported then, with the reachability.
    expect(phone).toMatch(
      /activationDidCompleteWith[\s\S]*?guard activationState == \.activated[\s\S]*?self\.onContext\?\(context\)[\s\S]*?self\.onReachabilityChange\?\(reachable\)/,
    )
    const app = text(files, 'Companion/CompanionApp.swift')
    expect(app).toContain('if let message = link.latestMessage')
  })

  it('keeps the messages no one took in the inbox, until they are acknowledged, on the iPhone', () => {
    const phone = text(files, 'Companion/WearPhoneLink.swift')
    expect(phone).toContain('private let inbox = WearPhoneLinkInbox()')
    expect(phone).toMatch(
      /\} else if self\.inbox\.add\(id: id, json: text\) \{\n\s+self\.onQueued\?\(\)/,
    )
    expect(phone).toContain('public var onQueued: (() -> Void)?')
    expect(phone).toContain(
      'public func takeQueued(_ completion: @escaping ([(id: String, message: [String: Any])]) -> Void)',
    )
    expect(phone).toContain('public func ackQueued(_ ids: [String])')
    // The inbox is the one of earlier versions, under the same key.
    const inbox = text(files, 'Companion/WearPhoneLinkInbox.swift')
    expect(inbox).toContain('static let key = "wearjs.phoneLink.inbox"')
    expect(inbox).toContain('static let capacity = 100')
    expect([...inbox.matchAll(/^import (\w+)/gm)].map(match => match[1])).toEqual(['Foundation'])
  })

  it('fails on the iPhone with a code and a message of the failure table', () => {
    const phone = text(files, 'Companion/WearPhoneLink.swift')
    expect(phone).toContain('public struct WearPhoneLinkError: LocalizedError')
    expect(phone).toContain(
      'finish(WearPhoneLinkError.fail(.unavailable, "PhoneLink.send failed: the watch is not reachable"))',
    )
    expect(phone).not.toContain('NSError(')
  })

  it('gives the sample app identifiers a UI test can read', () => {
    const app = text(files, 'Companion/CompanionApp.swift')
    for (const id of ['reachable', 'lastMessage', 'lastContext', 'send', 'transfer', 'context']) {
      expect(app).toContain(`.accessibilityIdentifier("phone.${id}")`)
    }
    expect(app).toContain('"kind": "ping"')
    expect(app).toContain('"phoneTime"')
  })

  it('queues messages on the watch into a durable id-keyed inbox', () => {
    const source = text(files, 'Sources/WearPhoneLink.swift')
    expect(source).toContain('case "transfer": self.transfer(args["message"], session, complete)')
    expect(source).toContain('case "takeQueued"')
    expect(source).toContain('case "ackQueued"')
    expect(source).toContain('method: "transfer"')
    expect(source).toContain('transferUserInfo(["id":')
    expect(source).toContain('"json": text')
    expect(source).toContain('didReceiveUserInfo')
    expect(source).toContain('wearjs/phone-link-inbox.json')
    expect(source).toContain('.applicationSupportDirectory')
    expect(source).toContain('createDirectory(')
    expect(source).toContain('options: .atomic')
    expect(source).toContain('static let capacity = 100')
    expect(source).toContain('guard entries[id] == nil else { return false }')
    expect(source).toContain('entries.keys.sorted().prefix(excess)')
    expect(source).toContain('self.emit("queued", [:])')
    // A queued message is never emitted as a message event.
    expect(source.match(/emit\("message"/g)).toHaveLength(1)
    expect(source).toMatch(/private func receive\(_ data: Data\) \{[\s\S]*?emit\("message"/)
    expect(source).toContain('PhoneLink.\\(method) failed: WatchConnectivity is not available')
    // The ids are made by the sender, in both codec copies.
    expect(source).toContain('static func newQueueId() -> String')
    // The milliseconds are padded as text: a %d format would cut them to 32 bits.
    expect(source).toContain('let millis = String(Int64(Date().timeIntervalSince1970 * 1000))')
    expect(source).toContain('String(repeating: "0", count: max(0, 13 - millis.count)) + millis')
    expect(source).not.toContain('%013d')
  })

  it('queues messages from the iPhone and keeps them until onMessage is set', () => {
    const phone = text(files, 'Companion/WearPhoneLink.swift')
    expect(phone).toContain('public func transfer(_ message: [String: Any]) throws')
    expect(phone).toContain('transferUserInfo(["id":')
    expect(phone).toContain('didReceiveUserInfo')
    expect(phone).toContain('static func newQueueId() -> String')
    expect(phone).toMatch(
      /public var onMessage: .*\{\n\s+didSet \{\n\s+if onMessage != nil \{ drainInbox\(\) \}/,
    )
    expect(phone).toMatch(
      /for entry in self\.inbox\.take\(\) \{[\s\S]*?self\.inbox\.ack\(\[entry\.id\]\)/,
    )
  })

  it('says in the release summary that the archive is the iPhone app', () => {
    const summary = getPlatformDefinition('watchos').releaseSummary!({
      projectDir: '/p',
      platformDir: '/p/platforms/watchos',
      config: withLink as never,
      plugins: workspacePlugins(),
    })
    expect(summary.join('\n')).toContain('iPhone app that carries the watch app')
  })
})

describe('phone link with an external phone app, watchOS', () => {
  const external = { ...withLink, phoneLink: { phoneApp: 'external' } }
  const files = generate(external)
  const yml = text(files, 'project.yml')

  it('keeps the keys that pair the watch app with the iPhone app', () => {
    expect(yml).not.toContain('WKWatchOnly')
    expect(yml).toContain('WKCompanionAppBundleIdentifier: com.example.a\n')
    expect(yml).toContain('WKRunsIndependentlyOfCompanionApp: true')
    expect(text(files, 'WearPlugins.swift')).toContain('WearPhoneLinkPlugin')
    expect(find(files, 'Sources/WearPhoneLink.swift')).toBeDefined()
  })

  it('writes no iPhone app: no Companion files and an empty container', () => {
    for (const file of PHONE_FILES.filter(f => f.startsWith('Companion/'))) {
      expect(find(files, file)).toBeUndefined()
    }
    const container = containerOf(yml)
    expect(container).toContain('type: application.watchapp2-container')
    expect(container).not.toContain('Companion')
  })

  it('generates the same as the default with phoneApp "generated"', () => {
    const generated = generate({ ...withLink, phoneLink: { phoneApp: 'generated' } })
    expect(generated.map(f => [f.path, f.content.toString()])).toEqual(
      generate(withLink).map(f => [f.path, f.content.toString()]),
    )
  })

  it("says in the release summary that the store archive is the developer's iPhone app", () => {
    const summary = getPlatformDefinition('watchos').releaseSummary!({
      projectDir: '/p',
      platformDir: '/p/platforms/watchos',
      config: external as never,
      plugins: workspacePlugins(),
    })
    expect(summary.join('\n')).toContain('phoneLink.phoneApp is "external"')
    expect(summary.join('\n')).not.toContain('iPhone app that carries the watch app')
  })
})

describe('real iPhone for the phone link', () => {
  const device = (over: Record<string, unknown>) => ({
    identifier: 'CORE-PHONE',
    connectionProperties: { pairingState: 'paired', tunnelState: 'connected' },
    deviceProperties: { name: 'iPhone', developerModeStatus: 'enabled' },
    hardwareProperties: {
      platform: 'iOS',
      reality: 'physical',
      udid: 'UDID-PHONE',
      deviceType: 'iPhone',
    },
    ...over,
  })
  const parse = (...devices: object[]) =>
    parseDevicectlDevices(JSON.stringify({ result: { devices } }))

  it('picks a connected, paired iPhone with Developer Mode on', () => {
    expect(pickPhysicalPhone(parse(device({})))?.id).toBe('CORE-PHONE')
  })

  it('skips an iPad, a disconnected iPhone and one with Developer Mode off', () => {
    const ipad = device({
      identifier: 'IPAD',
      hardwareProperties: { platform: 'iOS', reality: 'physical', deviceType: 'iPad' },
    })
    const away = device({
      connectionProperties: { pairingState: 'paired', tunnelState: 'disconnected' },
    })
    const locked = device({ deviceProperties: { name: 'iPhone', developerModeStatus: 'disabled' } })
    expect(pickPhysicalPhone(parse(ipad, away, locked))).toBeUndefined()
  })
})

describe('wear run watchos --device with the phone link', () => {
  const watch = {
    identifier: 'CORE-WATCH',
    connectionProperties: { pairingState: 'paired', tunnelState: 'connected' },
    deviceProperties: { name: 'Watch', developerModeStatus: 'enabled' },
    hardwareProperties: { platform: 'watchOS', reality: 'physical', udid: 'UDID-WATCH' },
  }
  const phone = {
    identifier: 'CORE-PHONE',
    connectionProperties: { pairingState: 'paired', tunnelState: 'connected' },
    deviceProperties: { name: 'iPhone', developerModeStatus: 'enabled' },
    hardwareProperties: {
      platform: 'iOS',
      reality: 'physical',
      udid: 'UDID-PHONE',
      deviceType: 'iPhone',
    },
  }
  const listing = (...devices: object[]) => JSON.stringify({ result: { devices } })

  const plan = async (capabilities: object, stdout: string, extra: object = {}) => {
    const definition = getPlatformDefinition('watchos')
    return definition.runCommands(
      {
        projectDir: '/p',
        platformDir: '/p/platforms/watchos',
        plugins: workspacePlugins(),
        config: {
          ...base,
          appName: 'My App',
          capabilities,
          watchos: { teamId: 'ABCDE12345' },
          ...extra,
        } as never,
      },
      { capture: async () => ({ code: 0, stdout }) },
      { device: true },
    )
  }

  it('builds the container for the iPhone and installs it after the watch app', async () => {
    const specs = await plan({ phoneLink: true }, listing(watch, phone))
    expect(specs.map(spec => spec.command)).toEqual([
      'xcodegen',
      'xcodebuild',
      'xcrun',
      'xcodebuild',
      'xcrun',
      'xcrun',
    ])
    expect(specs[1].args).toEqual(expect.arrayContaining(['MyApp', 'id=UDID-WATCH']))
    expect(specs[3].args).toEqual(
      expect.arrayContaining([
        'MyAppContainer',
        'generic/platform=iOS',
        '-allowProvisioningUpdates',
        '-allowProvisioningDeviceRegistration',
        'DEVELOPMENT_TEAM=ABCDE12345',
        'CODE_SIGN_STYLE=Automatic',
      ]),
    )
    expect(specs[4].args).toEqual([
      'devicectl',
      'device',
      'install',
      'app',
      '--device',
      'CORE-PHONE',
      'build-device/Build/Products/Debug-iphoneos/MyApp.app',
    ])
    expect(specs.some(spec => spec.note)).toBe(false)
    expect(specs[5].args).toContain('com.example.a.watchkitapp')
  })

  it('goes on with the watch and says so when no iPhone is connected', async () => {
    const specs = await plan({ phoneLink: true }, listing(watch))
    expect(specs.map(spec => spec.command)).toEqual(['xcodegen', 'xcodebuild', 'xcrun', 'xcrun'])
    const notes = specs.flatMap(spec => (spec.note ? [spec.note] : []))
    expect(notes).toHaveLength(1)
    expect(notes[0]).toContain('Connect the iPhone')
  })

  it('installs no iPhone app when the phone app is external', async () => {
    const specs = await plan({ phoneLink: true }, listing(watch, phone), {
      phoneLink: { phoneApp: 'external' },
    })
    expect(specs.map(spec => spec.command)).toEqual(['xcodegen', 'xcodebuild', 'xcrun', 'xcrun'])
    expect(specs.some(spec => spec.note)).toBe(false)
  })

  it('does not look for an iPhone with the capability off', async () => {
    const specs = await plan({}, listing(watch, phone))
    expect(specs.map(spec => spec.command)).toEqual(['xcodegen', 'xcodebuild', 'xcrun', 'xcrun'])
    expect(specs.some(spec => spec.note)).toBe(false)
  })

  it('hands the note to the caller of runPlatform', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-phone-run-'))
    try {
      initProject({ projectDir: dir, appName: 'Phone App', appId: 'com.example.phoneapp' })
      fs.writeFileSync(path.join(dir, 'app/app.js'), 'console.log("x")\n')
      installWorkspacePlugins(dir)
      const config = loadConfig(dir)
      writeConfig(dir, {
        ...config,
        capabilities: { phoneLink: true },
        watchos: { teamId: 'ABCDE12345' },
      })
      addPlatform(dir, 'watchos')
      const result = await runPlatform(
        dir,
        'watchos',
        {
          runner: async () => ({ code: 0 }),
          checker: () => true,
          hostPlatform: 'darwin' as const,
          capture: async () => ({ code: 0, stdout: listing(watch) }),
          freeDiskGb: () => 100,
        },
        { device: true },
      )
      expect(result.notes.join('\n')).toContain('Connect the iPhone')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('phone link through add and sync, watchOS', () => {
  it('adds the files with the flag and removes the managed ones without it', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-phone-link-'))
    const exists = (file: string): boolean =>
      fs.existsSync(path.join(dir, 'platforms/watchos', file))
    try {
      initProject({ projectDir: dir, appName: 'Phone App', appId: 'com.example.phoneapp' })
      fs.writeFileSync(path.join(dir, 'app/app.js'), 'console.log("x")\n')
      installWorkspacePlugins(dir)
      addPlatform(dir, 'watchos')
      expect(exists('Sources/WearPhoneLink.swift')).toBe(false)
      expect(exists('Companion')).toBe(false)

      const config = loadConfig(dir)
      writeConfig(dir, { ...config, capabilities: { phoneLink: true } })
      syncProject(dir)
      for (const file of PHONE_FILES) {
        expect(exists(file)).toBe(true)
      }
      const generated = JSON.parse(
        fs.readFileSync(path.join(dir, 'platforms/watchos/.wear/generated.json'), 'utf8'),
      ).files as string[]
      expect(generated).toContain('Companion/WearPhoneLink.swift')
      expect(generated).not.toContain('Companion/CompanionApp.swift')

      writeConfig(dir, { ...config, capabilities: { phoneLink: false } })
      syncProject(dir)
      for (const file of PHONE_FILES.filter(f => !f.endsWith('CompanionApp.swift'))) {
        expect(exists(file)).toBe(false)
      }
      // The sample app belongs to the app and is never deleted.
      expect(exists('Companion/CompanionApp.swift')).toBe(true)
      expect(fs.readFileSync(path.join(dir, 'platforms/watchos/project.yml'), 'utf8')).toContain(
        'WKWatchOnly: true',
      )
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('the watchOS app delegate by capability', () => {
  const project = (capabilities: object) =>
    generate({
      ...base,
      capabilities,
      watchos: {
        healthShareUsageDescription: 'Reads data',
        healthUpdateUsageDescription: 'Saves data',
      },
    })
  const app = (capabilities: object) => text(project(capabilities), 'WearApp.swift')
  const combos: Array<[string, { health?: boolean; phoneLink?: boolean }]> = [
    ['off', {}],
    ['health only', { health: true }],
    ['phone link only', { phoneLink: true }],
    ['both', { health: true, phoneLink: true }],
  ]

  it('has a delegate without plugin hooks with both flags off', () => {
    const swift = app({})
    expect(swift).toContain('@WKApplicationDelegateAdaptor(WearAppDelegate.self)')
    expect(swift).not.toContain('WearAppEvents.onWorkoutRecovery {')
    expect(swift).not.toContain('WearAppEvents.onBackgroundTask(')
    expect(swift).not.toContain('WatchConnectivity')
  })

  it.each(combos)('generates the delegate and the hooks with %s', (_name, caps) => {
    const swift = app(caps)
    expect(swift).toContain('@WKApplicationDelegateAdaptor(WearAppDelegate.self)')
    expect(swift).toContain('final class WearAppDelegate: NSObject, WKApplicationDelegate')
    expect(swift).toContain('import WatchKit')
    expect(swift).toContain('func handleActiveWorkoutRecovery()')
    expect(swift).toContain('func handle(_ backgroundTasks: Set<WKRefreshBackgroundTask>)')
    expect(swift).not.toContain('WearAppEvents.onWorkoutRecovery {')
    expect(text(project(caps), 'WearPlugins.swift').includes('  WearHealthPlugin.launch()\n')).toBe(
      !!caps.health,
    )
    expect(swift).not.toContain('WearAppEvents.onBackgroundTask(')
    expect(swift).not.toContain('WatchConnectivity')
    expect(
      text(project(caps), 'WearPlugins.swift').includes('  WearPhoneLinkPlugin.launch()\n'),
    ).toBe(!!caps.phoneLink)
  })

  it('completes a task no hook takes: a snapshot task without going back to the first screen', () => {
    const swift = app({})
    expect(swift).toContain('for task in backgroundTasks where !WearAppEvents.take(task) {')
    expect(swift).toContain('if let snapshot = task as? WKSnapshotRefreshBackgroundTask {')
    expect(swift).toContain(
      'restoredDefaultState: false, estimatedSnapshotExpiration: .distantFuture, userInfo: nil)',
    )
    expect(swift).toMatch(/\} else \{\n\s+task\.setTaskCompletedWithSnapshot\(false\)/)
  })

  it('completes every background task, keeping the connectivity task until delivered', () => {
    const swift = text(project({ phoneLink: true }), 'Sources/WearPhoneLinkPlugin.swift')
    expect(swift).toContain('    WearAppEvents.onBackgroundTask(WearPhoneLinkWake.take)\n')
    expect(swift).toContain('import WatchConnectivity\nimport WatchKit\n')
    expect(swift).toContain('task is WKWatchConnectivityRefreshBackgroundTask')
    expect(swift).toContain('WearPhoneLinkSource.shared.activate()')
    expect(swift).toContain('WCSession.default.hasContentPending')
    expect(swift).toContain('addingTimeInterval(20)')
    expect(swift).toContain('.now() + 0.25')
    expect(swift).toContain('WearPhoneLinkSource.shared.afterWrites')
    expect(
      swift.match(/task\.setTaskCompletedWithSnapshot\(false\)/g)!.length,
    ).toBeGreaterThanOrEqual(2)
    // A task no hook takes is completed by the app delegate.
    expect(app({ phoneLink: true })).toMatch(
      /\} else \{\n\s+task\.setTaskCompletedWithSnapshot\(false\)/,
    )
  })
})
