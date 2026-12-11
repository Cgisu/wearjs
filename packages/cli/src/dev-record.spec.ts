import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import {
  createRecordings,
  parseRedactNames,
  recorderScript,
  recordingForm,
  RECORDINGS_DIR,
  type RecordedSession,
  type RecordingForm,
} from './commands/dev-record'
import { buildDeviceBundleDetailed, bundleIdLine, readBundleId } from './commands/sync'
import { makeBootstrapJs } from './platforms/shell-bootstrap'
import { parseSourceMap } from './source-map'

/** A project whose app needs no package, built as `wear dev` builds it. */
const makeProject = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-record-'))
  fs.mkdirSync(path.join(dir, 'app'))
  fs.writeFileSync(
    path.join(dir, 'wear.config.json'),
    JSON.stringify({ appId: 'com.example.recorded', appName: 'Recorded', appDir: 'app' }),
  )
  fs.writeFileSync(
    path.join(dir, 'app', 'app.js'),
    "const greet = name => `hi ${name}`\nconsole.log(greet('watch'))\n",
  )
  return dir
}

const lineCount = (text: string): number => text.split('\n').length - 1

describe('the recording form of a build', () => {
  let dir: string
  beforeAll(() => {
    dir = makeProject()
  })
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

  it('is the id line, the recorder and the lowered text, under an id of its own', () => {
    const build = buildDeviceBundleDetailed(dir, { dev: true })
    const form = recordingForm(build, dir)
    const recorder = recorderScript()
    expect(recorder).toContain('__wearRecorder')
    expect(form.contentId).toMatch(/^[0-9a-f]{16}$/)
    expect(form.contentId).not.toBe(build.contentId)
    expect(readBundleId(form.code)).toBe(form.contentId)
    expect(form.code).toBe(
      bundleIdLine(form.contentId) + recorder + build.code.split('\n').slice(1).join('\n'),
    )
    expect(form.leadingLines).toBe(1 + lineCount(recorder))
    // The same build gives the same form.
    expect(recordingForm(build, dir).contentId).toBe(form.contentId)
  })

  it('stores app.js with the positions of the script, and a map with the sources', () => {
    const build = buildDeviceBundleDetailed(dir, { dev: true })
    const form = recordingForm(build, dir)
    const app = form.files['app.js'].split('\n')
    const code = form.code.split('\n')
    expect(app).toHaveLength(code.length)
    expect(app[0]).toBe(code[0])
    expect(app.slice(1, form.leadingLines).every(line => line === '')).toBe(true)
    expect(app.slice(form.leadingLines)).toEqual(code.slice(form.leadingLines))

    const map = parseSourceMap(form.files['app.js.map'])!
    expect(map.sources).toContain('app/app.js')
    expect(map.contentOf('app/app.js')).toBe(
      fs.readFileSync(path.join(dir, 'app', 'app.js'), 'utf8'),
    )
    // The call of console.log in app.js maps to its line in the source.
    const line = app.findIndex(text => text.includes('console.log(')) + 1
    const found = map.onLine(line).find(position => position.source === 'app/app.js')
    expect(found?.line).toBe(2)

    const stage1 = form.files['app.stage1.js']
    expect(stage1.startsWith(build.stage1!)).toBe(true)
    expect(stage1).toMatch(/\/\/# sourceMappingURL=data:application\/json;charset=utf-8;base64,/)
  })

  it('needs a development build', () => {
    const release = buildDeviceBundleDetailed(dir, { dev: false })
    expect(() => recordingForm(release, dir)).toThrow('a recording needs a development build')
  })
})

describe('the recordings of a dev server', () => {
  let dir: string
  let lines: string[]
  const form: RecordingForm = {
    code: '',
    contentId: '00112233aabbccdd',
    leadingLines: 3,
    files: { 'app.js': 'var x;\n\n\nrun()\n', 'app.js.map': '{}\n', 'app.stage1.js': 'run()\n' },
  }
  const session: RecordedSession = {
    id: 's1',
    platform: 'wearos',
    appId: 'com.example.recorded',
    name: 'Pixel Watch 3',
    protocolVersion: 1,
    connectedAt: 1,
    lastSeenAt: 1,
    status: 'connected',
    shell: '0123456789abcdef',
  }
  const header = (bundleId = form.contentId): Record<string, unknown> => ({
    type: 'record',
    at: 1,
    seq: 0,
    text: JSON.stringify({
      format: 1,
      platform: 'wearos',
      engine: 'rhino',
      bundleId,
      startedAt: 10,
      zone: -60,
      seed: 3,
      restore: null,
    }),
  })
  const entry = (n: number): Record<string, unknown> => ({
    type: 'record',
    at: 2,
    seq: n + 1,
    text: JSON.stringify({ n, clock: [], random: 0, ops: [] }),
  })
  let minute = 0
  const make = (options: { appData?: boolean; maxBytes?: number } = {}) => {
    const recordings = createRecordings({
      projectDir: dir,
      appData: options.appData ?? false,
      cliVersion: '9.9.9',
      out: line => lines.push(line),
      now: () => new Date(2026, 11, 4, 9, minute),
      maxBytes: options.maxBytes,
    })
    recordings.keep(form)
    return recordings
  }
  const folderOf = (name: string): string => path.join(dir, RECORDINGS_DIR, name)
  const read = (name: string, file: string): string =>
    fs.readFileSync(path.join(folderOf(name), file), 'utf8')

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-recordings-'))
    lines = []
    minute = 5
  })
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  it('writes a folder per script start, with the files a replay reads', () => {
    const recordings = make()
    recordings.record(session, header())
    recordings.record(session, entry(0))
    recordings.event(session, { type: 'log', at: 3, level: 'info', message: 'hi' })
    recordings.record(session, entry(1))
    const name = '2026-12-04-0905-pixel-watch-3'
    expect(recordings.active()).toEqual(new Map([['s1', folderOf(name)]]))
    expect(fs.readFileSync(path.join(dir, RECORDINGS_DIR, '.gitignore'), 'utf8')).toBe('*\n')
    expect(JSON.parse(read(name, 'header.json'))).toEqual({
      format: 1,
      platform: 'wearos',
      engine: 'rhino',
      bundleId: form.contentId,
      startedAt: 10,
      zone: -60,
      seed: 3,
      restore: null,
      device: 'Pixel Watch 3',
      appId: 'com.example.recorded',
      versions: { protocol: 1 },
      shell: '0123456789abcdef',
      cli: '9.9.9',
      appData: false,
    })
    expect(read(name, 'records.jsonl')).toBe(`${entry(0).text}\n${entry(1).text}\n`)
    expect(read(name, 'bootstrap.js')).toBe(makeBootstrapJs('wearos'))
    expect(read(name, 'app.js')).toBe(form.files['app.js'])
    expect(read(name, 'app.js.map')).toBe('{}\n')
    expect(read(name, 'app.stage1.js')).toBe('run()\n')
    // The session's events are app data: not written without it.
    expect(fs.existsSync(path.join(folderOf(name), 'events.jsonl'))).toBe(false)
    expect(lines).toEqual([`recording Pixel Watch 3 to ${RECORDINGS_DIR}/${name}`])
    recordings.close()
    expect(lines[1]).toBe(
      `recording ${RECORDINGS_DIR}/${name} ended (the dev server stopped): 2 entries`,
    )
    expect(recordings.active().size).toBe(0)
  })

  it('writes the events and the hello of the script with app data', () => {
    const recordings = make({ appData: true })
    recordings.record(session, header())
    const hello = {
      type: 'hello',
      at: 2,
      platform: 'wearos',
      protocolVersion: 1,
      schemaVersion: 4,
      bundleId: form.contentId,
      capabilities: { health: false },
    }
    recordings.event(session, hello)
    recordings.event(session, { type: 'state', at: 3, scope: 'app', state: { n: 1 } })
    const name = '2026-12-04-0905-pixel-watch-3'
    expect(read(name, 'events.jsonl')).toBe(
      `${JSON.stringify(hello)}\n{"type":"state","at":3,"scope":"app","state":{"n":1}}\n`,
    )
    expect(JSON.parse(read(name, 'header.json'))).toMatchObject({
      versions: { protocol: 1, schema: 4 },
      capabilities: { health: false },
      appData: true,
    })
  })

  // Windows has no owner, group and other bits to check.
  it.skipIf(process.platform === 'win32')(
    'writes the folders and the files for their owner only, also into a folder made before',
    () => {
      // A recordings folder that an earlier run made with a wider mode.
      fs.mkdirSync(path.join(dir, RECORDINGS_DIR), { recursive: true })
      fs.chmodSync(path.join(dir, RECORDINGS_DIR), 0o755)
      const recordings = make({ appData: true })
      recordings.record(session, header())
      recordings.record(session, entry(0))
      recordings.event(session, { type: 'log', at: 3, level: 'info', message: 'hi' })
      const name = '2026-12-04-0905-pixel-watch-3'
      const mode = (file: string): string =>
        (fs.statSync(file).mode & 0o777).toString(8).padStart(3, '0')
      expect(mode(path.join(dir, RECORDINGS_DIR))).toBe('700')
      expect(mode(folderOf(name))).toBe('700')
      const files = fs.readdirSync(folderOf(name)).sort()
      expect(files).toEqual([
        'app.js',
        'app.js.map',
        'app.stage1.js',
        'bootstrap.js',
        'events.jsonl',
        'header.json',
        'records.jsonl',
      ])
      for (const file of files) {
        expect(`${file} ${mode(path.join(folderOf(name), file))}`).toBe(`${file} 600`)
      }
      expect(mode(path.join(dir, RECORDINGS_DIR, '.gitignore'))).toBe('600')
      recordings.close()
    },
  )

  it('joins the parts of a record and marks the records that did not arrive', () => {
    const recordings = make()
    recordings.record(session, header())
    const text = JSON.stringify({ n: 0, clock: [1, 2], random: 0, ops: [['console', 'log', 'ab']] })
    recordings.record(session, {
      type: 'record',
      at: 2,
      seq: 1,
      part: 0,
      of: 3,
      text: text.slice(0, 7),
    })
    recordings.record(session, {
      type: 'record',
      at: 2,
      seq: 1,
      part: 1,
      of: 3,
      text: text.slice(7, 20),
    })
    recordings.record(session, {
      type: 'record',
      at: 2,
      seq: 1,
      part: 2,
      of: 3,
      text: text.slice(20),
    })
    // Entry 1 loses its second part; entries 2 and 3 never arrive.
    recordings.record(session, { ...entry(1), part: 0, of: 2, text: '{"n":' })
    recordings.record(session, entry(4))
    // A record posted again is written once.
    recordings.record(session, entry(4))
    recordings.end('s1', 'the session ended')
    const name = '2026-12-04-0905-pixel-watch-3'
    expect(read(name, 'records.jsonl')).toBe(`${text}\n{"gap":[1,3]}\n${entry(4).text}\n`)
    expect(lines[1]).toBe(
      `recording ${RECORDINGS_DIR}/${name} ended (the session ended): 2 entries, 1 gap`,
    )
  })

  it('ends a recording when the script starts again, in a folder of its own', () => {
    const recordings = make()
    recordings.record(session, header())
    recordings.record(session, entry(0))
    recordings.record(session, header())
    recordings.record(session, entry(0))
    expect(lines).toEqual([
      `recording Pixel Watch 3 to ${RECORDINGS_DIR}/2026-12-04-0905-pixel-watch-3`,
      `recording ${RECORDINGS_DIR}/2026-12-04-0905-pixel-watch-3 ended (the script started again): 1 entry`,
      `recording Pixel Watch 3 to ${RECORDINGS_DIR}/2026-12-04-0905-pixel-watch-3-2`,
    ])
    expect(read('2026-12-04-0905-pixel-watch-3-2', 'records.jsonl')).toBe(`${entry(0).text}\n`)
  })

  it('writes nothing for a script this server did not build, or for malformed records', () => {
    const recordings = make()
    recordings.record(session, header('ffffffffffffffff'))
    recordings.record(session, entry(0))
    recordings.record(session, { type: 'record', at: 1, seq: -1, text: '{}' })
    recordings.record(session, { type: 'log', at: 1 })
    expect(fs.existsSync(path.join(dir, RECORDINGS_DIR))).toBe(false)
    expect(lines).toEqual([
      'Pixel Watch 3 runs a recorded script that this server did not build; it is not written',
    ])
    expect(recordings.active().size).toBe(0)
  })

  it('ends a recording at its size limit and writes nothing more of that script', () => {
    const recordings = make({ maxBytes: 100 })
    recordings.record(session, header())
    recordings.record(session, entry(0))
    recordings.record(session, entry(1))
    recordings.record(session, entry(2))
    recordings.record(session, entry(3))
    const name = '2026-12-04-0905-pixel-watch-3'
    const written = read(name, 'records.jsonl').split('\n').filter(Boolean)
    expect(written.length).toBeLessThan(4)
    expect(lines[1]).toMatch(/ended \(it reached /)
    expect(recordings.active().size).toBe(0)
  })

  it('names the folder after the platform when the session has no name', () => {
    const recordings = make()
    recordings.record({ ...session, name: undefined }, header())
    expect(fs.existsSync(folderOf('2026-12-04-0905-wearos'))).toBe(true)
  })

  it('ends a recording when the session says hello for another script, and tells the page', () => {
    const recordings = make()
    let changes = 0
    const stop = recordings.onChange(() => changes++)
    recordings.record(session, header())
    recordings.record(session, entry(0))
    expect(changes).toBe(1)
    // The hello of the recorded script keeps it open.
    recordings.event(session, { type: 'hello', at: 2, bundleId: form.contentId })
    expect(recordings.active().size).toBe(1)
    // A reload to a script without the recorder replaces it.
    recordings.event(session, { type: 'hello', at: 3, bundleId: 'ffffffffffffffff' })
    expect(recordings.active().size).toBe(0)
    expect(changes).toBe(2)
    expect(lines[1]).toBe(
      `recording ${RECORDINGS_DIR}/2026-12-04-0905-pixel-watch-3 ended (the script was replaced): 1 entry`,
    )
    stop()
    recordings.record(session, header())
    expect(changes).toBe(2)
  })
})

describe('the names of --redact', () => {
  it('are plugins and hosts, without Ui, each once', () => {
    expect(parseRedactNames(['Health', 'api.example.com', 'Health'])).toEqual([
      'Health',
      'api.example.com',
    ])
    expect(parseRedactNames([])).toEqual([])
    expect(() => parseRedactNames(['Ui'])).toThrow(
      '--redact cannot withhold Ui: its answers and events carry the screens and the actions the replay needs.',
    )
    for (const bad of ['', 'two words', 'a"b', '../x', '-flag']) {
      expect(() => parseRedactNames([bad])).toThrow(
        `--redact takes the name of a plugin or a host, not "${bad}".`,
      )
    }
  })

  it('go between trace.js and recorder.js, and change nothing without names', () => {
    const plain = recorderScript()
    expect(recorderScript([])).toBe(plain)
    const named = recorderScript(['Health', 'api.example.com'])
    const [before, after] = named.split(
      'globalThis.__wearRecordRedact = ["Health","api.example.com"]\n',
    )
    expect(before + after).toBe(plain)
    expect(before).toContain('__wearTrace')
    expect(before).not.toContain('__wearRecorder =')
    expect(after).toContain('__wearRecorder')
  })

  it('give the recording form an id of its own and keep its positions', () => {
    const dir = makeProject()
    try {
      const build = buildDeviceBundleDetailed(dir, { dev: true })
      const plain = recordingForm(build, dir)
      const named = recordingForm(build, dir, { redact: ['Health'] })
      expect(recordingForm(build, dir, { redact: [] }).contentId).toBe(plain.contentId)
      expect(named.contentId).not.toBe(plain.contentId)
      expect(named.leadingLines).toBe(plain.leadingLines + 1)
      expect(named.files['app.js'].split('\n')).toHaveLength(named.code.split('\n').length)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('the events of a recording with --redact', () => {
  const session: RecordedSession = {
    id: 's1',
    platform: 'watchos',
    name: 'Watch',
    protocolVersion: 1,
    connectedAt: 1,
    lastSeenAt: 1,
    status: 'connected',
  }

  it('leave out the arguments and the data of the bridge events of a named plugin, and say so', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-recordings-redact-'))
    try {
      const form: RecordingForm = {
        code: '',
        contentId: '00112233aabbccdd',
        leadingLines: 3,
        files: { 'app.js': 'run()\n', 'app.js.map': '{}\n', 'app.stage1.js': 'run()\n' },
      }
      const recordings = createRecordings({
        projectDir: dir,
        appData: true,
        redact: ['Vault'],
        cliVersion: '0.0.0',
        out: () => {},
        now: () => new Date(2026, 11, 4, 9, 5),
      })
      recordings.keep(form)
      recordings.record(session, {
        type: 'record',
        at: 1,
        seq: 0,
        text: JSON.stringify({ format: 1, platform: 'watchos', bundleId: form.contentId }),
      })
      const bridge = (phase: string, extra: Record<string, unknown>) => ({
        type: 'bridge',
        at: 2,
        phase,
        callbackId: 'Vault.read.1',
        ...extra,
      })
      recordings.event(
        session,
        bridge('request', { plugin: 'Vault', method: 'read', args: { key: 'canary-k' } }),
      )
      recordings.event(
        session,
        bridge('response', { plugin: 'Vault', method: 'read', data: { token: 'canary-t' } }),
      )
      recordings.event(session, {
        type: 'bridge',
        at: 3,
        phase: 'event',
        plugin: 'Vault',
        event: 'changed',
        data: 'canary-e',
      })
      recordings.event(session, {
        type: 'bridge',
        at: 4,
        phase: 'request',
        plugin: 'Clock',
        method: 'now',
        callbackId: 'Clock.now.2',
        args: { shown: true },
      })
      const folder = path.join(dir, RECORDINGS_DIR, '2026-12-04-0905-watch')
      const text = fs.readFileSync(path.join(folder, 'events.jsonl'), 'utf8')
      expect(text).not.toContain('canary')
      const events = text
        .split('\n')
        .filter(Boolean)
        .map(line => JSON.parse(line) as Record<string, unknown>)
      expect(events[0]).toMatchObject({ plugin: 'Vault', args: '[redacted]', redacted: true })
      expect(events[1]).toMatchObject({ data: '[redacted]', redacted: true, method: 'read' })
      expect(events[2]).toMatchObject({ event: 'changed', data: '[redacted]', redacted: true })
      expect(events[3]).toMatchObject({ plugin: 'Clock', args: { shown: true } })
      expect(events[3]).not.toHaveProperty('redacted')
      expect(JSON.parse(fs.readFileSync(path.join(folder, 'header.json'), 'utf8'))).toMatchObject({
        redact: ['Vault'],
      })
      recordings.close()
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
