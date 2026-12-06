import * as vm from 'vm'
import type { EngineName } from '../engine-facts'
import { engineFloorScript } from './engine-floor'

/**
 * The harness loop of a scripted run in a Node `vm` context: the protocol the
 * QuickJS harness (`testing/quickjs/harness.c`) and the Rhino test class
 * (`testing/rhino/WearConformanceTest.kt`) speak in their engines, in
 * TypeScript. A host function queues each operation the scripts make; a
 * `conformance.call` is a call of a global, as a shell makes it; every other
 * operation goes to the driver's `__conformanceHost`; and the driver's
 * `__conformanceIdle` is called when nothing is queued. The context lacks
 * what the engine of the run lacks (`engineFloorScript`); without an engine,
 * only `Proxy` is removed.
 *
 * Node reports no unhandled promise rejection here; an engine that reports
 * one adds a `rejection` entry to its transcript, which then differs.
 */

/** A file of a run: its name and its text. */
export type RunFile = [string, string]

export interface RunInput {
  id: string
  setup: RunFile[]
  app: RunFile[]
  /** A run of the engines' time limit, which Node does not have. */
  limitMs?: number
  /** The engine whose library the context is cut down to. */
  engine?: EngineName
  /**
   * Called on the context of each engine the run starts, after the setup
   * files and before a resume: a run from a test runner registers its
   * scenario here, with values of the runner's process.
   */
  define?: (context: vm.Context) => void
  /**
   * For a run under a debugger: a `debugger` statement runs before the app
   * script (`start`) and before the call of entry `beforeCall`, counting the
   * calls the run makes from 1 (entry 0 is the app script). It does nothing
   * unless a debugger is attached.
   */
  debug?: { start?: boolean; beforeCall?: number }
  /** Called with each batch of developer-tools events (a JSON array) the script posts through the transport. */
  onDevtoolsPost?: (json: string) => void
  /**
   * The app files, chosen once the setup files have run: a scenario names
   * the bundle it runs (`bundle`) and the platforms it is for. Without it,
   * `app`.
   */
  appFor?: (context: vm.Context) => RunFile[]
}

export interface RunResult {
  status: 'done' | 'fail'
  /** The transcript text, or the failure message. */
  text: string
  /** Every error an evaluation or a call of the app reported. */
  errors: string[]
}

export interface RunOutcome {
  /** `idle`: a run from a test runner waits for its next action. */
  status: 'done' | 'fail' | 'idle'
  /** The transcript text, or the failure message. */
  text: string
  /** With a failure the driver reported: JSON with the screen as text and the last calls. */
  details?: string
  /** Every error an evaluation or a call of the app reported. */
  errors: string[]
}

/** Most host operations one run may take, between two actions from outside, before it counts as stuck. */
export const MAX_OPERATIONS = 200_000

/** The value of one argument of a `conformance.call`, from its two-character kind. */
export const decodeArgument = (text: string): unknown => {
  const value = text.slice(2)
  switch (text.slice(0, 2)) {
    case 's:':
      return value
    case 'n:':
      return Number(value)
    case 'b:':
      return value === '1'
    default:
      return undefined
  }
}

/** The error text of an exception thrown in a context, in the form the engines give it. */
const message = (error: unknown): string => String(error)

/** The call of a global, as a shell makes it: a name that is not a function is skipped. */
const INVOKE_TEXT =
  '(function () { var c = globalThis.__conformanceCall; delete globalThis.__conformanceCall;' +
  " var f = globalThis[c.name];%DEBUG% if (typeof f === 'function') f.apply(globalThis, c.args) })()"
const INVOKE = new vm.Script(INVOKE_TEXT.replace('%DEBUG%', ''))
/** The same call with a `debugger` statement before it, for a debugger attached to the process. */
const INVOKE_PAUSED = new vm.Script(INVOKE_TEXT.replace('%DEBUG%', ' debugger;'), {
  filename: 'wear-replay-entry.js',
})

/** One scripted run in a Node `vm` context, engine after engine as the run restarts them. */
export class NodeRun {
  private queue: string[][] = []
  private current: vm.Context | undefined
  /** The `conformance.call` operations served so far. */
  private calls = 0
  /** Every error an evaluation or a call of the app reported. */
  readonly errors: string[] = []

  constructor(private readonly input: RunInput) {}

  /** The global object of the engine that runs now. */
  get context(): vm.Context {
    if (this.current === undefined) throw new Error('the run has not started')
    return this.current
  }

  /** An entry that evaluates a whole file; returns the error message or undefined. */
  private evaluate(code: string, filename: string): string | undefined {
    try {
      new vm.Script(code, { filename }).runInContext(this.context)
      return undefined
    } catch (error) {
      return message(error)
    }
  }

  /** An entry that calls a global function; returns the error message or undefined. */
  call(name: string, args: unknown[], paused = false): string | undefined {
    this.context.__conformanceCall = { name, args }
    try {
      ;(paused ? INVOKE_PAUSED : INVOKE).runInContext(this.context)
      return undefined
    } catch (error) {
      return message(error)
    }
  }

  /** A call of the driver: its failure ends the run. */
  private driver(name: string, args: unknown[]): void {
    const error = this.call(name, args)
    if (error !== undefined) throw new Error(`${name} failed: ${error}`)
  }

  /** Hands an error of the app to the driver. */
  private reportError(error: string | undefined): void {
    if (error === undefined) return
    this.errors.push(error)
    this.driver('__conformanceHost', ['conformance.error', error])
  }

  /**
   * A new engine with the setup files evaluated, then the app; `resume`
   * restarts a run with the driver's state and the snapshot the app saved.
   * A setup file that fails throws.
   */
  start(resume?: { state: string; snapshot: string }): void {
    this.queue.length = 0
    const host = (...args: unknown[]): null => {
      this.queue.push(args.map(arg => (arg === undefined || arg === null ? '' : String(arg))))
      return null
    }
    // Promise jobs run at the end of each entry, as the shells drain them.
    this.current = vm.createContext({ __wearHost: host }, { microtaskMode: 'afterEvaluate' })
    const floor =
      this.input.engine === undefined
        ? 'delete globalThis.Proxy'
        : engineFloorScript(this.input.engine)
    new vm.Script(floor).runInContext(this.current)
    for (const [name, code] of this.input.setup) {
      const error = this.evaluate(code, name)
      if (error !== undefined) throw new Error(`${name} failed: ${error}`)
    }
    this.input.define?.(this.current)
    if (resume) {
      this.driver('__conformanceResume', [resume.state])
      if (resume.snapshot !== '') this.reportError(this.call('__wearRestore', [resume.snapshot]))
    }
    const app = this.input.appFor ? this.input.appFor(this.current) : this.input.app
    if (this.input.debug?.start) {
      new vm.Script('debugger', { filename: 'wear-replay-start.js' }).runInContext(this.context)
    }
    for (const [name, code] of app) this.reportError(this.evaluate(code, name))
  }

  /**
   * Serves the queued operations until the scenario ends or fails, or, in a
   * run from a test runner, until the app is idle.
   */
  run(): RunOutcome {
    const errors = this.errors
    try {
      for (let operations = 0; operations < MAX_OPERATIONS; operations++) {
        if (this.queue.length === 0) {
          this.driver('__conformanceIdle', [])
          if (this.queue.length === 0) {
            return { status: 'fail', text: 'the scenario did not finish', errors }
          }
        }
        const [op, ...payloads] = this.queue.shift() as string[]
        if (op === 'conformance.call') {
          this.calls++
          this.reportError(
            this.call(
              payloads[0],
              payloads.slice(1).map(decodeArgument),
              this.input.debug?.beforeCall === this.calls,
            ),
          )
        } else if (op === 'conformance.done') {
          return { status: 'done', text: payloads[0], errors }
        } else if (op === 'conformance.fail') {
          return { status: 'fail', text: payloads[0], details: payloads[1], errors }
        } else if (op === 'conformance.idle') {
          return { status: 'idle', text: '', errors }
        } else if (op === 'devchannel.post' && this.input.onDevtoolsPost) {
          // A batch of developer-tools events the script posted through the transport.
          this.input.onDevtoolsPost(payloads[0] ?? '')
          this.driver('__conformanceHost', [op, ...payloads])
        } else if (op === 'conformance.restart') {
          this.start({ state: payloads[0], snapshot: payloads[1] ?? '' })
        } else {
          this.driver('__conformanceHost', [op, ...payloads])
        }
      }
      return { status: 'fail', text: `more than ${MAX_OPERATIONS} host operations`, errors }
    } catch (error) {
      return { status: 'fail', text: (error as Error).message, errors }
    }
  }
}

/** Runs one scripted run in a Node `vm` context, as the native harnesses do in their engines. */
export function runInNode(input: RunInput): RunResult {
  const run = new NodeRun(input)
  try {
    run.start()
  } catch (error) {
    return { status: 'fail', text: (error as Error).message, errors: run.errors }
  }
  const outcome = run.run()
  return {
    status: outcome.status === 'done' ? 'done' : 'fail',
    text: outcome.status === 'idle' ? 'the run waits for an action from outside' : outcome.text,
    errors: outcome.errors,
  }
}
