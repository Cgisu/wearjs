import * as fs from 'fs'
import * as path from 'path'
import type * as vm from 'vm'
import { BUNDLE_ID_LINES, buildDeviceBundleDetailed } from '../commands/sync'
import { addedPlatforms } from '../commands/add'
import { CONFIG_FILE, loadConfig } from '../config'
import { bundleFormOf, formatEngineFinding, wearosEngine, type EngineName } from '../engine-facts'
import { makeBootstrapJs } from '../platforms/shell-bootstrap'
import { composeBuildMaps, inlineSourceMapComment } from '../source-map'
import { configScript, testRunConfig } from './config'
import type { TestEngine } from './engines'
import { NodeRun, type RunFile, type RunOutcome } from './node-harness'

/** A platform a scenario runs for. */
export type TestPlatform = 'watchos' | 'wearos'

/** The engine of `platform`'s shell in the project: QuickJS on watchOS, `wearos.engine` on Wear OS. */
export const projectEngine = (projectDir: string, platform: TestPlatform): EngineName =>
  platform === 'watchos' ? 'quickjs' : wearosEngine(loadConfig(projectDir))

export const TEST_PLATFORMS: readonly TestPlatform[] = ['watchos', 'wearos']

/** The bundle a scenario runs: `dev`, as `wear dev` builds it, or `release`. */
export type BundleKind = 'dev' | 'release'

/** The folder of the scripted shell's files, shipped with the CLI. */
const TESTING = path.resolve(__dirname, '..', '..', 'testing')

const readTesting = (name: string): string => fs.readFileSync(path.join(TESTING, name), 'utf8')

/** The name of a scenario file: `*.scenario.js` or `*.scenario.ts`. */
export const SCENARIO_FILE = /\.scenario\.[jt]s$/

/** The sentence that follows the bundler's error for an import a scenario file cannot have. */
export const SCENARIO_IMPORT_NOTE =
  "A scenario file runs inside the watch engine, beside the app: it imports what the app can import, such as @wearjs/testing and the app's own modules, and not Node's modules or a test runner's API."

/** The nearest folder from `from` upwards that holds wear.config.json. */
export function findProject(from: string = process.cwd()): string {
  let dir = path.resolve(from)
  for (;;) {
    if (fs.existsSync(path.join(dir, CONFIG_FILE))) return dir
    const parent = path.dirname(dir)
    if (parent === dir) {
      throw new Error(`No ${CONFIG_FILE} in ${from} or a folder above it.`)
    }
    dir = parent
  }
}

/** The scenario files of a project: `<appDir>/**\/*.scenario.js` and `.ts`, sorted. */
export function findScenarioFiles(projectDir: string): string[] {
  const root = path.join(projectDir, loadConfig(projectDir).appDir)
  const found: string[] = []
  const walk = (dir: string): void => {
    if (!fs.existsSync(dir)) return
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (SCENARIO_FILE.test(entry.name)) found.push(full)
    }
  }
  walk(root)
  return found.sort()
}

/**
 * The platforms a project's scenarios run for when none is chosen: those the
 * project has added, or every platform when none is added.
 */
export function defaultPlatforms(projectDir: string): TestPlatform[] {
  const added = addedPlatforms(projectDir).filter((name): name is TestPlatform =>
    (TEST_PLATFORMS as readonly string[]).includes(name),
  )
  return added.length > 0 ? added : [...TEST_PLATFORMS]
}

/** Bundles built in this process, by project, kind and engine. */
const bundles = new Map<string, RunFile>()

/**
 * The app's device bundle for a run on `engine`, built once per process: a
 * development bundle carries one source map inline, so a debugger attached
 * to the process stops in the app's own files. A finding of the engine
 * check that the engine refuses the script stops the run.
 */
export function appBundle(
  projectDir: string,
  kind: BundleKind,
  engine: EngineName,
  platform: TestPlatform,
): RunFile {
  // The form the platform's shell loads: no lowering for QuickJS on Wear OS.
  const form = bundleFormOf(platform, loadConfig(projectDir))
  const key = `${projectDir}\0${kind}\0${engine}\0${form}`
  const cached = bundles.get(key)
  if (cached !== undefined) return cached
  const build = buildDeviceBundleDetailed(projectDir, {
    dev: kind === 'dev',
    form,
    engines: [engine],
  })
  refuseUnparsable(build.engine ?? [], 'the app')
  let code = build.code
  if (build.maps) {
    const map = composeBuildMaps(build.maps, { lineOffset: BUNDLE_ID_LINES })
    if (map) code += `\n${inlineSourceMapComment(map)}\n`
  }
  // The path esbuild's map is relative to, so its sources are the project's files.
  const file: RunFile = [path.join(projectDir, 'app.js'), code]
  bundles.set(key, file)
  return file
}

function refuseUnparsable(
  findings: readonly Parameters<typeof formatEngineFinding>[0][],
  what: string,
): void {
  if (findings.some(finding => finding.level === 'error')) {
    throw new Error(
      [
        ...findings.filter(finding => finding.level === 'error').map(formatEngineFinding),
        `A watch engine cannot parse ${what}.`,
      ].join('\n'),
    )
  }
}

/**
 * A scenario file through the stages of a device bundle, with `__WEAR_DEV__`
 * false and not minified. An import it cannot have stops it with the
 * bundler's error and the sentence that says why.
 */
export function scenarioBundle(projectDir: string, file: string, engine: EngineName): RunFile {
  let build: ReturnType<typeof buildDeviceBundleDetailed>
  try {
    build = buildDeviceBundleDetailed(projectDir, { entry: file, engines: [engine], minify: false })
  } catch (error) {
    throw new Error(`${(error as Error).message}\n${SCENARIO_IMPORT_NOTE}`)
  }
  const relative = path.relative(projectDir, file).split(path.sep).join('/')
  refuseUnparsable(build.engine ?? [], relative)
  return [relative, build.code]
}

/** The setup files of a run on `platform`: the bootstrap, the scripted shell and the project's plugins. */
export function setupFiles(projectDir: string, platform: TestPlatform): RunFile[] {
  return [
    ['bootstrap.js', makeBootstrapJs(platform)],
    ['trace.js', readTesting('trace.js')],
    ['driver.js', readTesting('driver.js')],
    ['config.js', configScript(testRunConfig(projectDir))],
  ]
}

/** What the scripted shell tells of a scenario before the app runs. */
interface Plan {
  name: string
  bundle: BundleKind
  skipped: boolean
  timeZone?: string
}

const planOf = (context: vm.Context): Plan | null =>
  JSON.parse((context as { __conformancePlan: () => string }).__conformancePlan())

/** The outcome of one scenario on one platform. */
export interface ScenarioResult {
  /** The scenario file, relative to the project. */
  file: string
  platform: TestPlatform
  /** The scenario's name, or the file's when it defines none. */
  name: string
  status: 'pass' | 'fail' | 'skip'
  /** Why it failed: the step and the message. */
  message?: string
  /** With a failure: the screen as text at that moment. */
  tree?: string
  /** With a failure: the last plugin calls, newest last. */
  calls?: string[]
  /** The run's transcript, one entry per line of the stored form. */
  transcript: Record<string, unknown>[]
  /** The screens the scenario stored as text, by name. */
  snapshots: { name: string; text: string }[]
  /** The answers no call used. */
  unused: string[]
  /** The calls answered with a failure that is not from a failure table. */
  notFromTable: string[]
  /** A run in a watch engine (`wear test --engine`); absent for a run on Node. */
  engine?: TestEngine
  /** A run in the app on a simulator or an emulator of this platform (`wear test --target`). */
  device?: TestPlatform
}

/** What a run on Node evaluated, for a run of the same scenario elsewhere. */
export interface RunRecord {
  setup: RunFile[]
  app: RunFile[]
  /** The time zone the scenario names, if any. */
  timeZone?: string
  /** The transcript text of the run on Node. */
  text: string
}

/** Options of a run of scenario files. */
export interface ScenarioRunOptions {
  /** The platforms; by default those of {@link defaultPlatforms}. */
  platforms?: readonly TestPlatform[]
  /** The bundle of every scenario, over its own `bundle`. */
  bundle?: BundleKind
  /** Rewrite stored snapshots. */
  update?: boolean
  /** A missing snapshot fails instead of being written (`CI` set). */
  ci?: boolean
}

const parseTranscript = (text: string): Record<string, unknown>[] => {
  try {
    const parsed = JSON.parse(text)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

/** Runs one scenario file on one platform, in a Node context cut down to the platform's engine. */
export function runScenario(
  projectDir: string,
  file: string,
  platform: TestPlatform,
  options: Pick<ScenarioRunOptions, 'bundle'> & {
    /** Called with what a passing run evaluated. */
    collect?: (record: RunRecord) => void
  } = {},
): ScenarioResult {
  const engine = projectEngine(projectDir, platform)
  const relative = path.relative(projectDir, file).split(path.sep).join('/')
  const base: ScenarioResult = {
    file: relative,
    platform,
    name: relative,
    status: 'fail',
    transcript: [],
    snapshots: [],
    unused: [],
    notFromTable: [],
  }
  let plan: Plan | null = null
  const zone = process.env.TZ
  let outcome: RunOutcome
  let setup: RunFile[] = []
  let app: RunFile[] = []
  try {
    setup = [...setupFiles(projectDir, platform), scenarioBundle(projectDir, file, engine)]
    const run = new NodeRun({
      id: relative,
      setup,
      app: [],
      engine,
      appFor: context => {
        plan = planOf(context)
        if (plan === null) {
          throw new Error(
            `${relative} defines no scenario: it calls scenario() of @wearjs/testing, as in export default scenario({ … })`,
          )
        }
        if (plan.timeZone !== undefined) process.env.TZ = plan.timeZone
        app = plan.skipped
          ? []
          : [appBundle(projectDir, options.bundle ?? plan.bundle, engine, platform)]
        return app
      },
    })
    run.start()
    outcome = run.run()
  } catch (error) {
    // A scenario that throws while it is defined: the reason, without the
    // harness's words around it.
    const prefix = `${relative} failed: `
    const text = (error as Error).message
    const message = text.startsWith(prefix)
      ? text.slice(prefix.length).replace(/^Error: /, '')
      : text
    return { ...base, message }
  } finally {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  }
  const name = (plan as Plan | null)?.name ?? relative
  if (outcome.status === 'fail') {
    const details = outcome.details
      ? (JSON.parse(outcome.details) as { tree: string; calls: string[] })
      : undefined
    return {
      ...base,
      name,
      message: outcome.text,
      ...(details ? { tree: details.tree, calls: details.calls } : {}),
    }
  }
  const transcript = parseTranscript(outcome.text)
  if (transcript.length === 1 && 'skipped' in transcript[0]) {
    return { ...base, name, status: 'skip', transcript }
  }
  const pick = (key: string): string[] =>
    (transcript.find(entry => key in entry)?.[key] as string[] | undefined) ?? []
  const result: ScenarioResult = {
    ...base,
    name,
    status: 'pass',
    transcript,
    snapshots: transcript
      .filter(entry => 'snapshot' in entry)
      .map(entry => ({ name: String(entry.snapshot), text: String(entry.tree) })),
    unused: pick('unused'),
    notFromTable: pick('notFromTable'),
  }
  if (outcome.errors.length > 0) {
    return {
      ...result,
      status: 'fail',
      message: `the app threw: ${outcome.errors[0].split('\n')[0]}`,
    }
  }
  options.collect?.({
    setup,
    app,
    timeZone: (plan as Plan | null)?.timeZone,
    text: outcome.text,
  })
  return result
}

/** The file name a snapshot is stored under. */
const snapshotFileName = (name: string): string => `${name.replace(/[^A-Za-z0-9._ -]+/g, '-')}.txt`

/** The lines where two texts differ, as `- stored` and `+ now`, at most 12. */
function lineDifference(stored: string, now: string): string[] {
  const a = stored.split('\n')
  const b = now.split('\n')
  const out: string[] = []
  for (let i = 0; i < Math.max(a.length, b.length) && out.length < 12; i++) {
    if (a[i] === b[i]) continue
    if (a[i] !== undefined) out.push(`- ${a[i]}`)
    if (b[i] !== undefined) out.push(`+ ${b[i]}`)
  }
  return out
}

/**
 * Compares the snapshots of one file's results with the stored ones, in
 * `__snapshots__/<file>/` beside it: one text for every platform when the
 * texts are equal, else one per platform in a folder of its name. A missing
 * one is written, or fails with `ci`; `update` rewrites them. A difference
 * fails the result of its platform.
 */
export function settleSnapshots(
  projectDir: string,
  results: ScenarioResult[],
  options: Pick<ScenarioRunOptions, 'update' | 'ci'> = {},
): void {
  const ran = results.filter(result => result.status === 'pass')
  if (ran.length === 0) return
  const file = path.join(projectDir, ran[0].file)
  const dir = path.join(path.dirname(file), '__snapshots__', path.basename(file))
  const names = [...new Set(ran.flatMap(result => result.snapshots.map(shot => shot.name)))]
  for (const name of names) {
    const texts = new Map<TestPlatform, string>()
    for (const result of ran) {
      const shot = result.snapshots.find(candidate => candidate.name === name)
      if (shot) texts.set(result.platform, shot.text)
    }
    const common = path.join(dir, snapshotFileName(name))
    const own = (platform: TestPlatform): string => path.join(dir, platform, snapshotFileName(name))
    const equal = new Set(texts.values()).size === 1
    const write = (): void => {
      if (equal) {
        for (const platform of TEST_PLATFORMS) fs.rmSync(own(platform), { force: true })
        fs.mkdirSync(dir, { recursive: true })
        fs.writeFileSync(common, `${[...texts.values()][0]}\n`)
      } else {
        for (const [platform, text] of texts) {
          fs.mkdirSync(path.dirname(own(platform)), { recursive: true })
          fs.writeFileSync(own(platform), `${text}\n`)
        }
      }
    }
    if (options.update) {
      write()
      continue
    }
    const stored = (platform: TestPlatform): string | undefined => {
      for (const candidate of [own(platform), common]) {
        if (fs.existsSync(candidate)) return fs.readFileSync(candidate, 'utf8').replace(/\n$/, '')
      }
      return undefined
    }
    if ([...texts.keys()].every(platform => stored(platform) === undefined)) {
      if (!options.ci) {
        write()
        continue
      }
    }
    for (const [platform, text] of texts) {
      const result = ran.find(candidate => candidate.platform === platform)!
      const before = stored(platform)
      const where = path.relative(projectDir, fs.existsSync(own(platform)) ? own(platform) : common)
      if (before === undefined && !options.ci) {
        fs.mkdirSync(path.dirname(own(platform)), { recursive: true })
        fs.writeFileSync(own(platform), `${text}\n`)
      } else if (before === undefined) {
        result.status = 'fail'
        result.message = `the snapshot "${name}" is not stored (${where}), and CI is set: run wear test --update and commit it`
      } else if (before !== text) {
        result.status = 'fail'
        result.message = [
          `the snapshot "${name}" differs from ${where}:`,
          ...lineDifference(before, text),
          'run wear test --update to store the new one',
        ].join('\n')
      }
    }
  }
}

/** Runs scenario files on each platform, and settles their snapshots. */
export function runScenarioFiles(
  projectDir: string,
  files: readonly string[],
  options: ScenarioRunOptions = {},
): ScenarioResult[] {
  const platforms = options.platforms ?? defaultPlatforms(projectDir)
  const out: ScenarioResult[] = []
  for (const file of files) {
    const results = platforms.map(platform =>
      runScenario(projectDir, path.resolve(projectDir, file), platform, options),
    )
    settleSnapshots(projectDir, results, options)
    out.push(...results)
  }
  return out
}
