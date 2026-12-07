import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import * as ts from 'typescript'
import * as vm from 'vm'
import { failureAnswer, type FailureTable } from '@wearjs/core'
import { buildDeviceBundleDetailed } from './commands/sync'
import { starterAppJs } from './commands/init'
import { ENGINE_FACTS, type EngineFact, type EngineName } from './engine-facts'
import { recorderScript, recordingForm } from './commands/dev-record'
import { devTransportScript } from './platforms/dev-transport-script'
import { makeBootstrapJs } from './platforms/shell-bootstrap'
import { testRunConfig } from './testing/config'
import { runInNode, type RunInput, type RunResult } from './testing/node-harness'
import { replayRecording, type RecordingHeader, type RecordLine } from './testing/replay'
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

const tools = {
  buildDeviceBundleDetailed,
  makeBootstrapJs,
  devTransportScript,
  starterAppJs,
  testRunConfig,
  recordingForm,
  recorderScript,
}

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

/** The engine each platform's runs are cut down to in Node: the lowered script on QuickJS (watchOS) and on Rhino (Wear OS). */
const ORACLE_ENGINES: Record<'watchos' | 'wearos', EngineName> = {
  watchos: 'quickjs',
  wearos: 'rhino',
}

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
  // The app.js a recording stores, by platform and the id of its record run.
  const replayApps = new Map<string, string>()
  // The same for the script of a QuickJS Wear OS shell, which is not lowered.
  const replayAppsStage1 = new Map<string, string>()
  let stage1Inputs: RunInput[]

  beforeAll(() => {
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-conformance-'))
    const prepared = prepareRuns(tools, work)
    for (const run of prepared.runs as { id: string; replay?: string }[]) {
      if (run.replay !== undefined) replayApps.set(`wearos:${run.id}`, run.replay)
      const unlowered = (run as { watchos?: { replay?: string } }).watchos?.replay
      if (unlowered !== undefined) replayApps.set(`watchos:${run.id}`, unlowered)
    }
    // The Wear OS runs of a QuickJS project: the script is not lowered.
    const unlowered = prepareRuns(tools, path.join(work, 'stage1'), { wearosForm: 'stage1' })
    for (const run of unlowered.runs as { id: string; wearos?: { replay?: string } }[]) {
      if (run.wearos?.replay !== undefined) replayAppsStage1.set(run.id, run.wearos.replay)
    }
    stage1Inputs = runFiles(unlowered, 'wearos').map((run: RunInput) => ({
      ...run,
      engine: 'quickjs' as const,
    }))
    for (const input of stage1Inputs.filter(run => run.limitMs === undefined)) {
      results.set(`${input.id} wearos-stage1`, runInNode(input))
    }
    // Each run lacks in Node what the engine of its platform lacks.
    const withEngine = (platform: 'watchos' | 'wearos'): RunInput[] =>
      runFiles(prepared, platform).map((run: RunInput) => ({
        ...run,
        engine: ORACLE_ENGINES[platform],
      }))
    inputs = { watchos: withEngine('watchos'), wearos: withEngine('wearos') }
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

  const apps = ['starter', 'workouts', 'tempo', 'contract', 'kit']
  const recordRuns = apps.map(app => `${app}.record`)
  const appRuns = [
    ...apps.flatMap(app => ['release', 'dev', 'record'].map(bundle => `${app}.${bundle}`)),
    'dates',
  ]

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

  // The Wear OS shell of a QuickJS project loads the script before the ES5
  // lowering. Its transcript is the stored one of the Wear OS bootstrap,
  // except where it differs: `<id>.wearos.stage1.json` then holds it.
  it.each(appRuns)(
    '%s: the transcript of the Wear OS script that is not lowered equals the stored one (UPDATE_REFERENCE=1 rewrites it)',
    async id => {
      const result = results.get(`${id} wearos-stage1`)!
      expect({ outcome: result.status === 'done' ? 'done' : result.text }).toEqual({
        outcome: 'done',
      })
      expect(result.errors).toEqual([])
      if (process.env.UPDATE_REFERENCE === '1') {
        const own = path.join(
          path.dirname(expectedFile(id, 'quickjs', 'wearos')),
          `${id}.wearos.stage1.json`,
        )
        fs.rmSync(own, { force: true })
        if (result.text !== results.get(`${id} wearos`)!.text) await writeExpected(own, result.text)
      }
      const stored = fs.readFileSync(expectedFile(id, 'quickjs', 'wearos', 'stage1'), 'utf8')
      expect(JSON.parse(result.text)).toEqual(JSON.parse(stored))
    },
  )

  it.each(recordRuns)(
    '%s: the stored recording of the Wear OS script that is not lowered replays in Node without a difference',
    id => {
      const stored = JSON.parse(
        fs.readFileSync(expectedFile(id, 'quickjs', 'wearos', 'stage1'), 'utf8'),
      ) as Record<string, unknown>[]
      const segments = stored
        .filter(entry => 'recording' in entry)
        .map(entry => entry.recording as string[])
      expect(segments.length > 0).toBe(true)
      segments.forEach((texts, segment) => {
        const [header, ...records] = texts.map(text => JSON.parse(text) as unknown)
        expect(header).toMatchObject({ platform: 'wearos', engine: 'quickjs', form: 'stage1' })
        const result = replayRecording({
          name: `${id}.wearos.stage1.${segment}`,
          dir: '',
          header: header as RecordingHeader,
          records: records as RecordLine[],
          bootstrap: makeBootstrapJs('wearos'),
          app: replayAppsStage1.get(id)!,
        })
        expect({ segment, ...result }).toEqual({
          segment,
          entries: records.length,
          stopped: null,
          until: null,
          differences: [],
        })
      })
    },
  )

  // The round trip: the recording that the stored transcript of a record run
  // ends with (each engine's lane makes the same one) replays in Node with
  // no difference, script start after script start.
  it.each(recordRuns)('%s: the stored recording replays in Node without a difference', id => {
    for (const platform of PLATFORMS as ('watchos' | 'wearos')[]) {
      const stored = JSON.parse(
        fs.readFileSync(expectedFile(id, 'quickjs', platform), 'utf8'),
      ) as Record<string, unknown>[]
      const segments = stored
        .filter(entry => 'recording' in entry)
        .map(entry => entry.recording as string[])
      expect({ platform, recorded: segments.length > 0 }).toEqual({ platform, recorded: true })
      segments.forEach((texts, segment) => {
        const [header, ...records] = texts.map(text => JSON.parse(text) as unknown)
        const result = replayRecording({
          name: `${id}.${platform}.${segment}`,
          dir: '',
          header: header as RecordingHeader,
          records: records as RecordLine[],
          bootstrap: makeBootstrapJs(platform),
          app: replayApps.get(`${platform}:${id}`)!,
        })
        expect({ platform, segment, ...result }).toEqual({
          platform,
          segment,
          entries: records.length,
          stopped: null,
          until: null,
          differences: [],
        })
      })
    }
  })

  it("finds the Date of a recording to behave as the engine's Date with each bootstrap", () => {
    for (const platform of PLATFORMS) {
      const stored = JSON.parse(fs.readFileSync(expectedFile('dates', 'quickjs', platform), 'utf8'))
      expect(stored).toContainEqual({ console: 'warn: dates: as the engine' })
    }
  })

  it('answers plugin calls with failures as their tables give them to each shell', () => {
    // The failure table of each plugin package, by the plugin's name on the bridge.
    const tables = new Map<string, FailureTable<string>>()
    for (const name of fs.readdirSync(path.join(ROOT, 'packages', 'plugins'))) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const exports = require(path.join(ROOT, 'packages', 'plugins', name, 'src', 'failures'))
      for (const value of Object.values(exports) as FailureTable<string>[]) {
        if (typeof value === 'object' && value !== null && 'specs' in value) {
          tables.set(value.plugin, value)
        }
      }
    }
    const folder = path.join(ROOT, 'packages', 'cli', 'conformance', 'scenarios')
    const marked: string[] = []
    for (const file of fs.readdirSync(folder).filter(name => name.endsWith('.js'))) {
      let definition: { plugins?: Record<string, unknown> } = {}
      const context = vm.createContext({
        __scenario: (given: typeof definition) => {
          definition = given
        },
      })
      vm.runInContext(fs.readFileSync(path.join(folder, file), 'utf8'), context)
      for (const [key, answer] of Object.entries(definition.plugins ?? {})) {
        const given = answer as { fail?: [string, string]; table?: string }
        if (typeof given !== 'object' || given === null || given.table === undefined) continue
        const [plugin, method] = key.split('.')
        const [owner, id] = given.table.split('.')
        marked.push(`${file} ${key}`)
        for (const platform of PLATFORMS as ('watchos' | 'wearos')[]) {
          const result = failureAnswer(tables.get(owner)!, id, { plugin, method, platform })
          expect({
            key,
            platform,
            answer: 'error' in result ? [result.error.code, result.error.message] : result,
          }).toEqual({
            key,
            platform,
            answer: given.fail,
          })
        }
      }
    }
    expect(marked).toEqual(['workouts.js Haptics.play'])
  })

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

/** The source files bundled into every watch app, and into a scenario file of one. */
const runtimeSources = (): string[] => {
  const roots = ['core', 'wearx', 'ui', 'testing'].map(name =>
    path.join(ROOT, 'packages', name, 'src'),
  )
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
      else if (
        /\.ts$/.test(entry.name) &&
        !/\.(spec|type-test|d)\.ts$/.test(entry.name) &&
        // The Node entry of @wearjs/testing never reaches an engine.
        full !== path.join(ROOT, 'packages', 'testing', 'src', 'node.ts')
      ) {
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
