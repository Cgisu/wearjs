import { spawnSync } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { getPlatformDefinition } from './platforms'
import { workspacePlugins } from '../test/workspace-plugins'

/**
 * The watchOS shell's Foundation-only sources tested on the Mac with Swift
 * Package Manager. `host-tests/watchos/` holds the package description and the
 * tests that run on the Mac only (Swift Testing): the render model (with a
 * stand-in for the runtime), the snapshot file and the scroll tracker, and the
 * golden render trees of @wearjs/ui. This spec writes the shell sources and
 * the shell's own unit tests (UnitTests/, XCTest) of a default project next to
 * them, as `wear sync` generates them (directives and tokens applied), with the
 * Foundation-only sources of plugins that a default project does not have
 * (PLUGIN_SOURCES), and runs `swift test`. `swift test` builds with DEBUG, so the development
 * build's branches are the ones tested.
 *
 * Each generated Swift source is either compiled here or listed with the
 * reason it is not. Elsewhere than macOS, or without Xcode, the run is
 * skipped. With WEAR_HOST_PACKAGE_DIR set the package is written to that
 * folder and kept, so `swift test` can be run there again.
 */

const HOST_DIR = path.resolve(__dirname, '..', 'host-tests', 'watchos')
const HOST_TESTS_DIR = path.join(HOST_DIR, 'Tests', 'WearShellHostTests')
const FIXTURES_DIR = path.resolve(__dirname, '..', '..', 'ui', 'src', 'fixtures')

/** The generated sources the package compiles. */
const COMPILED = [
  'RenderModel.swift',
  'RenderTree.swift',
  'WearBridgeTypes.swift',
  'WearGenerated.swift',
  'WearIconTable.swift',
  'WearMeasure.swift',
  'WearOpen.swift',
  'WearPerf.swift',
  'WearPolicy.swift',
  'WearShellFingerprint.swift',
  'WearSnapshot.swift',
]

/** The generated sources the package leaves out, and why. */
const LEFT_OUT: Record<string, string> = {
  'RenderTreeView.swift': 'SwiftUI views with UIKit and WatchKit',
  'WearApp.swift': 'the SwiftUI app entry and its WatchKit delegate',
  'WearDevChannel.swift': 'imports WatchKit and notify',
  'WearHapticsPlugin.swift': 'imports WatchKit',
  'WearPlugins.swift': 'registers the plugins with the runtime',
  'WearRuntime.swift': 'needs the engine (QuickJS through WearShim); runtime-host.spec.ts runs it',
  'WearStoragePlugin.swift': 'registers with the runtime and writes the standard user defaults',
}

/** Foundation-only sources of opt-in plugins, tested in HOST_TESTS_DIR too. */
const PLUGIN_SOURCES = [
  'notifications/native/watchos/WearNotificationRepeat.swift',
  'phone-link/native/ios/WearPhoneLinkInbox.swift',
  'widgets/native/watchos/WearWidgetsStore.swift',
].map(file => path.resolve(__dirname, '..', '..', 'plugins', file))

/** The unit tests (XCTest) that those plugins add to a generated project. */
const PLUGIN_TESTS = ['widgets/native/watchos/tests/WearWidgetsStoreTests.swift'].map(file =>
  path.resolve(__dirname, '..', '..', 'plugins', file),
)

/** The frameworks the compiled sources may import. */
const HOST_IMPORTS = new Set(['Foundation', 'os', 'Darwin'])

const generated = getPlatformDefinition('watchos').generate({
  plugins: workspacePlugins(),
  projectDir: '/project',
  platformDir: '/project/platforms/watchos',
  config: { appId: 'com.example.host', appName: 'Host', appDir: 'app' },
})
const textOf = (file: (typeof generated)[number]): string => file.content.toString()
const sources = generated.filter(file => /^Sources\/[^/]+\.swift$/.test(file.path))
const unitTests = generated.filter(file => /^UnitTests\/[^/]+\.swift$/.test(file.path))
const hostTests = fs.readdirSync(HOST_TESTS_DIR).filter(name => name.endsWith('.swift'))

const countMatches = (texts: string[], pattern: RegExp): number =>
  texts.reduce((sum, text) => sum + [...text.matchAll(pattern)].length, 0)

describe('the watchOS shell sources on the host', () => {
  it('compiles or names a reason for every generated Swift source', () => {
    const names = sources.map(file => path.basename(file.path)).sort()
    expect(names).toEqual([...COMPILED, ...Object.keys(LEFT_OUT)].sort())
    expect(COMPILED.filter(name => name in LEFT_OUT)).toEqual([])
  })

  it('compiles only sources that import what the Mac has', () => {
    for (const file of sources.filter(file => COMPILED.includes(path.basename(file.path)))) {
      const imports = [...textOf(file).matchAll(/^import (\w+)/gm)].map(match => match[1])
      expect({ file: file.path, imports: imports.filter(name => !HOST_IMPORTS.has(name)) }).toEqual(
        {
          file: file.path,
          imports: [],
        },
      )
    }
    for (const file of PLUGIN_SOURCES) {
      const text = fs.readFileSync(file, 'utf8')
      expect([...text.matchAll(/^import (\w+)/gm)].map(match => match[1])).toEqual(['Foundation'])
      expect(text).not.toMatch(/#wear|__WEAR_TOKEN_/)
    }
  })

  it('has the shell unit tests and the host tests', () => {
    expect(unitTests.map(file => path.basename(file.path)).sort()).toEqual([
      'RenderTreeCases.swift',
      'RenderTreeDecodeTests.swift',
      'WearPerfTests.swift',
      'WearPolicyTests.swift',
    ])
    expect(hostTests.length).toBeGreaterThan(3)
    expect(
      fs.readdirSync(FIXTURES_DIR).filter(name => name.endsWith('.json')).length,
    ).toBeGreaterThan(2)
  })
})

/** Why the package cannot be built here, or undefined when it can. */
const swiftUnavailable = (): string | undefined => {
  if (process.platform !== 'darwin') return 'needs macOS'
  for (const tool of ['swift', 'xctest']) {
    if (spawnSync('xcrun', ['--find', tool], { stdio: 'ignore' }).status !== 0) {
      return `needs Xcode (xcrun --find ${tool} failed)`
    }
  }
  return undefined
}

const reason = swiftUnavailable()
const runSwift = reason === undefined ? it : it.skip

describe('swift test of the watchOS shell sources', () => {
  runSwift(
    reason === undefined ? 'passes on the Mac' : `passes on the Mac (skipped: ${reason})`,
    () => {
      const kept = process.env.WEAR_HOST_PACKAGE_DIR
      const dir = kept ?? fs.mkdtempSync(path.join(os.tmpdir(), 'wear-watchos-host-'))
      try {
        const target = path.join(dir, 'Tests', 'WearShellHostTests')
        fs.rmSync(target, { recursive: true, force: true })
        fs.mkdirSync(path.join(target, 'Shell'), { recursive: true })
        fs.mkdirSync(path.join(target, 'ShellTests'), { recursive: true })
        fs.copyFileSync(path.join(HOST_DIR, 'Package.swift'), path.join(dir, 'Package.swift'))
        for (const name of hostTests) {
          fs.copyFileSync(path.join(HOST_TESTS_DIR, name), path.join(target, name))
        }
        for (const file of sources.filter(file => COMPILED.includes(path.basename(file.path)))) {
          fs.writeFileSync(path.join(target, 'Shell', path.basename(file.path)), textOf(file))
        }
        for (const file of PLUGIN_SOURCES) {
          fs.copyFileSync(file, path.join(target, 'Shell', path.basename(file)))
        }
        for (const file of unitTests) {
          fs.writeFileSync(path.join(target, 'ShellTests', path.basename(file.path)), textOf(file))
        }
        for (const file of PLUGIN_TESTS) {
          fs.copyFileSync(file, path.join(target, 'ShellTests', path.basename(file)))
        }

        const run = spawnSync(
          'xcrun',
          ['swift', 'test', '--package-path', dir, '--no-parallel', '--jobs', '2'],
          {
            encoding: 'utf8',
            timeout: 540_000,
            maxBuffer: 64 * 1024 * 1024,
            env: { ...process.env, WEAR_UI_FIXTURES: FIXTURES_DIR },
          },
        )
        const output = `${run.stdout}${run.stderr}`
        // XCTest prints a summary per suite; the last one is of all tests.
        const xctest = [...output.matchAll(/Executed (\d+) tests?, with (\d+) failures?/g)].pop()
        const testing = /Test run with (\d+) tests? (?:in \d+ suites? )?(passed|failed)/.exec(
          output,
        )
        if (run.status !== 0 || !xctest || !testing) {
          throw new Error(`swift test failed (status ${run.status}):\n${output.slice(-20_000)}`)
        }
        expect({
          xctest: { executed: Number(xctest[1]), failures: Number(xctest[2]) },
          testing: { executed: Number(testing[1]), result: testing[2] },
        }).toEqual({
          xctest: {
            executed: countMatches(
              [
                ...unitTests.map(textOf),
                ...PLUGIN_TESTS.map(file => fs.readFileSync(file, 'utf8')),
              ],
              /^ {2}func test\w+\(/gm,
            ),
            failures: 0,
          },
          testing: {
            executed: countMatches(
              hostTests.map(name => fs.readFileSync(path.join(HOST_TESTS_DIR, name), 'utf8')),
              /^ {2}@Test func /gm,
            ),
            result: 'passed',
          },
        })
      } finally {
        if (!kept) fs.rmSync(dir, { recursive: true, force: true })
      }
    },
    600_000,
  )
})
