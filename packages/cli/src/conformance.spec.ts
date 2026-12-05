import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import * as ts from 'typescript'
import { buildDeviceBundleDetailed } from './commands/sync'
import { starterAppJs } from './commands/init'
import { ENGINE_FACTS, type EngineFact, type EngineName } from './engine-facts'
import { devTransportScript } from './platforms/dev-transport-script'
import { makeBootstrapJs } from './platforms/shell-bootstrap'
import { runInNode, type RunInput, type RunResult } from './testing/node-harness'
import {
  expectedFile,
  PLATFORMS,
  prepareRuns,
  ROOT,
  runFiles,
  writeExpected,
} from '../conformance/inputs'

/**
 * The conformance runs in a Node `vm` context (`runInNode`,
 * src/testing/node-harness.ts): the reviewed oracle whose transcripts are
 * stored in `packages/cli/conformance/expected/`, and which the QuickJS
 * harness (conformance-quickjs.spec.ts) and the Rhino test class
 * (WearConformanceTest.kt) must reproduce. `UPDATE_REFERENCE=1` rewrites the
 * stored transcripts of the apps.
 */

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
