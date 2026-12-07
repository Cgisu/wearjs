import { spawnSync } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { buildDeviceBundleDetailed } from './commands/sync'
import { starterAppJs } from './commands/init'
import { buildQuickJsProgram, nativeUnavailable } from './native-build'
import { recorderScript, recordingForm } from './commands/dev-record'
import { devTransportScript } from './platforms/dev-transport-script'
import { makeBootstrapJs } from './platforms/shell-bootstrap'
import { JS_THREAD_STACK_BYTES } from './platforms/watchos-policy'
import { testRunConfig } from './testing/config'
import {
  expectedFile,
  LIMIT_MS,
  MEMORY_TRANSCRIPT,
  PLATFORMS,
  prepareRuns,
  ROOT,
  writeExpected,
  writeMemoryRun,
  writeRuns,
} from '../conformance/inputs'

/**
 * The conformance runs in QuickJS, the watchOS engine: the harness
 * (`packages/cli/testing/quickjs/harness.c`) is built with the shell's
 * shim and the vendored engine, unoptimised (as a debug build compiles the
 * engine) and optimised, and runs every run folder on a thread with the
 * shell's stack. Each transcript must equal the one stored from the Node
 * run; the facts must equal `expected/facts.quickjs.json`, which
 * `UPDATE_REFERENCE=1` rewrites. Elsewhere than macOS, or without Xcode,
 * the native cases are skipped.
 */

const tools = {
  buildDeviceBundleDetailed,
  makeBootstrapJs,
  devTransportScript,
  starterAppJs,
  testRunConfig,
  recordingForm,
  recorderScript,
}

const reason = nativeUnavailable([['--find', 'clang']])
const runIt = reason === undefined ? it : it.skip
const named = (title: string): string =>
  reason === undefined ? title : `${title} (skipped: ${reason})`

describe('engine conformance in QuickJS', () => {
  let work = ''
  const folders: { platform: string; id: string; folder: string }[] = []
  const outcomes: Record<string, Record<string, { line: string; actual: string }>> = {}

  beforeAll(() => {
    if (reason !== undefined) return
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-conformance-quickjs-'))
    const prepared = prepareRuns(tools, path.join(work, 'apps'))
    const runs = path.join(work, 'runs')
    writeRuns(runs, prepared, 'quickjs')
    for (const platform of PLATFORMS) {
      for (const id of fs.readdirSync(path.join(runs, platform))) {
        folders.push({ platform, id, folder: path.join(runs, platform, id) })
      }
    }
    // The Wear OS bootstrap with the script of a QuickJS Wear OS shell (not
    // lowered), which the Wear OS conformance project runs on a device.
    const unlowered = prepareRuns(tools, path.join(work, 'apps-stage1'), { wearosForm: 'stage1' })
    const unloweredRuns = path.join(work, 'runs-stage1')
    writeRuns(unloweredRuns, unlowered, 'quickjs', ['wearos'])
    for (const id of fs.readdirSync(path.join(unloweredRuns, 'wearos'))) {
      folders.push({
        platform: 'wearos-stage1',
        id,
        folder: path.join(unloweredRuns, 'wearos', id),
      })
    }
    // The memory limit, in a run of its own.
    const memory = path.join(runs, 'memory')
    writeMemoryRun(memory, prepared)
    folders.push({ platform: 'watchos', id: 'memory', folder: memory })

    /** Builds the harness with `flags` and runs `entries` with it, under `key`. */
    const harness = (key: string, flags: string[], entries: typeof folders): void => {
      const binary = path.join(work, `harness-${key}`)
      buildQuickJsProgram({
        dir: work,
        binary,
        program: [path.join(ROOT, 'packages', 'cli', 'testing', 'quickjs', 'harness.c')],
        flags,
      })
      const run = spawnSync(
        binary,
        [String(JS_THREAD_STACK_BYTES / 1024), ...entries.map(entry => entry.folder)],
        { encoding: 'utf8', timeout: 240_000 },
      )
      const lines = run.stdout.split('\n')
      outcomes[key] = {}
      for (const entry of entries) {
        const actualFile = path.join(entry.folder, 'actual.json')
        outcomes[key][`${entry.id} ${entry.platform}`] = {
          line:
            lines.find(line => line.startsWith(`${entry.folder} `)) ?? `no result: ${run.stderr}`,
          actual: fs.existsSync(actualFile) ? fs.readFileSync(actualFile, 'utf8') : '',
        }
        fs.rmSync(actualFile, { force: true })
      }
    }
    // -O0 is how a debug build compiles the engine.
    const unlimited = folders.filter(entry => entry.id !== 'limits')
    harness('-O0', ['-O0'], unlimited)
    harness('-Os', ['-Os'], unlimited)
    harness(
      'limits',
      ['-Os', `-DWEAR_EVAL_LIMIT_NS=((uint64_t)${LIMIT_MS} * 1000000ULL)`],
      folders.filter(entry => entry.id === 'limits'),
    )
  }, 600_000)

  afterAll(() => {
    if (work) fs.rmSync(work, { recursive: true, force: true })
  })

  // With the record runs, the recording side of the round trip (its replay
  // runs in Node, conformance.spec.ts), and the Date a recording installs.
  const appRuns = [
    ...['starter', 'workouts', 'tempo', 'contract', 'kit'].flatMap(app =>
      ['release', 'dev', 'record'].map(bundle => `${app}.${bundle}`),
    ),
    'dates',
  ]

  runIt.each(appRuns.map(id => [named(id), id]))(
    '%s: each bootstrap gives the stored transcript, optimised and not',
    (_title, id) => {
      for (const level of ['-O0', '-Os']) {
        for (const platform of PLATFORMS) {
          const outcome = outcomes[level][`${id} ${platform}`]
          expect({
            level,
            platform,
            line: outcome.line.endsWith(' done') ? 'done' : outcome.actual,
          }).toEqual({
            level,
            platform,
            line: 'done',
          })
          const stored = fs.readFileSync(expectedFile(id, 'quickjs', platform), 'utf8')
          expect({ level, platform, transcript: JSON.parse(outcome.actual) }).toEqual({
            level,
            platform,
            transcript: JSON.parse(stored),
          })
        }
      }
    },
  )

  runIt.each(appRuns.map(id => [named(id), id]))(
    '%s: the Wear OS bootstrap with the script that is not lowered gives the stored transcript',
    (_title, id) => {
      for (const level of ['-O0', '-Os']) {
        const outcome = outcomes[level][`${id} wearos-stage1`]
        expect({ level, line: outcome.line.endsWith(' done') ? 'done' : outcome.actual }).toEqual({
          level,
          line: 'done',
        })
        const stored = fs.readFileSync(expectedFile(id, 'quickjs', 'wearos', 'stage1'), 'utf8')
        expect({ level, transcript: JSON.parse(outcome.actual) }).toEqual({
          level,
          transcript: JSON.parse(stored),
        })
      }
    },
  )

  runIt(named('records the engine facts (UPDATE_REFERENCE=1 rewrites them)'), async () => {
    const file = expectedFile('facts', 'quickjs', 'watchos')
    const watchos = outcomes['-Os']['facts watchos']
    expect(watchos.line.endsWith(' done') ? 'done' : watchos.actual).toBe('done')
    if (process.env.UPDATE_REFERENCE === '1') await writeExpected(file, watchos.actual)
    const stored = JSON.parse(fs.readFileSync(file, 'utf8'))
    for (const level of ['-O0', '-Os']) {
      for (const platform of PLATFORMS) {
        const outcome = outcomes[level][`facts ${platform}`]
        expect({ level, platform, facts: JSON.parse(outcome.actual) }).toEqual({
          level,
          platform,
          facts: stored,
        })
      }
    }
  })

  runIt(named('stops each entry at the lowered time limit, and the next entry works'), async () => {
    const file = expectedFile('limits', 'quickjs', 'watchos')
    const watchos = outcomes.limits['limits watchos']
    expect(watchos.line.endsWith(' done') ? 'done' : watchos.actual).toBe('done')
    if (process.env.UPDATE_REFERENCE === '1') await writeExpected(file, watchos.actual)
    const stored = JSON.parse(fs.readFileSync(file, 'utf8'))
    for (const platform of PLATFORMS) {
      const outcome = outcomes.limits[`limits ${platform}`]
      expect({ platform, transcript: JSON.parse(outcome.actual) }).toEqual({
        platform,
        transcript: stored,
      })
    }
  })

  runIt(named('ends an allocation loop at the memory limit, and the next entry works'), () => {
    for (const level of ['-O0', '-Os']) {
      const outcome = outcomes[level]['memory watchos']
      expect({ level, transcript: JSON.parse(outcome.actual || '[]') }).toEqual({
        level,
        transcript: MEMORY_TRANSCRIPT,
      })
    }
  })
})
