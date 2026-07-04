import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { ConfigError, loadConfig, validateConfig } from './config'
import { initProject } from './commands/init'
import { addedPlatforms, addPlatform } from './commands/add'
import { syncProject } from './commands/sync'
import { buildPlatform, doctor, openPlatform, runPlatform } from './commands/vendor'
import { getPlatformDefinition } from './platforms'

const makeProject = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-proj-'))
  initProject({ projectDir: dir, appName: 'My Watch App', appId: 'com.example.mywatch' })
  return dir
}

/** Overwrite the starter (which imports @wearjs/ui) with a dependency-free app. */
const selfContainedApp = (dir: string) => {
  fs.writeFileSync(path.join(dir, 'app/app.js'), 'console.log("hello watch")\n')
}

describe('config', () => {
  const valid = { appId: 'com.example.watch', appName: 'W', appDir: 'app' }

  it('validates required fields and reverse-DNS appId', () => {
    expect(validateConfig(valid)).toEqual(valid)
    expect(() => validateConfig({ ...valid, appId: 'nope' })).toThrow(/reverse-DNS/)
    expect(() => validateConfig({ ...valid, appDir: '' })).toThrow(ConfigError)
  })

  it('round-trips through init and loadConfig', () => {
    const dir = makeProject()
    expect(loadConfig(dir).appName).toBe('My Watch App')
    expect(fs.readFileSync(path.join(dir, 'app/app.js'), 'utf8')).toContain('@wearjs/ui')
  })

  it('init refuses to overwrite an existing config', () => {
    const dir = makeProject()
    expect(() =>
      initProject({ projectDir: dir, appName: 'Other', appId: 'com.example.other' }),
    ).toThrow(/already exists/)
  })
})

describe('watchos template', () => {
  const ctx = () => ({
    projectDir: '/project',
    platformDir: '/project/platforms/watchos',
    config: { appId: 'com.example.mywatch', appName: 'My Watch App', appDir: 'app' },
  })

  it('generates the swift shell, c shim, and vendored quickjs', () => {
    const files = getPlatformDefinition('watchos').generate(ctx())
    const paths = files.map(f => f.path)

    for (const expected of [
      'project.yml',
      'Sources/WearApp.swift',
      'Sources/RenderModel.swift',
      'Sources/WearRuntime.swift',
      'Sources/RenderTreeView.swift',
      'Sources/WearShim.h',
      'Sources/WearShim.c',
      'Sources/WearBridging.h',
      'Resources/bootstrap.js',
      'Vendor/quickjs/quickjs.c',
      'Vendor/quickjs/quickjs.h',
      'Vendor/quickjs/libregexp.c',
      'Vendor/quickjs/LICENSE',
    ]) {
      expect(paths).toContain(expected)
    }

    const quickjs = files.find(f => f.path === 'Vendor/quickjs/quickjs.c')!
    expect(Buffer.isBuffer(quickjs.content)).toBe(true)
    expect((quickjs.content as Buffer).length).toBeGreaterThan(1_000_000)
  })

  it('renders project.yml with bridging header and quickjs flags', () => {
    const files = getPlatformDefinition('watchos').generate(ctx())
    const yml = files.find(f => f.path === 'project.yml')!.content as string
    expect(yml).toContain('platform: watchOS')
    expect(yml).toContain('PRODUCT_BUNDLE_IDENTIFIER: com.example.mywatch')
    expect(yml).toContain('SWIFT_OBJC_BRIDGING_HEADER: Sources/WearBridging.h')
    expect(yml).toContain('-DCONFIG_VERSION="2024-01-13"')
    expect(yml).toContain('WKApplication: true')
  })

  it('keeps swift interpolation intact through template escaping', () => {
    const files = getPlatformDefinition('watchos').generate(ctx())
    const runtime = files.find(f => f.path === 'Sources/WearRuntime.swift')!.content as string
    expect(runtime).toContain('print("[wear js error] \\(String(cString: error))")')
    expect(runtime).toContain('__wearNativeResponse')

    const bootstrap = files.find(f => f.path === 'Resources/bootstrap.js')!.content as string
    expect(bootstrap).toContain("WEAR_PLATFORM = 'watchos'")
    expect(bootstrap).toContain('WearWatchosBridge')
    expect(bootstrap).toContain('__wearHost')
  })

  it('rejects unknown platforms', () => {
    expect(() => getPlatformDefinition('fitbit')).toThrow(/Unknown platform/)
  })
})

describe('add and sync', () => {
  it('generates the watchos project and bundles the app into it', () => {
    const dir = makeProject()
    selfContainedApp(dir)
    addPlatform(dir, 'watchos')

    expect(addedPlatforms(dir)).toEqual(['watchos'])
    expect(fs.existsSync(path.join(dir, 'platforms/watchos/Vendor/quickjs/quickjs.c'))).toBe(true)

    const [result] = syncProject(dir)
    expect(result.platform).toBe('watchos')
    expect(result.bundleBytes).toBeGreaterThan(0)
    const bundled = fs.readFileSync(path.join(dir, 'platforms/watchos/app/app.js'), 'utf8')
    expect(bundled).toContain('hello watch')
  })

  it('refuses to regenerate and reports missing platforms', () => {
    const dir = makeProject()
    selfContainedApp(dir)
    addPlatform(dir, 'watchos')
    expect(() => addPlatform(dir, 'watchos')).toThrow(/already exists/)

    const empty = makeProject()
    selfContainedApp(empty)
    expect(() => syncProject(empty)).toThrow(/No platforms added/)
    expect(() => syncProject(empty, 'watchos')).toThrow(/wear add watchos/)
  })
})

describe('vendor commands', () => {
  const okDeps = () => {
    const calls: { command: string; args: string[]; cwd?: string }[] = []
    return {
      calls,
      deps: {
        runner: async (command: string, args: string[], options?: { cwd?: string }) => {
          calls.push({ command, args, cwd: options?.cwd })
          return { code: 0 }
        },
        checker: () => true,
      },
    }
  }

  it('builds watchos via xcodegen and xcodebuild in the platform dir', async () => {
    const dir = makeProject()
    selfContainedApp(dir)
    addPlatform(dir, 'watchos')
    const { calls, deps } = okDeps()

    await buildPlatform(dir, 'watchos', deps)

    expect(calls.map(c => c.command)).toEqual(['xcodegen', 'xcodebuild'])
    expect(calls[1].args).toContain('generic/platform=watchOS Simulator')
    expect(calls[0].cwd).toBe(path.join(dir, 'platforms/watchos'))
  })

  it('run returns manual notes for watchos', async () => {
    const dir = makeProject()
    selfContainedApp(dir)
    addPlatform(dir, 'watchos')
    const { deps } = okDeps()

    const { executed, notes } = await runPlatform(dir, 'watchos', deps)
    expect(executed).toHaveLength(0)
    expect(notes.join(' ')).toMatch(/Xcode/)
  })

  it('open generates and opens the xcode project on macos', async () => {
    const dir = makeProject()
    selfContainedApp(dir)
    addPlatform(dir, 'watchos')
    const { calls, deps } = okDeps()

    await openPlatform(dir, 'watchos', deps, 'darwin')
    expect(calls.map(c => c.command)).toEqual(['xcodegen', 'open'])
    expect(calls[1].args).toEqual(['MyWatchApp.xcodeproj'])
  })

  it('fails with an install hint when a tool is missing', async () => {
    const dir = makeProject()
    selfContainedApp(dir)
    addPlatform(dir, 'watchos')
    const deps = { runner: async () => ({ code: 0 }), checker: () => false }

    await expect(buildPlatform(dir, 'watchos', deps)).rejects.toThrow(/XcodeGen/)
  })

  it('doctor reports node and per-platform tools', () => {
    const report = doctor(command => command === 'xcodebuild', 'v22.0.0')
    expect(report.node.ok).toBe(true)
    expect(report.checks.some(c => c.command === 'xcodebuild' && c.ok)).toBe(true)
    expect(report.checks.some(c => c.command === 'xcodegen' && !c.ok)).toBe(true)
    expect(doctor(() => true, 'v18.0.0').node.ok).toBe(false)
  })
})
