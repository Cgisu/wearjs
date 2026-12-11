import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import * as zlib from 'zlib'
import { initProject } from './commands/init'
import { addPlatform, platformContext } from './commands/add'
import { syncProject } from './commands/sync'
import { loadConfig, validateConfig, writeConfig, ConfigError } from './config'
import { getPlatformDefinition } from './platforms'
import { crc32, defaultIconPng, encodePng, inspectPng } from './platforms/icon'
import { GRADLE_WRAPPER_ARGS, gradleSteps } from './platforms/wearos'
import { spawnPlan } from './exec'
import { installWorkspacePlugins } from '../test/workspace-plugins'

const makeProject = (change?: (c: ReturnType<typeof loadConfig>) => void): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-store-'))
  initProject({ projectDir: dir, appName: 'My Watch App', appId: 'com.example.mywatch' })
  installWorkspacePlugins(dir)
  fs.writeFileSync(path.join(dir, 'app/app.js'), 'console.log("x")\n')
  if (change) {
    const config = loadConfig(dir)
    change(config)
    writeConfig(dir, config)
  }
  return dir
}

const generate = (dir: string, name: 'watchos' | 'wearos') => {
  const definition = getPlatformDefinition(name)
  return definition.generate(platformContext(dir, definition))
}

const text = (dir: string, name: 'watchos' | 'wearos', file: string): string => {
  const found = generate(dir, name).find(f => f.path === file)
  if (!found) {
    throw new Error(`missing generated file ${file}`)
  }
  return found.content.toString()
}

const solid = (width: number, height: number, colorType: 2 | 6): Buffer => {
  const png = encodePng(width, height, Buffer.alloc(width * height * 3))
  if (colorType === 2) {
    return png
  }
  // Hand-build an RGBA image of the same size.
  const bpp = 4
  const raw = Buffer.alloc((width * bpp + 1) * height)
  const ihdr = Buffer.from(png.subarray(8 + 8, 8 + 8 + 13))
  ihdr[9] = 6
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  return Buffer.concat([
    png.subarray(0, 8),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

describe('PNG encoder and inspector', () => {
  it('writes a valid 1024x1024 truecolor PNG without alpha', () => {
    const png = defaultIconPng()
    expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    let offset = 8
    const types: string[] = []
    let idat = Buffer.alloc(0)
    while (offset < png.length) {
      const length = png.readUInt32BE(offset)
      const type = png.toString('latin1', offset + 4, offset + 8)
      const body = png.subarray(offset + 4, offset + 8 + length)
      expect(png.readUInt32BE(offset + 8 + length)).toBe(crc32(body))
      types.push(type)
      if (type === 'IHDR') {
        expect(png.readUInt32BE(offset + 8)).toBe(1024)
        expect(png.readUInt32BE(offset + 12)).toBe(1024)
        expect(png[offset + 16]).toBe(8)
        expect(png[offset + 17]).toBe(2)
      }
      if (type === 'IDAT') {
        idat = Buffer.concat([idat, png.subarray(offset + 8, offset + 8 + length)])
      }
      offset += 12 + length
    }
    expect(types).toEqual(['IHDR', 'IDAT', 'IEND'])
    expect(zlib.inflateSync(idat).length).toBe((1024 * 3 + 1) * 1024)
  })

  it('is deterministic', () => {
    const rgb = Buffer.from([1, 2, 3, 4, 5, 6])
    expect(encodePng(2, 1, rgb).equals(encodePng(2, 1, rgb))).toBe(true)
    expect(defaultIconPng().equals(defaultIconPng())).toBe(true)
  })

  it('inspects size and alpha', () => {
    expect(inspectPng(defaultIconPng())).toEqual({ width: 1024, height: 1024, hasAlpha: false })
    expect(inspectPng(solid(16, 8, 2))).toEqual({ width: 16, height: 8, hasAlpha: false })
    expect(inspectPng(solid(16, 16, 6))?.hasAlpha).toBe(true)
    expect(inspectPng(Buffer.from('not a png at all, just some text bytes....'))).toBeUndefined()
  })
})

describe('config validation', () => {
  const base = { appId: 'com.example.app', appName: 'App', appDir: 'app' }

  it('accepts version, build and icon', () => {
    const config = validateConfig({ ...base, version: '2.1', build: 7, icon: 'art/icon.png' })
    expect(config).toMatchObject({ version: '2.1', build: 7, icon: 'art/icon.png' })
  })

  it('rejects malformed values', () => {
    for (const version of ['1.0.0.0', 'v1', '1..2', '', 1]) {
      expect(() => validateConfig({ ...base, version })).toThrow(/version/)
    }
    for (const build of [0, -1, 1.5, '3']) {
      expect(() => validateConfig({ ...base, build })).toThrow(/build/)
    }
    expect(() => validateConfig({ ...base, icon: '' })).toThrow(/icon/)
    expect(() => validateConfig({ ...base, icon: 3 })).toThrow(/icon/)
  })
})

describe('configured icon', () => {
  const withIcon = (png: Buffer | undefined): string => {
    const dir = makeProject(c => {
      c.icon = 'icon.png'
    })
    if (png) {
      fs.writeFileSync(path.join(dir, 'icon.png'), png)
    }
    return dir
  }

  it('is copied into each platform', () => {
    const custom = encodePng(1024, 1024, Buffer.alloc(1024 * 1024 * 3, 0x20))
    const dir = withIcon(custom)
    const watch = generate(dir, 'watchos').find(f => f.path.endsWith('AppIcon.appiconset/icon.png'))
    expect((watch?.content as Buffer).equals(custom)).toBe(true)
    const wear = generate(dir, 'wearos')
    const art = wear.find(f => f.path.endsWith('drawable-nodpi/ic_launcher_art.png'))
    expect((art?.content as Buffer).equals(custom)).toBe(true)
    const foreground = wear.find(f => f.path.endsWith('drawable/ic_launcher_foreground.xml'))
    expect(foreground?.content).toContain('<inset')
    expect(foreground?.content).toContain('@drawable/ic_launcher_art')
  })

  it('fails with a clear message when invalid', () => {
    expect(() => generate(withIcon(undefined), 'watchos')).toThrow(/cannot be read/)
    expect(() => generate(withIcon(Buffer.from('hello')), 'wearos')).toThrow(/not a PNG/)
    expect(() => generate(withIcon(solid(64, 64, 2)), 'watchos')).toThrow(/64x64.*1024x1024/)
    expect(() => generate(withIcon(solid(1024, 1024, 6)), 'wearos')).toThrow(/alpha/)
    expect(() => generate(withIcon(solid(64, 64, 2)), 'watchos')).toThrow(ConfigError)
  })
})

describe('watchOS store readiness', () => {
  it('ships an icon set and build settings', () => {
    const dir = makeProject()
    const files = generate(dir, 'watchos')
    const set = JSON.parse(text(dir, 'watchos', 'Assets.xcassets/AppIcon.appiconset/Contents.json'))
    expect(set).toEqual({
      images: [
        { filename: 'icon.png', idiom: 'universal', platform: 'watchos', size: '1024x1024' },
      ],
      info: { author: 'xcode', version: 1 },
    })
    expect(files.map(f => f.path)).toContain('Assets.xcassets/Contents.json')
    const png = files.find(f => f.path === 'Assets.xcassets/AppIcon.appiconset/icon.png')
    expect(inspectPng(png?.content as Buffer)).toEqual({
      width: 1024,
      height: 1024,
      hasAlpha: false,
    })
    const yml = text(dir, 'watchos', 'project.yml')
    expect(yml).toContain('- path: Assets.xcassets')
    expect(yml).toContain('ASSETCATALOG_COMPILER_APPICON_NAME: AppIcon')
    expect(yml).toContain('MARKETING_VERSION: "1.0.0"')
    expect(yml).toContain('CURRENT_PROJECT_VERSION: "1"')
    expect(yml).toContain('CFBundleShortVersionString: $(MARKETING_VERSION)')
    expect(yml).toContain('CFBundleVersion: $(CURRENT_PROJECT_VERSION)')
  })

  it('takes version and build from config', () => {
    const dir = makeProject(c => {
      c.version = '2.3.4'
      c.build = 12
    })
    const yml = text(dir, 'watchos', 'project.yml')
    expect(yml).toContain('MARKETING_VERSION: "2.3.4"')
    expect(yml).toContain('CURRENT_PROJECT_VERSION: "12"')
  })

  it('declares the required-reason APIs of each capability the shell code uses', () => {
    const manifest = (capabilities: Record<string, boolean>): string =>
      text(
        makeProject(c => {
          c.capabilities = capabilities
          c.watchos = { ...c.watchos, motionUsageDescription: 'Counts your steps.' }
        }),
        'watchos',
        'Resources/PrivacyInfo.xcprivacy',
      )
    const entries = (xml: string): Record<string, string[]> =>
      Object.fromEntries(
        [
          ...xml.matchAll(
            /<string>(NSPrivacyAccessedAPICategory\w+)<\/string>\s*<key>NSPrivacyAccessedAPITypeReasons<\/key>\s*<array>([\s\S]*?)<\/array>/g,
          ),
        ].map(match => [
          match[1],
          [...match[2].matchAll(/<string>([^<]+)<\/string>/g)].map(m => m[1]),
        ]),
      )
    // The snapshot's scroll tracker times a held scroll position with the system uptime.
    expect(entries(manifest({ storage: false }))).toEqual({
      NSPrivacyAccessedAPICategorySystemBootTime: ['35F9.1'],
    })
    expect(entries(manifest({ storage: true }))).toEqual({
      NSPrivacyAccessedAPICategorySystemBootTime: ['35F9.1'],
      NSPrivacyAccessedAPICategoryUserDefaults: ['CA92.1'],
    })
    // Notification categories are kept in user defaults.
    expect(entries(manifest({ storage: false, notifications: true }))).toEqual({
      NSPrivacyAccessedAPICategorySystemBootTime: ['35F9.1'],
      NSPrivacyAccessedAPICategoryUserDefaults: ['CA92.1'],
    })
    // Motion turns time-since-boot stamps into dates.
    expect(entries(manifest({ storage: false, motion: true }))).toEqual({
      NSPrivacyAccessedAPICategorySystemBootTime: ['35F9.1', '8FFB.1'],
    })
  })

  it('gives the companion iPhone app its own manifest', () => {
    const dir = makeProject(c => {
      c.capabilities = { phoneLink: true, storage: false }
    })
    const companion = text(dir, 'watchos', 'Companion/PrivacyInfo.xcprivacy')
    expect(companion).toContain('<string>NSPrivacyAccessedAPICategoryUserDefaults</string>')
    expect(companion).toContain('<string>CA92.1</string>')
    expect(companion).not.toContain('SystemBootTime')
    const without = generate(makeProject(), 'watchos').map(file => file.path)
    expect(without).not.toContain('Companion/PrivacyInfo.xcprivacy')
  })

  it('declares UserDefaults use only when storage is on', () => {
    const on = text(makeProject(), 'watchos', 'Resources/PrivacyInfo.xcprivacy')
    for (const key of [
      'NSPrivacyTracking',
      'NSPrivacyTrackingDomains',
      'NSPrivacyCollectedDataTypes',
      'NSPrivacyAccessedAPITypes',
    ]) {
      expect(on).toContain(`<key>${key}</key>`)
    }
    expect(on).toMatch(/<key>NSPrivacyTracking<\/key>\s*<false\/>/)
    expect(on).toContain('NSPrivacyAccessedAPICategoryUserDefaults')
    expect(on).toContain('<string>CA92.1</string>')
    const off = text(
      makeProject(c => {
        c.capabilities = { storage: false }
      }),
      'watchos',
      'Resources/PrivacyInfo.xcprivacy',
    )
    expect(off).not.toContain('UserDefaults')
  })
})

describe('Wear OS store readiness', () => {
  it('targets API 36 with AGP 9.5.3, Kotlin 2.5.0 and Gradle 9.8.1', () => {
    const dir = makeProject()
    const gradle = text(dir, 'wearos', 'app/build.gradle')
    // Compose for Wear OS 1.7.2 compiles against API 37; the target is 36 (Wear OS 6).
    expect(gradle).toContain('compileSdk = 37')
    expect(gradle).toContain('targetSdk = 36')
    expect(gradle).toContain('versionCode = 1')
    expect(gradle).toContain("versionName = '1.0.0'")
    expect(gradle).toContain("androidx.core:core-splashscreen:1.2.0'")
    const root = text(dir, 'wearos', 'build.gradle')
    expect(root).toContain("'com.android.application' version '9.5.3'")
    expect(root).toContain("'org.jetbrains.kotlin.plugin.compose' version '2.5.0'")
    // AGP compiles Kotlin itself: no Kotlin Android plugin and no kotlinOptions.
    for (const script of [root, gradle]) {
      expect(script).not.toContain('org.jetbrains.kotlin.android')
      expect(script).not.toContain('kotlinOptions')
    }
    expect(gradle).toContain('targetCompatibility = JavaVersion.VERSION_17')
    expect(text(dir, 'wearos', 'gradle/wrapper/gradle-wrapper.properties')).toContain(
      'distributionUrl=https\\://services.gradle.org/distributions/gradle-9.8.1-bin.zip',
    )
  })

  it('keeps SDK overrides and takes version from config', () => {
    const dir = makeProject(c => {
      c.version = '3.1'
      c.build = 9
      c.wearos = { targetSdkVersion: 35, minSdkVersion: 33 }
    })
    const gradle = text(dir, 'wearos', 'app/build.gradle')
    expect(gradle).toContain('compileSdk = 37')
    expect(gradle).toContain('targetSdk = 35')
    expect(gradle).toContain('minSdk = 33')
    expect(gradle).toContain('versionCode = 9')
    expect(gradle).toContain("versionName = '3.1'")
  })

  it('ships adaptive icons, manifest attributes and the splash theme', () => {
    const dir = makeProject()
    const res = 'app/src/main/res'
    for (const name of ['ic_launcher', 'ic_launcher_round']) {
      const xml = text(dir, 'wearos', `${res}/mipmap-anydpi-v26/${name}.xml`)
      expect(xml).toContain('<adaptive-icon')
      expect(xml).toContain('@color/ic_launcher_background')
      expect(xml).toContain('@drawable/ic_launcher_foreground')
    }
    expect(text(dir, 'wearos', `${res}/values/ic_launcher_background.xml`)).toContain('#000000')
    expect(text(dir, 'wearos', `${res}/drawable/ic_launcher_foreground.xml`)).toContain('<vector')
    const manifest = text(dir, 'wearos', 'app/src/main/AndroidManifest.xml')
    expect(manifest).toContain('android:icon="@mipmap/ic_launcher"')
    expect(manifest).toContain('android:roundIcon="@mipmap/ic_launcher_round"')
    // Without it the app is laid out left to right in a right-to-left language
    // (developer.android.com/guide/topics/manifest/application-element#supportsrtl).
    expect(manifest).toContain('android:supportsRtl="true"')
    // A text takes its direction from its own content, so an English string keeps
    // its order on a mirrored screen.
    const screen = text(dir, 'wearos', 'app/src/main/java/wearjs/shell/RenderTreeScreen.kt')
    expect(screen).toContain('copy(textDirection = TextDirection.Content)')
    // Every theme the screen opens, the picker's surface included.
    expect(
      screen.match(/MaterialTheme\(colorScheme = [\w.()]+, typography = contentDirection\)/g),
    ).toHaveLength(3)
    expect(screen).not.toMatch(/MaterialTheme\(colorScheme = [\w.()]+\) \{/)
    expect(manifest).toContain('android:theme="@style/Theme.App.Starting"')
    const themes = text(dir, 'wearos', `${res}/values/themes.xml`)
    expect(themes).toContain('parent="Theme.SplashScreen"')
    expect(themes).toContain('windowSplashScreenBackground">@android:color/black')
    expect(themes).toContain('windowSplashScreenAnimatedIcon">@drawable/splash_screen')
    const splash = text(dir, 'wearos', `${res}/drawable/splash_screen.xml`)
    expect(splash).toContain('android:drawable="@mipmap/ic_launcher"')
    expect(splash).toContain('android:width="48dp"')
    expect(themes).toContain('postSplashScreenTheme">@style/Theme.App')
    expect(themes).toContain('name="Theme.App" parent="@android:style/Theme.DeviceDefault"')
    const main = text(dir, 'wearos', 'app/src/main/java/wearjs/shell/MainActivity.kt')
    expect(main.indexOf('installSplashScreen()')).toBeGreaterThan(0)
    expect(main.indexOf('installSplashScreen()')).toBeLessThan(
      main.indexOf('super.onCreate(savedInstanceState)'),
    )
  })

  it('avoids list removeFirst/removeLast in Kotlin templates', () => {
    const dir = makeProject()
    for (const file of generate(dir, 'wearos').filter(f => f.path.endsWith('.kt'))) {
      expect(file.content.toString()).not.toMatch(/\.remove(First|Last)\(/)
    }
  })

  it('creates the Gradle wrapper at the pinned version and checksum before the first build', async () => {
    const dir = makeProject()
    addPlatform(dir, 'wearos')
    const definition = getPlatformDefinition('wearos')
    const ctx = platformContext(dir, definition)
    const wrapperStep = {
      command: 'gradle',
      args: [
        'wrapper',
        '--gradle-version',
        '9.8.1',
        '--gradle-distribution-sha256-sum',
        'dce76f55f8e251a3a1f130eb120f30b3d271de2b76c9b0729d316b5a1b6dc01f',
      ],
    }
    expect(GRADLE_WRAPPER_ARGS).toEqual(wrapperStep.args)
    expect(definition.buildCommands(ctx)).toEqual([
      wrapperStep,
      { command: './gradlew', args: ['assembleDebug'] },
    ])
    const capture = async () => ({
      code: 0,
      stdout: 'List of devices attached\nemulator-5554\tdevice\n',
    })
    const plan = await definition.runCommands(ctx, { capture })
    expect(plan.slice(0, 2)).toEqual([
      wrapperStep,
      { command: './gradlew', args: ['assembleDebug'] },
    ])
    // The system Gradle stays a tool "wear doctor" checks: it creates the wrapper.
    expect(definition.tools.map(t => t.command)).toContain('gradle')
  })

  it('takes the checksum from the CLI, not from the properties file on disk', () => {
    const dir = makeProject()
    addPlatform(dir, 'wearos')
    const definition = getPlatformDefinition('wearos')
    const ctx = platformContext(dir, definition)
    fs.mkdirSync(path.join(ctx.platformDir, 'gradle/wrapper'), { recursive: true })
    fs.writeFileSync(
      path.join(ctx.platformDir, 'gradle/wrapper/gradle-wrapper.properties'),
      `distributionSha256Sum=${'0'.repeat(64)}\n`,
    )
    expect(definition.buildCommands(ctx)[0]?.args).toEqual(GRADLE_WRAPPER_ARGS)
    expect(GRADLE_WRAPPER_ARGS.join(' ')).not.toContain('0'.repeat(64))
  })

  it('runs an existing wrapper with no wrapper step', async () => {
    const dir = makeProject()
    addPlatform(dir, 'wearos')
    const definition = getPlatformDefinition('wearos')
    const ctx = platformContext(dir, definition)
    fs.mkdirSync(ctx.platformDir, { recursive: true })
    fs.writeFileSync(path.join(ctx.platformDir, 'gradlew'), '#!/bin/sh\n')
    expect(definition.buildCommands(ctx)).toEqual([
      { command: './gradlew', args: ['assembleDebug'] },
    ])
    const capture = async () => ({
      code: 0,
      stdout: 'List of devices attached\nemulator-5554\tdevice\n',
    })
    const plan = await definition.runCommands(ctx, { capture })
    expect(plan.map(step => step.command)).toEqual(['./gradlew', 'adb', 'adb'])
  })

  it('runs gradlew.bat on Windows, with arguments the command shell check accepts', () => {
    const dir = makeProject()
    addPlatform(dir, 'wearos')
    const ctx = platformContext(dir, getPlatformDefinition('wearos'))
    expect(gradleSteps(ctx, ['assembleDebug'], 'win32')).toEqual([
      { command: 'gradle', args: GRADLE_WRAPPER_ARGS },
      { command: './gradlew.bat', args: ['assembleDebug'] },
    ])
    expect(() => spawnPlan('gradle.bat', GRADLE_WRAPPER_ARGS, 'win32')).not.toThrow()
    fs.mkdirSync(ctx.platformDir, { recursive: true })
    fs.writeFileSync(path.join(ctx.platformDir, 'gradlew.bat'), '@echo off\r\n')
    expect(gradleSteps(ctx, ['assembleDebug'], 'win32')).toEqual([
      { command: './gradlew.bat', args: ['assembleDebug'] },
    ])
  })
})

describe('sync with the new managed files', () => {
  it('lists them and rewrites nothing on a second sync', () => {
    const dir = makeProject()
    addPlatform(dir, 'watchos')
    addPlatform(dir, 'wearos')
    syncProject(dir)
    const list = (name: string): string[] =>
      JSON.parse(fs.readFileSync(path.join(dir, `platforms/${name}/.wear/generated.json`), 'utf8'))
        .files
    expect(list('watchos')).toEqual(
      expect.arrayContaining([
        'Assets.xcassets/Contents.json',
        'Assets.xcassets/AppIcon.appiconset/Contents.json',
        'Assets.xcassets/AppIcon.appiconset/icon.png',
        'Resources/PrivacyInfo.xcprivacy',
      ]),
    )
    expect(list('wearos')).toEqual(
      expect.arrayContaining([
        'gradle/wrapper/gradle-wrapper.properties',
        'app/src/main/res/values/themes.xml',
        'app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml',
        'app/src/main/res/mipmap-anydpi-v26/ic_launcher_round.xml',
        'app/src/main/res/drawable/ic_launcher_foreground.xml',
      ]),
    )
    expect(syncProject(dir).flatMap(r => r.refreshed)).toEqual([])
  })
})
