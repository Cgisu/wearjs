import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { transformSync } from 'esbuild'
import { recordingForm } from '../commands/dev-record'
import { starterAppJs } from '../commands/init'
import { runReplay } from '../commands/replay'
import { runTests } from '../commands/test'
import { buildProgram } from '../index'
import { buildDeviceBundleDetailed } from '../commands/sync'
import { devTransportScript } from '../platforms/dev-transport-script'
import { makeBootstrapJs } from '../platforms/shell-bootstrap'
import { APPS, stageApp, stagePackage } from '../../conformance/inputs'
import { testRunConfig } from './config'
import { runInNode } from './node-harness'
import {
  replayRecording,
  type Recording,
  type RecordingHeader,
  type RecordLine,
  type ReplayResult,
} from './replay'
import { runScenario } from './scenarios'
import { loadFailureTable, recordingToScenario } from './to-scenario'

/**
 * The round trip: the Node harness plays the shell for the recording form of
 * each conformance app and its scenario, and the transcript ends with the
 * recording. The recording is written as a scenario file, and `wear test`'s
 * run of that file draws the same screens and makes the same calls as the run
 * the recording came from, which a replay shows without a difference.
 */

const TESTING = path.resolve(__dirname, '..', '..', 'testing')
const CONFORMANCE = path.resolve(__dirname, '..', '..', 'conformance')
const read = (file: string): string => fs.readFileSync(file, 'utf8')

type Platform = 'watchos' | 'wearos'
type Transcript = Record<string, unknown>[]

interface Recorded {
  /** The recording of each script start of the run, in order. */
  segments: Recording[]
  /** The transcript of the run that was recorded. */
  transcript: Transcript
  project: string
}

let work: string
const recorded = new Map<string, Recorded>()

function record(appName: string, platform: Platform): Recorded {
  const key = `${appName}.${platform}`
  const known = recorded.get(key)
  if (known !== undefined) return known
  const app = APPS.find((candidate: { name: string }) => candidate.name === appName)
  const { project, entry } = stageApp(path.join(work, key), app, starterAppJs) as {
    project: string
    entry: string
  }
  stagePackage(project, '@wearjs/testing')
  const built = buildDeviceBundleDetailed(project, { dev: true, entry })
  const form = recordingForm(built, project)
  const scenario =
    app.scenario === undefined
      ? read(path.join(CONFORMANCE, 'scenarios', `${app.name}.js`))
      : buildDeviceBundleDetailed(project, {
          entry: path.join(CONFORMANCE, 'scenarios', app.scenario),
        }).code
  const bootstrap = makeBootstrapJs(platform)
  const result = runInNode({
    id: `${key}.record`,
    engine: platform === 'watchos' ? 'quickjs' : 'rhino',
    setup: [
      ['bootstrap.js', bootstrap],
      ['transport.js', devTransportScript],
      ['trace.js', read(path.join(TESTING, 'trace.js'))],
      ['driver.js', read(path.join(TESTING, 'driver.js'))],
      ['config.js', `__conformanceConfig(${JSON.stringify(testRunConfig(project))})\n`],
      ['scenario.js', scenario],
    ],
    app: [['bundle.js', form.code]],
  })
  expect(result.status === 'done' ? 'done' : result.text).toBe('done')
  const transcript = JSON.parse(result.text) as Transcript
  const segments = transcript
    .filter(entry => 'recording' in entry)
    .map((entry, index) => {
      const [header, ...records] = (entry.recording as string[]).map(
        text => JSON.parse(text) as unknown,
      )
      return {
        name: `2026-12-04-0905-${appName}-${index}`,
        dir: '',
        header: header as RecordingHeader,
        records: records as RecordLine[],
        bootstrap,
        app: form.files['app.js'],
        stage1: form.files['app.stage1.js'],
      } satisfies Recording
    })
  const out = { segments, transcript, project }
  recorded.set(key, out)
  return out
}

/** What the shell saw of the app: the screens it drew, the calls and requests it made, its warnings. */
const observed = (transcript: Transcript, skipCalls: string[] = []): Transcript =>
  transcript.filter(
    entry =>
      'render' in entry ||
      typeof entry.fetch === 'string' ||
      'console' in entry ||
      'incompatible' in entry ||
      'error' in entry ||
      'rejection' in entry ||
      ('call' in entry && !skipCalls.includes(String(entry.call))),
  )

/** The transcript of a run, up to the relaunch that ends its first script start. */
const beforeRelaunch = (transcript: Transcript): Transcript => {
  const at = transcript.findIndex(entry => 'restart' in entry)
  return at < 0 ? transcript : transcript.slice(0, at)
}

const replay = (recording: Recording): ReplayResult => replayRecording(recording, { collect: true })

beforeAll(() => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-to-scenario-'))
}, 60_000)

afterAll(() => {
  fs.rmSync(work, { recursive: true, force: true })
})

describe('a recording of a conformance app, written as a scenario', () => {
  // The calls a conformance scenario leaves out of its transcript (`unrecorded`).
  const UNRECORDED: Record<string, string[]> = {
    tempo: ['Health.checkPermissions'],
    contract: ['Contract.report'],
    kit: ['Contract.report'],
  }

  it.each(
    ['starter', 'workouts', 'tempo', 'contract', 'kit'].flatMap(name => [
      [name, 'watchos'],
      [name, 'wearos'],
    ]) as [string, Platform][],
  )('%s on %s: the scenario passes and sees what the recording saw', (name, platform) => {
    const run = record(name, platform)
    const recording = run.segments[0]
    const result = replay(recording)
    expect(result.differences).toEqual([])
    const scenario = recordingToScenario(recording, { projectDir: run.project, replay: result })
    const file = path.join(run.project, 'app', 'recorded.scenario.js')
    fs.writeFileSync(file, scenario.text)
    const ran = runScenario(run.project, file, platform)
    expect({ status: ran.status, message: ran.message }).toEqual({
      status: 'pass',
      message: undefined,
    })
    const skip = UNRECORDED[name] ?? []
    expect(observed(ran.transcript, skip)).toEqual(observed(beforeRelaunch(run.transcript), skip))
  })
})

describe('a recording with its events, and a recording that began from a snapshot', () => {
  it('takes the screens from events.jsonl, as the dev server writes them, without the replay', () => {
    const run = record('tempo', 'watchos')
    const source = run.segments[0]
    // The events a device session posts: the replay's script posts the same ones.
    const events: Record<string, unknown>[] = []
    const result = replayRecording(source, {
      collect: true,
      onPost: json => events.push(...(JSON.parse(json) as Record<string, unknown>[])),
    })
    expect(events.some(event => event.type === 'render')).toBe(true)
    const withEvents: Recording = { ...source, events }
    const noRenders: ReplayResult = {
      ...result,
      collected: { renders: [], flushes: result.collected?.flushes ?? [] },
    }
    const fromEvents = recordingToScenario(withEvents, {
      projectDir: run.project,
      replay: noRenders,
    })
    const fromReplay = recordingToScenario(source, { projectDir: run.project, replay: result })
    const steps = (text: string): string[] =>
      text.split('\n').filter(line => /^ {6}\S/.test(line) && !line.includes('// Entry'))
    expect(steps(fromEvents.text)).toEqual(steps(fromReplay.text))
    // Only the events carry the state, and a scenario copies none of it.
    expect(fromEvents.text).toContain('(events.jsonl)')
    expect(fromReplay.text).not.toContain('events.jsonl')
  })

  it('says where the snapshot of the second script start of a run is left out, and still parses', () => {
    for (const name of ['contract', 'kit']) {
      const run = record(name, 'watchos')
      // The kit scenario relaunches three times, the contract scenario once.
      expect(run.segments.length).toBe(name === 'kit' ? 4 : 2)
      const source = run.segments[1]
      expect(source.header.restore).not.toBeNull()
      const scenario = recordingToScenario(source, {
        projectDir: run.project,
        replay: replay(source),
      })
      expect(scenario.text).toContain('saved snapshot before it ran')
      expect(scenario.text).not.toContain(JSON.stringify(source.header.restore))
      // The state and the stack of the snapshot are in no form in the file.
      for (const canary of ['picked', 'maxAgeSeconds', 'screenId']) {
        expect(scenario.text).not.toContain(canary)
      }
      expect(() => transformSync(scenario.text, { loader: 'js', format: 'esm' })).not.toThrow()
      expect(scenario.notes).toContain(
        'The recording began from a saved snapshot, which the scenario does not copy.',
      )
    }
  })
})

describe('wear replay --to-scenario', () => {
  /** The recording as a folder of the project, as `wear dev --record` writes it. */
  function folder(
    project: string,
    source: Recording,
    withEvents?: Record<string, unknown>[],
  ): void {
    const dir = path.join(project, '.wear', 'recordings', source.name)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'header.json'), JSON.stringify(source.header))
    fs.writeFileSync(
      path.join(dir, 'records.jsonl'),
      `${source.records.map(record => JSON.stringify(record)).join('\n')}\n`,
    )
    fs.writeFileSync(path.join(dir, 'bootstrap.js'), source.bootstrap)
    fs.writeFileSync(path.join(dir, 'app.js'), source.app)
    if (withEvents !== undefined) {
      fs.writeFileSync(
        path.join(dir, 'events.jsonl'),
        `${withEvents.map(event => JSON.stringify(event)).join('\n')}\n`,
      )
    }
  }

  it('writes the file beside the recording, runs under wear test, and refuses to replace it', () => {
    const run = record('workouts', 'watchos')
    const source = run.segments[0]
    folder(run.project, source)
    const made = runReplay(run.project, { recording: source.name, toScenario: true })
    const written = path.join('.wear', 'recordings', `${source.name}.scenario.js`)
    expect(made.exitCode).toBe(0)
    expect(made.lines[0]).toMatch(new RegExp(`^wrote ${written.replace('.', '\\.')}: \\d+ actions`))
    expect(made.lines[made.lines.length - 1]).toBe(`Run it with: wear test ${written}`)
    expect(fs.existsSync(path.join(run.project, written))).toBe(true)

    // The file is a scenario that wear test runs, from where the recording is.
    const tested = runTests(run.project, { files: [written], platform: 'watchos' })
    expect({ lines: tested.lines, exitCode: tested.exitCode }).toEqual({
      lines: [
        expect.stringMatching(
          /^pass {2}\.wear\/recordings\/.*\.scenario\.js {2}watchOS {2}recording /,
        ),
        '1 passed',
      ],
      exitCode: 0,
    })

    // A file that is there is not replaced without --update.
    fs.appendFileSync(path.join(run.project, written), '// edited\n')
    expect(() => runReplay(run.project, { recording: source.name, toScenario: true })).toThrow(
      `${written} already exists. Add --update to replace it with a new one written from the recording.`,
    )
    expect(fs.readFileSync(path.join(run.project, written), 'utf8')).toContain('// edited')
    runReplay(run.project, { recording: source.name, toScenario: true, update: true })
    expect(fs.readFileSync(path.join(run.project, written), 'utf8')).not.toContain('// edited')
  })

  it('writes to the path it is given, which wear test finds, and takes only a scenario file name', () => {
    const run = record('starter', 'watchos')
    const source = run.segments[0]
    folder(run.project, source)
    const made = runReplay(run.project, {
      recording: source.name,
      toScenario: 'app/chosen.scenario.js',
      until: 10,
    })
    expect(made.lines[0]).toMatch(
      /^wrote app\/chosen\.scenario\.js: 4 actions, 1 left out as a comment$/,
    )
    expect(fs.readFileSync(path.join(run.project, 'app', 'chosen.scenario.js'), 'utf8')).toContain(
      'up to entry 10',
    )
    expect(() =>
      runReplay(run.project, { recording: source.name, toScenario: 'app/recorded.js' }),
    ).toThrow(
      '--to-scenario takes a file name that ends in .scenario.js or .scenario.ts, so that wear test finds it: "recorded.js" does not.',
    )
    expect(() =>
      runReplay(run.project, {
        recording: source.name,
        toScenario: 'app/x.scenario.js',
        until: 999,
      }),
    ).toThrow(`${source.name} has no entry 999.`)
  })

  it("reads the screens from the recording's events.jsonl when the folder has it", () => {
    const run = record('starter', 'watchos')
    const source = run.segments[0]
    const events: Record<string, unknown>[] = []
    replayRecording(source, {
      onPost: json => events.push(...(JSON.parse(json) as Record<string, unknown>[])),
    })
    const named = { ...source, name: `${source.name}-events` }
    folder(run.project, named, events)
    const made = runReplay(run.project, {
      recording: named.name,
      toScenario: 'app/with-events.scenario.js',
    })
    expect(made.exitCode).toBe(0)
    const text = fs.readFileSync(path.join(run.project, 'app', 'with-events.scenario.js'), 'utf8')
    expect(text).toContain("await t.select(t.get('list'), 'swim')")
    expect(text).toContain('(events.jsonl)')
  })

  it('takes its file as --to-scenario=<file> and refuses the options of a report or a debugger', async () => {
    const run = record('starter', 'watchos')
    const source = run.segments[0]
    const named = { ...source, name: `${source.name}-cli` }
    folder(run.project, named)
    const wear = (...args: string[]): Promise<unknown> =>
      buildProgram(run.project)
        .exitOverride()
        .parseAsync(['node', 'wear', 'replay', ...args])
    await expect(wear(named.name, '--update')).rejects.toThrow('--update needs --to-scenario.')
    await expect(wear(named.name, '--to-scenario=app/x.scenario.js', '--strict')).rejects.toThrow(
      '--to-scenario writes a file and runs no report or debugger: it does not go with --strict.',
    )
    await expect(wear('--list', '--to-scenario')).rejects.toThrow('it does not go with --list.')
    await expect(wear(named.name, '--to-scenario=app/x.js')).rejects.toThrow(
      '--to-scenario takes a file name that ends in .scenario.js or .scenario.ts: --to-scenario=<file>. "app/x.js" is not one; a recording\'s name goes before the options.',
    )
    await wear(named.name, '--to-scenario=app/by-cli.scenario.js')
    expect(fs.existsSync(path.join(run.project, 'app', 'by-cli.scenario.js'))).toBe(true)
    await expect(wear(named.name, '--to-scenario=app/by-cli.scenario.js')).rejects.toThrow(
      'already exists. Add --update',
    )
    await wear(named.name, '--to-scenario=app/by-cli.scenario.js', '--update')
  })
})

// A project reads a plugin's table from the built package, through the
// `exports` map of its manifest; the staged sources of the other specs have
// none. The workspace packages are linked into a project, as an install does.
const ROOT = path.resolve(__dirname, '..', '..', '..', '..')
const BUILT =
  fs.existsSync(path.join(ROOT, 'packages', 'core', 'dist', 'index.js')) &&
  fs.existsSync(path.join(ROOT, 'packages', 'plugins', 'haptics', 'dist', 'esm', 'failures.js'))

;(BUILT ? describe : describe.skip)('the failure table of a built plugin package', () => {
  const haptics = {
    name: 'Haptics',
    capability: 'haptics',
    on: true,
    setting: '"capabilities": { "haptics": true }',
    package: '@wearjs/plugin-haptics',
  }

  it('is read through the exports of the package, and says why when it cannot be', () => {
    const project = fs.mkdtempSync(path.join(work, 'built-'))
    const scope = path.join(project, 'node_modules', '@wearjs')
    fs.mkdirSync(scope, { recursive: true })
    expect(loadFailureTable(project, haptics)).toBe('@wearjs/plugin-haptics is not installed')
    fs.symlinkSync(path.join(ROOT, 'packages', 'core'), path.join(scope, 'core'), 'dir')
    fs.symlinkSync(
      path.join(ROOT, 'packages', 'plugins', 'haptics'),
      path.join(scope, 'plugin-haptics'),
      'dir',
    )
    expect(loadFailureTable(project, haptics)).toMatchObject({
      plugin: 'Haptics',
      exportName: 'HAPTICS_FAILURES',
      module: '@wearjs/plugin-haptics/failures',
      specs: { unsupportedMethod: { code: 'NOT_IMPLEMENTED' } },
    })
    expect(loadFailureTable(project, { ...haptics, name: 'Other' })).toBe(
      '@wearjs/plugin-haptics/failures has no table for Other',
    )
  })
})
