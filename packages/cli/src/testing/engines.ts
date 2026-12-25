import { spawnSync } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { buildQuickJsProgram, nativeUnavailable } from '../native-build'
import { JS_THREAD_STACK_BYTES } from '../platforms/watchos-policy'
import type { RunFile } from './node-harness'
import {
  runScenario,
  settleSnapshots,
  type RunRecord,
  type ScenarioResult,
  type ScenarioRunOptions,
  type TestPlatform,
} from './scenarios'

/**
 * Scenarios in the engine of the watches, outside a device: QuickJS, built
 * with the watchOS shell's shim as a debug build compiles it. Each run is the
 * Node run's files in a folder (`order.txt`: the setup files, `--`, the app
 * files), served by the harness of the engine (`testing/quickjs/harness.c`),
 * which writes the transcript.
 */

/** An engine a scenario runs in besides Node. */
export type TestEngine = 'quickjs'

export const TEST_ENGINES: readonly TestEngine[] = ['quickjs']

/** The platform whose shell runs each engine. */
export const ENGINE_PLATFORMS: Record<TestEngine, TestPlatform> = {
  quickjs: 'watchos',
}

export const ENGINE_NAMES: Record<TestEngine, string> = { quickjs: 'QuickJS' }

/** The folder of the scripted shell's files, shipped with the CLI. */
const TESTING = path.resolve(__dirname, '..', '..', 'testing')

/** One run for an engine: the files the Node run evaluated, and its time zone. */
export interface EngineRun {
  /** A name unique among the runs of one call, used as the folder's name. */
  id: string
  setup: RunFile[]
  app: RunFile[]
  /** The `TZ` of the run's process. */
  timeZone: string
}

/** What an engine made of a run: its transcript, or why it stopped. */
export type EngineOutcome = { status: 'done'; text: string } | { status: 'fail'; text: string }

/** Why the engine cannot run scenarios here, or undefined. */
export function engineUnavailable(): string | undefined {
  const reason = nativeUnavailable([['--find', 'clang']])
  return reason === undefined
    ? undefined
    : `--engine quickjs builds QuickJS with Xcode's clang: ${reason}`
}

/** Writes each run into `<dir>/<id>/`: its files under their own names, and `order.txt`. */
function writeRunFolders(dir: string, runs: readonly EngineRun[]): void {
  for (const run of runs) {
    const folder = path.join(dir, run.id)
    fs.mkdirSync(folder, { recursive: true })
    const names: string[][] = [[], []]
    ;[run.setup, run.app].forEach((files, part) => {
      files.forEach(([name, code], index) => {
        // Flat names: a harness reads `<folder>/<name>`.
        const file = `${part === 0 ? 's' : 'a'}${index}-${path.basename(name)}`
        fs.writeFileSync(path.join(folder, file), code)
        names[part].push(file)
      })
    })
    fs.writeFileSync(
      path.join(folder, 'order.txt'),
      `${[...names[0], '--', ...names[1]].join('\n')}\n`,
    )
  }
}

/** The runs grouped by time zone, each group run by one process of the engine. */
const byZone = (runs: readonly EngineRun[]): Map<string, EngineRun[]> => {
  const groups = new Map<string, EngineRun[]>()
  for (const run of runs) groups.set(run.timeZone, [...(groups.get(run.timeZone) ?? []), run])
  return groups
}

/** Runs the runs in QuickJS, built with the shell's shim, unoptimised as a debug build compiles it. */
function runInQuickJs(runs: readonly EngineRun[], work: string): Map<string, EngineOutcome> {
  const binary = path.join(work, 'harness')
  buildQuickJsProgram({
    dir: work,
    binary,
    program: [path.join(TESTING, 'quickjs', 'harness.c')],
    flags: ['-O0'],
  })
  const outcomes = new Map<string, EngineOutcome>()
  for (const [zone, group] of byZone(runs)) {
    const dir = path.join(work, 'runs')
    fs.rmSync(dir, { recursive: true, force: true })
    writeRunFolders(dir, group)
    const folders = group.map(run => path.join(dir, run.id))
    const result = spawnSync(binary, [String(JS_THREAD_STACK_BYTES / 1024), ...folders], {
      encoding: 'utf8',
      env: { ...process.env, TZ: zone },
      timeout: 600_000,
    })
    for (const run of group) {
      const folder = path.join(dir, run.id)
      const line = (result.stdout ?? '').split('\n').find(text => text.startsWith(`${folder} `))
      const actual = path.join(folder, 'actual.json')
      const text = fs.existsSync(actual) ? fs.readFileSync(actual, 'utf8') : ''
      outcomes.set(
        run.id,
        line === `${folder} done`
          ? { status: 'done', text }
          : {
              status: 'fail',
              text: text || `the harness stopped: ${result.stderr || result.error}`,
            },
      )
    }
  }
  return outcomes
}

/**
 * Runs `runs` in `engine` and gives each run's outcome by id. The work
 * happens in a temporary folder, removed afterwards.
 */
export function runOnEngine(
  engine: TestEngine,
  runs: readonly EngineRun[],
): Map<string, EngineOutcome> {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), `wear-test-${engine}-`))
  try {
    return runInQuickJs(runs, work)
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
  }
}

/** The lines where an engine's transcript differs from Node's, as `- node` and `+ engine`, at most 12. */
export function transcriptDifference(node: string, engine: string): string[] {
  const lines = (text: string): string[] => {
    try {
      const entries = JSON.parse(text) as unknown[]
      return Array.isArray(entries) ? entries.map(entry => JSON.stringify(entry)) : [text]
    } catch {
      return [text]
    }
  }
  const a = lines(node)
  const b = lines(engine)
  const out: string[] = []
  for (let i = 0; i < Math.max(a.length, b.length) && out.length < 12; i++) {
    if (a[i] === b[i]) continue
    if (a[i] !== undefined) out.push(`- ${a[i]}`)
    if (b[i] !== undefined) out.push(`+ ${b[i]}`)
  }
  return out
}

/**
 * Runs scenario files on Node and then in `engine`, for the platform of the
 * engine. A scenario passes in the engine when the engine's transcript equals
 * Node's; a run that fails or is skipped on Node does not run in the engine.
 * The results come in pairs: Node's, then the engine's.
 */
export function runScenarioFilesInEngine(
  projectDir: string,
  files: readonly string[],
  engine: TestEngine,
  options: Omit<ScenarioRunOptions, 'platforms'> = {},
): ScenarioResult[] {
  const platform = ENGINE_PLATFORMS[engine]
  const pairs: { node: ScenarioResult; record?: RunRecord }[] = []
  for (const file of files) {
    let record: RunRecord | undefined
    const node = runScenario(projectDir, path.resolve(projectDir, file), platform, {
      ...options,
      collect: given => {
        record = given
      },
    })
    settleSnapshots(projectDir, [node], options)
    pairs.push({ node, record: node.status === 'pass' ? record : undefined })
  }
  const runs: EngineRun[] = pairs.flatMap(({ record }, index) =>
    record === undefined
      ? []
      : [
          {
            id: `run-${index}`,
            setup: record.setup,
            app: record.app,
            timeZone: record.timeZone ?? process.env.TZ ?? 'UTC',
          },
        ],
  )
  const outcomes = runs.length > 0 ? runOnEngine(engine, runs) : new Map()
  return pairs.flatMap(({ node, record }, index) => {
    const base: ScenarioResult = {
      ...node,
      engine,
      transcript: [],
      snapshots: [],
      unused: [],
      notFromTable: [],
    }
    delete base.tree
    delete base.calls
    if (record === undefined) {
      const message =
        node.status === 'skip'
          ? undefined
          : `not run in ${ENGINE_NAMES[engine]}: it did not pass on Node`
      return [node, { ...base, status: 'skip', message }]
    }
    const outcome = outcomes.get(`run-${index}`) as EngineOutcome | undefined
    if (outcome === undefined || outcome.status === 'fail') {
      return [node, { ...base, status: 'fail', message: outcome?.text ?? 'no outcome' }]
    }
    const difference = transcriptDifference(record.text, outcome.text)
    let transcript: Record<string, unknown>[] = []
    try {
      transcript = JSON.parse(outcome.text)
    } catch {
      transcript = []
    }
    return [
      node,
      difference.length === 0
        ? { ...base, status: 'pass', message: undefined, transcript }
        : {
            ...base,
            status: 'fail',
            transcript,
            message: [
              `the transcript in ${ENGINE_NAMES[engine]} differs from the one on Node:`,
              ...difference,
            ].join('\n'),
          },
    ]
  })
}
