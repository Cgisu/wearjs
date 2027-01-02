import { NOTIFICATIONS_FAILURES } from '../../plugins/notifications/src/failures'
import { getPlatformDefinition } from './platforms'
import { workspacePlugins } from '../test/workspace-plugins'

const base = { appId: 'com.example.a', appName: 'A', appDir: 'app' }
const SHARE = 'A reads your heart rate and energy during a workout.'
const UPDATE = 'A saves your finished workouts to Health.'
const health = {
  healthShareUsageDescription: SHARE,
  healthUpdateUsageDescription: UPDATE,
}

type Files = ReturnType<ReturnType<typeof getPlatformDefinition>['generate']>

const DISABLED =
  'Notifications.registerForPush is disabled: set "capabilities": { "push": true } in wear.config.json and run wear sync'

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

/** The entry of WearGenerated.disabledPlugins that names the setting enabling a plugin. */
const disabledEntry = (plugin: string, key: string): string =>
  `${JSON.stringify(plugin)}: ${JSON.stringify(`"capabilities": { "${key}": true }`)},`
/** The runtime answers a call of a disabled plugin from the generated table. */
const READS_DISABLED = 'if let setting = WearGenerated.disabledPlugins[plugin] {'

const TIME_SENSITIVE = 'com.apple.developer.usernotifications.time-sensitive: true'

describe('notifications capability off, watchOS', () => {
  it.each([[undefined], [{ notifications: false }]])('generates nothing (%p)', caps => {
    const files = generate(caps === undefined ? base : { ...base, capabilities: caps })
    expect(find(files, 'WearNotifications.swift')).toBeUndefined()
    const runtime = text(files, 'WearRuntime.swift')
    expect(runtime).not.toContain('registerNotificationsPlugin')
    expect(text(files, 'WearGenerated.swift')).toContain(
      disabledEntry('Notifications', 'notifications'),
    )
    expect(runtime).toContain(READS_DISABLED)
    const app = text(files, 'WearApp.swift')
    expect(app).not.toContain('WearNotifications')
    expect(app).not.toContain('WearAppEvents.onDidFinishLaunching {')
    expect(text(files, 'project.yml')).not.toContain('usernotifications')
    for (const file of files.filter(f => f.path.endsWith('.swift'))) {
      expect(file.content.toString()).not.toContain('UserNotifications')
    }
  })
})

describe('notifications capability on, watchOS', () => {
  const files = generate({ ...base, capabilities: { notifications: true } })
  const source = text(files, 'Sources/WearNotifications.swift')

  it('generates the source, owned by the app rather than the runtime', () => {
    expect(source).toContain(
      'final class WearNotifications: NSObject, UNUserNotificationCenterDelegate',
    )
    expect(source).toContain('static let shared = WearNotifications()')
    expect(find(files, 'Sources/WearNotifications.swift')).toBeDefined()
  })

  it('registers the plugin from its own file and emits the actions event', () => {
    const plugin = text(files, 'Sources/WearNotificationsPlugin.swift')
    expect(text(files, 'WearPlugins.swift')).toContain(
      '  WearNotificationsPlugin.register(runtime)\n',
    )
    expect(plugin).toContain('runtime.registerPlugin("Notifications")')
    expect(plugin).toContain('runtime?.emitPluginEvent("Notifications", "actions", dataJson: "{}")')
    expect(text(files, 'WearRuntime.swift')).not.toContain('Notifications')
    expect(text(files, 'WearGenerated.swift')).not.toContain('"Notifications":')
    expect(source).toContain('case "takeActions"')
    expect(source).toContain('static let heldLimit = 20')
  })

  it('shows a foreground notification, quietly for low priority', () => {
    expect(source).toContain('willPresent notification: UNNotification')
    expect(source).toContain('priority == "low" ? [.list] : [.banner, .list, .sound]')
  })

  it('maps the tap, strips the category prefix and ignores a dismiss', () => {
    expect(source).toContain('case UNNotificationDefaultActionIdentifier: actionId = "tap"')
    expect(source).toContain('case UNNotificationDismissActionIdentifier: return')
    expect(source).toContain('defer { completionHandler() }')
    expect(source).toContain('identifier.firstIndex(of: "|")')
  })

  it('submits an open request for each choice, the button’s place before the notification’s', () => {
    expect(source).toContain(
      'let place = (chosen?["open"] as? [String: Any]) ?? (payload?["open"] as? [String: Any])',
    )
    expect(source).toContain(
      'WearOpen.shared.submit(\n      source: "notification", route: place?["route"] as? String,',
    )
    expect(source).toContain('detail: ["id": id, "actionId": actionId, "data": data])')
    // Submitted before the action is held, and the action event still fires.
    expect(source.indexOf('WearOpen.shared.submit(')).toBeLessThan(
      source.indexOf('self.held.append(["id": id, "actionId": actionId, "data": data])'),
    )
  })

  it('names categories by a stable hash and prefixes every action id with it', () => {
    expect(source).toContain('"wearjs." + String(hash, radix: 16)')
    expect(source).toContain('hash = (hash ^ UInt32(byte)) &* 16777619')
    expect(source).toContain('identifier: id + "|" + $0.id')
    expect(source).toContain('options: [.foreground]')
    expect(source).toContain('static let categoriesKey = "wearjs.notifications.categories"')
    // The key of an earlier unreleased shell is not migrated any more.
    expect(source).not.toContain('wear.notifications.categories')
  })

  it('maps priority to the interruption level and the permission states', () => {
    expect(source).toContain('content.interruptionLevel = .passive')
    expect(source).toContain('content.interruptionLevel = .timeSensitive')
    expect(source).toContain('content.interruptionLevel = .active')
    expect(source).toContain('requestAuthorization(options: [.alert, .sound])')
    expect(source).toContain('case .notDetermined: display = "prompt"')
    expect(source).toContain('case .denied: display = "denied"')
  })

  it('uses the pending-limit message of the JS plugin', () => {
    const pendingLimit = NOTIFICATIONS_FAILURES.error('pendingLimit')
    expect(pendingLimit.code).toBe('INVALID_ARGUMENT')
    expect(source).toContain('if kept + later > Self.pendingLimit {')
    expect(source).toContain(
      `complete(.fail(.invalidArgument, ${JSON.stringify(pendingLimit.message)}))`,
    )
    expect(source).toContain('static let pendingLimit = 64')
  })

  it('makes a calendar request for each weekday of a repeat and treats them as one notification', () => {
    expect(find(files, 'Sources/WearNotificationRepeat.swift')).toBeDefined()
    expect(source).toContain(
      'trigger: UNCalendarNotificationTrigger(dateMatching: $0.date, repeats: true))',
    )
    // Replaced and cancelled under every identifier, pending and shown.
    expect(source.match(/WearNotificationRepeat\.identifiers\(of:/g)).toHaveLength(2)
    expect(source).toContain('center.removePendingNotificationRequests(withIdentifiers: earlier)')
    expect(source).toContain('center.removeDeliveredNotifications(withIdentifiers: earlier)')
    // The other requests of a notification that is replaced are not counted as kept.
    expect(source).toContain('!ids.contains(WearNotificationRepeat.id(in: $0.identifier))')
    expect(source).toContain('.nextTriggerDate()')
  })

  it('sets the notification center delegate when the app has finished launching', () => {
    const app = text(files, 'WearApp.swift')
    expect(app).toContain('@WKApplicationDelegateAdaptor(WearAppDelegate.self)')
    expect(app).toContain('func applicationDidFinishLaunching()')
    expect(app).not.toContain('WearNotifications')
    expect(text(files, 'WearPlugins.swift')).toContain('  WearNotificationsPlugin.launch()\n')
    expect(text(files, 'Sources/WearNotificationsPlugin.swift')).toContain(
      '    WearAppEvents.onDidFinishLaunching {\n      WearNotifications.shared.activate()\n',
    )
    expect(source).toContain('center.delegate = self')
    expect(app).not.toContain('WearAppEvents.onWorkoutRecovery {')
    expect(app).not.toContain('WearAppEvents.onBackgroundTask(')
  })
})

describe('app delegate and entitlements by capability', () => {
  const cases = [
    {
      name: 'health only',
      caps: { health: true },
      hasHealth: true,
      hasLink: false,
      hasNote: false,
    },
    {
      name: 'phone link only',
      caps: { phoneLink: true },
      hasHealth: false,
      hasLink: true,
      hasNote: false,
    },
    {
      name: 'notifications only',
      caps: { notifications: true },
      hasHealth: false,
      hasLink: false,
      hasNote: true,
    },
    {
      name: 'all three',
      caps: { health: true, phoneLink: true, notifications: true },
      hasHealth: true,
      hasLink: true,
      hasNote: true,
    },
  ]

  it.each(cases)('keeps each behaviour of the app delegate as a hook: $name', c => {
    const files = generate({ ...base, capabilities: c.caps, watchos: health })
    const app = text(files, 'WearApp.swift')
    const registry = text(files, 'WearPlugins.swift')
    expect(app).toContain('final class WearAppDelegate')
    expect(app).not.toContain('WearAppEvents.onWorkoutRecovery {')
    expect(registry.includes('  WearHealthPlugin.launch()\n')).toBe(c.hasHealth)
    expect(app).not.toContain('WearAppEvents.onBackgroundTask(')
    expect(registry.includes('  WearPhoneLinkPlugin.launch()\n')).toBe(c.hasLink)
    expect(app).not.toContain('WearNotifications')
    expect(registry.includes('  WearNotificationsPlugin.launch()\n')).toBe(c.hasNote)
    expect(app.includes('import WatchKit')).toBe(true)
    expect(app).not.toContain('import WatchConnectivity')
    expect(app.match(/@WKApplicationDelegateAdaptor/g)).toHaveLength(1)
  })

  it('has an app delegate in every app, which passes each call on to WearAppEvents', () => {
    const app = text(generate(base), 'WearApp.swift')
    expect(app).toContain('    launchWearPlugins()\n  }\n')
    expect(app).toContain(
      '@WKApplicationDelegateAdaptor(WearAppDelegate.self) private var appDelegate',
    )
    expect(app).toContain('final class WearAppDelegate: NSObject, WKApplicationDelegate {')
    for (const forwarded of [
      'WearAppEvents.finishedLaunching()',
      'WearAppEvents.recoverWorkout()',
      'for task in backgroundTasks where !WearAppEvents.take(task) {',
      'WearAppEvents.registered(deviceToken)',
      'WearAppEvents.registrationFailed(error)',
      '.onOpenURL { url in WearAppEvents.open(url) }',
    ]) {
      expect(app).toContain(forwarded)
    }
    expect(app).not.toMatch(/WearNotifications|WearHealthSource|WearPhoneLink/)
  })

  const entitlements = [
    { name: 'neither', caps: {}, file: false, healthkit: false, time: false },
    { name: 'health only', caps: { health: true }, file: true, healthkit: true, time: false },
    {
      name: 'notifications only',
      caps: { notifications: true },
      file: true,
      healthkit: false,
      time: true,
    },
    {
      name: 'both',
      caps: { health: true, notifications: true },
      file: true,
      healthkit: true,
      time: true,
    },
  ]

  it.each(entitlements)('writes the entitlements entry: $name', c => {
    const files = generate({ ...base, capabilities: c.caps, watchos: health })
    const yml = text(files, 'project.yml')
    expect(yml.includes('path: Watch.entitlements')).toBe(c.file)
    expect(yml.includes('com.apple.developer.healthkit: true')).toBe(c.healthkit)
    expect(yml.includes('com.apple.developer.healthkit.access: []')).toBe(c.healthkit)
    expect(yml.includes(TIME_SENSITIVE)).toBe(c.time)
    expect(yml.match(/entitlements:/g)?.length ?? 0).toBe(c.file ? 1 : 0)
    // Ignored whether or not the shell writes it: app.yml may add entitlements too.
    expect(find(files, '.gitignore')!.content.toString()).toContain('Watch.entitlements')
    const container = yml.slice(yml.indexOf('AContainer:\n'))
    expect(container).not.toContain('usernotifications')
    expect(container).not.toContain('healthkit')
  })
})

describe('push capability, watchOS', () => {
  const pushed = generate({ ...base, capabilities: { push: true } })
  const source = text(pushed, 'Sources/WearNotifications.swift')
  const app = text(pushed, 'WearApp.swift')
  const plugin = text(pushed, 'Sources/WearNotificationsPlugin.swift')
  const plain = text(
    generate({ ...base, capabilities: { notifications: true } }),
    'Sources/WearNotifications.swift',
  )

  it('turns notifications on and registers at every launch after the delegate is set', () => {
    expect(text(pushed, 'WearPlugins.swift')).toContain(
      '  WearNotificationsPlugin.register(runtime)\n',
    )
    expect(text(pushed, 'WearPlugins.swift')).toContain('  WearNotificationsPlugin.launch()\n')
    expect(plugin).toContain('import WatchKit')
    expect(plugin.indexOf('WearNotifications.shared.activate()')).toBeGreaterThan(0)
    expect(
      plugin.indexOf('WKApplication.shared().registerForRemoteNotifications()'),
    ).toBeGreaterThan(plugin.indexOf('WearNotifications.shared.activate()'))
    expect(app).toContain(
      'func didRegisterForRemoteNotifications(withDeviceToken deviceToken: Data)',
    )
    expect(plugin).toContain(
      'WearAppEvents.onRemoteNotificationToken { WearNotifications.shared.pushRegistered(token: $0) }',
    )
    expect(app).toContain('func didFailToRegisterForRemoteNotificationsWithError(_ error: Error)')
    expect(plugin).toContain(
      'WearAppEvents.onRemoteNotificationFailure { WearNotifications.shared.pushFailed($0) }',
    )
    expect(app).not.toContain('WearNotifications')
  })

  it('hex encodes the token, keeps it and writes the token file', () => {
    expect(source).toContain('import WatchKit')
    expect(source).toContain('String(format: "%02x", $0)')
    expect(source).toContain('private var pushToken: String?')
    expect(source).toContain('"push-token.json"')
    expect(source).toContain('.applicationSupportDirectory')
    expect(source).toContain('options: .atomic')
    expect(source).toContain('"topic": Bundle.main.bundleIdentifier')
    expect(source).toContain('"updated": Int64(Date().timeIntervalSince1970 * 1000)')
    expect(source).toContain('#if DEBUG')
  })

  it('answers registerForPush at once, or waits up to 300 seconds, completing each call once', () => {
    expect(source).toContain(
      'case "registerForPush": registerForPush(args["categories"] as? [[String: Any]], complete)',
    )
    expect(source).toContain('static let pushTimeoutSeconds = 300')
    expect(source).toContain(
      'Notifications.registerForPush failed: no answer from the push service within',
    )
    expect(source).toContain(
      'self.finishPush(.fail(Self.code(of: error), "Notifications.registerForPush failed: \\(error.localizedDescription)"))',
    )
    expect(source).toContain('pushWaiters = []')
    expect(source).toContain(
      'DispatchQueue.main.async { WKApplication.shared().registerForRemoteNotifications() }',
    )
  })

  it('registers the push categories before the token, at each launch, and reads a pushed choice from them', () => {
    // Set before the token is asked for, so a push can show the buttons without one.
    expect(source).toContain(
      'queue.async { self.setPushCategories(categories) { self.requestToken(complete) } }',
    )
    // The earlier push categories are replaced; the categories of scheduled notifications stay.
    expect(source).toContain(
      'Self.merged(existing.filter { !earlier.contains($0.identifier) }, added))',
    )
    expect(source).toContain('static let pushCategoriesKey = "wearjs.notifications.pushCategories"')
    expect(source).toContain('stored += self.storedPushCategories().compactMap')
    expect(source).toContain(
      'buttons = storedPushCategories().first { $0["name"] as? String == name }?["actions"]',
    )
    expect(source).not.toContain(DISABLED)
  })

  it('reports the id of the payload, else the request identifier', () => {
    expect(source).toContain('payload?["id"] as? String ?? request.identifier')
    expect(plain).toContain('payload?["id"] as? String ?? request.identifier')
  })

  it('generates no push code and rejects with the exact message when push is off', () => {
    expect(NOTIFICATIONS_FAILURES.error('pushDisabled').message).toBe(DISABLED)
    expect(plain).toContain(`complete(.fail(.disabled, ${JSON.stringify(DISABLED)}))`)
    for (const word of ['pushToken', 'WKApplication', 'import WatchKit', 'push-token.json']) {
      expect(plain).not.toContain(word)
    }
    const plainPlugin = text(
      generate({ ...base, capabilities: { notifications: true } }),
      'Sources/WearNotificationsPlugin.swift',
    )
    for (const word of ['registerForRemoteNotifications', 'pushRegistered', 'import WatchKit']) {
      expect(plainPlugin).not.toContain(word)
    }
  })

  it.each([
    ['notifications only', { notifications: true }, false],
    ['push', { push: true }, true],
    ['push and notifications', { push: true, notifications: true }, true],
  ])('writes aps-environment only with push: %s', (_name, caps, aps) => {
    const yml = text(generate({ ...base, capabilities: caps }), 'project.yml')
    expect(yml.includes('aps-environment: development')).toBe(aps)
    expect(yml).toContain(TIME_SENSITIVE)
    const container = yml.slice(yml.indexOf('AContainer:\n'))
    expect(container).not.toContain('aps-environment')
  })
})
