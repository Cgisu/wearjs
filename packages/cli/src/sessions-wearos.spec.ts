import { getPlatformDefinition } from './platforms'
import { ConfigError } from './config'
import { workspacePlugins } from '../test/workspace-plugins'

const base = { appId: 'com.example.a', appName: 'A', appDir: 'app' }
const DESCRIPTION = 'A breathing timer that keeps counting with the wrist down'
const withSessions = {
  ...base,
  capabilities: { sessions: true },
  wearos: { sessionDescription: DESCRIPTION },
}

type Files = ReturnType<ReturnType<typeof getPlatformDefinition>['generate']>

const generate = (config: object): Files =>
  getPlatformDefinition('wearos').generate({
    plugins: workspacePlugins(),
    projectDir: '/p',
    platformDir: '/p/platforms/wearos',
    config: config as never,
  })

/** The entry of WearGenerated.DISABLED_PLUGINS that names the setting enabling a plugin. */
const disabledEntry = (plugin: string, key: string): string =>
  `${JSON.stringify(plugin)} to ${JSON.stringify(`"capabilities": { "${key}": true }`)},`
/** The runtime answers a call of a disabled plugin from the generated table. */
const READS_DISABLED = 'val setting = WearGenerated.DISABLED_PLUGINS[plugin]'

const find = (files: Files, suffix: string) => files.find(f => f.path.endsWith(suffix))
const text = (files: Files, suffix: string): string => {
  const file = find(files, suffix)
  if (!file) throw new Error(`missing ${suffix}`)
  return file.content.toString()
}

const SRC = 'app/src/main/java/wearjs/shell/'
const MANIFEST = 'app/src/main/AndroidManifest.xml'
const WAKE_LOCK = '<uses-permission android:name="android.permission.WAKE_LOCK" />'
const count = (haystack: string, needle: string): number => haystack.split(needle).length - 1

describe('sessions capability off, Wear OS', () => {
  it.each([[undefined], [{ sessions: false }]])('generates nothing for it (%p)', caps => {
    const files = generate(caps === undefined ? base : { ...base, capabilities: caps })
    expect(files.filter(f => /Session|wearjs_session/.test(f.path))).toEqual([])
    const manifest = text(files, MANIFEST)
    expect(manifest).not.toContain('SPECIAL_USE')
    expect(manifest).not.toContain('WearSessionService')
    expect(manifest).not.toContain('POST_NOTIFICATIONS')
    expect(manifest).not.toContain('POST_PROMOTED_NOTIFICATIONS')
    expect(manifest).not.toContain('android.permission.FOREGROUND_SERVICE')
    expect(text(files, 'app/build.gradle')).not.toContain('wear-ongoing')
    expect(text(files, 'app/build.gradle')).not.toContain("'androidx.core:core:")
    const runtime = text(files, 'WearRuntime.kt')
    expect(runtime).not.toContain('registerSessionsPlugin')
    expect(runtime).not.toContain('sessionsSource')
    expect(text(files, 'WearGenerated.kt')).toContain(disabledEntry('Sessions', 'sessions'))
    expect(runtime).toContain(READS_DISABLED)
  })

  it('does not need wearos.sessionDescription', () => {
    expect(() => generate(base)).not.toThrow()
  })
})

describe('sessions capability on, Wear OS', () => {
  const files = generate(withSessions)

  it('generates the sources, the JVM test and the icon as managed files', () => {
    for (const name of ['WearSessionModel.kt', 'WearSessions.kt']) {
      const file = find(files, `${SRC}${name}`)!
      expect(file).toBeDefined()
      expect(file.scaffold).toBeFalsy()
    }
    expect(find(files, 'app/src/test/java/wearjs/shell/WearSessionModelTest.kt')).toBeDefined()
    expect(text(files, 'app/src/main/res/drawable/wearjs_session.xml')).toContain('<vector')
  })

  it('declares the permissions, the specialUse service and its subtype', () => {
    const manifest = text(files, MANIFEST)
    expect(count(manifest, 'android.permission.FOREGROUND_SERVICE"')).toBe(1)
    expect(manifest).toContain('android.permission.FOREGROUND_SERVICE_SPECIAL_USE')
    expect(manifest).toContain('android.permission.POST_NOTIFICATIONS')
    expect(count(manifest, 'android.permission.POST_PROMOTED_NOTIFICATIONS"')).toBe(1)
    expect(manifest).not.toContain('RECEIVE_BOOT_COMPLETED')
    expect(manifest).toContain('android:name="wearjs.shell.WearSessionService"')
    expect(manifest).toContain('android:foregroundServiceType="specialUse"')
    expect(manifest).toContain('android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE"')
    expect(manifest).toContain(`android:value="${DESCRIPTION}"`)
    const service = manifest.slice(manifest.indexOf('WearSessionService'))
    expect(service.slice(0, service.indexOf('</service>'))).toContain('android:exported="false"')
  })

  it('keeps the processor awake for the session, with a time limit on every lock', () => {
    const at35 = { ...withSessions.wearos, targetSdkVersion: 35 }
    // At target API 35 the shell itself declares no WAKE_LOCK, so the line is the plugin's.
    expect(text(generate({ ...withSessions, wearos: at35 }), MANIFEST)).toContain(WAKE_LOCK)
    expect(text(generate({ ...base, wearos: { targetSdkVersion: 35 } }), MANIFEST)).not.toContain(
      'WAKE_LOCK',
    )
    expect(count(text(files, MANIFEST), 'android.permission.WAKE_LOCK"')).toBe(1)
    const alwaysOn = generate({ ...withSessions, display: { alwaysOn: true } })
    expect(count(text(alwaysOn, MANIFEST), 'android.permission.WAKE_LOCK"')).toBe(1)

    const service = text(files, `${SRC}WearSessions.kt`)
    expect(service).toContain('setReferenceCounted(false)')
    expect(service).toContain('stayAwake(state.awakeMs(System.currentTimeMillis()))')
    expect(service).toContain(
      'if (ms > 0) awake.acquire(ms) else if (awake.isHeld) awake.release()',
    )
    expect(service).not.toContain('acquire()')
    expect(text(files, `${SRC}WearSessionModel.kt`)).toContain('AWAKE_LIMIT_MS = 60 * 60 * 1000L')
  })

  it('escapes the subtype text in the manifest', () => {
    const manifest = text(
      generate({
        ...withSessions,
        wearos: { sessionDescription: 'Timer for "focus" & <rest> sessions' },
      }),
      MANIFEST,
    )
    expect(manifest).toContain(
      'android:value="Timer for &quot;focus&quot; &amp; &lt;rest&gt; sessions"',
    )
  })

  it('ends a countdown through an inexact alarm to a non-exported receiver', () => {
    const manifest = text(files, MANIFEST)
    const receiver = manifest.slice(manifest.indexOf('WearSessionAlarmReceiver'))
    expect(receiver.slice(0, receiver.indexOf('/>'))).toContain('android:exported="false"')
    const source = text(files, `${SRC}WearSessions.kt`)
    expect(source).toContain('setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP')
    expect(source).not.toContain('setExact')
    expect(source).toContain('class WearSessionAlarmReceiver : BroadcastReceiver()')
    expect(source).toContain('cancelAlarm(it)')
    expect(source).toContain('fun cancelAlarm')
    expect(manifest).not.toContain('SCHEDULE_EXACT_ALARM')
  })

  it('adds the ongoing activity library', () => {
    expect(text(files, 'app/build.gradle')).toContain(
      "implementation 'androidx.wear:wear-ongoing:1.1.0'",
    )
  })

  it('adds androidx.core for the Live Update calls of Wear OS 7', () => {
    expect(text(files, 'app/build.gradle')).toContain("implementation 'androidx.core:core:1.19.1'")
  })

  it('applies the Live Update plan on API 37 and the ongoing activity otherwise', () => {
    const source = text(files, `${SRC}WearSessions.kt`)
    expect(source).toContain('NotificationManagerCompat.from(this).canPostPromotedNotifications()')
    expect(source).toContain(
      'WearSessionNotification.usesLiveUpdate(Build.VERSION.SDK_INT, promoted)',
    )
    expect(source).toContain('.setRequestPromotedOngoing(plan.requestPromotedOngoing)')
    expect(source).toContain('.setUsesChronometer(plan.usesChronometer)')
    expect(source).toContain('.setChronometerCountDown(plan.chronometerCountDown)')
    expect(source).toContain('.setWhen(plan.whenMs)')
    expect(source).toContain('plan.shortCriticalText?.let')
    // The Ongoing Activity is built in one function only, which the Live Update path does not call.
    expect(count(source, 'OngoingActivity.Builder(')).toBe(1)
    const live = source.slice(source.indexOf('private fun applyLiveUpdate'))
    expect(live.slice(0, live.indexOf('private fun applyOngoingActivity'))).not.toContain(
      'OngoingActivity',
    )
    expect(text(files, 'app/src/test/java/wearjs/shell/WearSessionNotificationTest.kt')).toContain(
      'usesLiveUpdate(37, true)',
    )
  })

  it('registers the handler from its own file, passes the phase on and detaches it', () => {
    const plugin = text(files, `${SRC}WearSessionsPlugin.kt`)
    expect(text(files, 'WearPlugins.kt')).toContain(
      'wearjs.shell.WearSessionsPlugin.register(runtime)',
    )
    expect(plugin).toContain('runtime.registerPlugin("Sessions")')
    expect(plugin).toContain('runtime.onPhase(source::onPhase)')
    expect(plugin).toContain('runtime.onShutdown(source::detach)')
    expect(plugin).toContain('runtime.emitPluginEvent("Sessions", event, dataJson)')
    const runtime = text(files, 'WearRuntime.kt')
    expect(runtime).not.toContain('Sessions')
    expect(runtime).not.toContain('sessionsSource')
  })

  it('uses a low-importance channel, the stopwatch and alarm categories and the ongoing activity', () => {
    const source = text(files, `${SRC}WearSessions.kt`)
    expect(source).toContain('"wearjs_session"')
    expect(source).toContain('IMPORTANCE_LOW')
    expect(source).toContain('CATEGORY_STOPWATCH')
    expect(source).toContain('CATEGORY_ALARM')
    expect(source).toContain('.setOngoing(true)')
    expect(source).toContain('FOREGROUND_SERVICE_TYPE_SPECIAL_USE')
    expect(source).toContain('Status.StopwatchPart')
    expect(source).toContain('Status.TimerPart')
    expect(source).toContain('import wearjs.app.R')
  })

  it('asks for the notification permission after the session has started', () => {
    const source = text(files, `${SRC}WearSessions.kt`)
    const start = source.slice(
      source.indexOf('private fun start('),
      source.indexOf('private fun update('),
    )
    // After the answer to start: a refusal changes nothing for the session.
    expect(start.indexOf('askForNotifications()')).toBeGreaterThan(
      start.indexOf('complete(WearResult.json(state.toJson().toString()))'),
    )
    expect(source).toContain('WearSessionService.current?.showOnceAllowed()')
    expect(text(files, `${SRC}WearSessionsPlugin.kt`)).toContain(
      'WearPermissions.askForNotifications(runtime)',
    )
  })

  it('rejects with the messages of the contract', () => {
    const source = text(files, `${SRC}WearSessions.kt`)
    expect(source).toContain('Sessions.start failed: the app must be in front')
    expect(source).toContain('Sessions.start failed: a session is already running')
    expect(source).toContain('Sessions.update failed: no session is running')
    expect(source).not.toContain('expired')
  })

  it('does not add the foreground service permission twice with health', () => {
    const manifest = text(
      generate({ ...withSessions, capabilities: { sessions: true, health: true } }),
      MANIFEST,
    )
    expect(count(manifest, 'android.permission.FOREGROUND_SERVICE"')).toBe(1)
    expect(count(manifest, 'FOREGROUND_SERVICE_SPECIAL_USE')).toBe(1)
  })
})

describe('sessions with notifications', () => {
  it('shares the record of the asked permission with the notifications plugin', () => {
    const files = generate({
      ...withSessions,
      capabilities: { sessions: true, notifications: true },
    })
    const shell = text(files, `${SRC}WearPermissions.kt`)
    const plugin = text(files, `${SRC}WearNotifications.kt`)
    expect(shell).toContain('RECORD = "wearjs_notifications"')
    expect(plugin).toContain('getSharedPreferences("wearjs_notifications", Context.MODE_PRIVATE)')
    expect(shell).toContain('ASKED = "asked"')
    expect(plugin).toContain('const val ASKED = "asked"')
  })

  it('declares POST_NOTIFICATIONS once and keeps the notification sources', () => {
    const files = generate({
      ...withSessions,
      capabilities: { sessions: true, notifications: true },
    })
    const manifest = text(files, MANIFEST)
    expect(count(manifest, 'android.permission.POST_NOTIFICATIONS')).toBe(1)
    expect(manifest).toContain('RECEIVE_BOOT_COMPLETED')
    expect(find(files, 'app/src/main/res/drawable/wearjs_session.xml')).toBeDefined()
    expect(find(files, 'app/src/main/res/drawable/wearjs_notification.xml')).toBeDefined()
    const registry = text(files, 'WearPlugins.kt')
    expect(registry).toContain('wearjs.shell.WearNotificationsPlugin.register(runtime)')
    expect(registry).toContain('wearjs.shell.WearSessionsPlugin.register(runtime)')
  })
})

describe('sessions without a description, Wear OS', () => {
  it.each([[undefined], ['  ']])('is a ConfigError naming the key (%p)', description => {
    const config = {
      ...base,
      capabilities: { sessions: true },
      wearos: description === undefined ? {} : { sessionDescription: description },
    }
    expect(() => generate(config)).toThrow(ConfigError)
    expect(() => generate(config)).toThrow(/wearos\.sessionDescription.*Google Play reviews/)
  })
})
