import { PLATFORM_ENGINES } from '../engine-facts'
import { NodeRun, type RunOutcome } from './node-harness'
import { appBundle, findProject, setupFiles, type BundleKind, type TestPlatform } from './scenarios'

/** Where and how {@link launchApp} runs the app. */
export interface LaunchOptions {
  /** The project folder; by default the nearest folder with wear.config.json. */
  project?: string
  /** The platform whose bootstrap and engine the run has; `watchos` by default. */
  platform?: TestPlatform
  /** `dev` (the default) or `release`. */
  bundle?: BundleKind
}

/** A value of the run's context as a value of this process: JSON data. */
const copied = <T>(value: T): T =>
  value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T)

/** An error of the run's context as an error of this process, with its message. */
const outside = (error: unknown): Error =>
  new Error(
    error && typeof (error as Error).message === 'string'
      ? (error as Error).message
      : String(error),
  )

/** The message of a failed run, with the screen and the last calls when the driver gave them. */
function failure(outcome: RunOutcome): Error {
  const lines = [outcome.text]
  if (outcome.details) {
    const details = JSON.parse(outcome.details) as { tree: string; calls: string[] }
    if (details.tree) lines.push('', details.tree)
    if (details.calls.length > 0) lines.push('', 'last calls:', ...details.calls)
  }
  return new Error(lines.join('\n'))
}

type Api = Record<string, (...args: unknown[]) => unknown>

/**
 * The step object of a run driven from a test runner: the same object a
 * scenario file's steps get, reached from this process. Reads return copies
 * of the values (JSON data); an action runs the app until it is idle again.
 */
export class LaunchedApp {
  constructor(
    private readonly run: NodeRun,
    readonly platform: TestPlatform,
  ) {}

  private get api(): Api {
    return (this.run.context as { __conformanceApi: Api }).__conformanceApi
  }

  private invoke(name: string, args: unknown[]): unknown {
    try {
      return this.api[name](...args)
    } catch (error) {
      throw outside(error)
    }
  }

  private read<T>(name: string, ...args: unknown[]): T {
    return copied(this.invoke(name, args) as T)
  }

  private async act(name: string, ...args: unknown[]): Promise<void> {
    this.invoke(name, args)
    const outcome = this.run.run()
    if (outcome.status === 'fail') throw failure(outcome)
    if (outcome.status === 'done') throw new Error('the run ended')
    if (outcome.errors.length > 0) {
      const error = outcome.errors.splice(0)[0]
      throw new Error(`the app threw: ${error}`)
    }
  }

  now(): number {
    return this.read('now')
  }
  screen(): unknown {
    return this.read('screen')
  }
  render(): unknown {
    return this.read('render')
  }
  renders(): unknown[] {
    return this.read('renders')
  }
  depth(): number {
    return this.read('depth')
  }
  get(type: string, match?: unknown): unknown {
    return this.read('get', type, match)
  }
  find(type: string, match?: unknown): unknown {
    return this.read('find', type, match)
  }
  all(type: string, match?: unknown): unknown[] {
    return this.read('all', type, match)
  }
  text(): string[] {
    return this.read('text')
  }
  tree(options?: { theme?: boolean }): string {
    return this.read('tree', options)
  }
  calls(key?: string): unknown[] {
    return this.read('calls', key)
  }
  fetches(): unknown[] {
    return this.read('fetches')
  }
  state(): unknown {
    return this.read('state')
  }
  store(name: string): unknown {
    return this.read('store', name)
  }
  console(): string[] {
    return this.read('console')
  }
  errors(): string[] {
    return this.read('errors')
  }
  kept(name: string): unknown {
    return this.read('kept', name)
  }

  tap(node: unknown): Promise<void> {
    return this.act('tap', node)
  }
  select(node: unknown, id: string): Promise<void> {
    return this.act('select', node, id)
  }
  change(node: unknown, value: unknown): Promise<void> {
    return this.act('change', node, value)
  }
  back(): Promise<void> {
    return this.act('back')
  }
  event(plugin: string, name: string, data?: unknown): Promise<void> {
    return this.act('event', plugin, name, data)
  }
  phase(name: string): Promise<void> {
    return this.act('phase', name)
  }
  dim(details?: unknown): Promise<void> {
    return this.act('dim', details)
  }
  wake(): Promise<void> {
    return this.act('wake')
  }
  advance(ms: number): Promise<void> {
    return this.act('advance', ms)
  }
  answer(held: unknown, answer: unknown): Promise<void> {
    return this.act('answer', held, answer)
  }
  open(request: unknown): Promise<void> {
    return this.act('open', request)
  }
  navigate(screenId: string, params?: unknown): Promise<void> {
    return this.act('navigate', screenId, params)
  }
  command(command: unknown): Promise<void> {
    return this.act('command', command)
  }
  /** A new engine with the snapshot the app saved and the open request of `options`, run until it is idle. */
  relaunch(options?: { open?: unknown; late?: boolean }): Promise<void> {
    return this.act('relaunch', options)
  }

  expect(condition: unknown, message: string): void {
    this.invoke('expect', [condition, message])
  }
  equal(actual: unknown, expected: unknown, message?: string): void {
    this.invoke('equal', [actual, expected, message])
  }
  note(name: string, value: unknown): void {
    this.invoke('note', [name, value])
  }
  keep(name: string, value: unknown): void {
    this.invoke('keep', [name, value])
  }
  snapshot(): never {
    throw new Error(
      "t.snapshot(name) stores a file when a scenario file runs; in a test runner, compare t.tree() with the runner's own snapshot assertion",
    )
  }
}

/**
 * Runs the app of a project in a Node context shaped like a watch engine,
 * with `definition` as its scenario (the answers, the clock and the seed,
 * no steps), until it is idle; the returned object drives it.
 */
export function launchApp(definition: object, options: LaunchOptions = {}): LaunchedApp {
  const project = options.project ?? findProject()
  const platform = options.platform ?? 'watchos'
  const engine = PLATFORM_ENGINES[platform]
  const run = new NodeRun({
    id: 'launch',
    setup: setupFiles(project, platform),
    app: [appBundle(project, options.bundle ?? 'dev', engine, platform)],
    engine,
    define: context => {
      ;(context as { __scenario: (definition: object) => void }).__scenario({
        name: 'launch',
        ...definition,
        external: true,
        steps: [],
      })
    },
  })
  run.start()
  const outcome = run.run()
  if (outcome.status === 'fail') throw failure(outcome)
  if (outcome.errors.length > 0) throw new Error(`the app threw: ${outcome.errors.splice(0)[0]}`)
  return new LaunchedApp(run, platform)
}
