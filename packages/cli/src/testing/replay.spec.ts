import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { pathToFileURL } from 'url'
import { createRecordings, recordingForm, RECORDINGS_DIR } from '../commands/dev-record'
import { starterAppJs } from '../commands/init'
import { runReplay } from '../commands/replay'
import { buildDeviceBundleDetailed } from '../commands/sync'
import { devTransportScript } from '../platforms/dev-transport-script'
import { makeBootstrapJs } from '../platforms/shell-bootstrap'
import { APPS, stageApp, stagePackage } from '../../conformance/inputs'
import { testRunConfig } from './config'
import { runInNode } from './node-harness'
import {
  debuggerMap,
  describeEntry,
  describeOp,
  firstErrorEntry,
  isUnloweredRecording,
  readRecording,
  replayExitCode,
  replayRecording,
  replayReport,
  timeZoneFor,
  type Recording,
  type RecordingHeader,
  type RecordLine,
  withGaps,
} from './replay'

/**
 * Node's inspector, as `wear replay --inspect` reaches it without a
 * replacement: the calls are kept, and nothing listens or waits.
 */
const nodeInspector = vi.hoisted(() => ({ open: [] as unknown[][], waits: 0 }))
vi.mock('inspector', () => ({
  open: (...args: unknown[]) => {
    nodeInspector.open.push(args)
  },
  url: () => `ws://127.0.0.1:${String(nodeInspector.open.at(-1)?.[0])}/replay`,
  waitForDebugger: () => {
    nodeInspector.waits++
  },
}))

/**
 * Replays of a recording of the starter app that the Node harness makes:
 * the driver plays the shell for the recording form of the development
 * bundle (testing/recorder.js in front of it) and the transcript ends with
 * the records. Changed copies of the recording check the report.
 */

const TESTING = path.resolve(__dirname, '..', '..', 'testing')
const CONFORMANCE = path.resolve(__dirname, '..', '..', 'conformance')

type Entry = Exclude<RecordLine, { gap: [number, number] }>

let work: string
let project: string
let base: Recording

const copy = (recording: Recording): Recording => JSON.parse(JSON.stringify(recording)) as Recording

const entryAt = (recording: Recording, index: number): Entry => recording.records[index] as Entry

const run = (recording: Recording, strict = false) => {
  const result = replayRecording(recording, { strict })
  return { result, lines: replayReport(recording, result), exitCode: replayExitCode(result) }
}

beforeAll(() => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-replay-'))
  const starter = APPS.find((app: { name: string }) => app.name === 'starter')
  const staged = stageApp(work, starter, starterAppJs) as { project: string; entry: string }
  project = staged.project
  const built = buildDeviceBundleDetailed(project, { dev: true, entry: staged.entry })
  const form = recordingForm(built, project)
  const result = runInNode({
    id: 'starter.record',
    engine: 'quickjs',
    setup: [
      ['bootstrap.js', makeBootstrapJs('watchos')],
      ['transport.js', devTransportScript],
      ['trace.js', fs.readFileSync(path.join(TESTING, 'trace.js'), 'utf8')],
      ['driver.js', fs.readFileSync(path.join(TESTING, 'driver.js'), 'utf8')],
      ['config.js', `__conformanceConfig(${JSON.stringify(testRunConfig(project))})\n`],
      ['scenario.js', fs.readFileSync(path.join(CONFORMANCE, 'scenarios', 'starter.js'), 'utf8')],
    ],
    app: [['bundle.js', form.code]],
  })
  expect(result.status === 'done' ? 'done' : result.text).toBe('done')
  const transcript = JSON.parse(result.text) as Record<string, unknown>[]
  const [texts] = transcript
    .filter(entry => 'recording' in entry)
    .map(entry => entry.recording as string[])
  const [header, ...records] = texts.map(text => JSON.parse(text) as unknown)
  base = {
    name: '2026-12-04-0905-apple-watch',
    dir: '',
    header: header as RecordingHeader,
    records: records as RecordLine[],
    bootstrap: makeBootstrapJs('watchos'),
    app: form.files['app.js'],
    stage1: form.files['app.stage1.js'],
  }
}, 60_000)

afterAll(() => {
  fs.rmSync(work, { recursive: true, force: true })
})

describe('a replay of a recording', () => {
  it('runs every entry again with no difference', () => {
    const { result, lines, exitCode } = run(base)
    expect(result).toEqual({
      entries: base.records.length,
      stopped: null,
      until: null,
      differences: [],
    })
    expect(exitCode).toBe(0)
    expect(lines).toEqual([
      `replay of 2026-12-04-0905-apple-watch (quickjs, ${base.records.length} entries, lowered script)`,
      `no difference in ${base.records.length} entries.`,
    ])
  })

  it('stops at a record that did not arrive, as a gap', () => {
    const changed = copy(base)
    changed.records.splice(3, 1)
    const { result, lines, exitCode } = run(changed)
    expect(result).toEqual({
      entries: 3,
      stopped: 3,
      until: null,
      differences: [{ entry: 3, kind: 'gap', from: 3, to: 3 }],
    })
    expect(exitCode).toBe(3)
    expect(lines.slice(1)).toEqual([
      'entry 3  the recording has a gap: entry 3 did not arrive',
      'stopped at entry 3.',
    ])
    // A missing first entry stops it before the app's next entry.
    const start = copy(base)
    start.records.shift()
    expect(run(start).result).toEqual({
      entries: 0,
      stopped: 0,
      until: null,
      differences: [{ entry: 0, kind: 'gap', from: 0, to: 0 }],
    })
    // A gap the dev server marked stops it the same way.
    const marked = copy(base)
    marked.records.splice(3, 2, { gap: [3, 4] })
    const gap = run(marked)
    expect(gap.result).toMatchObject({
      stopped: 3,
      differences: [{ entry: 3, kind: 'gap', from: 3, to: 4 }],
    })
    expect(gap.lines[1]).toBe('entry 3  the recording has a gap: entries 3 to 4 did not arrive')
  })

  it('runs the script before the lowering with --unlowered, and says so', () => {
    expect(base.stage1).toBeDefined()
    const result = replayRecording(base, { unlowered: true })
    expect(result).toEqual({
      entries: base.records.length,
      stopped: null,
      until: null,
      differences: [],
    })
    expect(replayReport(base, result, { unlowered: true })).toEqual([
      `replay of 2026-12-04-0905-apple-watch (quickjs, ${base.records.length} entries, unlowered script)`,
      `no difference in ${base.records.length} entries.`,
    ])
    expect(() => replayRecording({ ...base, stage1: undefined }, { unlowered: true })).toThrow(
      '2026-12-04-0905-apple-watch has no app.stage1.js; --unlowered needs a recording that wear dev --record wrote.',
    )
  })

  it('replays the recording of a script that was not lowered (QuickJS on Wear OS) as it is', () => {
    const built = buildDeviceBundleDetailed(project, {
      dev: true,
      entry: path.join(project, 'app', 'app.js'),
      form: 'stage1',
    })
    const form = recordingForm(built, project)
    expect(form.files['app.stage1.js']).toBeUndefined()
    const recorded = runInNode({
      id: 'starter.record.stage1',
      engine: 'quickjs',
      setup: [
        ['bootstrap.js', makeBootstrapJs('wearos')],
        ['transport.js', devTransportScript],
        ['trace.js', fs.readFileSync(path.join(TESTING, 'trace.js'), 'utf8')],
        ['driver.js', fs.readFileSync(path.join(TESTING, 'driver.js'), 'utf8')],
        ['config.js', `__conformanceConfig(${JSON.stringify(testRunConfig(project))})\n`],
        ['scenario.js', fs.readFileSync(path.join(CONFORMANCE, 'scenarios', 'starter.js'), 'utf8')],
      ],
      app: [['bundle.js', form.code]],
    })
    expect(recorded.status === 'done' ? 'done' : recorded.text).toBe('done')
    const [texts] = (JSON.parse(recorded.text) as Record<string, unknown>[])
      .filter(entry => 'recording' in entry)
      .map(entry => entry.recording as string[])
    const [header, ...records] = texts.map(text => JSON.parse(text) as unknown)
    expect(header).toMatchObject({ platform: 'wearos', engine: 'quickjs', form: 'stage1' })
    const recording: Recording = {
      name: '2026-12-07-0905-wear-os',
      dir: '',
      header: header as RecordingHeader,
      records: records as RecordLine[],
      bootstrap: makeBootstrapJs('wearos'),
      app: form.files['app.js'],
    }
    expect(isUnloweredRecording(recording)).toBe(true)
    expect(isUnloweredRecording(base)).toBe(false)
    const result = replayRecording(recording)
    expect(result).toMatchObject({ stopped: null, differences: [] })
    // --unlowered runs the same script, since app.js is the one before the lowering.
    const again = replayRecording(recording, { unlowered: true })
    expect(again).toEqual(result)
    expect(replayReport(recording, result)[0]).toBe(
      `replay of 2026-12-07-0905-wear-os (quickjs, ${recording.records.length} entries, unlowered script)`,
    )
  })

  it('ends after the entry --until names and reports what ran', () => {
    const replayed = replayRecording(base, { until: 3 })
    expect(replayed).toEqual({ entries: 4, stopped: null, until: 3, differences: [] })
    expect(replayExitCode(replayed)).toBe(0)
    expect(replayReport(base, replayed).slice(1)).toEqual([
      'stopped after entry 3, as --until asked: 4 entries ran, no difference.',
    ])
    // The last entry is the end of the recording, not a stop.
    const last = base.records.length - 1
    expect(replayRecording(base, { until: last })).toMatchObject({ until: null, stopped: null })
    // A difference before the entry is listed and counted; a later one is not reached.
    const changed = copy(base)
    entryAt(changed, 1).clock?.push(1)
    const early = replayRecording(changed, { until: 3 })
    expect(early.until).toBe(3)
    expect(early.differences).toHaveLength(1)
    expect(replayReport(changed, early).pop()).toBe(
      'stopped after entry 3, as --until asked: 4 entries ran, 1 difference.',
    )
    expect(replayExitCode(early)).toBe(1)
    const late = copy(base)
    entryAt(late, 5).clock?.push(1)
    expect(replayRecording(late, { until: 3 }).differences).toEqual([])
  })

  it('stops at the entry whose input changed, and says what each side did', () => {
    const changed = copy(base)
    // The first tap on a row of the list: the app is told of another handler,
    // which it does not know, so it does not navigate.
    const index = changed.records.findIndex(
      record => 'enter' in record && record.enter?.[2] === 's:action',
    )
    const entry = entryAt(changed, index)
    const action = JSON.parse(entry.enter![3].slice(2)) as Record<string, unknown>
    entry.enter![3] = `s:${JSON.stringify({ ...action, handlerId: 'h-none' })}`
    const { result, lines, exitCode } = run(changed)
    expect(result.stopped).toBe(index)
    expect(result.differences[0]).toMatchObject({ entry: index, kind: 'identity' })
    expect(exitCode).toBe(3)
    expect(lines[1]).toBe(`entry ${index}  __wearNativeEvent Ui action`)
    expect(lines[2]).toMatch(/^ {13}the watch then /)
    expect(lines[3]).toMatch(/^ {13}the replay /)
    expect(lines[lines.length - 1]).toBe(`stopped at entry ${index}.`)
  })

  it('locates an edited source in the render it changed, and goes on', () => {
    const changed = copy(base)
    changed.app = changed.app.replace('Pool Swim', 'Pool Swimming')
    expect(changed.app).not.toBe(base.app)
    const { result, lines, exitCode } = run(changed)
    expect(result.stopped).toBeNull()
    expect(result.differences.length).toBeGreaterThan(0)
    for (const difference of result.differences) {
      expect(difference.kind).toBe('digest')
      expect((difference as { op: string[] }).op.slice(0, 3)).toEqual(['bridge', 'Ui', 'render'])
    }
    expect(exitCode).toBe(1)
    const first = result.differences[0] as { entry: number; op: string[] }
    expect(lines[1]).toBe(`entry ${first.entry}  render differs (${first.op[3]})`)

    // With the session's events, the report shows the first line that differs.
    const data = (first as { data?: string }).data!
    changed.events = [
      {
        type: 'bridge',
        phase: 'request',
        plugin: 'Ui',
        method: 'render',
        callbackId: first.op[3],
        args: JSON.parse(data.replace('Pool Swimming', 'Pool Swim')),
        at: 1,
      },
    ]
    const shown = replayReport(changed, result)
    expect(shown[2]).toMatch(/^ {13}watch: {2}.*Pool Swim/)
    expect(shown[2]).not.toMatch(/Pool Swimming/)
    expect(shown[3]).toMatch(/^ {13}replay: .*Pool Swimming/)
    // With strict, the first difference stops it.
    expect(run(changed, true).result.stopped).toBe(first.entry)
  })

  it('lists an extra read of the clock and goes on', () => {
    const changed = copy(base)
    const index = changed.records.findIndex(
      record => 'clock' in record && (record.clock?.length ?? 0) > 1,
    )
    const entry = entryAt(changed, index)
    entry.clock = entry.clock!.slice(0, -1)
    const { result, lines, exitCode } = run(changed)
    expect(result.stopped).toBeNull()
    expect(result.differences).toEqual([
      { entry: index, kind: 'clock', watch: entry.clock.length, replay: entry.clock.length + 1 },
    ])
    expect(exitCode).toBe(1)
    expect(lines[1]).toBe(
      `entry ${index}  read the clock ${entry.clock.length + 1} times; on the watch ${entry.clock.length}`,
    )
    expect(lines[2]).toBe(`1 difference in ${base.records.length} entries.`)
  })

  it('lists a different number of draws and an error the replay did not raise', () => {
    const changed = copy(base)
    const first = entryAt(changed, 0)
    first.random = (first.random ?? 0) + 1
    first.flags = ['error']
    const { result } = run(changed)
    expect(result.differences).toEqual([
      { entry: 0, kind: 'random', watch: first.random, replay: first.random - 1 },
      { entry: 0, kind: 'error', watch: true, replay: false },
    ])
    expect(replayReport(changed, result).slice(1, 3)).toEqual([
      `entry 0  drew ${first.random - 1} random numbers; on the watch ${first.random}`,
      'entry 0  the watch reported an error that the replay did not raise',
    ])
  })
})

describe('a value read with redact', () => {
  // The value a plugin answers to a call with `redact`, which no file of a
  // recording may hold unless the app shows it and the recording includes
  // the app's data.
  const CANARY = 'canary-7f3e1c'
  const session = {
    id: 's1',
    platform: 'watchos',
    name: 'Apple Watch',
    protocolVersion: 1,
    connectedAt: 1,
    lastSeenAt: 1,
    status: 'connected' as const,
  }

  /**
   * Records an app to a folder as wear dev does, with the steps of `scenario`.
   * `redact` names the plugins and hosts of `--redact`.
   */
  const recordApp = (
    source: string[],
    scenario: string,
    appData: boolean,
    redact: string[] = [],
  ) => {
    const dir = fs.mkdtempSync(path.join(work, 'vault-'))
    fs.mkdirSync(path.join(dir, 'app'))
    fs.writeFileSync(
      path.join(dir, 'wear.config.json'),
      JSON.stringify({ appId: 'com.example.vault', appName: 'Vault', appDir: 'app' }),
    )
    fs.writeFileSync(path.join(dir, 'app', 'app.js'), source.join('\n'))
    for (const name of ['@wearjs/core', '@wearjs/wearx', '@wearjs/ui']) stagePackage(dir, name)
    const built = buildDeviceBundleDetailed(dir, {
      dev: true,
      entry: path.join(dir, 'app', 'app.js'),
    })
    const form = recordingForm(built, dir, { redact })
    const result = runInNode({
      id: 'vault.record',
      engine: 'quickjs',
      setup: [
        ['bootstrap.js', makeBootstrapJs('watchos')],
        ['transport.js', devTransportScript],
        ['trace.js', fs.readFileSync(path.join(TESTING, 'trace.js'), 'utf8')],
        ['driver.js', fs.readFileSync(path.join(TESTING, 'driver.js'), 'utf8')],
        ['config.js', `__conformanceConfig(${JSON.stringify(testRunConfig(dir))})\n`],
        ['scenario.js', scenario],
      ],
      app: [['bundle.js', form.code]],
    })
    expect(result.status === 'done' ? 'done' : result.text).toBe('done')
    const transcript = JSON.parse(result.text) as Record<string, unknown>[]
    const texts = transcript.find(entry => 'recording' in entry)!.recording as string[]
    const events = (transcript.find(entry => 'events' in entry)!.events as unknown[][]).flat()
    // The folder, as the dev server writes it from the session's posts.
    const recordings = createRecordings({
      projectDir: dir,
      appData,
      redact,
      cliVersion: '0.0.0',
      out: () => {},
      now: () => new Date(2026, 11, 4, 9, 5),
    })
    recordings.keep(form)
    // The driver keeps the bundle id out of its transcript; the watch posts it.
    const header = { ...(JSON.parse(texts[0]) as object), bundleId: form.contentId }
    const posted = [JSON.stringify(header), ...texts.slice(1)]
    posted.forEach((text, seq) => recordings.record(session, { type: 'record', at: 1, seq, text }))
    for (const event of events) recordings.event(session, event as Record<string, unknown>)
    recordings.close()
    return { folder: path.join(dir, RECORDINGS_DIR, '2026-12-04-0905-apple-watch') }
  }

  /**
   * An app that reads the value (and shows it, with `show`) with a call made
   * with `redact`, or with a plain call when `plain` is set.
   */
  const recordVault = (
    show: boolean,
    appData: boolean,
    options: { plain?: boolean; redact?: string[] } = {},
  ) =>
    recordApp(
      [
        "import { getBridge } from '@wearjs/core'",
        "import { defineApp, WScreen, WText, WButton } from '@wearjs/ui'",
        'const app = defineApp({',
        "  state: { token: '' },",
        '  screens: {',
        '    home: ({ set, navigate }) =>',
        "      WScreen({ title: 'Home', body: [WButton({ label: 'Open', onTap: () =>",
        `        getBridge().call('Vault', 'read', { key: 'k' }${options.plain ? '' : ', { redact: true }'}).then(data => {`,
        show ? '          set({ token: data.token })' : '',
        "          navigate('next')",
        '        }) })] }),',
        `    next: ({ state }) => WScreen({ title: 'Next', body: [WText(${show ? 'state.token' : "'opened'"})] }),`,
        '  },',
        '})',
        'app.start()',
      ],
      `__scenario({
      name: 'vault',
      plugins: { 'Vault.read': { ok: { token: ${JSON.stringify(CANARY)} } } },
      steps: [
        function (t) { t.tap(t.find('button')) },
        // The hook posts its events on a timer.
        function (t) { t.advance(100) },
        function (t) {
          t.expect(t.render().screen.title === 'Next', 'the next screen')
          t.note('events', t.devtools())
        },
      ],
    })\n`,
      appData,
      options.redact,
    )

  const read = (folder: string, file: string): string =>
    fs.readFileSync(path.join(folder, file), 'utf8')

  it('is left out of the records and the bridge events, and the replay reaches the next screen', () => {
    const { folder } = recordVault(false, true)
    expect(read(folder, 'records.jsonl')).not.toContain(CANARY)
    const events = read(folder, 'events.jsonl')
      .split('\n')
      .filter(line => line !== '')
      .map(line => JSON.parse(line) as Record<string, unknown>)
    const bridge = events.filter(event => event.type === 'bridge' && event.plugin === 'Vault')
    expect(bridge.map(event => event.phase)).toEqual(['request', 'response'])
    expect(JSON.stringify(bridge)).not.toContain(CANARY)
    expect(read(folder, 'events.jsonl')).not.toContain(CANARY)
    const recording = readRecording(folder)
    const result = replayRecording(recording)
    expect(result).toEqual({
      entries: recording.records.length,
      stopped: null,
      until: null,
      differences: [],
    })
  })

  it('is in the events of an app that shows it, and in no file without the app data', () => {
    const shown = recordVault(true, true)
    expect(read(shown.folder, 'records.jsonl')).not.toContain(CANARY)
    expect(read(shown.folder, 'events.jsonl')).toContain(CANARY)
    // The replay draws the next screen with the stand-in: the render differs, and it goes on.
    const recording = readRecording(shown.folder)
    const result = replayRecording(recording)
    expect(result.stopped).toBeNull()
    expect(result.differences).toHaveLength(1)
    const [render] = result.differences as { kind: string; op: string[]; data: string }[]
    expect(render.kind).toBe('digest')
    expect(render.op.slice(0, 3)).toEqual(['bridge', 'Ui', 'render'])
    expect(render.data).toContain('"title":"Next"')
    expect(render.data).toContain('[redacted]')

    const left = recordVault(true, false)
    expect(fs.readdirSync(left.folder).sort()).toEqual([
      'app.js',
      'app.js.map',
      'app.stage1.js',
      'bootstrap.js',
      'header.json',
      'records.jsonl',
    ])
    for (const file of fs.readdirSync(left.folder)) {
      expect(`${file}: ${read(left.folder, file).includes(CANARY)}`).toBe(`${file}: false`)
    }
  })

  it('is shown by a plain call of a plugin that --redact does not name', () => {
    const { folder } = recordVault(false, true, { plain: true })
    expect(read(folder, 'records.jsonl')).toContain(CANARY)
    expect(read(folder, 'events.jsonl')).toContain(CANARY)
  })

  it('is withheld from a plain call of a plugin that --redact names, in the records and the events', () => {
    const { folder } = recordVault(false, true, { plain: true, redact: ['Vault'] })
    expect(read(folder, 'records.jsonl')).not.toContain(CANARY)
    expect(read(folder, 'events.jsonl')).not.toContain(CANARY)
    const events = read(folder, 'events.jsonl')
      .split('\n')
      .filter(line => line !== '')
      .map(line => JSON.parse(line) as Record<string, unknown>)
    const bridge = events.filter(event => event.type === 'bridge' && event.plugin === 'Vault')
    expect(bridge.map(event => [event.phase, event.redacted])).toEqual([
      ['request', true],
      ['response', true],
    ])
    expect(JSON.parse(read(folder, 'header.json'))).toMatchObject({ redact: ['Vault'] })
    // The replay answers with the stand-in and still reaches the next screen.
    const recording = readRecording(folder)
    expect(replayRecording(recording)).toEqual({
      entries: recording.records.length,
      stopped: null,
      until: null,
      differences: [],
    })
    const answer = recording.records.find(
      record =>
        'enter' in record &&
        record.enter?.[0] === '__wearNativeResponse' &&
        (record.enter[1] ?? '').startsWith('s:Vault.read.'),
    ) as Entry
    expect(answer.enter?.[2]).toBe('s:{"token":"[redacted]"}')
    expect(answer.flags).toContain('redacted')
  })

  it('stops the replay at the answer that changed', () => {
    const { folder } = recordVault(false, false)
    const recording = readRecording(folder)
    const index = recording.records.findIndex(
      record =>
        'enter' in record &&
        record.enter?.[0] === '__wearNativeResponse' &&
        (record.enter[1] ?? '').startsWith('s:Vault.read.'),
    )
    expect(index).toBeGreaterThan(0)
    const entry = recording.records[index] as Entry
    entry.enter = [entry.enter![0], entry.enter![1], 's:', 's:NOT_FOUND', 's:no such key']
    const result = replayRecording(recording)
    expect(result.stopped).toBe(index)
    // The rejection that the watch did not have is reported on the console.
    expect(result.differences[0]).toMatchObject({ entry: index, kind: 'identity' })
    expect((result.differences[0] as { replay: string[] }).replay.slice(0, 2)).toEqual([
      'console',
      'error',
    ])
    const lines = replayReport(recording, result)
    expect(lines[1]).toMatch(new RegExp(`^entry ${index}  __wearNativeResponse Vault\\.read\\.`))
    expect(lines[2]).toMatch(/^ {13}the watch then called Ui\.render /)
    expect(lines[3]).toBe(`${' '.repeat(13)}the replay wrote an error line`)
  })
})

describe('the records of a replay', () => {
  it('marks entries that did not arrive as a gap, and drops a repeated entry', () => {
    expect(withGaps([{ n: 0 }, { n: 2 }, { n: 2 }, { gap: [3, 4] }, { n: 5 }, { n: 7 }])).toEqual([
      { n: 0 },
      { gap: [1, 1] },
      { n: 2 },
      { gap: [3, 4] },
      { n: 5 },
      { gap: [6, 6] },
      { n: 7 },
    ])
  })
})

describe('the words of a report', () => {
  it('names an entry by its call', () => {
    expect(describeEntry({ n: 0 })).toBe('the app script')
    expect(describeEntry({ n: 1, enter: ['__wearTimerFire', 'n:7'] })).toBe('__wearTimerFire 7')
    expect(
      describeEntry({ n: 2, enter: ['__wearNativeEvent', 's:Health', 's:sample', 's:{}'] }),
    ).toBe('__wearNativeEvent Health sample')
    expect(
      describeEntry({ n: 3, enter: ['__wearNativeResponse', 's:Health.read.3', 's:{}'] }),
    ).toBe('__wearNativeResponse Health.read.3')
    expect(describeEntry({ n: 4, enter: ['__wearDevtoolsCommand', 's:{"type":"navigate"}'] })).toBe(
      '__wearDevtoolsCommand navigate',
    )
  })

  it('says what an operation did', () => {
    expect(describeOp(['bridge', 'Health', 'stopUpdates', 'Health.stopUpdates.7', 'ab'])).toBe(
      'called Health.stopUpdates (Health.stopUpdates.7)',
    )
    expect(describeOp(['timer.set', 9, 1000, false])).toBe('set timer 9 (1000 ms)')
    expect(describeOp(['timer.set', 9, 50, true])).toBe('set timer 9 (50 ms, repeating)')
    expect(describeOp(['timer.clear', 9])).toBe('cleared timer 9')
    expect(describeOp(['fetch', 2, 'GET', 'https://example.com/a', 'ab'])).toBe(
      'requested GET https://example.com/a',
    )
    expect(describeOp(['console', 'warn', 'ab'])).toBe('wrote a warn line')
    expect(describeOp(['console', 'error', 'ab'])).toBe('wrote an error line')
    expect(describeOp(['incompatible', 'bridge'])).toBe('reported an incompatible bridge protocol')
    expect(describeOp(null)).toBe('did nothing more')
  })

  it('finds a zone of whole hours for an offset', () => {
    expect(timeZoneFor(0)).toBe('Etc/GMT')
    expect(timeZoneFor(60)).toBe('Etc/GMT+1')
    expect(timeZoneFor(-240)).toBe('Etc/GMT-4')
    expect(timeZoneFor(-330)).toBeUndefined()
    expect(timeZoneFor(-900)).toBeUndefined()
  })
})

describe('wear replay', () => {
  let dir: string
  const write = (name: string, recording: Recording): string => {
    const folder = path.join(dir, RECORDINGS_DIR, name)
    fs.mkdirSync(folder, { recursive: true })
    fs.writeFileSync(path.join(folder, 'header.json'), JSON.stringify(recording.header))
    fs.writeFileSync(
      path.join(folder, 'records.jsonl'),
      recording.records.map(record => `${JSON.stringify(record)}\n`).join(''),
    )
    fs.writeFileSync(path.join(folder, 'bootstrap.js'), recording.bootstrap)
    fs.writeFileSync(path.join(folder, 'app.js'), recording.app)
    if (recording.stage1 !== undefined) {
      fs.writeFileSync(path.join(folder, 'app.stage1.js'), recording.stage1)
    }
    return folder
  }

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-replay-cli-'))
  })
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  it('replays the newest recording, with the time zone of the watch', () => {
    const zone = new Date(base.header.startedAt).getTimezoneOffset() === 60 ? 120 : 60
    write('2026-12-04-0905-apple-watch', { ...base, header: { ...base.header, zone } })
    const older = copy(base)
    older.records.splice(2, 1)
    write('2026-12-03-1100-apple-watch', older)
    const zones: string[] = []
    const replayed = runReplay(dir, { setTimeZone: name => zones.push(name) })
    expect(replayed.exitCode).toBe(0)
    expect(zones).toEqual([timeZoneFor(zone)])
    expect(replayed.lines[replayed.lines.length - 1]).toBe(
      `no difference in ${base.records.length} entries.`,
    )
    // By name, the older one: it has a gap.
    const named = runReplay(dir, {
      recording: '2026-12-03-1100-apple-watch',
      setTimeZone: () => {},
    })
    expect(named.exitCode).toBe(3)
    expect(named.lines[named.lines.length - 1]).toBe('stopped at entry 2.')
  })

  it('takes --unlowered and names the script in the report', () => {
    write('2026-12-04-0905-apple-watch', base)
    const replayed = runReplay(dir, { unlowered: true, setTimeZone: () => {} })
    expect(replayed.exitCode).toBe(0)
    expect(replayed.lines[0]).toContain('unlowered script)')
  })

  it('takes --until and refuses an entry the recording does not have', () => {
    write('2026-12-04-0905-apple-watch', base)
    const replayed = runReplay(dir, { until: 2, setTimeZone: () => {} })
    expect(replayed.exitCode).toBe(0)
    expect(replayed.lines[replayed.lines.length - 1]).toBe(
      'stopped after entry 2, as --until asked: 3 entries ran, no difference.',
    )
    expect(() => runReplay(dir, { until: 9999 })).toThrow(
      '2026-12-04-0905-apple-watch has no entry 9999.',
    )
  })

  it('says when the zone of the watch has no zone of whole hours here', () => {
    write('2026-12-04-0905-apple-watch', { ...base, header: { ...base.header, zone: -330 } })
    const replayed = runReplay(dir, { setTimeZone: () => {} })
    expect(replayed.lines[0]).toBe(
      "The watch's time zone was UTC+05:30, which no zone of whole hours matches; the replay runs in this machine's zone, so local times can differ.",
    )
  })

  it('lists the recordings, newest first', () => {
    expect(runReplay(dir, { list: true }).lines).toEqual([
      `No recordings in ${RECORDINGS_DIR}/. Record one with "wear dev --target <platform> --record".`,
    ])
    write('2026-12-03-1100-apple-watch', base)
    write('2026-12-04-0905-apple-watch', base)
    fs.writeFileSync(
      path.join(dir, RECORDINGS_DIR, '2026-12-04-0905-apple-watch', 'events.jsonl'),
      '',
    )
    expect(runReplay(dir, { list: true }).lines).toEqual([
      `2026-12-04-0905-apple-watch  watchos  ${base.records.length} entries  with events`,
      `2026-12-03-1100-apple-watch  watchos  ${base.records.length} entries`,
    ])
  })

  it('refuses a missing recording and a folder that is not one', () => {
    expect(() => runReplay(dir)).toThrow(
      `No recordings in ${RECORDINGS_DIR}/. Record one with "wear dev --target <platform> --record".`,
    )
    expect(() => runReplay(dir, { recording: 'nope' })).toThrow(
      'No recording "nope". "wear replay --list" lists the recordings of the project.',
    )
    const folder = write('2026-12-04-0905-apple-watch', base)
    fs.rmSync(path.join(folder, 'app.js'))
    expect(() => readRecording(folder)).toThrow(
      '2026-12-04-0905-apple-watch is not a recording: app.js is missing.',
    )
  })

  it('reads a folder that the dev server wrote', () => {
    const recordings = createRecordings({
      projectDir: dir,
      appData: false,
      cliVersion: '0.0.0',
      out: () => {},
      now: () => new Date(2026, 11, 4, 9, 5),
    })
    const built = buildDeviceBundleDetailed(project, { dev: true })
    const form = recordingForm(built, project)
    recordings.keep(form)
    const session = {
      id: 's1',
      platform: 'watchos',
      name: 'Apple Watch',
      protocolVersion: 1,
      connectedAt: 1,
      lastSeenAt: 1,
      status: 'connected' as const,
    }
    const texts = [
      JSON.stringify({ ...base.header, bundleId: form.contentId }),
      ...base.records.map(record => JSON.stringify(record)),
    ]
    texts.forEach((text, seq) => recordings.record(session, { type: 'record', at: 1, seq, text }))
    recordings.close()
    const replayed = runReplay(dir, { setTimeZone: () => {} })
    expect(replayed.lines[replayed.lines.length - 1]).toBe(
      `no difference in ${base.records.length} entries.`,
    )
    expect(replayed.exitCode).toBe(0)
  })
})

/**
 * The recording of the starter project as the dev server writes it: the sources
 * are in the map. The recording names the project by `named`, the path the dev
 * server was started with; the build is of `built`, which holds the packages.
 */
const recordStarter = (named: string, built = named): string => {
  const recordings = createRecordings({
    projectDir: named,
    appData: false,
    cliVersion: '0.0.0',
    out: () => {},
    now: () => new Date(2026, 11, 4, 9, 5),
  })
  const form = recordingForm(buildDeviceBundleDetailed(built, { dev: true }), named)
  recordings.keep(form)
  const session = {
    id: 's1',
    platform: 'watchos',
    name: 'Apple Watch',
    protocolVersion: 1,
    connectedAt: 1,
    lastSeenAt: 1,
    status: 'connected' as const,
  }
  const texts = [
    JSON.stringify({ ...base.header, bundleId: form.contentId }),
    ...base.records.map(record => JSON.stringify(record)),
  ]
  texts.forEach((text, seq) => recordings.record(session, { type: 'record', at: 1, seq, text }))
  recordings.close()
  return path.join(named, RECORDINGS_DIR, '2026-12-04-0905-apple-watch')
}

describe('a replay under a debugger', () => {
  let dir: string
  let folder: string

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-replay-debug-'))
    // The starter project as the dev server records it: its sources are in the map.
    fs.cpSync(path.join(project, 'app'), path.join(dir, 'app'), { recursive: true })
    fs.copyFileSync(path.join(project, 'wear.config.json'), path.join(dir, 'wear.config.json'))
    folder = recordStarter(dir, project)
  })
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  it('shows a source that is a file of the project as that file, and others from the stored content', () => {
    const recording = readRecording(folder)
    const map = debuggerMap(recording, dir) as { sources: string[]; sourcesContent: string[] }
    const appUrl = pathToFileURL(path.join(dir, 'app', 'app.js')).href
    expect(map.sources).toContain(appUrl)
    expect(map.sources.every(source => source === appUrl || source.startsWith('recording/'))).toBe(
      true,
    )
    expect(map.sourcesContent[map.sources.indexOf(appUrl)]).toContain('defineApp')

    // A file changed since the recording is shown from the stored content.
    fs.appendFileSync(path.join(dir, 'app', 'app.js'), '\n// edited\n')
    const changed = debuggerMap(recording, dir) as { sources: string[] }
    expect(changed.sources).not.toContain(appUrl)
    expect(changed.sources).toContain('recording/app/app.js')

    // Without a map the debugger shows the lowered script.
    expect(debuggerMap({ ...recording, map: undefined }, dir)).toBeUndefined()
    expect(debuggerMap({ ...recording, map: 'not json' }, dir)).toBeUndefined()
  })

  it('finds the sources of a project that was reached through a link, from either path', () => {
    // A project folder under a symbolic link, as the macOS temporary folder is.
    const link = `${project}-link`
    fs.symlinkSync(project, link, 'dir')
    try {
      const recordingsDir = path.join(project, RECORDINGS_DIR)
      const linked = readRecording(recordStarter(link))
      fs.rmSync(recordingsDir, { recursive: true, force: true })
      const direct = readRecording(recordStarter(project))
      const sourcesOf = (recording: Recording): string[] =>
        (JSON.parse(recording.map as string) as { sources: string[] }).sources
      // The map names the same sources whichever path the server was started with.
      expect(sourcesOf(linked)).toEqual(sourcesOf(direct))
      expect(
        (JSON.parse(linked.map as string) as { sourcesContent: unknown[] }).sourcesContent,
      ).not.toContain(null)
      const appUrl = pathToFileURL(path.join(project, 'app', 'app.js')).href
      for (const recording of [linked, direct]) {
        for (const named of [link, project]) {
          const map = debuggerMap(recording, named) as { sources: string[] }
          expect(map.sources).toContain(appUrl)
          // None is shown from the stored content: every source is found as a file.
          expect(map.sources.filter(source => source.startsWith('recording/'))).toEqual([])
        }
      }
    } finally {
      fs.rmSync(link, { force: true })
    }
  })

  it('finds the first entry the watch flagged error', () => {
    const recording = readRecording(folder)
    expect(firstErrorEntry(recording)).toBeUndefined()
    const flagged = copy(recording)
    ;(flagged.records[4] as Entry).flags = ['error']
    ;(flagged.records[6] as Entry).flags = ['error']
    expect(firstErrorEntry(flagged)).toBe((flagged.records[4] as Entry).n)
  })

  it('runs as it does without a debugger when the statements find none', () => {
    const recording = readRecording(folder)
    const plain = replayRecording(recording)
    const debugged = replayRecording(recording, {
      debug: { projectDir: dir, start: true, beforeEntry: 3 },
    })
    expect(debugged).toEqual(plain)
    expect(debugged).toEqual({
      entries: recording.records.length,
      stopped: null,
      until: null,
      differences: [],
    })
  })

  it('opens the inspector, says where it stops and waits before the replay runs', () => {
    const calls: string[] = []
    const said: string[] = []
    const inspector = {
      open: (port: number) => {
        calls.push(`open ${port}`)
        return 'ws://127.0.0.1:1/x'
      },
      waitForDebugger: () => calls.push('wait'),
    }
    const run = runReplay(dir, {
      inspect: 0,
      breakAt: 3,
      inspector,
      say: line => said.push(line),
      setTimeZone: () => {},
    })
    expect(calls).toEqual(['open 0', 'wait'])
    expect(said).toEqual([
      'The replay stops before entry 3.',
      'Waiting for a debugger on ws://127.0.0.1:1/x',
    ])
    expect(run.exitCode).toBe(0)
    expect(run.lines[run.lines.length - 1]).toMatch(/^no difference in \d+ entries\.$/)

    said.length = 0
    runReplay(dir, { inspect: 0, breakAt: 'error', inspector, say: line => said.push(line) })
    expect(said[0]).toMatch(/^No entry of 2026-12-04-0905-apple-watch is flagged error;/)
    expect(() => runReplay(dir, { inspect: 0, breakAt: 9999, inspector })).toThrow(
      '2026-12-04-0905-apple-watch has no entry 9999.',
    )
  })

  it("opens Node's own inspector on the loopback address when no inspector is given", () => {
    nodeInspector.open.length = 0
    nodeInspector.waits = 0
    const said: string[] = []
    const run = runReplay(dir, {
      inspect: 9230,
      say: line => said.push(line),
      setTimeZone: () => {},
    })
    expect(nodeInspector.open).toEqual([[9230, '127.0.0.1', false]])
    expect(nodeInspector.waits).toBe(1)
    expect(said).toContain('Waiting for a debugger on ws://127.0.0.1:9230/replay')
    expect(run.exitCode).toBe(0)
  })
})
