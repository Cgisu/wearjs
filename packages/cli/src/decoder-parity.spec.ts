import { spawnSync } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { getPlatformDefinition } from './platforms'
import { DEFAULT_CAPABILITIES } from './platforms/capabilities'
import { RENDER_TREE_CASES } from './platforms/render-tree-cases'
import { shellConstants, wearGeneratedSwift } from './platforms/shell-constants'
import { renderTreeSwift } from './platforms/watchos-swift'
import { renderTreeCasesSwift, renderTreeDecodeTestsSwift } from './platforms/watchos-swift-tests'
import { renderTreeCasesKt, renderTreeParseTestKt } from './platforms/wearos-kotlin-tests'
import { workspacePlugins } from '../test/workspace-plugins'

/**
 * The shell decoders are held to one contract: every Wear OS parser test has
 * a watchOS decoder test, and both read the same payloads from
 * render-tree-cases.ts, which each shell gets as a generated file of its own
 * (RenderTreeCases.swift, RenderTreeCases.kt). On a Mac with Xcode the Swift tests are also built
 * for macOS and run here; elsewhere that step is skipped.
 */

/** Kotlin tests whose Swift counterpart has another name, with the reason. */
const RENAMED: Record<string, string> = {
  // The Swift decoder throws where the Kotlin parser returns null.
  malformedJsonParsesToNull: 'malformedJsonThrows',
}

/**
 * Kotlin tests of the render model with no watchOS step to test, with the reason.
 */
const KOTLIN_ONLY: Record<string, string> = {
  // The Wear OS model holds the open input until the system's result comes
  // back; on watchOS, TextFieldLink's onSubmit sends the text itself.
  aConfirmedInputIsSentOnceAndACancelSendsNothing: 'the remote input result',
  // The remote input runs in an activity of its own, so its result can reach a
  // recreated activity; TextFieldLink's input belongs to the watchOS app's view.
  anInputResultAfterARecreatedActivityGoesToTheFirstRenderThatHoldsTheNode:
    'the remote input result after a recreated activity',
}

const kotlin = renderTreeParseTestKt('com.example.app')
const swift = renderTreeDecodeTestsSwift
const kotlinCases = renderTreeCasesKt('com.example.app')
const swiftCases = renderTreeCasesSwift()
const kotlinTests = [...kotlin.matchAll(/@Test\n {2}fun (\w+)\(/g)]
  .map(match => match[1])
  .filter(name => !(name in KOTLIN_ONLY))
const swiftTests = [...swift.matchAll(/^ {2}func (test\w+)\(/gm)].map(match => match[1])
const swiftName = (kotlinName: string): string => {
  const name = RENAMED[kotlinName] ?? kotlinName
  return `test${name[0].toUpperCase()}${name.slice(1)}`
}
const withoutSpace = (text: string): string => text.replace(/\s+/g, '')

describe('decoder parity between the watchOS and Wear OS shells', () => {
  it('has a Swift test for every Kotlin parser test', () => {
    expect(kotlinTests.length).toBeGreaterThan(15)
    expect(swiftTests).toEqual(kotlinTests.map(swiftName))
    for (const name of Object.keys(KOTLIN_ONLY)) expect(kotlin).toContain(`fun ${name}()`)
  })

  it('embeds every shared payload in both case files, under the same name', () => {
    for (const [id, json] of Object.entries(RENDER_TREE_CASES)) {
      expect({ id, inKotlin: withoutSpace(kotlinCases).includes(withoutSpace(json)) }).toEqual({
        id,
        inKotlin: true,
      })
      expect({ id, inSwift: withoutSpace(swiftCases).includes(withoutSpace(json)) }).toEqual({
        id,
        inSwift: true,
      })
      expect(kotlinCases).toContain(`  const val ${id} = `)
      expect(swiftCases).toContain(`  static let ${id} = `)
    }
  })

  it('reads the same payloads from the case files in both test files', () => {
    const used = (text: string): string[] =>
      [...new Set([...text.matchAll(/RenderTreeCases\.(\w+)/g)].map(match => match[1]))].sort()
    expect(used(swift)).toEqual(used(kotlin))
    expect(used(swift).length).toBeGreaterThan(15)
  })

  it('keeps the decoder free of watch-only frameworks', () => {
    expect([...renderTreeSwift.matchAll(/^import (\w+)/gm)].map(match => match[1])).toEqual([
      'Foundation',
    ])
  })

  it('generates a unit-test target that compiles the decoder in and runs in the scheme', () => {
    const files = getPlatformDefinition('watchos').generate({
      plugins: workspacePlugins(),
      projectDir: '/project',
      platformDir: '/project/platforms/watchos',
      config: { appId: 'com.example.mywatch', appName: 'My Watch App', appDir: 'app' },
    })
    const yml = files.find(file => file.path === 'project.yml')!.content as string
    const target = yml.slice(yml.indexOf('  MyWatchAppUnitTests:\n'), yml.indexOf('\nschemes:'))
    expect(target).toContain('type: bundle.unit-test')
    expect(target).toContain('platform: watchOS')
    expect(target).toContain('      - UnitTests\n      - Sources/RenderTree.swift\n')
    expect(target).toContain('PRODUCT_BUNDLE_IDENTIFIER: com.example.mywatch.unittests')
    expect(yml).toContain('    test:\n      targets:\n        - MyWatchAppUnitTests\n')
    const paths = files.map(file => file.path)
    expect(paths).toContain('Sources/RenderTree.swift')
    expect(paths).toContain('UnitTests/RenderTreeDecodeTests.swift')
  })
})

/** Why the Swift tests cannot run on this machine, or undefined when they can. */
const swiftUnavailable = (): string | undefined => {
  if (process.platform !== 'darwin') return 'needs macOS'
  for (const args of [
    ['--find', 'swiftc'],
    ['--find', 'xctest'],
  ]) {
    if (spawnSync('xcrun', args, { stdio: 'ignore' }).status !== 0) {
      return `needs Xcode (xcrun ${args.join(' ')} failed)`
    }
  }
  return undefined
}

const unavailable = swiftUnavailable()
const runSwift = unavailable === undefined ? it : it.skip

describe('the Swift decoder tests on the host', () => {
  runSwift(
    unavailable === undefined
      ? 'build for macOS and pass'
      : `build for macOS and pass (skipped: ${unavailable})`,
    () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-decoder-tests-'))
      try {
        fs.writeFileSync(path.join(dir, 'RenderTree.swift'), renderTreeSwift)
        // The decoder reads the schema version from the generated constants.
        fs.writeFileSync(
          path.join(dir, 'WearGenerated.swift'),
          wearGeneratedSwift(shellConstants(DEFAULT_CAPABILITIES, workspacePlugins())),
        )
        fs.writeFileSync(path.join(dir, 'RenderTreeDecodeTests.swift'), swift)
        fs.writeFileSync(path.join(dir, 'RenderTreeCases.swift'), swiftCases)
        const bundle = path.join(dir, 'Decoder.xctest')
        fs.mkdirSync(path.join(bundle, 'Contents', 'MacOS'), { recursive: true })
        fs.writeFileSync(
          path.join(bundle, 'Contents', 'Info.plist'),
          '<?xml version="1.0" encoding="UTF-8"?>\n' +
            '<plist version="1.0"><dict>' +
            '<key>CFBundleIdentifier</key><string>dev.wearjs.decodertests</string>' +
            '<key>CFBundleExecutable</key><string>Decoder</string>' +
            '<key>CFBundlePackageType</key><string>BNDL</string>' +
            '</dict></plist>\n',
        )
        const platform = spawnSync('xcrun', ['--sdk', 'macosx', '--show-sdk-platform-path'], {
          encoding: 'utf8',
        }).stdout.trim()
        const frameworks = path.join(platform, 'Developer', 'Library', 'Frameworks')
        const libraries = path.join(platform, 'Developer', 'usr', 'lib')
        const build = spawnSync(
          'xcrun',
          [
            '-sdk',
            'macosx',
            'swiftc',
            '-parse-as-library',
            '-module-name',
            'Decoder',
            '-F',
            frameworks,
            '-I',
            libraries,
            '-L',
            libraries,
            '-framework',
            'XCTest',
            '-Xlinker',
            '-bundle',
            '-Xlinker',
            '-rpath',
            '-Xlinker',
            frameworks,
            '-Xlinker',
            '-rpath',
            '-Xlinker',
            libraries,
            path.join(dir, 'RenderTree.swift'),
            path.join(dir, 'WearGenerated.swift'),
            path.join(dir, 'RenderTreeDecodeTests.swift'),
            path.join(dir, 'RenderTreeCases.swift'),
            '-o',
            path.join(bundle, 'Contents', 'MacOS', 'Decoder'),
          ],
          { encoding: 'utf8', timeout: 240_000 },
        )
        if (build.status !== 0) throw new Error(`swiftc failed:\n${build.stderr}${build.stdout}`)
        const run = spawnSync('xcrun', ['xctest', bundle], { encoding: 'utf8', timeout: 60_000 })
        const output = `${run.stdout}${run.stderr}`
        const summary = /Executed (\d+) tests?, with (\d+) failures?/.exec(output)
        if (run.status !== 0 || !summary) throw new Error(`xctest failed:\n${output}`)
        expect({ executed: Number(summary[1]), failures: Number(summary[2]) }).toEqual({
          executed: swiftTests.length,
          failures: 0,
        })
      } finally {
        fs.rmSync(dir, { recursive: true, force: true })
      }
    },
    300_000,
  )
})
