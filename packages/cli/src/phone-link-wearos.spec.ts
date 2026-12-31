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
import {
  APP_DEBUG_APK,
  GRADLE_WRAPPER_ARGS,
  NO_PHONE_NOTE,
  phoneVersionCode,
} from './platforms/wearos'
import { installWorkspacePlugins, workspacePlugins } from '../test/workspace-plugins'

const base = { appId: 'com.example.a', appName: 'A', appDir: 'app' }
const withPhone = { ...base, capabilities: { phoneLink: true } }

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

const WATCH_SRC = 'app/src/main/java/wearjs/shell/'
const PHONE_SRC = 'phone/src/main/java/wearjs/phone/'
const PHONE_CODEC_SRC = 'phone/src/main/java/wearjs/shell/'

describe('phoneLink capability off, Wear OS', () => {
  it.each([[undefined], [{ phoneLink: false }]])('generates nothing phone-related (%p)', caps => {
    const files = generate(caps === undefined ? base : { ...base, capabilities: caps })
    expect(files.filter(f => f.path.startsWith('phone/'))).toEqual([])
    expect(files.filter(f => /PhoneLink|\/wear\.xml$|\/keep\.xml$/.test(f.path))).toEqual([])
    const settings = text(files, 'settings.gradle')
    expect(settings).toContain("include ':app'")
    expect(settings).not.toContain(':phone')
    expect(text(files, 'app/build.gradle')).not.toContain('play-services-wearable')
    const runtime = text(files, 'WearRuntime.kt')
    expect(runtime).not.toContain('WearPhoneLinkSource')
    expect(runtime).not.toContain('registerPhoneLinkPlugin')
    expect(text(files, 'WearGenerated.kt')).toContain(disabledEntry('PhoneLink', 'phoneLink'))
    expect(runtime).toContain(READS_DISABLED)
    expect(text(files, 'app/src/main/AndroidManifest.xml')).not.toContain(
      'WearPhoneLinkWatchService',
    )
    expect(
      getPlatformDefinition('wearos').releaseSummary!({
        config: base,
        plugins: workspacePlugins(),
      } as never),
    ).toEqual([
      'Signed app bundle: platforms/wearos/app/build/outputs/bundle/release/app-release.aab',
      expect.stringContaining('Upload it to a release'),
    ])
  })
})

describe('phoneLink capability on, Wear OS watch module', () => {
  const files = generate(withPhone)

  it('depends on the Data Layer client at the version that compiles with the shell', () => {
    expect(text(files, 'app/build.gradle')).toContain(
      "implementation 'com.google.android.gms:play-services-wearable:20.0.1'",
    )
  })

  it('declares the watch capability and keeps it under resource shrinking', () => {
    const wear = text(files, 'app/src/main/res/values/wear.xml')
    expect(wear).toContain('name="android_wear_capabilities"')
    expect(wear).toContain('<item>wearjs_watch</item>')
    expect(wear).toContain('tools:keep="@array/android_wear_capabilities"')
    expect(text(files, 'app/src/main/res/raw/keep.xml')).toContain(
      'tools:keep="@array/android_wear_capabilities"',
    )
  })

  it('generates the codec, the source and the JVM test as managed files', () => {
    for (const name of ['WearPhoneLinkCodec.kt', 'WearPhoneLink.kt']) {
      const file = find(files, `${WATCH_SRC}${name}`)!
      expect(file).toBeDefined()
      expect(file.scaffold).toBeFalsy()
    }
    expect(find(files, 'app/src/test/java/wearjs/shell/WearPhoneLinkCodecTest.kt')).toBeDefined()
  })

  it('sends to reachable phone nodes and rejects with the shared text when there are none', () => {
    const source = text(files, `${WATCH_SRC}WearPhoneLink.kt`)
    expect(source).toContain('CapabilityClient.FILTER_REACHABLE')
    expect(source).toContain('WearPhoneLinkCodec.PHONE_CAPABILITY')
    expect(source).toContain(
      'messages.sendMessage(node.id, WearPhoneLinkCodec.MESSAGE_PATH, bytes)',
    )
    const unreachable = PHONE_LINK_FAILURES.error('unreachable')
    expect(unreachable.code).toBe('UNAVAILABLE')
    expect(source).toContain(
      `complete(WearResult.fail(WearErrorCode.UNAVAILABLE, ${JSON.stringify(unreachable.message)}))`,
    )
    expect(source).toContain(
      'complete(WearResult.fail(WearErrorCode.NATIVE_ERROR, "PhoneLink.send failed: $failure"))',
    )
    expect(source).toContain('PutDataMapRequest.create(WearPhoneLinkCodec.WATCH_CONTEXT_PATH)')
    expect(source).toContain('.setUrgent()')
    expect(source).toContain('"isReachable"')
  })

  it('listens while resumed, reads the phone context on resume and removes the listeners', () => {
    const source = text(files, `${WATCH_SRC}WearPhoneLink.kt`)
    expect(source).toContain('messages.addListener(messageListener)')
    expect(source).toContain('data.addListener(dataListener)')
    expect(source).toContain(
      'capabilities.addListener(capabilityListener, WearPhoneLinkCodec.PHONE_CAPABILITY)',
    )
    expect(source).toContain('data.getDataItems(uri)')
    expect(source).toContain('.authority("*")')
    expect(source).toContain('messages.removeListener(messageListener)')
    expect(source).toContain('emit("reachabilityChange"')
    expect(source).toContain('emit("context"')
    expect(source).toContain('emit("message"')
    expect(source).toContain('PHONE_CONTEXT_PATH')
  })

  it('takes a log sink and keeps android.util.Log out of the sources', () => {
    expect(text(files, `${WATCH_SRC}WearPhoneLink.kt`)).not.toContain('android.util.Log')
    expect(text(files, `${WATCH_SRC}WearPhoneLinkCodec.kt`)).not.toContain('android.util')
    expect(text(files, 'WearRuntime.kt')).toContain('android.util.Log.w("wear", message)')
  })

  it('registers the handler from its own file and hooks the phases of the activity', () => {
    const plugin = text(files, `${WATCH_SRC}WearPhoneLinkPlugin.kt`)
    expect(text(files, 'WearPlugins.kt')).toContain(
      'wearjs.shell.WearPhoneLinkPlugin.register(runtime)',
    )
    expect(plugin).toContain('WearPhoneLinkSource(')
    expect(plugin).toContain('runtime.emitPluginEvent("PhoneLink", event, dataJson)')
    expect(plugin).toContain('runtime.registerPlugin("PhoneLink")')
    expect(plugin).toContain('runtime.onPhase(source::onPhase)')
    expect(plugin).toContain('runtime.onShutdown(source::detach)')
    expect(plugin).toContain('runtime::log')
    const runtime = text(files, 'WearRuntime.kt')
    expect(runtime).not.toContain('PhoneLink')
    expect(runtime).not.toContain('phoneLinkSource')
    expect(text(files, 'WearGenerated.kt')).not.toContain('"PhoneLink" to')
  })

  it('carries the wire format in the codec and the payload check in the watch side, with JVM tests', () => {
    const codec = text(files, `${WATCH_SRC}WearPhoneLinkCodec.kt`)
    expect(codec).toContain('const val MESSAGE_PATH = "/wearjs/message"')
    expect(codec).toContain('const val WATCH_CONTEXT_PATH = "/wearjs/context/watch"')
    expect(codec).toContain('const val PHONE_CONTEXT_PATH = "/wearjs/context/phone"')
    expect(codec).toContain('const val WATCH_CAPABILITY = "wearjs_watch"')
    expect(codec).toContain('const val PHONE_CAPABILITY = "wearjs_phone"')
    expect(codec).toContain('const val MAX_PAYLOAD_BYTES = 65536')
    // Each side checks payloads with its own failure type; the codec holds no message.
    expect(codec).not.toContain('PhoneLink.$method')
    const source = text(files, `${WATCH_SRC}WearPhoneLink.kt`)
    expect(source).toContain(
      'return WearFailure(WearErrorCode.INVALID_ARGUMENT, "PhoneLink.$method needs a $what that is a JSON object")',
    )
    expect(source).toContain(
      '"PhoneLink.$method failed: the $what is $size bytes as JSON; the limit is ${WearPhoneLinkCodec.MAX_PAYLOAD_BYTES}"',
    )
    expect(PHONE_LINK_FAILURES.error('notAnObject', { method: 'send', what: 'message' }).code).toBe(
      'INVALID_ARGUMENT',
    )
    const test = text(files, 'WearPhoneLinkCodecTest.kt')
    expect(test).toContain('aNearbyNodeIsChosenBeforeOthersAndNoNodeGivesNull')
  })

  it('queues a transfer as an urgent data item and reports the payload and put failures', () => {
    const source = text(files, `${WATCH_SRC}WearPhoneLink.kt`)
    expect(source).toContain('"transfer" -> transfer(args, complete)')
    expect(source).toContain('val problem = payloadFailure("transfer", message)')
    expect(source).toContain('if (problem != null) complete(WearResult.Failure(problem))')
    expect(source).toContain(
      'WearPhoneLinkCodec.queuePath(WearPhoneLinkCodec.QUEUE_WATCH_PATH, WearPhoneLinkCodec.newQueueId())',
    )
    expect(source).toContain(
      'complete(WearResult.fail(wearErrorCodeOf(it), "PhoneLink.transfer failed: ${it.message ?: "the message was not queued"}"))',
    )
    // No reachability check: the Data Layer keeps the item until the phone connects.
    const transfer = source.slice(source.indexOf('private fun transfer('))
    expect(transfer.slice(0, transfer.indexOf('private fun idsOf'))).not.toContain('phoneNodes')
    expect(transfer).toContain('.setUrgent()')
  })

  it('takes queued messages without removing them and removes them on ack', () => {
    const source = text(files, `${WATCH_SRC}WearPhoneLink.kt`)
    expect(source).toContain(
      '"takeQueued" -> complete(WearResult.json(inbox.snapshot().messagesJson()))',
    )
    expect(source).toContain(
      '"ackQueued" -> {\n          inbox.remove(idsOf(args))\n          complete(WearResult.ok)',
    )
    expect(source).toContain('File(context.filesDir, "wearjs/phone-link-inbox.json")')
  })

  it('signals queued with an empty payload and never emits a queued message as a message', () => {
    const source = text(files, `${WATCH_SRC}WearPhoneLink.kt`)
    expect(source).toContain('emit("queued", "{}")')
    expect(source).toContain('WearPhoneLinkQueue.onQueued = queuedHook')
    expect(source).toContain(
      'if (WearPhoneLinkQueue.onQueued === queuedHook) WearPhoneLinkQueue.onQueued = null',
    )
    // The one `message` event is the live message of the phone.
    expect(source.split('emit("message"')).toHaveLength(2)
    expect(source).toContain('emit("message", message.toString())')
    // The only readers of queued items store them in the inbox.
    const receive = source.slice(source.indexOf('object WearPhoneLinkQueue'))
    expect(receive).not.toContain('emit(')
  })

  it('scans the queued items on start with a prefix filter and deletes what it stores', () => {
    const source = text(files, `${WATCH_SRC}WearPhoneLink.kt`)
    expect(source).toContain('data.getDataItems(uri, DataClient.FILTER_PREFIX)')
    expect(source).toContain('.path(WearPhoneLinkCodec.QUEUE_PHONE_PATH)')
    expect(source).toContain('scanQueued()')
    expect(source).toContain('data.deleteDataItems(uri)')
    expect(source).toContain('if (result != InboxResult.FAILED) data.deleteDataItems(uri)')
    // The phone does the same for the watch's queued items.
    const phone = text(files, 'phone/src/main/java/wearjs/phone/WearPhoneLink.kt')
    expect(phone).toContain('.path(WearPhoneLinkCodec.QUEUE_WATCH_PATH)')
    expect(phone).toContain('getDataItems(uri, DataClient.FILTER_PREFIX)')
    expect(phone).toMatch(/readWatchContext\(app\)\n\s+scanQueued\(app\)/)
    expect(source).toContain('if (added) emit("queued", "{}")')
  })

  it('ignores deletions in the live listener and the service', () => {
    const source = text(files, `${WATCH_SRC}WearPhoneLink.kt`)
    expect(source).not.toContain('TYPE_DELETED')
    expect(source).toContain(
      'event.type == DataEvent.TYPE_CHANGED && event.dataItem.uri.path == WearPhoneLinkCodec.PHONE_CONTEXT_PATH',
    )
    expect(source).toContain('if (event.type != DataEvent.TYPE_CHANGED) continue')
  })

  it('declares a background service for the queue path in the watch manifest', () => {
    const manifest = text(files, 'app/src/main/AndroidManifest.xml')
    expect(manifest).toMatch(
      /<service\s+android:name="wearjs.shell.WearPhoneLinkWatchService"\s+android:exported="true">/,
    )
    expect(manifest).toContain(
      '<action android:name="com.google.android.gms.wearable.DATA_CHANGED" />',
    )
    expect(manifest).toContain(
      '<data android:scheme="wear" android:host="*" android:pathPrefix="/wearjs/queue/phone" />',
    )
    expect(text(files, `${WATCH_SRC}WearPhoneLink.kt`)).toContain(
      'class WearPhoneLinkWatchService : WearableListenerService()',
    )
    const withHealth = generate({ ...withPhone, capabilities: { phoneLink: true, health: true } })
    expect(text(withHealth, 'app/src/main/AndroidManifest.xml')).toContain(
      'WearPhoneLinkWatchService',
    )
    expect(text(withHealth, 'app/src/main/AndroidManifest.xml')).toContain('WearWorkoutService')
  })

  it('has the queue ids, paths, inbox and their JVM tests in the codec', () => {
    const codec = text(files, `${WATCH_SRC}WearPhoneLinkCodec.kt`)
    expect(codec).toContain('const val QUEUE_PHONE_PATH = "/wearjs/queue/phone"')
    expect(codec).toContain('const val QUEUE_WATCH_PATH = "/wearjs/queue/watch"')
    expect(codec).toContain('fun newQueueId(')
    expect(codec).toContain('class WearPhoneLinkInbox(')
    expect(codec).toContain('class WearPhoneLinkInboxFile(')
    expect(codec).toContain('temp.renameTo(file)')
    expect(codec).toContain('const val MAX_QUEUED = 100')
    const test = text(files, 'app/src/test/java/wearjs/shell/WearPhoneLinkCodecTest.kt')
    for (const name of [
      'aDuplicateIdIsIgnored',
      'entriesComeBackInIdOrderWhateverTheArrivalOrder',
      'theLowestIdsAreDroppedBeyondTheCap',
      'anAckRemovesTheIdsAndIgnoresUnknownOnes',
      'theJsonFormRoundTrips',
      'aCorruptFormIsTreatedAsEmpty',
      'idsSortInSendOrder',
    ]) {
      expect(test).toContain(name)
    }
  })
})

describe('phoneLink capability on, Wear OS phone module', () => {
  const files = generate(withPhone)

  it('is part of the Gradle build', () => {
    expect(text(files, 'settings.gradle')).toContain("include ':app'\ninclude ':phone'")
  })

  it('has the watch application id, its own namespace and a phone minSdk', () => {
    const gradle = text(files, 'phone/build.gradle')
    expect(gradle).toContain("applicationId = 'com.example.a'")
    expect(gradle).toContain("namespace = 'com.example.a.phone'")
    expect(gradle).toContain('minSdk = 26')
    expect(gradle).toContain("id 'com.android.application'")
    expect(gradle).toContain("implementation 'androidx.compose.material3:material3'")
    expect(gradle).toContain(
      "implementation 'com.google.android.gms:play-services-wearable:20.0.1'",
    )
    expect(gradle).toContain("id 'org.jetbrains.kotlin.plugin.compose'")
    expect(gradle).not.toContain('kotlinCompilerExtensionVersion')
    expect(gradle).not.toContain('org.jetbrains.kotlin.android')
    expect(gradle).not.toContain('kotlinOptions')
    const watch = text(files, 'app/build.gradle')
    expect(watch).toContain("applicationId = 'com.example.a'")
    // The same targets as the watch module by default.
    expect(gradle.match(/compileSdk = \d+/)![0]).toBe(watch.match(/compileSdk = \d+/)![0])
    expect(gradle.match(/targetSdk = \d+/)![0]).toBe(watch.match(/targetSdk = \d+/)![0])
    expect(gradle).toContain('targetSdk = 36\n')
  })

  it('targets at least API 36, the Play level for phone apps, when the watch targets lower', () => {
    const at = (targetSdkVersion: number, file: string) =>
      text(generate({ ...withPhone, wearos: { targetSdkVersion } }), file)
    expect(at(35, 'app/build.gradle')).toContain('targetSdk = 35\n')
    expect(at(35, 'phone/build.gradle')).toContain('targetSdk = 36\n')
    expect(at(37, 'phone/build.gradle')).toContain('targetSdk = 37\n')
    expect(at(37, 'phone/build.gradle')).toContain('compileSdk = 37\n')
  })

  it('signs a release with the same keystore.properties as the watch module', () => {
    const gradle = text(files, 'phone/build.gradle')
    const watch = text(files, 'app/build.gradle')
    for (const line of [
      "def keystorePropertiesFile = rootProject.file('keystore.properties')",
      "storeFile = rootProject.file(keystoreProperties['storeFile'])",
      'signingConfig = signingConfigs.release',
    ]) {
      expect(gradle).toContain(line)
      expect(watch).toContain(line)
    }
  })

  it('keeps the phone version code apart from the watch build number', () => {
    expect(text(files, 'phone/build.gradle')).toContain('versionCode = 1000000001')
    expect(text(files, 'app/build.gradle')).toContain('versionCode = 1\n')
    expect(phoneVersionCode(7)).toBe(1000000007)
    const built = generate({ ...withPhone, build: 42 })
    expect(text(built, 'phone/build.gradle')).toContain('versionCode = 1000000042')
    expect(text(built, 'app/build.gradle')).toContain('versionCode = 42\n')
  })

  it('declares a launcher activity and the listener service for messages and context', () => {
    const manifest = text(files, 'phone/src/main/AndroidManifest.xml')
    expect(manifest).toContain('android:name="wearjs.phone.MainActivity"')
    expect(manifest).toContain('android.intent.category.LAUNCHER')
    expect(manifest).toContain('android:icon="@mipmap/ic_launcher"')
    expect(manifest).toMatch(
      /<service\s+android:name="wearjs.phone.WearPhoneLinkService"\s+android:exported="true"/,
    )
    expect(manifest).toContain('com.google.android.gms.wearable.MESSAGE_RECEIVED')
    expect(manifest).toContain('com.google.android.gms.wearable.DATA_CHANGED')
    expect(
      manifest.match(
        /<data android:scheme="wear" android:host="\*" android:pathPrefix="\/wearjs" \/>/g,
      ),
    ).toHaveLength(2)
    expect(manifest).not.toContain('android.hardware.type.watch')
  })

  it('declares the phone capability and the launcher icon resources', () => {
    expect(text(files, 'phone/src/main/res/values/wear.xml')).toContain('<item>wearjs_phone</item>')
    expect(text(files, 'phone/src/main/res/raw/keep.xml')).toContain(
      '@array/android_wear_capabilities',
    )
    for (const icon of [
      'phone/src/main/res/mipmap-anydpi-v26/ic_launcher.xml',
      'phone/src/main/res/mipmap-anydpi-v26/ic_launcher_round.xml',
      'phone/src/main/res/drawable/ic_launcher_foreground.xml',
      'phone/src/main/res/values/ic_launcher_background.xml',
    ]) {
      expect(find(files, icon)).toBeDefined()
    }
  })

  it('has the managed wire-format source and codec, and an app-owned sample screen', () => {
    for (const file of [
      `${PHONE_CODEC_SRC}WearPhoneLinkCodec.kt`,
      `${PHONE_SRC}WearPhoneLink.kt`,
    ]) {
      expect(find(files, file)!.scaffold).toBeFalsy()
    }
    const screen = find(files, `${PHONE_SRC}MainActivity.kt`)!
    expect(screen.scaffold).toBe(true)
    const text_ = screen.content.toString()
    expect(text_).toContain('"Send to watch"')
    expect(text_).toContain('"Update context"')
    expect(text_).toContain('put("kind", "ping").put("from", "phone").put("at", seconds())')
    expect(text_).toContain('put("phoneTime", seconds())')
    expect(text_).not.toContain('Generated by wear.js')
    expect(find(files, 'phone/src/test/java/wearjs/shell/WearPhoneLinkCodecTest.kt')).toBeDefined()
    expect(find(files, 'phone/src/test/java/wearjs/phone/WearPhoneLinkRulesTest.kt')).toBeDefined()
  })

  it('hands the queued messages to a phone app that takes and acknowledges them', () => {
    const source = text(files, `${PHONE_SRC}WearPhoneLink.kt`)
    expect(source).toContain('var onQueued: (() -> Unit)? = null')
    expect(source).toContain('fun takeQueued(): List<WearPhoneLinkQueued>')
    expect(source).toContain('fun ackQueued(ids: Collection<String>)')
    expect(source).toContain('if (onMessage != null) drain(app) else if (added) onQueued?.invoke()')
    const rules = text(files, `${PHONE_SRC}WearPhoneLinkRules.kt`)
    expect(rules).toContain('\npackage wearjs.phone\n')
    expect(rules).toContain(
      'class WearPhoneLinkError(val code: WearErrorCode, val message: String)',
    )
  })

  it('keeps the callbacks that take the failure as text for the sample screen', () => {
    const source = text(files, `${PHONE_SRC}WearPhoneLink.kt`)
    expect(source).toContain(
      'fun send(message: JSONObject, done: (String?) -> Unit) = sendMessage(message) { done(it?.message) }',
    )
    expect(source).toContain(
      'fun sendMessage(message: JSONObject, done: (WearPhoneLinkError?) -> Unit)',
    )
    expect(source).toContain(
      'fun transferMessage(message: JSONObject, done: (WearPhoneLinkError?) -> Unit)',
    )
    expect(source).toContain(
      'fun publishContext(context: JSONObject, done: (WearPhoneLinkError?) -> Unit)',
    )
  })

  it('implements the wire format on the phone side', () => {
    const source = text(files, `${PHONE_SRC}WearPhoneLink.kt`)
    expect(source).toContain('class WearPhoneLinkService : WearableListenerService()')
    expect(source).toContain('WearPhoneLinkCodec.WATCH_CAPABILITY')
    expect(source).toContain('PutDataMapRequest.create(WearPhoneLinkCodec.PHONE_CONTEXT_PATH)')
    expect(source).toContain('WearPhoneLinkCodec.WATCH_CONTEXT_PATH')
    for (const member of [
      'onMessage',
      'onContext',
      'onReachabilityChange',
      'fun start',
      'fun stop',
      'fun send(',
      'fun updateContext(',
      'fun isReachable(',
    ]) {
      expect(source).toContain(member)
    }
    // One codec file for the watch, the phone module and a phone library: its package stays.
    expect(text(files, `${PHONE_CODEC_SRC}WearPhoneLinkCodec.kt`)).toContain('package wearjs.shell')
    expect(find(files, `${PHONE_SRC}WearPhoneLinkCodec.kt`)).toBeUndefined()
    expect(source).toContain('import wearjs.shell.WearPhoneLinkCodec')
  })

  it('queues a transfer to the watch at a unique urgent path', () => {
    const source = text(files, `${PHONE_SRC}WearPhoneLink.kt`)
    expect(source).toContain('fun transfer(message: JSONObject, done: (String?) -> Unit)')
    expect(source).toContain('WearPhoneLinkRules.payloadFailure("transfer", message)')
    expect(source).toContain(
      'WearPhoneLinkCodec.queuePath(WearPhoneLinkCodec.QUEUE_PHONE_PATH, WearPhoneLinkCodec.newQueueId())',
    )
    expect(source).toContain('"PhoneLink.transfer failed: ')
    expect(source.slice(source.indexOf('fun transferMessage('))).toContain('.setUrgent()')
  })

  it('handles the watch queue in the service and ignores deletions', () => {
    const source = text(files, `${PHONE_SRC}WearPhoneLink.kt`)
    expect(source).toContain(
      'WearPhoneLinkCodec.isUnder(path, WearPhoneLinkCodec.QUEUE_WATCH_PATH)',
    )
    expect(source).toContain('WearPhoneLink.receiveQueued(this, event.dataItem)')
    expect(source).toContain('if (event.type != DataEvent.TYPE_CHANGED) continue')
    expect(source).not.toContain('TYPE_DELETED')
    expect(source).toContain('Wearable.getDataClient(app).deleteDataItems(uri)')
    // The existing filter on /wearjs covers the queue path.
    expect(text(files, 'phone/src/main/AndroidManifest.xml')).toContain(
      'android:pathPrefix="/wearjs"',
    )
  })

  it('keeps messages in a persisted inbox until onMessage is set, then hands them over in order', () => {
    const source = text(files, `${PHONE_SRC}WearPhoneLink.kt`)
    expect(source).toContain('var onMessage: ((JSONObject) -> Unit)? = null\n    set(value) {')
    expect(source).toContain(
      'if (value != null) appContext?.let { app -> main.post { drain(app) } }',
    )
    expect(source).toContain('WearPhoneLinkInbox.fromJson(prefs.getString(KEY_INBOX, null))')
    expect(source).toContain('accept(app, WearPhoneLinkCodec.newQueueId(), message)')
    expect(source).toContain('val handler = onMessage ?: return')
    expect(source).toContain('inbox.remove(listOf(next.first))')
    expect(source).toContain('main.post { drain(app) }')
    // Live messages no longer reach onMessage directly.
    expect(source).not.toContain('onMessage?.invoke')
    // A handled message is stored nowhere: the latest one stays in memory only.
    expect(source).not.toContain('KEY_MESSAGE')
    expect(source).toContain('putString(KEY_CONTEXT, context.toString())')
  })

  it('deletes a queued message from the Data Layer only once it is written', () => {
    const source = text(files, `${PHONE_SRC}WearPhoneLink.kt`)
    expect(source).toContain('written = prefs.edit().putString(KEY_INBOX, inbox.toJson()).commit()')
    expect(source).toMatch(
      /if \(id != null && message != null && !accept\(app, id, message\)\) return\n\s+Wearable\.getDataClient\(app\)\.deleteDataItems\(uri\)/,
    )
  })

  it('has a button in the sample that queues a message', () => {
    const screen = text(files, `${PHONE_SRC}MainActivity.kt`)
    expect(screen).toContain('"Queue to watch"')
    expect(screen).toContain('put("kind", "queued").put("from", "phone").put("at", seconds())')
    expect(screen).toContain(
      'WearPhoneLink.transfer(message) { problem -> status = problem ?: "Queued" }',
    )
  })

  it('names both bundles in the release summary', () => {
    const lines = getPlatformDefinition('wearos').releaseSummary!({
      config: withPhone,
      plugins: workspacePlugins(),
    } as never)
    expect(lines.join('\n')).toContain(
      'platforms/wearos/app/build/outputs/bundle/release/app-release.aab',
    )
    expect(lines.join('\n')).toContain(
      'platforms/wearos/phone/build/outputs/bundle/release/phone-release.aab',
    )
  })
})

describe('phoneLink with an external phone app, Wear OS', () => {
  const files = generate({ ...withPhone, phoneLink: { phoneApp: 'external' } })

  it('keeps the watch side and writes no phone module', () => {
    expect(find(files, `${WATCH_SRC}WearPhoneLink.kt`)).toBeDefined()
    expect(find(files, `${WATCH_SRC}WearPhoneLinkCodec.kt`)).toBeDefined()
    expect(files.filter(f => f.path.startsWith('phone/'))).toEqual([])
    expect(text(files, 'settings.gradle')).not.toContain("include ':phone'")
  })

  it('names only the watch bundle in the release summary', () => {
    const summary = getPlatformDefinition('wearos').releaseSummary!({
      projectDir: '/p',
      platformDir: '/p/platforms/wearos',
      config: { ...withPhone, phoneLink: { phoneApp: 'external' } } as never,
      plugins: workspacePlugins(),
    })
    expect(summary.join('\n')).not.toContain('phone app bundle')
  })
})

describe('phoneLink run plan on Wear OS', () => {
  const adb = (...rows: string[]): string => ['List of devices attached', ...rows, ''].join('\n')
  const WATCH = 'adb-WATCH._adb-tls-connect._tcp device product:gw model:SM_R960 transport_id:2'
  const PHONE = 'PHONE123 device product:p model:Pixel transport_id:3'
  const EMULATOR = 'emulator-5554 device product:sdk model:sdk_gwear transport_id:1'

  const makeDeps = (devices: string, characteristics: Record<string, string>) => {
    const calls: { command: string; args: string[] }[] = []
    return {
      calls,
      deps: {
        runner: async (command: string, args: string[], options?: { cwd?: string }) => {
          calls.push({ command, args })
          // "gradle wrapper" creates the wrapper script that the next step runs.
          if (command === 'gradle' && args[0] === 'wrapper' && options?.cwd) {
            fs.writeFileSync(path.join(options.cwd, 'gradlew'), '#!/bin/sh\n')
          }
          return { code: 0 }
        },
        checker: () => true,
        capture: async (_command: string, args: string[]) => {
          if (args.includes('getprop')) {
            return { code: 0, stdout: `${characteristics[args[1]] ?? ''}\n` }
          }
          return { code: 0, stdout: devices }
        },
        freeDiskGb: () => 100,
      },
    }
  }

  const makeProject = (flag: boolean, extra: object = {}): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-phonelink-run-'))
    initProject({ projectDir: dir, appName: 'Phone App', appId: 'com.example.phoneapp' })
    fs.writeFileSync(path.join(dir, 'app/app.js'), 'console.log("x")\n')
    installWorkspacePlugins(dir)
    if (flag) writeConfig(dir, { ...loadConfig(dir), capabilities: { phoneLink: true }, ...extra })
    addPlatform(dir, 'wearos')
    return dir
  }

  const characteristics = {
    'adb-WATCH._adb-tls-connect._tcp': 'watch',
    'emulator-5554': 'emulator,watch',
    PHONE123: 'nosdcard,tablet',
  }

  it('installs the phone app on the phone and the watch app on the watch', async () => {
    const dir = makeProject(true)
    try {
      const { calls, deps } = makeDeps(adb(PHONE, WATCH), characteristics)
      const { executed } = await runPlatform(dir, 'wearos', deps, { device: true })
      expect(executed).toEqual(calls)
      expect(calls[0]).toEqual({ command: 'gradle', args: GRADLE_WRAPPER_ARGS })
      expect(calls[1]).toEqual({ command: './gradlew', args: ['assembleDebug'] })
      expect(calls[2].args).toEqual([
        '-s',
        'adb-WATCH._adb-tls-connect._tcp',
        'install',
        '-r',
        'app/build/outputs/apk/debug/app-debug.apk',
      ])
      expect(calls[3].args.slice(0, 2)).toEqual(['-s', 'adb-WATCH._adb-tls-connect._tcp'])
      expect(calls[4]).toEqual({
        command: 'adb',
        args: ['-s', 'PHONE123', 'install', '-r', 'phone/build/outputs/apk/debug/phone-debug.apk'],
      })
      expect(calls).toHaveLength(5)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('never picks the phone as the watch', async () => {
    const dir = makeProject(true)
    try {
      const { deps } = makeDeps(adb(PHONE), characteristics)
      await expect(runPlatform(dir, 'wearos', deps, { device: true })).rejects.toThrow(
        /No physical Wear OS watch/,
      )
      const none = makeDeps(adb(PHONE), characteristics)
      await expect(runPlatform(dir, 'wearos', none.deps)).rejects.toThrow(/No Wear OS device/)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('names each device when an emulator and a phone are attached', async () => {
    const dir = makeProject(true)
    try {
      const { calls, deps } = makeDeps(adb(PHONE, EMULATOR), characteristics)
      await runPlatform(dir, 'wearos', deps)
      expect(calls.map(c => c.args.slice(0, 2))).toEqual([
        ['wrapper', '--gradle-version'],
        ['assembleDebug'],
        ['-s', 'emulator-5554'],
        ['-s', 'emulator-5554'],
        ['-s', 'PHONE123'],
      ])
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('prints how to install the phone app when no phone is attached', async () => {
    const dir = makeProject(true)
    try {
      const { calls, deps } = makeDeps(adb(WATCH), characteristics)
      const { notes } = await runPlatform(dir, 'wearos', deps, { device: true })
      expect(calls[0].args).toEqual(GRADLE_WRAPPER_ARGS)
      expect(calls[1]).toEqual({ command: './gradlew', args: [':app:assembleDebug'] })
      expect(calls.map(call => call.command)).not.toContain('node')
      expect(notes).toEqual([NO_PHONE_NOTE])
      expect(NO_PHONE_NOTE).toContain('no Android phone is connected')
      expect(NO_PHONE_NOTE).toContain('phone/build/outputs/apk/debug/phone-debug.apk')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('installs no phone app and asks no device whether it is a phone with an external phone app', async () => {
    const dir = makeProject(true, { phoneLink: { phoneApp: 'external' } })
    try {
      const queries: string[][] = []
      const { calls, deps } = makeDeps(adb(EMULATOR), characteristics)
      const capture = deps.capture
      deps.capture = async (command, args) => {
        queries.push(args)
        return capture(command, args)
      }
      await runPlatform(dir, 'wearos', deps)
      expect(queries).toEqual([['devices', '-l']])
      expect(calls.map(c => c.args[0])).toEqual(['wrapper', 'assembleDebug', '-s', '-s'])
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('keeps the plan the same, with no extra query, when the capability is off', async () => {
    const dir = makeProject(false)
    try {
      const queries: string[][] = []
      const { calls, deps } = makeDeps(adb(EMULATOR), characteristics)
      const capture = deps.capture
      deps.capture = async (command, args) => {
        queries.push(args)
        return capture(command, args)
      }
      await runPlatform(dir, 'wearos', deps)
      expect(queries).toEqual([['devices', '-l']])
      expect(calls.map(c => c.args[0])).toEqual(['wrapper', 'assembleDebug', '-s', '-s'])
      expect(calls[2].args).toEqual(['-s', 'emulator-5554', 'install', '-r', APP_DEBUG_APK])
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('phoneLink capability through add and sync', () => {
  const makeProject = (): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-phonelink-'))
    initProject({ projectDir: dir, appName: 'Phone App', appId: 'com.example.phoneapp' })
    fs.writeFileSync(path.join(dir, 'app/app.js'), 'console.log("x")\n')
    installWorkspacePlugins(dir)
    return dir
  }
  const exists = (dir: string, file: string): boolean =>
    fs.existsSync(path.join(dir, 'platforms/wearos', file))

  it('adds the module when the flag is turned on and removes the managed files when it is turned off', () => {
    const dir = makeProject()
    try {
      addPlatform(dir, 'wearos')
      const managed = [
        'phone/build.gradle',
        'phone/src/main/AndroidManifest.xml',
        'phone/src/main/java/wearjs/phone/WearPhoneLink.kt',
        'phone/src/main/java/wearjs/shell/WearPhoneLinkCodec.kt',
        'phone/src/main/java/wearjs/phone/WearPhoneLinkRules.kt',
        'phone/src/main/res/values/wear.xml',
        'app/src/main/java/wearjs/shell/WearPhoneLink.kt',
        'app/src/main/java/wearjs/shell/WearPhoneLinkCodec.kt',
        'app/src/main/res/values/wear.xml',
        'app/src/main/res/raw/keep.xml',
      ]
      const scaffold = 'phone/src/main/java/wearjs/phone/MainActivity.kt'
      for (const file of [...managed, scaffold]) expect(exists(dir, file)).toBe(false)

      const config = loadConfig(dir)
      writeConfig(dir, { ...config, capabilities: { phoneLink: true } })
      syncProject(dir)
      for (const file of [...managed, scaffold]) expect(exists(dir, file)).toBe(true)
      expect(fs.readFileSync(path.join(dir, 'platforms/wearos/settings.gradle'), 'utf8')).toContain(
        "include ':phone'",
      )
      const generated = fs.readFileSync(
        path.join(dir, 'platforms/wearos/.wear/generated.json'),
        'utf8',
      )
      expect(generated).toContain('phone/build.gradle')
      expect(generated).not.toContain('phone/src/main/java/wearjs/phone/MainActivity.kt')

      writeConfig(dir, { ...config, capabilities: { phoneLink: false } })
      syncProject(dir)
      for (const file of managed) expect(exists(dir, file)).toBe(false)
      // The app-owned screen stays where the app left it.
      expect(exists(dir, scaffold)).toBe(true)
      expect(
        fs.readFileSync(path.join(dir, 'platforms/wearos/settings.gradle'), 'utf8'),
      ).not.toContain(':phone')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
