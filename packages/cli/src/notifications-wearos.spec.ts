import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { getPlatformDefinition } from './platforms'
import { resolveConfigPath } from './platforms/wearos'
import { NOTIFICATIONS_FAILURES } from '../../plugins/notifications/src/failures'
import { workspacePlugins } from '../test/workspace-plugins'

const base = { appId: 'com.example.a', appName: 'A', appDir: 'app' }
const withNotifications = { ...base, capabilities: { notifications: true } }

type Files = ReturnType<ReturnType<typeof getPlatformDefinition>['generate']>

const generate = (config: object): Files =>
  getPlatformDefinition('wearos').generate({
    plugins: workspacePlugins(),
    projectDir: '/p',
    platformDir: '/p/platforms/wearos',
    config: config as never,
  })

const find = (files: Files, suffix: string) => files.find(f => f.path.endsWith(suffix))
const text = (files: Files, suffix: string): string => {
  const file = find(files, suffix)
  if (!file) throw new Error(`missing ${suffix}`)
  return file.content.toString()
}

const SRC = 'app/src/main/java/wearjs/shell/'

/** The entry of WearGenerated.DISABLED_PLUGINS that names the setting enabling a plugin. */
const disabledEntry = (plugin: string, key: string): string =>
  `${JSON.stringify(plugin)} to ${JSON.stringify(`"capabilities": { "${key}": true }`)},`
/** The runtime answers a call of a disabled plugin from the generated table. */
const READS_DISABLED = 'val setting = WearGenerated.DISABLED_PLUGINS[plugin]'
const MANIFEST = 'app/src/main/AndroidManifest.xml'

describe('notifications capability off, Wear OS', () => {
  it.each([[undefined], [{ notifications: false }]])('generates nothing for it (%p)', caps => {
    const files = generate(caps === undefined ? base : { ...base, capabilities: caps })
    expect(files.filter(f => /Notification|wearjs_notification/.test(f.path))).toEqual([])
    const manifest = text(files, MANIFEST)
    expect(manifest).not.toContain('POST_NOTIFICATIONS')
    expect(manifest).not.toContain('RECEIVE_BOOT_COMPLETED')
    expect(manifest).not.toContain('WearNotificationReceiver')
    expect(manifest).not.toContain('BOOT_COMPLETED')
    const runtime = text(files, 'WearRuntime.kt')
    expect(runtime).not.toContain('registerNotificationsPlugin')
    expect(runtime).not.toContain('WearNotificationsSource')
    expect(text(files, 'WearGenerated.kt')).toContain(
      disabledEntry('Notifications', 'notifications'),
    )
    expect(runtime).toContain(READS_DISABLED)
    const activity = text(files, 'MainActivity.kt')
    expect(activity).not.toContain('WearNotificationActions')
    expect(runtime).not.toContain('WearNotificationActions')
  })
})

describe('notifications capability on, Wear OS', () => {
  const files = generate(withNotifications)

  it('generates the sources, the JVM test and the icon as managed files', () => {
    for (const name of ['WearNotificationsStore.kt', 'WearNotifications.kt']) {
      const file = find(files, `${SRC}${name}`)!
      expect(file).toBeDefined()
      expect(file.scaffold).toBeFalsy()
    }
    expect(
      find(files, 'app/src/test/java/wearjs/shell/WearNotificationsStoreTest.kt'),
    ).toBeDefined()
    const icon = text(files, 'app/src/main/res/drawable/wearjs_notification.xml')
    expect(icon).toContain('android:width="24dp"')
    expect(icon).toContain('android:fillColor="#FFFFFFFF"')
    expect(icon).not.toContain('tint')
  })

  it('declares the permissions and the two receivers, neither exported, and no exact alarm', () => {
    const manifest = text(files, MANIFEST)
    expect(manifest).toContain('android.permission.POST_NOTIFICATIONS')
    expect(manifest).toContain('android.permission.RECEIVE_BOOT_COMPLETED')
    expect(manifest).not.toContain('SCHEDULE_EXACT_ALARM')
    expect(manifest).not.toContain('USE_EXACT_ALARM')
    expect(manifest).toMatch(
      /<receiver\s+android:name="wearjs\.shell\.WearNotificationReceiver"\s+android:exported="false" \/>/,
    )
    expect(manifest).toMatch(
      /<receiver\s+android:name="wearjs\.shell\.WearNotificationBootReceiver"\s+android:exported="false">\s+<intent-filter>\s+<action android:name="android.intent.action.BOOT_COMPLETED" \/>\s+<action android:name="android.intent.action.TIMEZONE_CHANGED" \/>\s+<\/intent-filter>/,
    )
  })

  it('registers the handler from its own file and announces choices with the internal actions event', () => {
    const plugin = text(files, `${SRC}WearNotificationsPlugin.kt`)
    expect(text(files, 'WearPlugins.kt')).toContain(
      'wearjs.shell.WearNotificationsPlugin.register(runtime)',
    )
    expect(plugin).toContain('runtime.registerPlugin("Notifications")')
    expect(plugin).toContain('runtime.emitPluginEvent("Notifications", "actions", "{}")')
    // The intents of the activity reach the buffer; the hook is cleared when the activity ends.
    expect(plugin).toContain(
      'runtime.onIntent { activity, intent, fresh -> if (fresh) WearNotificationActions.record(activity, intent) }',
    )
    expect(plugin).toContain(
      'runtime.onShutdown { if (WearNotificationActions.onArrive === arrive) WearNotificationActions.onArrive = null }',
    )
    expect(plugin).toContain('runtime::requestPermissions')
    const runtime = text(files, 'WearRuntime.kt')
    expect(runtime).not.toContain('Notification')
    expect(runtime).not.toContain('"Notifications" to "notifications"')
  })

  it('gives every notification, tap and action its own PendingIntent through the activity', () => {
    const source = text(files, `${SRC}WearNotifications.kt`)
    expect(source).toContain(
      'Uri.Builder().scheme(WearNotificationKeys.SCHEME).authority(id).build()',
    )
    expect(source).toContain('idUri(notification.id).buildUpon().appendPath(actionId).build()')
    expect(text(files, `${SRC}WearNotificationsStore.kt`)).toContain(
      'const val SCHEME = "wearjs-notification"',
    )
    expect(source).toContain('PendingIntent.getActivity(')
    expect(source).toContain('Intent(context, MainActivity::class.java)')
    expect(source).toContain(
      'Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP',
    )
    expect(source).toContain('PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT')
    expect(source).toContain('choice(context, notification, WearNotificationKeys.TAP)')
    expect(source).toContain(
      'builder.addAction(0, action.title, choice(context, notification, action.id))',
    )
    // The only broadcast PendingIntent is the alarm's.
    expect(source.match(/PendingIntent\.getBroadcast/g)).toHaveLength(1)
    expect(source).toContain('Intent(context, WearNotificationReceiver::class.java)')
    expect(source).toContain(
      'NotificationManagerCompat.from(context).notify(notification.id, 0, builder.build())',
    )
  })

  it('carries the open request of each choice and the install’s secret to the shell', () => {
    const source = text(files, `${SRC}WearNotifications.kt`)
    expect(source).toContain(
      '.putExtra(WearOpen.EXTRA_REQUEST, openRequest(notification, actionId))',
    )
    expect(source).toContain('.putExtra(WearOpen.EXTRA_SECRET, secret(context))')
    expect(source).toContain('fun secret(context: Context): String = WearOpen.secret(context)')
    expect(source).toContain('return WearOpen.request(\n      "notification",')
    const store = text(files, `${SRC}WearNotificationsStore.kt`)
    // The chosen button's place, else the notification's.
    expect(store).toContain(
      'fun openFor(actionId: String): JSONObject? = actions.firstOrNull { it.id == actionId }?.open ?: open',
    )
    expect(store).not.toContain('WearNotificationSecret')
    const test = text(files, 'WearNotificationsStoreTest.kt')
    expect(test).toContain('fun keepsTheScreenToOpenOfTheNotificationAndOfEachButton()')
    expect(test).toContain('fun aChoiceCarriesItsOpenRequest()')
  })

  it('reads no extra of an intent that carries a link', () => {
    const source = text(generate(withNotifications), `${SRC}WearNotifications.kt`)
    const record = source.slice(source.indexOf('  fun record(context: Context, intent: Intent?) {'))
    const link = 'if (intent == null || intent.action == Intent.ACTION_VIEW) return'
    expect(record).toContain(link)
    expect(record.indexOf(link)).toBeLessThan(record.indexOf('takeStringExtras('))
  })

  it('arms an inexact alarm and posts what is already due', () => {
    const source = text(files, `${SRC}WearNotifications.kt`)
    expect(source).toContain('alarms.setAndAllowWhileIdle(')
    expect(source).toContain('AlarmManager.RTC_WAKEUP')
    expect(source).not.toContain('setExact')
    expect(source).toContain(
      'if (later == null) WearNotificationSystem.post(context, notification)',
    )
    expect(source).toContain('class WearNotificationReceiver : BroadcastReceiver()')
    expect(source).toContain('class WearNotificationBootReceiver : BroadcastReceiver()')
    expect(source).toContain(
      'if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_TIMEZONE_CHANGED) return',
    )
  })

  it('arms the next time of a repeat before anything that can fail, and again when the app starts', () => {
    const source = text(files, `${SRC}WearNotifications.kt`)
    const receiver = source.slice(source.indexOf('class WearNotificationReceiver'))
    const arm = receiver.indexOf('store.get(id)?.let { WearNotificationSystem.arm(context, it) }')
    expect(arm).toBeGreaterThan(0)
    expect(arm).toBeLessThan(receiver.indexOf('WearNotificationSystem.post(context, it)'))
    expect(arm).toBeLessThan(receiver.indexOf('store.save()'))
    const plugin = text(files, `${SRC}WearNotificationsPlugin.kt`)
    expect(plugin).toContain('WearNotificationSystem.resume(runtime.context)')
    // No alarm of the system's repeating kind: its time of the day drifts and does not follow the zone.
    expect(source).not.toMatch(/setRepeating|setInexactRepeating/)
  })

  it('creates the three channels with their importance and names', () => {
    const source = text(files, `${SRC}WearNotifications.kt`)
    expect(source).toContain('NotificationManagerCompat.IMPORTANCE_LOW')
    expect(source).toContain('NotificationManagerCompat.IMPORTANCE_DEFAULT')
    expect(source).toContain('NotificationManagerCompat.IMPORTANCE_HIGH')
    expect(source).toContain('.setName("Quiet notifications")')
    expect(source).toContain('.setName("Notifications")')
    expect(source).toContain('.setName("Important notifications")')
    const keys = text(files, `${SRC}WearNotificationsStore.kt`)
    expect(keys).toContain('const val CHANNEL_LOW = "wearjs_low"')
    expect(keys).toContain('const val CHANNEL_DEFAULT = "wearjs_default"')
    expect(keys).toContain('const val CHANNEL_HIGH = "wearjs_high"')
  })

  it('answers permissions by API level and rejects only when there is no screen', () => {
    const source = text(files, `${SRC}WearNotifications.kt`)
    expect(source).toContain('Build.VERSION.SDK_INT < 33')
    expect(source).toContain('areNotificationsEnabled()')
    expect(source).toContain('prefs.getBoolean(ASKED, false)')
    expect(source).toContain('askPermissions(arrayOf(WearNotificationSystem.POST_NOTIFICATIONS))')
    expect(source).toContain(
      '"Notifications.requestPermissions failed: the app has no screen to ask on"',
    )
  })

  it('rejects past the pending limit with the exact message before changing anything', () => {
    const pendingLimit = NOTIFICATIONS_FAILURES.error('pendingLimit')
    expect(pendingLimit.code).toBe('INVALID_ARGUMENT')
    expect(text(files, `${SRC}WearNotificationsStore.kt`)).toContain('const val MAX_PENDING = 64')
    const source = text(files, `${SRC}WearNotifications.kt`)
    const schedule = source.slice(source.indexOf('private fun schedule('))
    expect(schedule.indexOf('store.exceedsLimit(incoming, now)')).toBeLessThan(
      schedule.indexOf('store.replace(incoming, now, ZoneId.systemDefault())'),
    )
    expect(source).toContain(
      [
        '    if (store.exceedsLimit(incoming, now)) {',
        '      complete(',
        '        WearResult.fail(',
        '          WearErrorCode.INVALID_ARGUMENT,',
        `          ${JSON.stringify(pendingLimit.message)}`,
      ].join('\n'),
    )
  })

  it('keeps the store pure and the pending list in the app files', () => {
    const store = text(files, `${SRC}WearNotificationsStore.kt`)
    expect(store).not.toContain('import android')
    expect(store).toContain('StandardCopyOption.ATOMIC_MOVE')
    expect(text(files, `${SRC}WearNotifications.kt`)).toContain(
      'File(context.filesDir, "wearjs/notifications.json")',
    )
    const test = text(files, 'WearNotificationsStoreTest.kt')
    expect(test).toContain('limitsPendingNotificationsToSixtyFour')
    expect(test).toContain('bufferHoldsTwentyChoicesAndDropsTheOldest')
    expect(test).toContain('savesAtomicallyAndLoadsAgain')
  })

  it('takes the chosen actions oldest first and announces each one', () => {
    const source = text(files, `${SRC}WearNotifications.kt`)
    expect(source).toContain('"takeActions" -> takeActions(once)')
    expect(source).toContain('WearNotificationActions.buffer.take()')
    expect(source).toContain('onArrive?.invoke()')
    expect(source).toContain(
      'if (actionId != WearNotificationKeys.TAP) WearNotificationSystem.cancelShown(context, id)',
    )
    expect(text(files, `${SRC}WearNotificationsStore.kt`)).toContain(
      'class NotificationChoiceBuffer(private val limit: Int = 20)',
    )
  })

  it('rejects registerForPush with the capability off, with the watchOS text', () => {
    const source = text(files, `${SRC}WearNotifications.kt`)
    const disabled = NOTIFICATIONS_FAILURES.error('pushDisabled')
    expect(disabled.code).toBe('DISABLED')
    expect(source).toContain(
      [
        '          "registerForPush" -> once(',
        '            WearResult.fail(',
        '              WearErrorCode.DISABLED,',
        `              ${JSON.stringify(disabled.message)}`,
      ].join('\n'),
    )
    expect(source).not.toContain('not available on Wear OS')
    expect(source).not.toContain('WearPush')
  })

  it('completes each call once', () => {
    const source = text(files, `${SRC}WearNotifications.kt`)
    expect(source).toContain('if (!answered) {')
    expect(source).toContain(
      [
        '        once(',
        '          WearResult.fail(',
        '            wearErrorCodeOf(error),',
        '            "Notifications.$method failed: ${error.message ?: error.javaClass.simpleName}"',
      ].join('\n'),
    )
  })

  it('reads a notification intent in onCreate only on a fresh launch and in onNewIntent', () => {
    const activity = text(files, 'MainActivity.kt')
    const create = activity.slice(
      activity.indexOf('override fun onCreate'),
      activity.indexOf('override fun onStart'),
    )
    expect(create).toContain(
      'val fresh = savedInstanceState == null && (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0',
    )
    // After the runtime exists, so the announcement reaches it, and before the dev channel starts.
    expect(create.indexOf('runtime = WearRuntime(applicationContext, model)')).toBeGreaterThan(0)
    expect(create.indexOf('runtime = WearRuntime(applicationContext, model)')).toBeLessThan(
      create.indexOf('runtime.deliverIntent(this, intent, fresh)'),
    )
    expect(create.indexOf('runtime.deliverIntent(this, intent, fresh)')).toBeLessThan(
      create.indexOf('runtime.start()'),
    )
    expect(activity).toContain('override fun onNewIntent(intent: Intent) {')
    expect(activity).toMatch(
      /super\.onNewIntent\(intent\)\s+setIntent\(intent\)\s+runtime\.deliverIntent\(this, intent, fresh = true\)/,
    )
    expect(text(files, `${SRC}WearNotificationsPlugin.kt`)).toContain(
      'runtime.onIntent { activity, intent, fresh -> if (fresh) WearNotificationActions.record(activity, intent) }',
    )
  })
})

describe('permission launcher of the activity', () => {
  const launcher = (caps: object) =>
    text(generate({ ...base, capabilities: caps }), 'MainActivity.kt')

  it.each([
    [{ health: true }, true],
    [{ notifications: true }, true],
    [{ health: true, notifications: true }, true],
    [{}, true],
  ])('for %p: %p', (caps, expected) => {
    const activity = launcher(caps)
    for (const part of [
      'ActivityResultContracts.RequestMultiplePermissions()',
      'private val permissionLauncher',
      'runtime.permissionPrompt',
      'import androidx.activity.result.contract.ActivityResultContracts',
    ]) {
      expect(activity.includes(part)).toBe(expected)
    }
    const runtime = text(generate({ ...base, capabilities: caps }), 'WearRuntime.kt')
    expect(runtime.includes('internal var permissionPrompt')).toBe(expected)
  })

  it('declares permissionPrompt once when both capabilities are on', () => {
    const runtime = text(
      generate({ ...base, capabilities: { health: true, notifications: true } }),
      'WearRuntime.kt',
    )
    expect(runtime.match(/var permissionPrompt/g)).toHaveLength(1)
  })
})

describe('push capability, Wear OS', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-push-'))
  const services = (packages: string[]) =>
    JSON.stringify({
      project_info: { project_id: 'demo' },
      client: packages.map(name => ({
        client_info: { android_client_info: { package_name: name } },
      })),
    })
  fs.writeFileSync(path.join(dir, 'google-services.json'), services(['com.example.a', 'other.app']))
  fs.writeFileSync(path.join(dir, 'wrong.json'), services(['other.app']))
  fs.writeFileSync(path.join(dir, 'broken.json'), '{nope')
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

  const pushConfig = (wearos?: object) => ({
    ...base,
    capabilities: { push: true },
    ...(wearos ? { wearos } : {}),
  })
  const generateIn = (config: object): Files =>
    getPlatformDefinition('wearos').generate({
      plugins: workspacePlugins(),
      projectDir: dir,
      platformDir: path.join(dir, 'platforms/wearos'),
      config: config as never,
    })
  const pushed = generateIn(pushConfig({ googleServicesFile: 'google-services.json' }))

  it('generates nothing of Firebase without push', () => {
    const files = generate(withNotifications)
    expect(files.filter(f => /Push|google-services/.test(f.path))).toEqual([])
    for (const file of ['build.gradle', 'app/build.gradle', MANIFEST]) {
      const content = text(files, file)
      expect(content).not.toMatch(/firebase|google-services|gms\.google|MESSAGING_EVENT/i)
    }
  })

  it('needs wearos.googleServicesFile and names the key and the application id', () => {
    expect(() => generateIn(pushConfig())).toThrow(
      /capabilities\.push needs wearos\.googleServicesFile: download google-services\.json from the Firebase console for the Android app with application id "com\.example\.a"/,
    )
  })

  it('checks the file is JSON listing the application id', () => {
    expect(() => generateIn(pushConfig({ googleServicesFile: 'wrong.json' }))).toThrow(
      /application id "com\.example\.a".*lists: other\.app/,
    )
    expect(() => generateIn(pushConfig({ googleServicesFile: 'broken.json' }))).toThrow(
      /not valid JSON/,
    )
    expect(() => generateIn(pushConfig({ googleServicesFile: 'missing.json' }))).toThrow(
      /cannot be read/,
    )
    expect(() =>
      generateIn(pushConfig({ googleServicesFile: 'wrong.json', applicationId: 'other.app' })),
    ).not.toThrow()
  })

  it('resolves ~ against the home folder and other paths against the project', () => {
    expect(resolveConfigPath('/work/app', '~/keys/services.json', '/home/me')).toBe(
      '/home/me/keys/services.json',
    )
    expect(resolveConfigPath('/work/app', '~', '/home/me')).toBe('/home/me')
    expect(resolveConfigPath('/work/app', 'firebase/services.json', '/home/me')).toBe(
      '/work/app/firebase/services.json',
    )
    expect(resolveConfigPath('/work/app', '/abs/services.json', '/home/me')).toBe(
      '/abs/services.json',
    )
  })

  it('copies the file as a managed file of the app module', () => {
    const file = find(pushed, 'app/google-services.json')!
    expect(file.scaffold).toBeFalsy()
    expect(file.content).toBe(fs.readFileSync(path.join(dir, 'google-services.json'), 'utf8'))
  })

  it('adds the Gradle plugin and the Firebase dependencies', () => {
    expect(text(pushed, 'build.gradle')).toContain(
      "id 'com.google.gms.google-services' version '4.6.0' apply false",
    )
    const app = text(pushed, 'app/build.gradle')
    expect(app).toContain("  id 'com.google.gms.google-services'\n")
    expect(app).toContain("implementation platform('com.google.firebase:firebase-bom:35.2.0')")
    expect(app).toContain("implementation 'com.google.firebase:firebase-messaging'\n")
  })

  it('declares the messaging service, not exported', () => {
    expect(text(pushed, MANIFEST)).toMatch(
      /<service\s+android:name="wearjs\.shell\.WearPushService"\s+android:exported="false">\s+<intent-filter>\s+<action android:name="com\.google\.firebase\.MESSAGING_EVENT" \/>/,
    )
  })

  it('generates the service, the pure model and its test', () => {
    const service = text(pushed, `${SRC}WearPush.kt`)
    expect(service).toContain('class WearPushService : FirebaseMessagingService()')
    expect(service).toContain('override fun onRegistered(token: String)')
    expect(service).toContain('WearNotificationSystem.post(applicationContext, notification)')
    expect(service).toContain('messaging.register()')
    expect(service).toContain(
      '"Notifications.registerForPush failed: no answer from the push service within $TIMEOUT_SECONDS seconds"',
    )
    expect(service).toContain('File(context.filesDir, "wearjs/push-token.json")')
    expect(service).toContain('WearPushToken.write(tokenFile(context), value, context.packageName')
    expect(text(pushed, `${SRC}WearPushModel.kt`)).not.toContain('import android')
    expect(text(pushed, 'WearPushModelTest.kt')).toContain('readsTheNotificationOfAPushMessage')
    expect(text(pushed, `${SRC}WearNotifications.kt`)).toContain(
      '"registerForPush" -> WearPush.request(context, args, once)',
    )
    // The categories are kept before the token is asked for; the service shows their buttons.
    expect(service).toContain(
      'WearPushCategories.write(WearPushCategories.file(context.filesDir), categories)',
    )
    expect(service).toContain(
      'WearPushPayload.parse(message.data[WearPushPayload.KEY], categories) ?: return',
    )
    expect(text(pushed, 'WearPushModelTest.kt')).toContain('showsTheButtonsOfTheNamedCategoryOnly')
    expect(text(pushed, 'WearPlugins.kt')).toContain(
      'wearjs.shell.WearNotificationsPlugin.register(runtime)',
    )
  })
})
