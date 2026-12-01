import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { addPlatform } from './commands/add'
import { initProject } from './commands/init'
import { syncProject } from './commands/sync'
import { runPlatform } from './commands/vendor'
import { loadConfig, writeConfig } from './config'
import { getPlatformDefinition } from './platforms'
import { NO_PHONE_NOTE, phoneVersionCode } from './platforms/wearos'

const base = { appId: 'com.example.a', appName: 'A', appDir: 'app' }
const withPhone = { ...base, capabilities: { phoneLink: true } }

type Files = ReturnType<ReturnType<typeof getPlatformDefinition>['generate']>

const generate = (config: object): Files =>
  getPlatformDefinition('wearos').generate({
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

const WATCH_SRC = 'app/src/main/java/wearjs/shell/'
const PHONE_SRC = 'phone/src/main/java/wearjs/phone/'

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
    expect(runtime).toContain('"PhoneLink" to "phoneLink"')
    expect(getPlatformDefinition('wearos').releaseSummary!({ config: base } as never)).toEqual([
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
    expect(source).toContain('WearPhoneLinkCodec.UNREACHABLE')
    expect(source).toContain('"PhoneLink.send failed: ')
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

  it('registers the handler and hooks the phases of the activity', () => {
    const runtime = text(files, 'WearRuntime.kt')
    expect(runtime).toContain('registerPhoneLinkPlugin()')
    expect(runtime).toContain('WearPhoneLinkSource(')
    expect(runtime).toContain('emitPluginEvent("PhoneLink", event, dataJson)')
    expect(runtime).toContain('registerPlugin("PhoneLink")')
    expect(runtime).toContain('phoneLinkSource.onPhase(phase)')
    expect(runtime).toContain('phoneLinkSource.detach()')
    expect(runtime).not.toContain('"PhoneLink" to "phoneLink"')
  })

  it('carries the payload check and its messages in the codec, with JVM tests', () => {
    const codec = text(files, `${WATCH_SRC}WearPhoneLinkCodec.kt`)
    expect(codec).toContain('const val MESSAGE_PATH = "/wearjs/message"')
    expect(codec).toContain('const val WATCH_CONTEXT_PATH = "/wearjs/context/watch"')
    expect(codec).toContain('const val PHONE_CONTEXT_PATH = "/wearjs/context/phone"')
    expect(codec).toContain('const val WATCH_CAPABILITY = "wearjs_watch"')
    expect(codec).toContain('const val PHONE_CAPABILITY = "wearjs_phone"')
    expect(codec).toContain('const val MAX_PAYLOAD_BYTES = 65536')
    expect(codec).toContain('"PhoneLink.$method needs a $what that is a JSON object"')
    expect(codec).toContain(
      '"PhoneLink.$method failed: the $what is $size bytes as JSON; the limit is $MAX_PAYLOAD_BYTES"',
    )
    expect(codec).toContain(
      'const val UNREACHABLE = "PhoneLink.send failed: the phone is not reachable"',
    )
    const test = text(files, 'WearPhoneLinkCodecTest.kt')
    expect(test).toContain('theLimitIsInBytesOfUtf8JsonAndAnObjectAtTheLimitPasses')
    expect(test).toContain('aNearbyNodeIsChosenBeforeOthersAndNoNodeGivesNull')
  })
})

describe('phoneLink capability on, Wear OS phone module', () => {
  const files = generate(withPhone)

  it('is part of the Gradle build', () => {
    expect(text(files, 'settings.gradle')).toContain("include ':app'\ninclude ':phone'")
  })

  it('has the watch application id, its own namespace and a phone minSdk', () => {
    const gradle = text(files, 'phone/build.gradle')
    expect(gradle).toContain("applicationId 'com.example.a'")
    expect(gradle).toContain("namespace 'com.example.a.phone'")
    expect(gradle).toContain('minSdk 26')
    expect(gradle).toContain("id 'com.android.application'")
    expect(gradle).toContain("implementation 'androidx.compose.material3:material3'")
    expect(gradle).toContain(
      "implementation 'com.google.android.gms:play-services-wearable:20.0.1'",
    )
    expect(gradle).toContain("kotlinCompilerExtensionVersion '1.5.14'")
    const watch = text(files, 'app/build.gradle')
    expect(watch).toContain("applicationId 'com.example.a'")
    // The same targets as the watch module.
    expect(gradle.match(/compileSdk \d+/)![0]).toBe(watch.match(/compileSdk \d+/)![0])
    expect(gradle.match(/targetSdk \d+/)![0]).toBe(watch.match(/targetSdk \d+/)![0])
  })

  it('signs a release with the same keystore.properties as the watch module', () => {
    const gradle = text(files, 'phone/build.gradle')
    const watch = text(files, 'app/build.gradle')
    for (const line of [
      "def keystorePropertiesFile = rootProject.file('keystore.properties')",
      "storeFile rootProject.file(keystoreProperties['storeFile'])",
      'signingConfig signingConfigs.release',
    ]) {
      expect(gradle).toContain(line)
      expect(watch).toContain(line)
    }
  })

  it('keeps the phone version code apart from the watch build number', () => {
    expect(text(files, 'phone/build.gradle')).toContain('versionCode 1000000001')
    expect(text(files, 'app/build.gradle')).toContain('versionCode 1\n')
    expect(phoneVersionCode(7)).toBe(1000000007)
    const built = generate({ ...withPhone, build: 42 })
    expect(text(built, 'phone/build.gradle')).toContain('versionCode 1000000042')
    expect(text(built, 'app/build.gradle')).toContain('versionCode 42\n')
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
    for (const name of ['WearPhoneLinkCodec.kt', 'WearPhoneLink.kt']) {
      expect(find(files, `${PHONE_SRC}${name}`)!.scaffold).toBeFalsy()
    }
    const screen = find(files, `${PHONE_SRC}MainActivity.kt`)!
    expect(screen.scaffold).toBe(true)
    const text_ = screen.content.toString()
    expect(text_).toContain('"Send to watch"')
    expect(text_).toContain('"Update context"')
    expect(text_).toContain('put("kind", "ping").put("from", "phone").put("at", seconds())')
    expect(text_).toContain('put("phoneTime", seconds())')
    expect(text_).not.toContain('Generated by wear.js')
    expect(find(files, 'phone/src/test/java/wearjs/phone/WearPhoneLinkCodecTest.kt')).toBeDefined()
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
    expect(text(files, `${PHONE_SRC}WearPhoneLinkCodec.kt`)).toContain('package wearjs.phone')
  })

  it('names both bundles in the release summary', () => {
    const lines = getPlatformDefinition('wearos').releaseSummary!({ config: withPhone } as never)
    expect(lines.join('\n')).toContain(
      'platforms/wearos/app/build/outputs/bundle/release/app-release.aab',
    )
    expect(lines.join('\n')).toContain(
      'platforms/wearos/phone/build/outputs/bundle/release/phone-release.aab',
    )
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
        runner: async (command: string, args: string[]) => {
          calls.push({ command, args })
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

  const makeProject = (flag: boolean): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-phonelink-run-'))
    initProject({ projectDir: dir, appName: 'Phone App', appId: 'com.example.phoneapp' })
    fs.writeFileSync(path.join(dir, 'app/app.js'), 'console.log("x")\n')
    if (flag) writeConfig(dir, { ...loadConfig(dir), capabilities: { phoneLink: true } })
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
      expect(calls[0]).toEqual({ command: 'gradle', args: ['assembleDebug'] })
      expect(calls[1].args).toEqual([
        '-s',
        'adb-WATCH._adb-tls-connect._tcp',
        'install',
        '-r',
        'app/build/outputs/apk/debug/app-debug.apk',
      ])
      expect(calls[2].args.slice(0, 2)).toEqual(['-s', 'adb-WATCH._adb-tls-connect._tcp'])
      expect(calls[3]).toEqual({
        command: 'adb',
        args: ['-s', 'PHONE123', 'install', '-r', 'phone/build/outputs/apk/debug/phone-debug.apk'],
      })
      expect(calls).toHaveLength(4)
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
      expect(calls[0].args).toEqual([':app:assembleDebug'])
      expect(calls.map(call => call.command)).not.toContain('node')
      expect(notes).toEqual([NO_PHONE_NOTE])
      expect(NO_PHONE_NOTE).toContain('no Android phone is connected')
      expect(NO_PHONE_NOTE).toContain('phone/build/outputs/apk/debug/phone-debug.apk')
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
      expect(calls.map(c => c.args[0])).toEqual(['installDebug', 'shell'])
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
        'phone/src/main/java/wearjs/phone/WearPhoneLinkCodec.kt',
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
