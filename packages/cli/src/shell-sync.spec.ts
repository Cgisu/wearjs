import { createHash } from 'crypto'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { initProject } from './commands/init'
import { addPlatform, platformContext } from './commands/add'
import { applyShell, compareVersions } from './commands/shell'
import { getPlatformDefinition } from './platforms'
import { SHELL_FINGERPRINT_PATH } from './platforms/shell-fingerprint'
import { syncProject } from './commands/sync'
import { CONFIG_FILE, loadConfig, writeConfig } from './config'
import { installWorkspacePlugins, workspacePlugins } from '../test/workspace-plugins'

const makeProject = (appId = 'com.example.mywatch', appName = 'My Watch App'): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-shell-'))
  initProject({ projectDir: dir, appName, appId })
  installWorkspacePlugins(dir)
  fs.writeFileSync(path.join(dir, 'app/app.js'), 'console.log("x")\n')
  return dir
}

const updateConfig = (dir: string, change: (c: ReturnType<typeof loadConfig>) => void): void => {
  const config = loadConfig(dir)
  change(config)
  writeConfig(dir, config)
}

const read = (dir: string, file: string): string => fs.readFileSync(path.join(dir, file), 'utf8')
const exists = (dir: string, file: string): boolean => fs.existsSync(path.join(dir, file))

const walk = (dir: string, base = dir): Record<string, number> => {
  const out: Record<string, number> = {}
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      Object.assign(out, walk(full, base))
    } else {
      out[path.relative(base, full)] = fs.statSync(full).mtimeMs
    }
  }
  return out
}

const sleep = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

describe('wear sync keeps the shell current', () => {
  it('rewrites nothing for an unchanged shell and preserves mtimes', () => {
    const dir = makeProject()
    addPlatform(dir, 'watchos')
    addPlatform(dir, 'wearos')
    syncProject(dir)
    const before = walk(path.join(dir, 'platforms'))
    sleep(30)

    const results = syncProject(dir)
    expect(results.map(r => r.refreshed)).toEqual([[], []])
    expect(walk(path.join(dir, 'platforms'))).toEqual(before)
  })

  it('applies a capability enabled after add to each platform', () => {
    const dir = makeProject()
    addPlatform(dir, 'watchos')
    addPlatform(dir, 'wearos')
    // The plugin registries list the plugin once its capability is on.
    const swift = 'platforms/watchos/Sources/WearPlugins.swift'
    const kotlin = 'platforms/wearos/app/src/main/java/wearjs/shell/WearPlugins.kt'
    const manifest = 'platforms/wearos/app/src/main/AndroidManifest.xml'
    const yml = 'platforms/watchos/project.yml'
    const swiftBefore = read(dir, swift)
    const kotlinBefore = read(dir, kotlin)
    expect(read(dir, manifest)).not.toContain('BODY_SENSORS')
    expect(read(dir, yml)).not.toContain('NSHealthShareUsageDescription')

    updateConfig(dir, c => {
      c.capabilities = { health: true }
      c.watchos = {
        healthShareUsageDescription: 'Reads your heart rate.',
        healthUpdateUsageDescription: 'Saves your workout.',
      }
    })
    const results = syncProject(dir)

    expect(read(dir, swift)).not.toBe(swiftBefore)
    expect(read(dir, swift)).toContain('WearHealthPlugin.register(runtime)')
    expect(read(dir, kotlin)).not.toBe(kotlinBefore)
    expect(read(dir, kotlin)).toContain('wearjs.shell.WearHealthPlugin.register(runtime)')
    expect(read(dir, manifest)).toContain('android.permission.BODY_SENSORS')
    expect(read(dir, yml)).toContain('NSHealthShareUsageDescription')
    for (const result of results) {
      expect(result.refreshed.length).toBeGreaterThan(0)
    }
    expect(syncProject(dir).map(r => r.refreshed)).toEqual([[], []])
  })

  it('carries a renamed app into the manifest and project files', () => {
    const dir = makeProject()
    addPlatform(dir, 'watchos')
    addPlatform(dir, 'wearos')
    updateConfig(dir, c => {
      c.appName = 'Renamed Watch'
    })
    syncProject(dir)
    expect(read(dir, 'platforms/wearos/app/src/main/AndroidManifest.xml')).toContain(
      'android:label="Renamed Watch"',
    )
    expect(read(dir, 'platforms/wearos/settings.gradle')).toContain("'Renamed Watch'")
    expect(read(dir, 'platforms/watchos/project.yml')).toContain('"Renamed Watch"')
  })

  it('moves no source when wearos.applicationId changes', () => {
    const dir = makeProject()
    addPlatform(dir, 'wearos')
    syncProject(dir)
    const main = 'platforms/wearos/app/src/main/java/wearjs/shell'
    const sourcesBefore = walk(path.join(dir, 'platforms/wearos/app/src'))
    expect(exists(dir, `${main}/MainActivity.kt`)).toBe(true)
    expect(read(dir, `${main}/MainActivity.kt`)).toContain('package wearjs.shell')

    updateConfig(dir, c => {
      c.wearos = { applicationId: 'org.acme.clock' }
    })
    const [result] = syncProject(dir)

    const gradle = read(dir, 'platforms/wearos/app/build.gradle')
    expect(gradle).toContain("applicationId = 'org.acme.clock'")
    // The namespace is the package of R that the plugin sources import, not the id.
    expect(gradle).toContain("namespace = 'wearjs.app'")
    expect(read(dir, 'platforms/wearos/app/src/main/AndroidManifest.xml')).toContain(
      'android:name="wearjs.shell.MainActivity"',
    )
    expect(Object.keys(walk(path.join(dir, 'platforms/wearos/app/src')))).toEqual(
      Object.keys(sourcesBefore),
    )
    expect(exists(dir, 'platforms/wearos/app/src/main/java/org')).toBe(false)
    // The shell fingerprint covers app/build.gradle, so it follows; no source moves.
    expect(result.refreshed).toEqual(['app/build.gradle', SHELL_FINGERPRINT_PATH.wearos])
  })

  it('changes the engine of the Wear OS shell both ways and leaves no file of the other', () => {
    const dir = makeProject()
    addPlatform(dir, 'wearos')
    syncProject(dir, 'wearos')
    const main = 'platforms/wearos/app/src/main'
    // The default is QuickJS: the prebuilt libraries and no Rhino file.
    const quickjsFiles = Object.keys(walk(path.join(dir, 'platforms/wearos/app/src'))).sort()
    // The prebuilt libraries and no native sources: the build needs no NDK.
    for (const abi of ['arm64-v8a', 'armeabi-v7a', 'x86_64']) {
      expect(exists(dir, `${main}/jniLibs/${abi}/libwearjs.so`)).toBe(true)
    }
    expect(exists(dir, 'platforms/wearos/app/engine/provenance.json')).toBe(true)
    expect(exists(dir, `${main}/cpp`)).toBe(false)
    expect(read(dir, `${main}/java/wearjs/shell/WearEngine.kt`)).toContain('WearQuickJs')
    expect(read(dir, 'platforms/wearos/app/build.gradle')).not.toContain('org.mozilla:rhino')
    // A device runs the smoke test of the project's own script; the JVM tests of Rhino are gone.
    const smoke = 'platforms/wearos/app/src/androidTest/java/wearjs/shell/WearBundleSmokeTest.kt'
    expect(exists(dir, smoke)).toBe(true)
    expect(
      exists(dir, 'platforms/wearos/app/src/test/java/wearjs/shell/WearBundleSmokeTest.kt'),
    ).toBe(false)
    for (const test of ['WearEngineTest.kt', 'WearEngineCallTest.kt']) {
      expect(exists(dir, `platforms/wearos/app/src/test/java/wearjs/shell/${test}`)).toBe(false)
    }

    updateConfig(dir, c => {
      c.wearos = { engine: 'rhino' }
    })
    syncProject(dir, 'wearos')
    const rhinoFiles = Object.keys(walk(path.join(dir, 'platforms/wearos/app/src'))).sort()
    expect(rhinoFiles.some(file => /^main\/(cpp|jniLibs)\//.test(file))).toBe(false)
    expect(rhinoFiles).toContain('test/java/wearjs/shell/WearEngineTest.kt')
    expect(exists(dir, `${main}/jniLibs`)).toBe(false)
    expect(exists(dir, smoke)).toBe(false)
    expect(
      exists(dir, 'platforms/wearos/app/src/test/java/wearjs/shell/WearBundleSmokeTest.kt'),
    ).toBe(true)
    expect(exists(dir, 'platforms/wearos/app/engine')).toBe(false)
    expect(read(dir, `${main}/java/wearjs/shell/WearEngine.kt`)).toContain('org.mozilla.javascript')

    // Back to the default: removing the key gives the first shell again.
    updateConfig(dir, c => {
      c.wearos = {}
    })
    syncProject(dir, 'wearos')
    expect(Object.keys(walk(path.join(dir, 'platforms/wearos/app/src'))).sort()).toEqual(
      quickjsFiles,
    )
  })

  it('keeps files the user created in the platform directory', () => {
    const dir = makeProject()
    addPlatform(dir, 'wearos')
    const mine = 'platforms/wearos/app/src/main/java/wearjs/shell/Mine.kt'
    const icon = 'platforms/wearos/app/src/main/res/mipmap/ic.png'
    fs.mkdirSync(path.dirname(path.join(dir, icon)), { recursive: true })
    fs.writeFileSync(path.join(dir, mine), 'class Mine\n')
    fs.writeFileSync(path.join(dir, icon), 'x')
    updateConfig(dir, c => {
      c.wearos = { applicationId: 'org.acme.clock' }
    })
    syncProject(dir)
    expect(read(dir, mine)).toBe('class Mine\n')
    expect(exists(dir, icon)).toBe(true)
  })

  it('removes a stale path recorded in generated.json, and only listed paths', () => {
    const dir = makeProject()
    addPlatform(dir, 'wearos')
    const listFile = 'platforms/wearos/.wear/generated.json'
    const stale = 'platforms/wearos/old/Legacy.kt'
    const unlisted = 'platforms/wearos/old/Keep.kt'
    fs.mkdirSync(path.join(dir, 'platforms/wearos/old'), { recursive: true })
    fs.writeFileSync(path.join(dir, stale), 'x')
    fs.writeFileSync(path.join(dir, unlisted), 'x')
    const list = JSON.parse(read(dir, listFile))
    list.files.push('old/Legacy.kt', '../../outside.txt')
    fs.writeFileSync(path.join(dir, listFile), JSON.stringify(list))
    fs.writeFileSync(path.join(dir, 'outside.txt'), 'x')

    const [result] = syncProject(dir)
    expect(exists(dir, stale)).toBe(false)
    expect(exists(dir, unlisted)).toBe(true)
    expect(exists(dir, 'outside.txt')).toBe(true)
    expect(result.refreshed).toContain('old/Legacy.kt')
    expect(JSON.parse(read(dir, listFile)).files).not.toContain('old/Legacy.kt')
  })

  it('refreshes a platform added before the list existed', () => {
    const dir = makeProject()
    addPlatform(dir, 'wearos')
    fs.rmSync(path.join(dir, 'platforms/wearos/.wear'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'platforms/wearos/build.gradle'), 'old\n')
    const [result] = syncProject(dir)
    expect(result.refreshed).toEqual(['build.gradle'])
    expect(exists(dir, 'platforms/wearos/.wear/generated.json')).toBe(true)
  })

  it('records the generated files and CLI version', () => {
    const dir = makeProject()
    addPlatform(dir, 'watchos')
    const list = JSON.parse(read(dir, 'platforms/watchos/.wear/generated.json'))
    expect(list.files).toContain('project.yml')
    expect(list.files).toContain('Vendor/quickjs/quickjs.c')
    expect(typeof list.cliVersion).toBe('string')
    // A content hash per managed file, and none for app-owned scaffold files.
    expect(Object.keys(list.hashes)).toEqual(list.files)
    const yml = fs.readFileSync(path.join(dir, 'platforms/watchos/project.yml'))
    expect(list.hashes['project.yml']).toBe(createHash('sha256').update(yml).digest('hex'))
    expect(list.hashes['Native/AppPlugins.swift']).toBeUndefined()
  })

  it('keeps a hand-edited managed file in .wear/orig and names it before replacing it', () => {
    const dir = makeProject()
    addPlatform(dir, 'wearos')
    const file = 'platforms/wearos/app/build.gradle'
    const generated = read(dir, file)
    fs.writeFileSync(path.join(dir, file), `${generated}\n// my change\n`)
    // Unchanged generated content: the edit is the only difference.
    const [result] = syncProject(dir, 'wearos')
    expect(read(dir, file)).toBe(generated)
    expect(read(dir, 'platforms/wearos/.wear/orig/app/build.gradle')).toContain('// my change')
    expect(result.shellWarnings).toEqual([
      'platforms/wearos/app/build.gradle was edited by hand; "wear sync" replaced it and kept your version as ' +
        'platforms/wearos/.wear/orig/app/build.gradle. Generated files are overwritten: move the change ' +
        'to an app-owned file (docs/guide/plugins.md, "Writing a native plugin").',
    ])
    expect(read(dir, 'platforms/wearos/.gitignore')).toContain('.wear/orig/')
    // A file the CLI itself changes is no hand edit.
    expect(syncProject(dir, 'wearos')[0].shellWarnings).toEqual([])
    updateConfig(dir, c => {
      c.version = '2.0.0'
    })
    expect(syncProject(dir, 'wearos')[0].shellWarnings).toEqual([])
  })

  it('restores the Gradle wrapper properties that "gradle wrapper" rewrote, without a warning', () => {
    const dir = makeProject()
    addPlatform(dir, 'wearos')
    const file = 'platforms/wearos/gradle/wrapper/gradle-wrapper.properties'
    const generated = read(dir, file)
    fs.writeFileSync(path.join(dir, file), 'distributionUrl=https\\://example.test/gradle.zip\n')
    const [result] = syncProject(dir, 'wearos')
    expect(result.shellWarnings).toEqual([])
    expect(read(dir, file)).toBe(generated)
    expect(
      exists(dir, 'platforms/wearos/.wear/orig/gradle/wrapper/gradle-wrapper.properties'),
    ).toBe(false)
  })

  it('does not warn about a file whose hash was never recorded', () => {
    const dir = makeProject()
    addPlatform(dir, 'watchos')
    const listFile = path.join(dir, 'platforms/watchos/.wear/generated.json')
    const list = JSON.parse(fs.readFileSync(listFile, 'utf8'))
    delete list.hashes
    fs.writeFileSync(listFile, JSON.stringify(list))
    fs.appendFileSync(path.join(dir, 'platforms/watchos/project.yml'), '# edited\n')
    expect(syncProject(dir, 'watchos')[0].shellWarnings).toEqual([])
    expect(exists(dir, 'platforms/watchos/.wear/orig/project.yml')).toBe(false)
  })

  it('warns when a newer CLI generated the shell', () => {
    const dir = makeProject()
    addPlatform(dir, 'watchos')
    const listFile = path.join(dir, 'platforms/watchos/.wear/generated.json')
    const list = JSON.parse(fs.readFileSync(listFile, 'utf8'))
    fs.writeFileSync(listFile, JSON.stringify({ ...list, cliVersion: '999.0.0' }))
    const [result] = syncProject(dir, 'watchos')
    expect(result.shellWarnings).toEqual([
      expect.stringMatching(
        /^platforms\/watchos was generated by wear CLI 999\.0\.0, which is newer than this one \(.+\); this sync may write older shell files\. Update @wearjs\/cli in this project\.$/,
      ),
    ])
    expect(syncProject(dir, 'watchos')[0].shellWarnings).toEqual([])
  })

  it('orders versions with pre-releases before their release', () => {
    expect(compareVersions('0.2.0', '0.1.9')).toBeGreaterThan(0)
    expect(compareVersions('0.1.0-alpha.1', '0.1.0')).toBeLessThan(0)
    expect(compareVersions('0.1.0-alpha.10', '0.1.0-alpha.2')).toBeGreaterThan(0)
    expect(compareVersions('0.1.0-alpha', '0.1.0-beta')).toBeLessThan(0)
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0)
    expect(compareVersions('not a version', '1.0.0')).toBe(0)
  })

  it('turns the interaction tests into app-owned files without deleting an edited copy', () => {
    const dir = makeProject()
    addPlatform(dir, 'watchos')
    addPlatform(dir, 'wearos')
    const swift = 'UITests/RenderInteractionUITests.swift'
    const kotlin = 'app/src/androidTest/java/wearjs/shell/RenderInteractionTest.kt'
    // Fresh projects get them as scaffold files: not in the managed list, no marker.
    for (const [platform, file] of [
      ['watchos', swift],
      ['wearos', kotlin],
    ]) {
      const list = JSON.parse(read(dir, `platforms/${platform}/.wear/generated.json`))
      expect(list.files).not.toContain(file)
      expect(read(dir, `platforms/${platform}/${file}`)).not.toContain('Generated by wear.js')
    }
    // A project from before the change lists them as managed files.
    const listFile = path.join(dir, 'platforms/watchos/.wear/generated.json')
    const list = JSON.parse(fs.readFileSync(listFile, 'utf8'))
    fs.writeFileSync(listFile, JSON.stringify({ ...list, files: [...list.files, swift] }))
    fs.writeFileSync(path.join(dir, 'platforms/watchos', swift), '// my own interaction test\n')
    syncProject(dir, 'watchos')
    expect(read(dir, `platforms/watchos/${swift}`)).toBe('// my own interaction test\n')
    // A copy that still carries the generated first line becomes the scaffold.
    fs.writeFileSync(listFile, JSON.stringify({ ...list, files: [...list.files, swift] }))
    fs.writeFileSync(
      path.join(dir, 'platforms/watchos', swift),
      '// Generated by wear.js and overwritten by "wear sync" - do not edit.\nold\n',
    )
    const [result] = syncProject(dir, 'watchos')
    expect(result.refreshed).toContain(swift)
    expect(read(dir, `platforms/watchos/${swift}`)).toContain('XCUIApplication')
  })

  it("adds the renderer's tests to a project whose interaction test still holds them", () => {
    const dir = makeProject()
    addPlatform(dir, 'watchos')
    addPlatform(dir, 'wearos')
    const cases = {
      watchos: {
        starter: 'UITests/RenderInteractionUITests.swift',
        shell: 'UITests/RenderShellUITests.swift',
        older:
          'final class PickerCrownUITests: XCTestCase {}\nfinal class RenderInteractionUITests: XCTestCase {}\n',
      },
      wearos: {
        starter: 'app/src/androidTest/java/wearjs/shell/RenderInteractionTest.kt',
        shell: 'app/src/androidTest/java/wearjs/shell/RenderShellTest.kt',
        older:
          'package wearjs.shell\nclass RenderInteractionTest\nclass PickerSurfaceTest\nclass InputFieldTest\nclass InputRecreationTest\n',
      },
    }
    for (const [platform, { starter, shell, older }] of Object.entries(cases)) {
      const platformDir = path.join(dir, `platforms/${platform}`)
      const listFile = path.join(platformDir, '.wear/generated.json')
      const list = JSON.parse(fs.readFileSync(listFile, 'utf8'))
      const generated = read(dir, `platforms/${platform}/${shell}`)
      // A project from a CLI whose app-owned interaction test held the
      // renderer's tests too, and had no file of them on its own.
      delete list.hashes[shell]
      fs.writeFileSync(
        listFile,
        JSON.stringify({ ...list, files: list.files.filter((f: string) => f !== shell) }),
      )
      fs.rmSync(path.join(platformDir, shell))
      fs.writeFileSync(path.join(platformDir, starter), older)

      const [result] = syncProject(dir, platform)
      expect(result.shellWarnings).toEqual([])
      expect(result.refreshed).toContain(shell)
      expect(read(dir, `platforms/${platform}/${shell}`)).toBe(generated)
      expect(JSON.parse(fs.readFileSync(listFile, 'utf8')).files).toContain(shell)
      // The app's file stays as it is; the classes of the new file have other
      // names, so both compile in the same test target.
      expect(read(dir, `platforms/${platform}/${starter}`)).toBe(older)
      const classes = (text: string): string[] =>
        [...text.matchAll(/^(?:final )?class (\w+)/gm)].map(match => match[1])
      for (const name of classes(generated)) {
        expect(classes(older)).not.toContain(name)
      }
    }
  })

  it('keeps an app-owned copy of a file that is generated now, once', () => {
    const dir = makeProject()
    addPlatform(dir, 'watchos')
    addPlatform(dir, 'wearos')
    const files = {
      watchos: 'UITests/RenderShellUITests.swift',
      wearos: 'app/src/androidTest/java/wearjs/shell/RenderShellTest.kt',
    }
    for (const [platform, file] of Object.entries(files)) {
      const listFile = path.join(dir, `platforms/${platform}/.wear/generated.json`)
      const list = JSON.parse(fs.readFileSync(listFile, 'utf8'))
      expect(list.files).toContain(file)
      const generated = read(dir, `platforms/${platform}/${file}`)
      expect(generated.split('\n')[0]).toContain('Generated by wear.js')

      // A file of the app's at that path, from before the CLI generated it.
      const older = { ...list, files: list.files.filter((f: string) => f !== file) }
      delete older.hashes[file]
      fs.writeFileSync(listFile, JSON.stringify(older))
      fs.writeFileSync(path.join(dir, `platforms/${platform}`, file), '// a test of my own\n')
      const [result] = syncProject(dir, platform)
      expect(read(dir, `platforms/${platform}/${file}`)).toBe(generated)
      expect(JSON.parse(fs.readFileSync(listFile, 'utf8')).files).toContain(file)
      expect(result.refreshed).toContain(file)
      expect(read(dir, `platforms/${platform}/.wear/orig/${file}`)).toBe('// a test of my own\n')
      expect(result.shellWarnings).toEqual([
        `platforms/${platform}/${file} was an app-owned file and is generated now; "wear sync" replaced it ` +
          `and kept the previous version as platforms/${platform}/.wear/orig/${file}. Generated files are ` +
          'overwritten: keep your own changes in a file of your own.',
      ])
      // Recorded now: the next sync has nothing to do.
      const [again] = syncProject(dir, platform)
      expect(again.refreshed).toEqual([])
      expect(again.shellWarnings).toEqual([])
      // From now on a hand edit is treated like that of any managed file.
      fs.writeFileSync(path.join(dir, `platforms/${platform}`, file), '// edited\n')
      expect(syncProject(dir, platform)[0].shellWarnings).toEqual([
        expect.stringContaining(`platforms/${platform}/${file} was edited by hand`),
      ])
    }
  })

  it('keeps no copy of an app-owned file that equals the generated one without its first line', () => {
    const dir = makeProject()
    addPlatform(dir, 'watchos')
    const file = 'UITests/RenderShellUITests.swift'
    const listFile = path.join(dir, 'platforms/watchos/.wear/generated.json')
    const list = JSON.parse(fs.readFileSync(listFile, 'utf8'))
    const generated = read(dir, `platforms/watchos/${file}`)
    delete list.hashes[file]
    fs.writeFileSync(
      listFile,
      JSON.stringify({ ...list, files: list.files.filter((f: string) => f !== file) }),
    )
    fs.writeFileSync(
      path.join(dir, 'platforms/watchos', file),
      generated.slice(generated.indexOf('\n') + 1),
    )
    const [result] = syncProject(dir, 'watchos')
    expect(result.shellWarnings).toEqual([])
    expect(result.refreshed).toContain(file)
    expect(read(dir, `platforms/watchos/${file}`)).toBe(generated)
    expect(exists(dir, `platforms/watchos/.wear/orig/${file}`)).toBe(false)
  })

  it('writes the shell without copies when it has no record of an earlier sync', () => {
    const dir = makeProject()
    addPlatform(dir, 'wearos')
    const file = 'app/src/androidTest/java/wearjs/shell/RenderShellTest.kt'
    fs.rmSync(path.join(dir, 'platforms/wearos/.wear/generated.json'))
    fs.writeFileSync(path.join(dir, 'platforms/wearos', file), '// older\n')
    const [result] = syncProject(dir, 'wearos')
    expect(result.shellWarnings).toEqual([])
    expect(exists(dir, `platforms/wearos/.wear/orig/${file}`)).toBe(false)
    expect(read(dir, `platforms/wearos/${file}`)).toContain('class PickerSurfaceShellTest')
  })

  it('marks managed text sources as generated, but not XML or vendored files', () => {
    const dir = makeProject()
    addPlatform(dir, 'watchos')
    addPlatform(dir, 'wearos')
    const firstLine = (file: string): string => read(dir, file).split('\n')[0]
    expect(firstLine('platforms/watchos/Sources/WearApp.swift')).toMatch(/^\/\/ .*wear sync/)
    expect(firstLine('platforms/watchos/project.yml')).toMatch(/^# .*wear sync/)
    expect(firstLine('platforms/watchos/.gitignore')).toMatch(/^# .*wear sync/)
    expect(firstLine('platforms/wearos/settings.gradle')).toMatch(/^\/\/ .*wear sync/)
    expect(firstLine('platforms/wearos/gradle.properties')).toMatch(/^# .*wear sync/)
    expect(firstLine('platforms/wearos/app/src/main/java/wearjs/shell/MainActivity.kt')).toMatch(
      /^\/\/ .*wear sync/,
    )
    expect(firstLine('platforms/wearos/app/src/main/AndroidManifest.xml')).toMatch(/^<\?xml/)
    expect(firstLine('platforms/watchos/Vendor/quickjs/quickjs.c')).not.toMatch(/wear sync/)
  })

  describe('app-owned scaffold files', () => {
    const swiftFile = 'platforms/watchos/Native/AppPlugins.swift'
    const kotlinFile = 'platforms/wearos/app/src/main/java/wearjs/app/AppPlugins.kt'

    it('are written once by add with the registration hook', () => {
      const dir = makeProject()
      addPlatform(dir, 'watchos')
      addPlatform(dir, 'wearos')
      expect(read(dir, swiftFile)).toContain('func registerAppPlugins(_ runtime: WearRuntime) {')
      expect(read(dir, kotlinFile)).toContain('package wearjs.app')
      expect(read(dir, kotlinFile)).toContain('fun registerAppPlugins(runtime: WearRuntime)')
      expect(read(dir, 'platforms/watchos/project.yml')).toMatch(/- Native\n/)
      expect(read(dir, 'platforms/watchos/Sources/WearRuntime.swift')).toContain(
        'registerAppPlugins(self)',
      )
      expect(read(dir, 'platforms/wearos/app/src/main/java/wearjs/shell/WearRuntime.kt')).toContain(
        'wearjs.app.registerAppPlugins(this)',
      )
      const listed = JSON.parse(read(dir, 'platforms/watchos/.wear/generated.json')).files
      expect(listed).not.toContain('Native/AppPlugins.swift')
    })

    it('are never overwritten by sync', () => {
      const dir = makeProject()
      addPlatform(dir, 'watchos')
      addPlatform(dir, 'wearos')
      fs.writeFileSync(path.join(dir, swiftFile), '// mine\n')
      fs.writeFileSync(path.join(dir, kotlinFile), '// mine\n')
      updateConfig(dir, c => {
        c.capabilities = { health: true }
        c.watchos = {
          healthShareUsageDescription: 'Reads your heart rate.',
          healthUpdateUsageDescription: 'Saves your workout.',
        }
      })
      const results = syncProject(dir)
      expect(read(dir, swiftFile)).toBe('// mine\n')
      expect(read(dir, kotlinFile)).toBe('// mine\n')
      for (const result of results) {
        expect(result.refreshed.some(file => file.includes('AppPlugins'))).toBe(false)
      }
    })

    it('are created by sync when missing, once', () => {
      const dir = makeProject()
      addPlatform(dir, 'watchos')
      addPlatform(dir, 'wearos')
      fs.rmSync(path.join(dir, swiftFile))
      fs.rmSync(path.join(dir, kotlinFile))
      syncProject(dir)
      expect(read(dir, swiftFile)).toContain('registerAppPlugins')
      expect(read(dir, kotlinFile)).toContain('registerAppPlugins')

      fs.writeFileSync(path.join(dir, swiftFile), '// edited\n')
      syncProject(dir)
      expect(read(dir, swiftFile)).toBe('// edited\n')
    })

    it('are reported by applyShell as created, only when missing', () => {
      const dir = makeProject()
      addPlatform(dir, 'watchos')
      const definition = getPlatformDefinition('watchos')
      const ctx = platformContext(dir, definition)
      expect(applyShell(ctx, definition, { fresh: false }).created).toEqual([])
      fs.rmSync(path.join(dir, swiftFile))
      expect(applyShell(ctx, definition, { fresh: false }).created).toEqual([
        'Native/AppPlugins.swift',
      ])
    })
  })

  it('does not regenerate on add when the platform exists', () => {
    const dir = makeProject()
    addPlatform(dir, 'wearos')
    expect(() => addPlatform(dir, 'wearos')).toThrow(/already exists/)
    expect(exists(dir, CONFIG_FILE)).toBe(true)
  })
})

describe('generated paths on a case-insensitive file system', () => {
  it.each(['watchos', 'wearos'])('%s paths do not collide when case is ignored', platform => {
    const files = getPlatformDefinition(platform).generate({
      plugins: workspacePlugins(),
      projectDir: '/p',
      platformDir: `/p/platforms/${platform}`,
      config: { appId: 'com.example.a', appName: 'A', appDir: 'app' },
    })
    // The bundle directory counts too: sync writes app.js into it.
    const dirs = new Set<string>([getPlatformDefinition(platform).appAssetDir])
    for (const file of files) {
      const parts = file.path.split('/')
      for (let depth = 1; depth < parts.length; depth++) {
        dirs.add(parts.slice(0, depth).join('/'))
      }
    }
    const lower = new Map<string, string>()
    for (const dir of dirs) {
      const seen = lower.get(dir.toLowerCase())
      expect(seen === undefined || seen === dir).toBe(true)
      lower.set(dir.toLowerCase(), dir)
    }
  })
})
