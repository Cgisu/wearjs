import { spawnSync } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { readNativeFile } from './platforms/native-files'
import { wearPerfSwift } from './platforms/watchos-swift'
import { wearPerfTestsSwift } from './platforms/watchos-swift-tests'

/**
 * The markers of the start and of the round trips that the watchOS and Wear OS
 * shells carry in every build: signposts on watchOS, the fully-drawn report and the
 * acknowledgement of a render on Wear OS. The behaviour of the runtimes is
 * run on the host in `runtime-host.spec.ts` and in the shells' own unit
 * tests; this file pins what only the sources show.
 */

/** The metric ids of the performance guide that the shells mark. */
const INTERVALS = [
  'start.cold',
  'start.engine',
  'start.bundle',
  'start.firstRender',
  'render.apply',
  'action.roundTrip',
]

describe('the markers of the watchOS shell', () => {
  it('name one signpost for each interval, and no other', () => {
    const named = [...wearPerfSwift.matchAll(/case \w+ = "([a-zA-Z.]+)"/g)].map(match => match[1])
    expect(named).toEqual(INTERVALS)
    for (const id of INTERVALS) {
      expect(wearPerfSwift).toContain(`signposter.beginInterval("${id}", id: id)`)
      expect(wearPerfSwift).toContain(`signposter.endInterval("${id}", span.state)`)
    }
    expect(wearPerfSwift).toContain('OSSignposter(subsystem: "wearjs.shell", category: "perf")')
  })

  it('send no message with a signpost, so nothing of the script or a payload reaches one', () => {
    const calls = [...wearPerfSwift.matchAll(/(?:beginInterval|endInterval)\(([^)]*)\)/g)].map(
      match => match[1],
    )
    expect(calls).toHaveLength(INTERVALS.length * 2)
    expect(calls.every(args => /^"[a-zA-Z.]+", (id: id|span\.state)$/.test(args))).toBe(true)
  })

  it('are begun and ended where the runtime and the model handle them', () => {
    const runtime = readNativeFile('watchos/Sources/WearRuntime.swift')
    const model = readNativeFile('watchos/Sources/RenderModel.swift')
    const app = readNativeFile('watchos/Sources/WearApp.swift')
    expect(app).toContain('WearPerf.launch()')
    expect(runtime).toContain('WearPerf.engineReady()')
    expect(runtime).toContain('WearPerf.bundleLoaded()')
    expect(runtime).toContain('WearPerf.actionSent()')
    expect(runtime).toContain('let applying = WearPerf.begin(.renderApply)')
    // Every path out of the render handler ends the interval it began.
    expect(runtime.match(/WearPerf\.end\(applying\)/g)).toHaveLength(3)
    expect(model).toContain('WearPerf.renderApplied()')
  })
})

describe('the markers of the Wear OS shell', () => {
  const runtime = readNativeFile('wearos/main/WearRuntime.kt')
  const activity = readNativeFile('wearos/main/MainActivity.kt')

  it('report the activity fully drawn once, when the first render is applied', () => {
    expect(activity).toContain('runtime.onFirstRender = { reportFullyDrawn() }')
    expect(activity.match(/reportFullyDrawn\(\)/g)).toHaveLength(1)
    expect(runtime).toContain('onFirstRender?.invoke()')
    expect(runtime).toMatch(
      /private fun firstRenderApplied\(\) \{\n\s+if \(firstRenderLogged\) return/,
    )
  })

  it('acknowledge Ui.render after the payload is applied, as watchOS does', () => {
    expect(runtime).toContain('wearApplyOnMain(')
    expect(runtime).toContain('acknowledge = { complete(WearResult.ok) }')
    // No other acknowledgement of a payload that is applied: the one in the
    // block above is followed by the failure and the mismatch paths only.
    const render = runtime.slice(
      runtime.indexOf('"render" -> {'),
      runtime.indexOf('"saveSnapshot"'),
    )
    expect(render.match(/complete\(WearResult\.ok\)/g)).toHaveLength(2)
  })
})

const xctestReason = (): string | undefined => {
  if (process.platform !== 'darwin') return 'needs macOS'
  const found = spawnSync('xcrun', ['--find', 'xctest'], { stdio: 'ignore' })
  return found.status === 0 ? undefined : 'needs Xcode (xcrun --find xctest failed)'
}
const reason = xctestReason()
const runOnHost = reason === undefined ? it : it.skip

describe('the Swift interval tests', () => {
  runOnHost(
    `run on the host${reason === undefined ? '' : ` (skipped: ${reason})`}`,
    () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-perf-tests-'))
      try {
        fs.writeFileSync(path.join(dir, 'WearPerf.swift'), wearPerfSwift)
        fs.writeFileSync(path.join(dir, 'WearPerfTests.swift'), wearPerfTestsSwift)
        const bundle = path.join(dir, 'Perf.xctest')
        fs.mkdirSync(path.join(bundle, 'Contents', 'MacOS'), { recursive: true })
        fs.writeFileSync(
          path.join(bundle, 'Contents', 'Info.plist'),
          '<?xml version="1.0" encoding="UTF-8"?>\n' +
            '<plist version="1.0"><dict>' +
            '<key>CFBundleIdentifier</key><string>dev.wearjs.perftests</string>' +
            '<key>CFBundleExecutable</key><string>Perf</string>' +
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
            'Perf',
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
            path.join(dir, 'WearPerf.swift'),
            path.join(dir, 'WearPerfTests.swift'),
            '-o',
            path.join(bundle, 'Contents', 'MacOS', 'Perf'),
          ],
          { encoding: 'utf8', timeout: 240_000 },
        )
        if (build.status !== 0) throw new Error(`swiftc failed:\n${build.stderr}${build.stdout}`)
        const run = spawnSync('xcrun', ['xctest', bundle], { encoding: 'utf8', timeout: 60_000 })
        const output = `${run.stdout}${run.stderr}`
        const summary = /Executed (\d+) tests?, with (\d+) failures?/.exec(output)
        if (run.status !== 0 || !summary) throw new Error(`xctest failed:\n${output}`)
        const declared = [...wearPerfTestsSwift.matchAll(/^ {2}func (test\w+)\(/gm)].length
        expect({ executed: Number(summary[1]), failures: Number(summary[2]) }).toEqual({
          executed: declared,
          failures: 0,
        })
      } finally {
        fs.rmSync(dir, { recursive: true, force: true })
      }
    },
    300_000,
  )
})
