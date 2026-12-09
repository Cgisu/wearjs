import { spawnSync } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { addPlatform } from './commands/add'
import { runBuild } from './commands/build'
import { initProject } from './commands/init'
import { loadConfig, writeConfig } from './config'
import { getPlatformDefinition } from './platforms'
import { DEV_BUNDLE_MARKER } from './platforms/marker'
import { readNativeFile } from './platforms/native-files'
import { workspacePlugins } from '../test/workspace-plugins'

/**
 * The measure variant of each shell, and that the other variants carry none
 * of its code. The recorder is `WearMeasure.swift` (inside `#if WEAR_MEASURE`,
 * set by the `Measure` configuration only) and `WearMeasure.kt` in the
 * source set of the `measure` build type; debug and release builds of Wear OS
 * hold a stand-in that records nothing.
 */

const CLI = path.resolve(__dirname, '..')

const project = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-measure-'))
  initProject({ projectDir: dir, appName: 'Probe', appId: 'com.example.probe' })
  fs.writeFileSync(path.join(dir, 'app/app.js'), 'console.log("x")\n')
  writeConfig(dir, { ...loadConfig(dir), watchos: { teamId: 'ABCDE12345' } })
  addPlatform(dir, 'watchos')
  addPlatform(dir, 'wearos')
  return dir
}

const generated = (name: 'watchos' | 'wearos'): Map<string, string> => {
  const definition = getPlatformDefinition(name)
  return new Map(
    definition
      .generate({
        plugins: workspacePlugins(),
        projectDir: '/p',
        platformDir: `/p/platforms/${name}`,
        config: { appId: 'com.example.probe', appName: 'Probe', appDir: 'app' },
      })
      .map(file => [file.path, file.content.toString()]),
  )
}

const recorder = () => {
  const calls: { command: string; args: string[] }[] = []
  return {
    calls,
    deps: {
      runner: async (command: string, args: string[], options?: { cwd?: string }) => {
        calls.push({ command, args })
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

describe('the Wear OS measure variant', () => {
  const files = generated('wearos')
  const gradle = files.get('app/build.gradle') ?? ''
  const sourcesOf = (variant: string): [string, string][] =>
    [...files].filter(([file]) => file.startsWith(`app/src/${variant}/java/`))

  it('is a build type like release, signed with the debug key and not debuggable', () => {
    const measure = /\n {4}measure \{\n([\s\S]*?)\n {4}\}/.exec(gradle)?.[1] ?? ''
    expect(measure).toContain('initWith release')
    expect(measure).toContain('debuggable = false')
    expect(measure).toContain('signingConfig = signingConfigs.debug')
    expect(measure).toContain("matchingFallbacks = ['release']")
    // It measures the production bundle: the release check of the script applies to it.
    expect(gradle).toContain("selector().withBuildType('measure')")
  })

  it('has the recorder in its own source set and the development channel stand-in', () => {
    expect(
      sourcesOf('measure')
        .map(([file]) => path.basename(file))
        .sort(),
    ).toEqual(['WearDevChannel.kt', 'WearMeasure.kt'])
    expect(files.get('app/src/measure/java/wearjs/shell/WearDevChannel.kt')).toBe(
      files.get('app/src/release/java/wearjs/shell/WearDevChannel.kt'),
    )
    expect(files.has('app/src/testMeasure/java/wearjs/shell/WearMeasureTest.kt')).toBe(true)
  })

  it('leaves the recorder out of the main, debug and release sources', () => {
    const recorderText = ['WearMeasureRecorder', 'wear.perf', 'getPss', 'elapsedRealtimeNanos']
    for (const variant of ['main', 'debug', 'release']) {
      for (const [file, text] of sourcesOf(variant)) {
        for (const marker of recorderText) {
          expect({ file, marker, found: text.includes(marker) }).toEqual({
            file,
            marker,
            found: false,
          })
        }
      }
    }
    // Plugin sources and the rest of the project do not name it either.
    const holders = [...files]
      .filter(([, text]) => text.includes('WearMeasureRecorder'))
      .map(([file]) => file)
    expect(holders.sort()).toEqual([
      'app/src/measure/java/wearjs/shell/WearMeasure.kt',
      'app/src/testMeasure/java/wearjs/shell/WearMeasureTest.kt',
    ])
  })

  it('has the same calls in debug and release, which do nothing and read nothing', () => {
    const debug = files.get('app/src/debug/java/wearjs/shell/WearMeasure.kt')
    expect(debug).toBe(files.get('app/src/release/java/wearjs/shell/WearMeasure.kt'))
    expect(debug).not.toMatch(/^import /m)
    expect(debug).toContain('fun renderReceived(): Long = 0L')
    // Every function of the recorder object has a stand-in.
    const functions = (text: string): string[] =>
      [...text.matchAll(/ fun (\w+)\(/g)].map(match => match[1])
    const real = files.get('app/src/measure/java/wearjs/shell/WearMeasure.kt') ?? ''
    const objectPart = real.slice(real.indexOf('object WearMeasure {'))
    expect(functions(debug ?? '')).toEqual(functions(objectPart))
  })

  it('is built by "wear build wearos --measure", and by nothing else', async () => {
    const dir = project()
    const { calls, deps } = recorder()
    const result = await runBuild(dir, 'wearos', { measure: true }, deps)
    expect(calls.at(-1)).toEqual({ command: './gradlew', args: [':app:assembleMeasure'] })
    expect(result.summary[0]).toContain('app/build/outputs/apk/measure/app-measure.apk')
    const plain = recorder()
    await runBuild(dir, 'wearos', {}, plain.deps)
    expect(plain.calls.at(-1)).toEqual({ command: './gradlew', args: ['assembleDebug'] })
  })
})

describe('the watchOS measure configuration', () => {
  const files = generated('watchos')
  const yml = files.get('project.yml') ?? ''

  it('is a Release configuration, and the only one with WEAR_MEASURE', () => {
    expect(yml).toMatch(
      /\nconfigs:\n {2}Debug: debug\n {2}Release: release\n {2}Measure: release\n/,
    )
    const lines = yml.split('\n').filter(line => line.includes('WEAR_MEASURE'))
    expect(lines.length).toBeGreaterThan(0)
    for (const line of lines) {
      expect(line).toMatch(/^\s*(# |"[A-Z_]+\[config=Measure\]": )/)
    }
    // The development channel is compiled in Debug builds only, which Measure is not.
    expect(yml).not.toMatch(/\[config=Measure\]": [^\n]*DEBUG/)
  })

  it('checks the bundle as a Release build does', () => {
    expect(yml).toContain(
      '[ \\"$CONFIGURATION\\" = \\"Release\\" ] || [ \\"$CONFIGURATION\\" = \\"Measure\\" ]',
    )
  })

  it('has a recorder file that holds nothing outside #if WEAR_MEASURE', () => {
    const text = files.get('Sources/WearMeasure.swift') ?? ''
    const lines = text
      .split('\n')
      .filter(line => line.trim() !== '' && !line.startsWith('// Generated'))
    expect(lines[0]).toBe('#if WEAR_MEASURE')
    expect(lines.at(-1)).toBe('#endif')
    expect(lines.filter(line => /^#(if|else|elseif)\b/.test(line))).toEqual(['#if WEAR_MEASURE'])
    // The shim's function is guarded the same way, and Swift calls it from the recorder's side only.
    const shim = files.get('Sources/WearShim.c') ?? ''
    expect(shim.slice(shim.indexOf('wear_engine_memory_used') - 120)).toContain(
      '#ifdef WEAR_MEASURE',
    )
    const callers = [...files]
      .filter(
        ([file, content]) => file.endsWith('.swift') && content.includes('wear_engine_memory_used'),
      )
      .map(([file]) => file)
    expect(callers).toEqual(['Sources/WearRuntime.swift'])
    expect(files.get('Sources/WearRuntime.swift')).toMatch(
      /#if WEAR_MEASURE\n[^#]*wear_engine_memory_used[^#]*#endif/,
    )
  })

  it('is built by "wear build watchos --measure", and by nothing else', async () => {
    const dir = project()
    const { calls, deps } = recorder()
    await runBuild(dir, 'watchos', { measure: true }, deps)
    const build = calls.at(-1)
    expect(build?.command).toBe('xcodebuild')
    expect(build?.args).toEqual(
      expect.arrayContaining(['-configuration', 'Measure', 'generic/platform=watchOS Simulator']),
    )
    const device = recorder()
    await runBuild(dir, 'watchos', { measure: true, device: true }, device.deps)
    const onWatch = device.calls.at(-1)
    expect(onWatch?.args).toEqual(
      expect.arrayContaining(['-configuration', 'Measure', 'generic/platform=watchOS']),
    )
    const plain = recorder()
    await runBuild(dir, 'watchos', {}, plain.deps)
    expect(plain.calls.at(-1)?.args).not.toContain('Measure')
  })
})

describe('wear build --measure', () => {
  it('is refused with --release and with --dev', async () => {
    const dir = project()
    const { deps } = recorder()
    await expect(runBuild(dir, 'wearos', { measure: true, release: true }, deps)).rejects.toThrow(
      '--measure cannot be combined with --release',
    )
    await expect(runBuild(dir, 'wearos', { measure: true, dev: true }, deps)).rejects.toThrow(
      '--measure cannot be combined with --dev',
    )
  })

  it('syncs the production bundle', async () => {
    const dir = project()
    const { deps } = recorder()
    await runBuild(dir, 'wearos', { measure: true }, deps)
    const bundle = fs.readFileSync(
      path.join(dir, 'platforms/wearos/app/src/main/assets/app/app.js'),
      'utf8',
    )
    expect(bundle.startsWith(DEV_BUNDLE_MARKER)).toBe(false)
  })
})

const toolchain = (): string | undefined => {
  if (process.platform !== 'darwin') return 'needs macOS'
  for (const tool of ['clang', 'swiftc', 'nm']) {
    if (spawnSync('xcrun', ['--find', tool], { stdio: 'ignore' }).status !== 0) {
      return `needs Xcode (xcrun --find ${tool} failed)`
    }
  }
  return undefined
}
const reason = toolchain()
const compiled = reason === undefined ? it : it.skip

describe('the compiled objects of the other configurations', () => {
  const symbols = (object: string): string =>
    spawnSync('xcrun', ['nm', '-U', object], { encoding: 'utf8' }).stdout

  compiled(
    `hold no code of the recorder${reason === undefined ? '' : ` (skipped: ${reason})`}`,
    () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-measure-objects-'))
      try {
        const swiftObject = path.join(dir, 'WearMeasure.o')
        const swift = spawnSync(
          'xcrun',
          [
            '-sdk',
            'macosx',
            'swiftc',
            '-c',
            '-parse-as-library',
            '-module-name',
            'Probe',
            path.join(CLI, 'native/watchos/Sources/WearMeasure.swift'),
            '-o',
            swiftObject,
          ],
          { encoding: 'utf8', timeout: 120_000 },
        )
        expect(swift.stderr).toBe('')
        expect(symbols(swiftObject)).not.toContain('WearMeasure')
        expect(symbols(swiftObject)).not.toContain('sysctl')

        const shim = readNativeFile('watchos/Sources/WearShim.c')
        fs.writeFileSync(path.join(dir, 'WearShim.c'), shim)
        for (const file of ['WearShim.h']) {
          fs.copyFileSync(path.join(CLI, 'native/watchos/Sources', file), path.join(dir, file))
        }
        const shimObject = (flags: string[]): string => {
          const object = path.join(dir, `shim${flags.length}.o`)
          const run = spawnSync(
            'xcrun',
            [
              'clang',
              '-c',
              '-w',
              ...flags,
              '-I',
              path.join(CLI, 'assets/quickjs'),
              path.join(dir, 'WearShim.c'),
              '-o',
              object,
            ],
            { encoding: 'utf8', timeout: 120_000 },
          )
          expect(run.status).toBe(0)
          return object
        }
        expect(symbols(shimObject([]))).not.toContain('wear_engine_memory_used')
        expect(symbols(shimObject(['-DWEAR_MEASURE']))).toContain('wear_engine_memory_used')
      } finally {
        fs.rmSync(dir, { recursive: true, force: true })
      }
    },
    240_000,
  )
})
