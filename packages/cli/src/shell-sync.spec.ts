import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { initProject } from './commands/init'
import { addPlatform, platformContext } from './commands/add'
import { applyShell } from './commands/shell'
import { getPlatformDefinition } from './platforms'
import { syncProject } from './commands/sync'
import { CONFIG_FILE, loadConfig, writeConfig } from './config'

const makeProject = (appId = 'com.example.mywatch', appName = 'My Watch App'): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-shell-'))
  initProject({ projectDir: dir, appName, appId })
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

  it('applies a capability enabled after add to both platforms', () => {
    const dir = makeProject()
    addPlatform(dir, 'watchos')
    addPlatform(dir, 'wearos')
    const swift = 'platforms/watchos/Sources/WearRuntime.swift'
    const kotlin = 'platforms/wearos/app/src/main/java/wearjs/shell/WearRuntime.kt'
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
    expect(read(dir, kotlin)).not.toBe(kotlinBefore)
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
    expect(gradle).toContain("applicationId 'org.acme.clock'")
    expect(gradle).toContain("namespace 'org.acme.clock'")
    expect(read(dir, 'platforms/wearos/app/src/main/AndroidManifest.xml')).toContain(
      'android:name="wearjs.shell.MainActivity"',
    )
    expect(Object.keys(walk(path.join(dir, 'platforms/wearos/app/src')))).toEqual(
      Object.keys(sourcesBefore),
    )
    expect(exists(dir, 'platforms/wearos/app/src/main/java/org')).toBe(false)
    expect(result.refreshed).toEqual(['app/build.gradle'])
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
