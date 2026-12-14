import { spawnSync } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { recorderScript, recordingForm } from './commands/dev-record'
import { starterAppJs } from './commands/init'
import { buildDeviceBundleDetailed } from './commands/sync'
import { buildQuickJsProgram, nativeUnavailable } from './native-build'
import { devTransportScript } from './platforms/dev-transport-script'
import { makeBootstrapJs } from './platforms/shell-bootstrap'
import { JS_THREAD_STACK_BYTES } from './platforms/watchos-policy'
import { testRunConfig } from './testing/config'
import { PLATFORMS, prepareRuns, ROOT, writeHeapRun } from '../conformance/inputs'

/**
 * The heap of the engine (`mem.engine` of docs/guide/performance.md) while an
 * app is used: the release bundle of each app runs in QuickJS, built for
 * macOS with the shell's shim, and `conformance/quickjs/heap.js` opens the
 * first item of the first screen's list and goes back, 300 times. The bytes
 * in use are counted by the engine from what the script holds, so they are
 * the same in every run. The processor time is not, and has no limit;
 * `WEAR_HEAP_REPORT=1` prints both. Elsewhere than macOS, or without Xcode,
 * the cases are skipped.
 */

/**
 * The bytes in use on the first screen, before the first tap, may not exceed
 * this. Each limit is the larger reading of the two bootstraps when the limit
 * was set plus 20 %, rounded up to 1,000 bytes. A limit changes in the commit
 * that changes the number on purpose.
 */
const LIMITS: Record<string, number> = {
  starter: 313_000,
  workouts: 349_000,
  tempo: 615_000,
}

/**
 * What the bytes in use may rise by between the 100th and the 300th time the
 * app is back on its first screen, 400 renders apart. It leaves room for the
 * samples that heap.js holds, and for nothing that is kept for each render.
 */
const GROWTH_LIMIT = 1_000

/** A script that keeps the payload of every event, to show that the growth limit finds it. */
const LEAK = `;(function () {
  var kept = []
  var deliver = globalThis.__wearNativeEvent
  globalThis.__wearNativeEvent = function (plugin, name, json) {
    kept.push(JSON.parse(json))
    return deliver(plugin, name, json)
  }
})()
`

interface Sample {
  cycles: number
  bytes: number
  micros: number
}

const reason = nativeUnavailable([['--find', 'clang']])
const runIt = reason === undefined ? it : it.skip
const named = (title: string): string =>
  reason === undefined ? title : `${title} (skipped: ${reason})`

describe("the engine's heap", () => {
  let work = ''
  const results: Record<string, string> = {}

  beforeAll(() => {
    if (reason !== undefined) return
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-engine-heap-'))
    const prepared = prepareRuns(
      {
        buildDeviceBundleDetailed,
        makeBootstrapJs,
        devTransportScript,
        starterAppJs,
        testRunConfig,
        recordingForm,
        recorderScript,
      },
      path.join(work, 'apps'),
    )
    const runs: string[] = []
    const add = (id: string, app: string, platform: string, extra?: string): void => {
      writeHeapRun(path.join(work, id), prepared, app, platform, extra)
      runs.push(id)
    }
    for (const app of Object.keys(LIMITS)) {
      for (const platform of PLATFORMS) add(`${app}.${platform}`, app, platform)
    }
    add('leak', 'starter', 'watchos', LEAK)

    // As a release build compiles the engine, with the measure build's reading.
    const binary = path.join(work, 'harness')
    buildQuickJsProgram({
      dir: work,
      binary,
      program: [path.join(ROOT, 'packages', 'cli', 'testing', 'quickjs', 'harness.c')],
      flags: ['-Os', '-DWEAR_MEASURE'],
    })
    const run = spawnSync(
      binary,
      [String(JS_THREAD_STACK_BYTES / 1024), ...runs.map(id => path.join(work, id))],
      { encoding: 'utf8', timeout: 120_000 },
    )
    for (const id of runs) {
      const file = path.join(work, id, 'actual.json')
      results[id] = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : `no result: ${run.stderr}`
    }
  }, 300_000)

  afterAll(() => {
    if (work) fs.rmSync(work, { recursive: true, force: true })
  })

  /** The samples of a run; a run that failed wrote its message instead. */
  const samplesOf = (id: string): Sample[] => {
    expect(results[id]).toMatch(/^\[\{"cycles"/)
    const samples = JSON.parse(results[id]) as Sample[]
    expect(samples.map(sample => sample.cycles)).toEqual([0, 100, 300])
    return samples
  }

  runIt.each(
    Object.keys(LIMITS).flatMap(app =>
      PLATFORMS.map((platform: string): [string, string, string] => [
        named(`${app}, ${platform}`),
        app,
        platform,
      ]),
    ),
  )('%s: within its limit on the first screen, and no growth', (_title, app, platform) => {
    const [first, warm, last] = samplesOf(`${app}.${platform}`)
    if (process.env.WEAR_HEAP_REPORT) {
      const perRender = (last.micros - warm.micros) / (2 * (last.cycles - warm.cycles))
      process.stderr.write(
        `mem.engine ${app} ${platform}: ${first.bytes} bytes, ${last.bytes} after 600 renders, ` +
          `${perRender.toFixed(0)} µs of processor time for each render\n`,
      )
    }
    expect(first.bytes).toBeLessThanOrEqual(LIMITS[app])
    expect(last.bytes - warm.bytes).toBeLessThanOrEqual(GROWTH_LIMIT)
  })

  runIt(named('a script that keeps every event is over the growth limit'), () => {
    const [, warm, last] = samplesOf('leak')
    expect(last.bytes - warm.bytes).toBeGreaterThan(GROWTH_LIMIT)
  })
})
