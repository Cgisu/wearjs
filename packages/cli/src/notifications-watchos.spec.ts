import { PENDING_LIMIT_MESSAGE } from '../../plugins/notifications/src/index'
import { getPlatformDefinition } from './platforms'

const base = { appId: 'com.example.a', appName: 'A', appDir: 'app' }
const SHARE = 'A reads your heart rate and energy during a workout.'
const UPDATE = 'A saves your finished workouts to Health.'
const health = {
  healthShareUsageDescription: SHARE,
  healthUpdateUsageDescription: UPDATE,
}

type Files = ReturnType<ReturnType<typeof getPlatformDefinition>['generate']>

const generate = (config: object): Files =>
  getPlatformDefinition('watchos').generate({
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

const TIME_SENSITIVE = 'com.apple.developer.usernotifications.time-sensitive: true'

describe('notifications capability off, watchOS', () => {
  it.each([[undefined], [{ notifications: false }]])('generates nothing (%p)', caps => {
    const files = generate(caps === undefined ? base : { ...base, capabilities: caps })
    expect(find(files, 'WearNotifications.swift')).toBeUndefined()
    const runtime = text(files, 'WearRuntime.swift')
    expect(runtime).not.toContain('registerNotificationsPlugin')
    expect(runtime).toContain('"Notifications": "notifications"')
    const app = text(files, 'WearApp.swift')
    expect(app).not.toContain('WearNotifications')
    expect(app).not.toContain('WKApplicationDelegateAdaptor')
    expect(text(files, 'project.yml')).not.toContain('usernotifications')
    expect(find(files, '.gitignore')!.content.toString()).not.toContain('entitlements')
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

  it('registers the plugin and emits the actions event', () => {
    const runtime = text(files, 'WearRuntime.swift')
    expect(runtime).toContain('registerNotificationsPlugin()')
    expect(runtime).toContain('registerPlugin("Notifications")')
    expect(runtime).toContain('emitPluginEvent("Notifications", "actions", dataJson: "{}")')
    expect(runtime).not.toContain('"Notifications": "notifications"')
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

  it('names categories by a stable hash and prefixes every action id with it', () => {
    expect(source).toContain('"wearjs." + String(hash, radix: 16)')
    expect(source).toContain('hash = (hash ^ UInt32(byte)) &* 16777619')
    expect(source).toContain('identifier: id + "|" + $0.id')
    expect(source).toContain('options: [.foreground]')
    expect(source).toContain('wear.notifications.categories')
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
    expect(source).toContain(
      `static let pendingLimitMessage = ${JSON.stringify(PENDING_LIMIT_MESSAGE)}`,
    )
    expect(source).toContain('static let pendingLimit = 64')
  })

  it('sets the notification center delegate in the app delegate', () => {
    const app = text(files, 'WearApp.swift')
    expect(app).toContain('import UserNotifications')
    expect(app).toContain('@WKApplicationDelegateAdaptor(WearAppDelegate.self)')
    expect(app).toContain('func applicationDidFinishLaunching()')
    expect(app).toContain('WearNotifications.shared.activate()')
    expect(source).toContain('center.delegate = self')
    expect(app).not.toContain('handleActiveWorkoutRecovery')
    expect(app).not.toContain('handle(_ backgroundTasks')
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

  it.each(cases)('keeps each behaviour of the app delegate: $name', c => {
    const files = generate({ ...base, capabilities: c.caps, watchos: health })
    const app = text(files, 'WearApp.swift')
    expect(app).toContain('final class WearAppDelegate')
    expect(app.includes('handleActiveWorkoutRecovery')).toBe(c.hasHealth)
    expect(app.includes('handle(_ backgroundTasks: Set<WKRefreshBackgroundTask>)')).toBe(c.hasLink)
    expect(app.includes('WearNotifications.shared.activate()')).toBe(c.hasNote)
    expect(app.includes('import WatchKit')).toBe(true)
    expect(app.includes('import WatchConnectivity')).toBe(c.hasLink)
    expect(app.includes('import UserNotifications')).toBe(c.hasNote)
    expect(app.match(/@WKApplicationDelegateAdaptor/g)).toHaveLength(1)
  })

  it('lists what the delegate is for', () => {
    const app = text(
      generate({
        ...base,
        capabilities: { health: true, phoneLink: true, notifications: true },
        watchos: health,
      }),
      'WearApp.swift',
    )
    expect(app).toContain(
      'the recovery of an interrupted workout, the background task a queued phone message wakes the app with and the launch that gives the notification center its delegate.',
    )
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
    expect(find(files, '.gitignore')!.content.toString().includes('Watch.entitlements')).toBe(
      c.file,
    )
    const container = yml.slice(yml.indexOf('AContainer:\n'))
    expect(container).not.toContain('usernotifications')
    expect(container).not.toContain('healthkit')
  })
})
