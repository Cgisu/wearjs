import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import * as ts from 'typescript'
import * as vm from 'vm'
import { buildDeviceBundleDetailed } from './commands/sync'
import { starterAppJs } from './commands/init'
import { ENGINE_FACTS, type EngineFact, type EngineName } from './engine-facts'
import { devTransportScript } from './platforms/dev-transport-script'
import { makeBootstrapJs } from './platforms/shell-bootstrap'
import {
  expectedFile,
  PLATFORMS,
  prepareRuns,
  ROOT,
  runFiles,
  writeExpected,
} from '../conformance/inputs'

/**
 * The conformance runs in a Node `vm` context: the reviewed oracle whose
 * transcripts are stored in `packages/cli/conformance/expected/`, and which
 * the QuickJS harness (conformance-quickjs.spec.ts) and the Rhino test class
 * (WearConformanceTest.kt) must reproduce. The loop here is the harness
 * protocol of those harnesses, in TypeScript: a host function that queues each
 * operation, the calls the driver asks for, and `__conformanceIdle` when
 * nothing is queued. `Proxy` is removed from the context, as Rhino has none.
 * `UPDATE_REFERENCE=1` rewrites the stored transcripts of the apps.
 *
 * Node reports no unhandled promise rejection here; an engine that reports
 * one adds a `rejection` entry to its transcript, which then differs.
 */

/** A file of a run: its name and its text. */
type RunFile = [string, string]

interface RunInput {
  id: string
  setup: RunFile[]
  app: RunFile[]
  /** A run of the engines' time limit, which Node does not have. */
  limitMs?: number
}

interface RunResult {
  status: 'done' | 'fail'
  /** The transcript text, or the failure message. */
  text: string
  /** Every error an evaluation or a call of the app reported. */
  errors: string[]
}

/** Most host operations one run may take before it counts as stuck. */
const MAX_OPERATIONS = 200_000

/** The value of one argument of a `conformance.call`, from its two-character kind. */
const decodeArgument = (text: string): unknown => {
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

/** Runs one conformance run in a Node `vm` context, as the native harnesses do in their engines. */
function runInNode(input: RunInput): RunResult {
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

const tools = { buildDeviceBundleDetailed, makeBootstrapJs, devTransportScript, starterAppJs }

/** A transcript entry with one key, `name`, as the probes note it. */
const noteOf = (transcript: Record<string, unknown>[], name: string): Record<string, string> => {
  const entry = transcript.find(candidate => name in candidate)
  if (!entry) throw new Error(`the transcript has no "${name}" entry`)
  return entry[name] as Record<string, string>
}

const readExpected = (id: string, engine: EngineName): Record<string, unknown>[] | undefined => {
  const file = expectedFile(id, engine, 'watchos')
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : undefined
}

const ENGINES: EngineName[] = ['quickjs', 'rhino']

/**
 * Values of the semantics fixture that an engine computes differently from
 * Node, by entry: the engine's value, and why. A difference that is not
 * listed fails, and so does a listed one that is gone. The fixture runs
 * after the shell's bootstrap.js, so a fault that the bootstrap corrects is
 * not a difference: Rhino 1.7.15.1 gives a rejected entry of
 * Promise.allSettled the status " rejected", and the Wear OS bootstrap
 * writes "rejected" (shell-bootstrap.spec.ts).
 */
const KNOWN_DIFFERENCES: Record<EngineName, Record<string, { value: unknown; why: string }>> = {
  quickjs: {},
  rhino: {
    arraySpecies: {
      value: { from: true, of: true, map: false, filter: false, slice: false },
      why: 'Rhino 1.7.15.1 does not use Symbol.species: map, filter and slice of an Array subclass return plain arrays',
    },
  },
}

describe('engine conformance in Node', () => {
  let work = ''
  let inputs: Record<'watchos' | 'wearos', RunInput[]>
  const results = new Map<string, RunResult>()

  beforeAll(() => {
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-conformance-'))
    const prepared = prepareRuns(tools, work)
    inputs = { watchos: runFiles(prepared, 'watchos'), wearos: runFiles(prepared, 'wearos') }
    for (const platform of ['watchos', 'wearos'] as const) {
      for (const input of inputs[platform].filter(run => run.limitMs === undefined)) {
        const result = runInNode(input)
        results.set(`${input.id} ${platform}`, result)
        // CONFORMANCE_DUMP=<folder> keeps each transcript for reading.
        const dump = process.env.CONFORMANCE_DUMP
        if (dump) {
          fs.mkdirSync(dump, { recursive: true })
          fs.writeFileSync(path.join(dump, `${input.id}.${platform}.json`), result.text)
        }
      }
    }
  }, 120_000)

  afterAll(() => {
    if (work) fs.rmSync(work, { recursive: true, force: true })
  })

  const appRuns = ['starter', 'workouts', 'tempo', 'contract'].flatMap(app =>
    ['release', 'dev'].map(bundle => `${app}.${bundle}`),
  )

  it.each(appRuns)(
    '%s: the transcript of each bootstrap equals the stored one (UPDATE_REFERENCE=1 rewrites it)',
    async id => {
      const text: Record<string, string> = {}
      for (const platform of PLATFORMS as ('watchos' | 'wearos')[]) {
        const result = results.get(`${id} ${platform}`)!
        expect({ platform, outcome: result.status === 'done' ? 'done' : result.text }).toEqual({
          platform,
          outcome: 'done',
        })
        expect({ platform, errors: result.errors }).toEqual({ platform, errors: [] })
        text[platform] = result.text
      }
      if (process.env.UPDATE_REFERENCE === '1') {
        const common = path.join(path.dirname(expectedFile(id, 'quickjs', 'watchos')), `${id}.json`)
        const own = (platform: string): string => common.replace(/\.json$/, `.${platform}.json`)
        for (const file of [common, own('watchos'), own('wearos')]) fs.rmSync(file, { force: true })
        if (text.watchos === text.wearos) await writeExpected(common, text.watchos)
        else for (const platform of PLATFORMS) await writeExpected(own(platform), text[platform])
      }
      for (const platform of PLATFORMS) {
        const stored = fs.readFileSync(expectedFile(id, 'quickjs', platform), 'utf8')
        expect({ platform, transcript: JSON.parse(text[platform]) }).toEqual({
          platform,
          transcript: JSON.parse(stored),
        })
      }
    },
  )

  it('ends a run that the driver cannot finish with a failure', () => {
    const input = inputs.watchos.find(run => run.id === 'starter.release')!
    const stuck = runInNode({
      ...input,
      setup: [
        ...input.setup,
        [
          'stuck.js',
          '__scenario({ name: "stuck", steps: [] }); __conformanceIdle = function () {}',
        ],
      ],
    })
    expect(stuck).toMatchObject({ status: 'fail', text: 'the scenario did not finish' })
  })

  it('computes the semantics of the lowered fixture as every engine does', () => {
    const facts = results.get('facts watchos')!
    expect(facts.status).toBe('done')
    const semantics = noteOf(JSON.parse(facts.text), 'semantics')
    expect(semantics).not.toBeNull()
    for (const engine of ENGINES) {
      const stored = readExpected('facts', engine)
      if (stored === undefined) continue
      const known = KNOWN_DIFFERENCES[engine]
      const expected: Record<string, unknown> = { ...semantics }
      for (const [key, difference] of Object.entries(known)) {
        expect({ engine, key, node: semantics[key] }).not.toEqual({
          engine,
          key,
          node: difference.value,
        })
        expected[key] = difference.value
      }
      expect({ engine, semantics: noteOf(stored, 'semantics') }).toEqual({
        engine,
        semantics: expected,
      })
    }
  })

  it('states in ENGINE_FACTS what the probes of each engine showed', () => {
    for (const engine of ENGINES) {
      const stored = readExpected('facts', engine)
      expect(stored).toBeDefined()
      const library = noteOf(stored!, 'library')
      const regexps = noteOf(stored!, 'regexp')
      const missing = (fact: EngineFact): boolean => {
        switch (fact.kind) {
          case 'global':
          case 'static':
            return library[fact.name] === 'undefined'
          case 'method': {
            const probes = Object.keys(library).filter(name =>
              name.endsWith(`.prototype.${fact.name}`),
            )
            expect({ fact: fact.name, probes: probes.length > 0 }).toEqual({
              fact: fact.name,
              probes: true,
            })
            return probes.every(name => library[name] === 'undefined')
          }
          case 'regexp-flag':
            return regexps[`flag ${fact.name}`].startsWith('refused')
          case 'regexp-syntax':
            return regexps[fact.name.replace('-', ' ')].startsWith('refused')
        }
      }
      const claimed = ENGINE_FACTS.map(fact => ({
        fact: `${fact.kind} ${fact.name}`,
        missing: fact.missing.includes(engine),
      }))
      const probed = ENGINE_FACTS.map(fact => ({
        fact: `${fact.kind} ${fact.name}`,
        missing: missing(fact),
      }))
      expect({ engine, facts: claimed }).toEqual({ engine, facts: probed })
    }
  })
})

/* ------------------------------------------------------------------ */
/* The standard library the runtime packages use                       */
/* ------------------------------------------------------------------ */

/** The globals whose members the probes cover. */
const STANDARD = [
  'Object',
  'Array',
  'Promise',
  'Number',
  'String',
  'Math',
  'JSON',
  'Date',
  'Symbol',
  'Error',
  'Reflect',
  'Map',
  'Set',
]

/** Prototype method names of the standard objects, as Node has them. */
const PROTOTYPES: Record<string, object> = {
  Array: Array.prototype,
  String: String.prototype,
  Number: Number.prototype,
  Promise: Promise.prototype,
  Map: Map.prototype,
  Set: Set.prototype,
  Date: Date.prototype,
  RegExp: RegExp.prototype,
  Function: Function.prototype,
  Uint8Array: Uint8Array.prototype,
}

/** The source files bundled into every watch app. */
const runtimeSources = (): string[] => {
  const roots = ['core', 'wearx', 'ui'].map(name => path.join(ROOT, 'packages', name, 'src'))
  const plugins = path.join(ROOT, 'packages', 'plugins')
  for (const name of fs.readdirSync(plugins)) {
    const src = path.join(plugins, name, 'src')
    if (fs.existsSync(src)) roots.push(src)
  }
  const files: string[] = []
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (/\.ts$/.test(entry.name) && !/\.(spec|type-test|d)\.ts$/.test(entry.name)) {
        files.push(full)
      }
    }
  }
  roots.forEach(walk)
  return files
}

/**
 * The members of standard globals (`Object.assign`) and the prototype
 * methods (`.includes(`, matched by name) that the runtime packages use.
 */
function usedLibrary(): { statics: Set<string>; methods: Set<string> } {
  const statics = new Set<string>()
  const methods = new Set<string>()
  const known = new Set(
    Object.values(PROTOTYPES).flatMap(proto =>
      Object.getOwnPropertyNames(proto).filter(name => name !== 'constructor'),
    ),
  )
  for (const file of runtimeSources()) {
    const source = ts.createSourceFile(
      file,
      fs.readFileSync(file, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    )
    const visit = (node: ts.Node): void => {
      if (ts.isPropertyAccessExpression(node)) {
        const object = node.expression
        if (
          ts.isIdentifier(object) &&
          STANDARD.includes(object.text) &&
          node.name.text !== 'prototype'
        ) {
          statics.add(`${object.text}.${node.name.text}`)
        } else if (
          ts.isCallExpression(node.parent) &&
          node.parent.expression === node &&
          known.has(node.name.text)
        ) {
          methods.add(node.name.text)
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  return { statics, methods }
}

/** The names in the LIBRARY list of probes.js. */
const probeNames = (): string[] => {
  const text = fs.readFileSync(path.join(ROOT, 'packages/cli/conformance/probes.js'), 'utf8')
  const list = /var LIBRARY = \[([\s\S]*?)\n {2}\]/.exec(text)
  if (!list) throw new Error('probes.js has no LIBRARY list')
  return [...list[1].matchAll(/'([^']+)'/g)].map(match => match[1])
}

describe('probes for the standard library of the runtime packages', () => {
  const names = probeNames()
  const { statics, methods } = usedLibrary()

  it('finds what the packages use', () => {
    expect(statics.size).toBeGreaterThan(10)
    expect(methods.size).toBeGreaterThan(10)
  })

  it('has a probe for each static the packages use', () => {
    expect([...statics].filter(name => !names.includes(name)).sort()).toEqual([])
  })

  it('has a probe for each prototype method the packages call', () => {
    const covered = (method: string): boolean =>
      names.some(name => name.endsWith(`.prototype.${method}`))
    expect([...methods].filter(method => !covered(method)).sort()).toEqual([])
  })

  it.each(ENGINES)('finds on %s every static and every method the packages use', engine => {
    const stored = readExpected('facts', engine)
    expect(stored).toBeDefined()
    const library = noteOf(stored!, 'library')
    const absent = [...statics].filter(name => library[name] === 'undefined')
    const absentMethods = [...methods].filter(method =>
      Object.keys(library)
        .filter(name => name.endsWith(`.prototype.${method}`))
        .every(name => library[name] === 'undefined'),
    )
    expect({ statics: absent.sort(), methods: absentMethods.sort() }).toEqual({
      statics: [],
      methods: [],
    })
  })
})
