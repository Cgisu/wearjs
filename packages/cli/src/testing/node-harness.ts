import * as vm from 'vm'

/**
 * The harness loop of a scripted run in a Node `vm` context: the protocol the
 * QuickJS harness (`testing/quickjs/harness.c`) and the Rhino test class
 * (`testing/rhino/WearConformanceTest.kt`) speak in their engines, in
 * TypeScript. A host function queues each operation the scripts make; a
 * `conformance.call` is a call of a global, as a shell makes it; every other
 * operation goes to the driver's `__conformanceHost`; and the driver's
 * `__conformanceIdle` is called when nothing is queued. `Proxy` is removed
 * from the context, as Rhino has none.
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
}

export interface RunResult {
  status: 'done' | 'fail'
  /** The transcript text, or the failure message. */
  text: string
  /** Every error an evaluation or a call of the app reported. */
  errors: string[]
}

/** Most host operations one run may take before it counts as stuck. */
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

/** Runs one scripted run in a Node `vm` context, as the native harnesses do in their engines. */
export function runInNode(input: RunInput): RunResult {
  const queue: string[][] = []
  const errors: string[] = []
  let context: vm.Context

  const host = (...args: unknown[]): null => {
    queue.push(args.map(arg => (arg === undefined || arg === null ? '' : String(arg))))
    return null
  }
  const message = (error: unknown): string => String(error)

  /** An entry that evaluates a whole file; returns the error message or undefined. */
  const evaluate = (code: string, filename: string): string | undefined => {
    try {
      new vm.Script(code, { filename }).runInContext(context)
      return undefined
    } catch (error) {
      return message(error)
    }
  }

  /** An entry that calls a global function; a name that is not a function is skipped. */
  const invoke = new vm.Script(
    '(function () { var c = globalThis.__conformanceCall; delete globalThis.__conformanceCall;' +
      " var f = globalThis[c.name]; if (typeof f === 'function') f.apply(globalThis, c.args) })()",
  )
  const call = (name: string, args: unknown[]): string | undefined => {
    context.__conformanceCall = { name, args }
    try {
      invoke.runInContext(context)
      return undefined
    } catch (error) {
      return message(error)
    }
  }

  /** A call of the driver: its failure ends the run. */
  const driver = (name: string, args: unknown[]): void => {
    const error = call(name, args)
    if (error !== undefined) throw new Error(`${name} failed: ${error}`)
  }

  /** Hands an error of the app to the driver. */
  const reportError = (error: string | undefined): void => {
    if (error === undefined) return
    errors.push(error)
    driver('__conformanceHost', ['conformance.error', error])
  }

  /** A new engine with the setup files evaluated; `resume` restarts a run with its state. */
  const start = (resume?: { state: string; snapshot: string }): void => {
    queue.length = 0
    // Promise jobs run at the end of each entry, as the shells drain them.
    context = vm.createContext({ __wearHost: host }, { microtaskMode: 'afterEvaluate' })
    new vm.Script('delete globalThis.Proxy').runInContext(context)
    for (const [name, code] of input.setup) {
      const error = evaluate(code, name)
      if (error !== undefined) throw new Error(`${name} failed: ${error}`)
    }
    if (resume) {
      driver('__conformanceResume', [resume.state])
      if (resume.snapshot !== '') reportError(call('__wearRestore', [resume.snapshot]))
    }
    for (const [name, code] of input.app) reportError(evaluate(code, name))
  }

  try {
    start()
    for (let operations = 0; operations < MAX_OPERATIONS; operations++) {
      if (queue.length === 0) {
        driver('__conformanceIdle', [])
        if (queue.length === 0)
          return { status: 'fail', text: 'the scenario did not finish', errors }
      }
      const [op, ...payloads] = queue.shift() as string[]
      if (op === 'conformance.call') {
        reportError(call(payloads[0], payloads.slice(1).map(decodeArgument)))
      } else if (op === 'conformance.done') {
        return { status: 'done', text: payloads[0], errors }
      } else if (op === 'conformance.fail') {
        return { status: 'fail', text: payloads[0], errors }
      } else if (op === 'conformance.restart') {
        start({ state: payloads[0], snapshot: payloads[1] ?? '' })
      } else {
        driver('__conformanceHost', [op, ...payloads])
      }
    }
    return { status: 'fail', text: `more than ${MAX_OPERATIONS} host operations`, errors }
  } catch (error) {
    return { status: 'fail', text: (error as Error).message, errors }
  }
}
