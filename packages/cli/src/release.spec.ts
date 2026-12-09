import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { initProject } from './commands/init'
import { addPlatform, platformContext } from './commands/add'
import { syncProject } from './commands/sync'
import { runBuild } from './commands/build'
import { runPlatform } from './commands/vendor'
import { loadConfig, validateConfig, writeConfig, ConfigError } from './config'
import { getPlatformDefinition } from './platforms'
import { parallelJobsArgs, watchAppBundleId } from './platforms/watchos'
import { GRADLE_WRAPPER_ARGS } from './platforms/wearos'

type WatchosConfig = NonNullable<ReturnType<typeof loadConfig>['watchos']>

const makeProject = (watchos?: WatchosConfig): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-release-'))
  initProject({ projectDir: dir, appName: 'My Watch App', appId: 'com.example.MyWatch' })
  fs.writeFileSync(path.join(dir, 'app/app.js'), 'console.log("x")\n')
  if (watchos) {
    writeConfig(dir, { ...loadConfig(dir), watchos })
  }
  return dir
}

const generated = (dir: string, name: 'watchos' | 'wearos', file: string): string => {
  const definition = getPlatformDefinition(name)
  const found = definition.generate(platformContext(dir, definition)).find(f => f.path === file)
  if (!found) {
    throw new Error(`missing generated file ${file}`)
  }
  return found.content.toString()
}

/** The lines of one top-level target, scheme or section of project.yml. */
const block = (yml: string, header: string): string => {
  const lines = yml.split('\n')
  const start = lines.findIndex(line => line === `  ${header}:`)
  if (start < 0) {
    throw new Error(`no ${header} in project.yml`)
  }
  const rest = lines.slice(start + 1)
  const end = rest.findIndex(line => /^ {0,2}[^\s#]/.test(line))
  return rest.slice(0, end < 0 ? undefined : end).join('\n')
}

const recorder = (env: Record<string, string | undefined> = {}) => {
  const calls: { command: string; args: string[]; cwd?: string }[] = []
  return {
    calls,
    env,
    deps: {
      runner: async (command: string, args: string[], options?: { cwd?: string }) => {
        calls.push({ command, args, cwd: options?.cwd })
        // "gradle wrapper" creates the wrapper script that the next step runs.
        if (command === 'gradle' && args[0] === 'wrapper' && options?.cwd) {
          fs.writeFileSync(path.join(options.cwd, 'gradlew'), '#!/bin/sh\n')
        }
        return { code: 0 }
      },
      checker: () => true,
      hostPlatform: 'darwin' as const,
      capture: async () => ({ code: 0, stdout: '' }),
      freeDiskGb: () => 100,
    },
  }
}

describe('watchOS project shape', () => {
  it('has a watch app and an iOS container that embeds it', () => {
    const yml = generated(makeProject(), 'watchos', 'project.yml')
    const watch = block(yml, 'MyWatchApp')
    expect(watch).toContain('type: application\n')
    expect(watch).toContain('platform: watchOS')
    expect(watch).toContain('PRODUCT_BUNDLE_IDENTIFIER: com.example.mywatch.watchkitapp')
    expect(watch).toContain('WKWatchOnly: true')

    const container = block(yml, 'MyWatchAppContainer')
    expect(container).toContain('type: application.watchapp2-container')
    expect(container).toContain('platform: iOS')
    expect(container).toContain("deploymentTarget: '16.0'")
    expect(container).toContain('dependencies:\n      - target: MyWatchApp')
    expect(container).toContain('PRODUCT_BUNDLE_IDENTIFIER: com.example.mywatch\n')
    expect(container).toContain('PRODUCT_NAME: MyWatchApp')
    expect(container).toContain('MARKETING_VERSION: "1.0.0"')
    expect(container).toContain('CURRENT_PROJECT_VERSION: "1"')
    expect(container).toContain('GENERATE_INFOPLIST_FILE: YES')
    expect(container).toContain('INFOPLIST_KEY_CFBundleDisplayName: "My Watch App"')
    expect(container).not.toContain('sources:')
    expect(container).not.toContain('DEVELOPMENT_TEAM')
  })

  it('derives every identifier from a configured bundle id', () => {
    const dir = makeProject({ bundleId: 'com.acme.watch', teamId: 'ABCDE12345' })
    const yml = generated(dir, 'watchos', 'project.yml')
    expect(block(yml, 'MyWatchApp')).toContain(
      'PRODUCT_BUNDLE_IDENTIFIER: com.acme.watch.watchkitapp',
    )
    const container = block(yml, 'MyWatchAppContainer')
    expect(container).toContain('PRODUCT_BUNDLE_IDENTIFIER: com.acme.watch\n')
    expect(container).toContain('DEVELOPMENT_TEAM: ABCDE12345')
    expect(block(yml, 'MyWatchAppUITests')).toContain(
      'PRODUCT_BUNDLE_IDENTIFIER: com.acme.watch.uitests',
    )
    expect(watchAppBundleId(platformContext(dir, getPlatformDefinition('watchos')))).toBe(
      'com.acme.watch.watchkitapp',
    )
  })

  it('keeps the UI test identifier and the existing scheme on the watch app', () => {
    const yml = generated(makeProject(), 'watchos', 'project.yml')
    expect(block(yml, 'MyWatchAppUITests')).toContain(
      'PRODUCT_BUNDLE_IDENTIFIER: com.example.mywatch.uitests',
    )
    const scheme = block(yml, 'MyWatchApp').includes('schemes') ? '' : yml.split('\nschemes:\n')[1]
    expect(scheme).toContain('  MyWatchApp:\n    build:\n      targets:\n        MyWatchApp: all')
    expect(scheme).toContain(
      '  MyWatchAppContainer:\n    build:\n      targets:\n        MyWatchAppContainer: all',
    )
  })

  it('declares that the app uses no non-exempt encryption unless configured', () => {
    const off = generated(makeProject(), 'watchos', 'project.yml')
    expect(block(off, 'MyWatchApp')).toContain('ITSAppUsesNonExemptEncryption: false')
    expect(block(off, 'MyWatchAppContainer')).toContain(
      'INFOPLIST_KEY_ITSAppUsesNonExemptEncryption: NO',
    )
    const on = generated(makeProject({ usesNonExemptEncryption: true }), 'watchos', 'project.yml')
    expect(block(on, 'MyWatchApp')).toContain('ITSAppUsesNonExemptEncryption: true')
    expect(block(on, 'MyWatchAppContainer')).toContain(
      'INFOPLIST_KEY_ITSAppUsesNonExemptEncryption: YES',
    )
  })

  it('launches the watch app, not the container, on a simulator and a device', async () => {
    const dir = makeProject({ teamId: 'ABCDE12345' })
    addPlatform(dir, 'watchos')
    const simulators = JSON.stringify({
      devices: {
        'com.apple.CoreSimulator.SimRuntime.watchOS-26-2': [
          { udid: 'WATCH-1', name: 'Watch', state: 'Booted', isAvailable: true },
        ],
      },
    })
    const sim = recorder()
    await runPlatform(dir, 'watchos', {
      ...sim.deps,
      capture: async () => ({ code: 0, stdout: simulators }),
    })
    expect(sim.calls.find(c => c.args[0] === 'simctl' && c.args[1] === 'launch')!.args).toEqual([
      'simctl',
      'launch',
      'WATCH-1',
      'com.example.mywatch.watchkitapp',
    ])

    const devices = JSON.stringify({
      result: {
        devices: [
          {
            identifier: 'CORE-WATCH',
            hardwareProperties: { platform: 'watchOS', udid: 'UDID-WATCH', reality: 'physical' },
            deviceProperties: { name: 'Watch', developerModeStatus: 'enabled' },
            connectionProperties: { tunnelState: 'connected', pairingState: 'paired' },
          },
        ],
      },
    })
    const real = recorder()
    await runPlatform(
      dir,
      'watchos',
      { ...real.deps, capture: async () => ({ code: 0, stdout: devices }) },
      { device: true },
    )
    const launch = real.calls.find(c => c.args.includes('launch'))!
    expect(launch.args[launch.args.length - 1]).toBe('com.example.mywatch.watchkitapp')
  })
})

describe('wear build watchos --release', () => {
  const projectWithTeam = (): string => {
    const dir = makeProject({ teamId: 'ABCDE12345' })
    addPlatform(dir, 'watchos')
    return dir
  }
  const keyEnv = {
    WEAR_ASC_KEY_PATH: '/keys/AuthKey_ABC.p8',
    WEAR_ASC_KEY_ID: 'KEYID12345',
    WEAR_ASC_ISSUER_ID: '00000000-0000-0000-0000-000000000000',
  }

  it('archives the container for iOS, writes export options, and exports', async () => {
    const dir = projectWithTeam()
    const { calls, deps, env } = recorder()
    const result = await runBuild(dir, 'watchos', { release: true, env }, deps)

    const archive = 'build/release/MyWatchApp.xcarchive'
    expect(calls.map(c => [c.command, c.args])).toEqual([
      ['xcodegen', ['generate']],
      [
        'xcodebuild',
        [
          'archive',
          '-project',
          'MyWatchApp.xcodeproj',
          '-scheme',
          'MyWatchAppContainer',
          '-configuration',
          'Release',
          '-destination',
          'generic/platform=iOS',
          '-archivePath',
          archive,
          ...parallelJobsArgs(),
          '-allowProvisioningUpdates',
          'DEVELOPMENT_TEAM=ABCDE12345',
          'CODE_SIGN_STYLE=Automatic',
        ],
      ],
      [
        'xcodebuild',
        [
          '-exportArchive',
          '-archivePath',
          archive,
          '-exportPath',
          'build/release/export',
          '-exportOptionsPlist',
          'build/release/ExportOptions.plist',
          '-allowProvisioningUpdates',
        ],
      ],
    ])
    expect(calls.every(c => c.cwd === path.join(dir, 'platforms/watchos'))).toBe(true)
    expect(result.summary.join('\n')).toMatch(/build\/release\/export/)
    expect(result.summary.join('\n')).toMatch(/Transporter/)
  })

  it('writes export options for app-store-connect', async () => {
    const dir = projectWithTeam()
    const { deps, env } = recorder()
    await runBuild(dir, 'watchos', { release: true, env }, deps)
    const plist = fs.readFileSync(
      path.join(dir, 'platforms/watchos/build/release/ExportOptions.plist'),
      'utf8',
    )
    const pairs = Object.fromEntries(
      [...plist.matchAll(/<key>(\w+)<\/key>\s*<string>([^<]*)<\/string>/g)].map(m => [m[1], m[2]]),
    )
    expect(pairs).toEqual({
      method: 'app-store-connect',
      destination: 'export',
      signingStyle: 'automatic',
      teamID: 'ABCDE12345',
    })
  })

  it('passes the App Store Connect API key to both xcodebuild commands', async () => {
    const dir = projectWithTeam()
    const { calls, deps } = recorder()
    await runBuild(dir, 'watchos', { release: true, env: keyEnv }, deps)
    const flags = [
      '-authenticationKeyPath',
      '/keys/AuthKey_ABC.p8',
      '-authenticationKeyID',
      'KEYID12345',
      '-authenticationKeyIssuerID',
      '00000000-0000-0000-0000-000000000000',
    ]
    const xcodebuild = calls.filter(c => c.command === 'xcodebuild')
    expect(xcodebuild).toHaveLength(2)
    for (const call of xcodebuild) {
      const at = call.args.indexOf('-authenticationKeyPath')
      expect(call.args.slice(at, at + 6)).toEqual(flags)
    }
  })

  it.each([
    [['WEAR_ASC_KEY_ID', 'WEAR_ASC_ISSUER_ID'], ['WEAR_ASC_KEY_PATH']],
    [['WEAR_ASC_KEY_PATH'], ['WEAR_ASC_KEY_ID', 'WEAR_ASC_ISSUER_ID']],
  ])('fails naming the missing variables when only some are set', async (missing, set) => {
    const dir = projectWithTeam()
    const { calls, deps } = recorder()
    const env = Object.fromEntries(set.map(name => [name, 'secret-value']))
    const error = await runBuild(dir, 'watchos', { release: true, env }, deps).catch(
      (e: Error) => e,
    )
    expect(error).toBeInstanceOf(Error)
    const message = (error as Error).message
    expect(message).toContain(`missing: ${missing.join(', ')}`)
    expect(message).not.toContain('secret-value')
    expect(calls).toHaveLength(0)
  })

  it('needs the team id', async () => {
    const dir = makeProject()
    addPlatform(dir, 'watchos')
    const { calls, deps, env } = recorder()
    await expect(runBuild(dir, 'watchos', { release: true, env }, deps)).rejects.toThrow(/teamId/)
    expect(calls).toHaveLength(0)
  })

  it('rejects --device and --dev together with --release', async () => {
    const dir = projectWithTeam()
    const { calls, deps, env } = recorder()
    await expect(
      runBuild(dir, 'watchos', { release: true, device: true, env }, deps),
    ).rejects.toThrow(/--release cannot be combined with --device/)
    await expect(runBuild(dir, 'watchos', { release: true, dev: true, env }, deps)).rejects.toThrow(
      /--release cannot be combined with --dev/,
    )
    expect(calls).toHaveLength(0)
  })

  it('bundles the app without developer-tools hooks', async () => {
    const dir = projectWithTeam()
    fs.writeFileSync(
      path.join(dir, 'app/app.js'),
      "globalThis.devHooks = typeof __WEAR_DEV__ === 'undefined' ? 'undef' : __WEAR_DEV__\n",
    )
    const { deps, env } = recorder()
    await runBuild(dir, 'watchos', { release: true, env }, deps)
    const bundle = fs.readFileSync(path.join(dir, 'platforms/watchos/app/app.js'), 'utf8')
    expect(bundle).not.toContain('__WEAR_DEV__')
    const context: { devHooks?: unknown } = {}
    new Function('globalThis', bundle)(context)
    expect(context.devHooks).toBe(false)
  })

  it('does not affect the debug build', async () => {
    const dir = projectWithTeam()
    const { calls, deps, env } = recorder()
    await runBuild(dir, 'watchos', { env }, deps)
    expect(calls[1].args).toContain('generic/platform=watchOS Simulator')
    expect(calls[1].args).toContain('MyWatchApp')
    expect(calls[1].args).not.toContain('archive')
  })
})

describe('Wear OS release signing', () => {
  const projectWithWearos = (): string => {
    const dir = makeProject()
    addPlatform(dir, 'wearos')
    return dir
  }
  const complete = [
    'storePassword=hunter2-store',
    'keyPassword=hunter2-key',
    'keyAlias=upload',
    'storeFile=../upload.jks',
    '',
  ].join('\n')

  it('loads keystore.properties conditionally and shrinks the release build', () => {
    const gradle = generated(makeProject(), 'wearos', 'app/build.gradle')
    expect(gradle).toContain("rootProject.file('keystore.properties')")
    expect(gradle).toContain('if (hasReleaseSigning) {\n      release {')
    expect(gradle).toContain("storeFile = rootProject.file(keystoreProperties['storeFile'])")
    expect(gradle).toContain("storePassword = keystoreProperties['storePassword']")
    expect(gradle).toContain("keyAlias = keystoreProperties['keyAlias']")
    expect(gradle).toContain("keyPassword = keystoreProperties['keyPassword']")
    expect(gradle).toContain('signingConfig = signingConfigs.release')
    expect(gradle).toContain('minifyEnabled = true')
    expect(gradle).toContain('shrinkResources = true')
    expect(gradle).not.toContain('minifyEnabled = false')
    // The debug build type never receives the release signing config.
    expect(gradle).toMatch(
      /debug \{\n\s+manifestPlaceholders = \[usesCleartextTraffic: 'true'\]\n\s+\}/,
    )
  })

  it('keeps keys and build output out of source control', () => {
    const lines = generated(makeProject(), 'wearos', '.gitignore').split('\n')
    for (const entry of [
      'keystore.properties',
      '*.jks',
      '*.keystore',
      'app/google-services.json',
      'build/',
      '.gradle/',
      'local.properties',
    ]) {
      expect(lines).toContain(entry)
    }
    const watchos = generated(makeProject(), 'watchos', '.gitignore').split('\n')
    for (const entry of ['*.xcodeproj/', 'build/', 'xcuserdata/']) {
      expect(watchos).toContain(entry)
    }
  })

  it('fails before Gradle without keystore.properties and shows how to create it', async () => {
    const dir = projectWithWearos()
    const { calls, deps } = recorder()
    const error = await runBuild(dir, 'wearos', { release: true }, deps).catch((e: Error) => e)
    const message = (error as Error).message
    expect(message).toContain('keystore.properties')
    expect(message).toContain(
      'keytool -genkey -v -keystore my-release-key.jks -keyalg RSA -keysize 2048 -validity 10000 -alias my-alias',
    )
    for (const key of ['storePassword=', 'keyPassword=', 'keyAlias=', 'storeFile=']) {
      expect(message).toContain(key)
    }
    expect(calls).toHaveLength(0)
    expect(fs.existsSync(path.join(dir, 'platforms/wearos/keystore.properties'))).toBe(false)
  })

  it('names the missing key of an incomplete file and never prints a value', async () => {
    const dir = projectWithWearos()
    fs.writeFileSync(
      path.join(dir, 'platforms/wearos/keystore.properties'),
      complete.replace('keyAlias=upload\n', '# keyAlias=upload\nkeyPassword=\n'),
    )
    const { calls, deps } = recorder()
    const error = await runBuild(dir, 'wearos', { release: true }, deps).catch((e: Error) => e)
    const message = (error as Error).message
    expect(message).toContain('has no value for: keyAlias')
    expect(message).not.toContain('hunter2')
    expect(message).not.toContain('upload.jks')
    expect(calls).toHaveLength(0)
  })

  it('creates the Gradle wrapper, runs bundleRelease through it and reports the bundle', async () => {
    const dir = projectWithWearos()
    fs.writeFileSync(path.join(dir, 'platforms/wearos/keystore.properties'), complete)
    const { calls, deps } = recorder()
    const result = await runBuild(dir, 'wearos', { release: true }, deps)
    expect(calls).toEqual([
      { command: 'gradle', args: GRADLE_WRAPPER_ARGS, cwd: path.join(dir, 'platforms/wearos') },
      { command: './gradlew', args: ['bundleRelease'], cwd: path.join(dir, 'platforms/wearos') },
    ])
    expect(result.summary.join('\n')).toContain(
      'platforms/wearos/app/build/outputs/bundle/release/app-release.aab',
    )
  })

  it('runs an existing Gradle wrapper without creating it again', async () => {
    const dir = projectWithWearos()
    fs.writeFileSync(path.join(dir, 'platforms/wearos/keystore.properties'), complete)
    fs.writeFileSync(path.join(dir, 'platforms/wearos/gradlew'), '#!/bin/sh\n')
    const { calls, deps } = recorder()
    await runBuild(dir, 'wearos', { release: true }, deps)
    expect(calls.map(c => [c.command, c.args])).toEqual([['./gradlew', ['bundleRelease']]])
  })

  it('runs the wrapper as a project file, not as a tool on PATH', async () => {
    const dir = projectWithWearos()
    fs.writeFileSync(path.join(dir, 'platforms/wearos/gradlew'), '#!/bin/sh\n')
    const { calls, deps } = recorder()
    // A PATH lookup finds bare tool names only, as `which` does.
    const onPath = (command: string): boolean => !command.includes('/')
    await runBuild(dir, 'wearos', {}, { ...deps, checker: onPath })
    expect(calls.map(c => [c.command, c.args])).toEqual([['./gradlew', ['assembleDebug']]])
  })

  it('rejects --device and --dev together with --release', async () => {
    const dir = projectWithWearos()
    const { deps } = recorder()
    await expect(runBuild(dir, 'wearos', { release: true, device: true }, deps)).rejects.toThrow(
      /--device/,
    )
    await expect(runBuild(dir, 'wearos', { release: true, dev: true }, deps)).rejects.toThrow(
      /--dev/,
    )
  })
})

describe('watchos.usesNonExemptEncryption', () => {
  const base = { appId: 'com.example.app', appName: 'App', appDir: 'app' }

  it('accepts a boolean and rejects anything else', () => {
    expect(() =>
      validateConfig({ ...base, watchos: { usesNonExemptEncryption: true } }),
    ).not.toThrow()
    expect(() =>
      validateConfig({ ...base, watchos: { usesNonExemptEncryption: false } }),
    ).not.toThrow()
    for (const value of ['true', 1, null]) {
      expect(() =>
        validateConfig({ ...base, watchos: { usesNonExemptEncryption: value } }),
      ).toThrow(ConfigError)
    }
  })

  it('is in the published schema', () => {
    const schema = JSON.parse(
      fs.readFileSync(path.join(__dirname, '../schema/wear.config.schema.json'), 'utf8'),
    )
    expect(schema.properties.watchos.properties.usesNonExemptEncryption.type).toBe('boolean')
  })
})

describe('wear sync on an existing project', () => {
  it('rewrites nothing the second time and lists the managed files', () => {
    const dir = makeProject()
    addPlatform(dir, 'watchos')
    addPlatform(dir, 'wearos')
    const first = syncProject(dir)
    const second = syncProject(dir)
    expect(first.every(r => r.refreshed.length === 0)).toBe(true)
    expect(second.every(r => r.refreshed.length === 0)).toBe(true)
    for (const name of ['watchos', 'wearos']) {
      const list = JSON.parse(
        fs.readFileSync(path.join(dir, 'platforms', name, '.wear/generated.json'), 'utf8'),
      ) as { files: string[] }
      expect(list.files).toContain('.gitignore')
    }
  })

  it('rewrites the project of an earlier version once, with the new shape', () => {
    const dir = makeProject({ teamId: 'ABCDE12345' })
    addPlatform(dir, 'watchos')
    addPlatform(dir, 'wearos')
    const yml = path.join(dir, 'platforms/watchos/project.yml')
    const gitignore = path.join(dir, 'platforms/wearos/.gitignore')
    const gradle = path.join(dir, 'platforms/wearos/app/build.gradle')
    fs.writeFileSync(yml, '# generated by wear sync\nname: Old\n')
    fs.writeFileSync(gitignore, '.gradle/\nbuild/\n')
    fs.writeFileSync(gradle, "plugins { id 'com.android.application' }\n")

    const first = syncProject(dir)
    expect(first.find(r => r.platform === 'watchos')!.refreshed).toContain('project.yml')
    const wearos = first.find(r => r.platform === 'wearos')!.refreshed
    expect(wearos).toEqual(expect.arrayContaining(['.gitignore', 'app/build.gradle']))
    expect(fs.readFileSync(yml, 'utf8')).toContain('application.watchapp2-container')
    expect(fs.readFileSync(gitignore, 'utf8')).toContain('keystore.properties')

    expect(syncProject(dir).every(r => r.refreshed.length === 0)).toBe(true)
  })
})
