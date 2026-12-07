import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import * as vm from 'vm'
import { buildDeviceBundleDetailed } from '../commands/sync'
import { devTransportScript } from '../platforms/dev-transport-script'
import { makeBootstrapJs } from '../platforms/shell-bootstrap'
import { stagePackage } from '../../conformance/inputs'

/**
 * The recorder (testing/recorder.js) in a Node `vm` context that plays the
 * shell: the bootstrap, the transport script, trace.js and the recorder,
 * then a development bundle of a small app. Each call into the script is
 * one evaluation, after which the promise jobs run, as a shell drains them.
 */

const TESTING = path.resolve(__dirname, '..', '..', 'testing')
const readTesting = (name: string): string => fs.readFileSync(path.join(TESTING, name), 'utf8')
const TRACE = readTesting('trace.js')
const RECORDER = readTesting('recorder.js')

type Op = unknown[]

interface Record_ {
  n: number
  enter?: string[]
  clock: number[]
  random: number
  ops: unknown[][]
  flags?: string[]
}

interface Shell {
  context: vm.Context
  ops: Op[]
  /** Every developer-tools event the script posted, in order. */
  events: Record<string, unknown>[]
  /** The batches the script posted, as text. */
  posts: string[]
  evaluate(code: string): unknown
  call(name: string, ...args: unknown[]): unknown
}

function shell(
  options: {
    transport?: boolean
    platform?: 'watchos' | 'wearos'
    restore?: string
    /** The names of `--redact`, which the dev server puts in front of the recorder. */
    redact?: string[]
    /** The form of the script: the recorder of the stage 1 form says so before it. */
    form?: 'stage1'
  } = {},
): Shell {
  const ops: Op[] = []
  const events: Record<string, unknown>[] = []
  const posts: string[] = []
  const host = (op: string, ...args: unknown[]): void => {
    ops.push([op, ...args])
    if (op === 'devchannel.post') {
      posts.push(String(args[0]))
      events.push(...(JSON.parse(String(args[0])) as Record<string, unknown>[]))
    }
  }
  const context = vm.createContext({ __wearHost: host }, { microtaskMode: 'afterEvaluate' })
  const evaluate = (code: string): unknown => vm.runInContext(code, context)
  evaluate(makeBootstrapJs(options.platform ?? 'watchos'))
  if (options.transport !== false) evaluate(devTransportScript)
  if (options.restore !== undefined) {
    context.__snapshot = options.restore
    evaluate('__wearRestore(__snapshot)')
  }
  evaluate(TRACE)
  if (options.redact !== undefined) {
    evaluate(`globalThis.__wearRecordRedact = ${JSON.stringify(options.redact)}`)
  }
  if (options.form !== undefined)
    evaluate(`globalThis.__wearRecordForm = ${JSON.stringify(options.form)}`)
  evaluate(RECORDER)
  return {
    context,
    ops,
    events,
    posts,
    evaluate,
    call(name, ...args) {
      context.__call = { name, args }
      return evaluate(
        '(function () { var c = __call; delete globalThis.__call;' +
          ' return globalThis[c.name].apply(globalThis, c.args) })()',
      )
    },
  }
}

/** The records the script posted, joined from their parts, in order. */
function records(events: Record<string, unknown>[]): unknown[] {
  const parts = new Map<number, string[]>()
  const out: unknown[] = []
  for (const event of events) {
    if (event.type !== 'record') continue
    const seq = event.seq as number
    if (event.of === undefined) {
      out[seq] = JSON.parse(event.text as string)
      continue
    }
    const list = parts.get(seq) ?? []
    list[event.part as number] = event.text as string
    parts.set(seq, list)
    if (list.filter(item => item !== undefined).length === event.of) {
      out[seq] = JSON.parse(list.join(''))
    }
  }
  return out
}

const entries = (events: Record<string, unknown>[]): Record_[] =>
  records(events).slice(1) as Record_[]

describe('the Date a recording installs', () => {
  // The engine's Date of a fresh context, and the replacement over it.
  const pair = (): { context: vm.Context; check: (code: string) => unknown } => {
    const context = vm.createContext({})
    vm.runInContext(TRACE, context)
    vm.runInContext(
      'var EngineDate = Date; var Virtual = __wearTrace.virtualDate(Date, function () { return 1733303100000 }); Date = Virtual',
      context,
    )
    return { context, check: code => vm.runInContext(code, context) }
  }

  it('gives the current time from its function, and every other form from the engine', () => {
    const { check } = pair()
    expect(check('Date.now()')).toBe(1733303100000)
    expect(check('new Date().getTime()')).toBe(1733303100000)
    expect(check('Date()')).toBe(check('new EngineDate(1733303100000).toString()'))
    expect(check('typeof Date()')).toBe('string')
    expect(check('new Date(5).getTime()')).toBe(5)
    expect(check('new Date("2026-12-04T09:05:00Z").getTime()')).toBe(
      check('new EngineDate("2026-12-04T09:05:00Z").getTime()'),
    )
    expect(check('new Date(2026, 11, 4, 9, 5, 7, 11).getTime()')).toBe(
      check('new EngineDate(2026, 11, 4, 9, 5, 7, 11).getTime()'),
    )
    expect(check('new Date(2026, 11).getTime()')).toBe(check('new EngineDate(2026, 11).getTime()'))
    expect(check('new Date(new Date(42)).getTime()')).toBe(42)
    expect(check('Date.parse("Wed, 04 Dec 2024 09:05:00 GMT")')).toBe(
      check('EngineDate.parse("Wed, 04 Dec 2024 09:05:00 GMT")'),
    )
    expect(check('Date.parse("not a date")')).toBeNaN()
    expect(check('Date.UTC(2026, 11, 4, 9, 5)')).toBe(check('EngineDate.UTC(2026, 11, 4, 9, 5)'))
    expect(check('isNaN(new Date("not a date").getTime())')).toBe(true)
  })

  it('shares the engine prototype, so every date is an instance of each', () => {
    const { check } = pair()
    expect(check('Date.prototype === EngineDate.prototype')).toBe(true)
    expect(check('new Date() instanceof Date')).toBe(true)
    expect(check('new Date() instanceof EngineDate')).toBe(true)
    expect(check('new EngineDate(1) instanceof Date')).toBe(true)
    expect(check('new Date().constructor === Date')).toBe(true)
    expect(check('Object.getPrototypeOf(new Date()) === Date.prototype')).toBe(true)
    expect(check('Object.prototype.toString.call(new Date())')).toBe('[object Date]')
    expect(check('new Date(0).toISOString()')).toBe('1970-01-01T00:00:00.000Z')
    expect(check('JSON.stringify({ at: new Date(0) })')).toBe('{"at":"1970-01-01T00:00:00.000Z"}')
    expect(check('new Date(0).getTimezoneOffset()')).toBe(
      check('new EngineDate(0).getTimezoneOffset()'),
    )
    expect(check('Date.name')).toBe('Date')
    expect(check('Date.length')).toBe(7)
    expect(check('Object.keys(Date.prototype).length')).toBe(0)
  })

  it('is the Date of a recorded script, with the same answers', () => {
    const recorded = shell()
    const check = (code: string): unknown => recorded.evaluate(code)
    expect(check('typeof __wearRecorder')).toBe('object')
    expect(check('new Date() instanceof Date')).toBe(true)
    expect(check('Object.prototype.toString.call(new Date())')).toBe('[object Date]')
    expect(check('new Date().constructor === Date')).toBe(true)
    expect(check('Date.parse("2026-12-04T09:05:00Z")')).toBe(Date.parse('2026-12-04T09:05:00Z'))
    expect(check('Date.UTC(2026, 11, 4)')).toBe(Date.UTC(2026, 11, 4))
    expect(check('new Date(2026, 11, 4, 9, 5).getTime()')).toBe(
      new Date(2026, 11, 4, 9, 5).getTime(),
    )
    const before = Date.now()
    const now = check('Date.now()') as number
    expect(now).toBeGreaterThanOrEqual(before)
    expect(now).toBeLessThanOrEqual(Date.now())
  })
})

describe('the recorder', () => {
  let work: string
  let bundle: string

  // A development bundle of an app that uses the bridge, the clock, the
  // generator, a timer, the console and a call whose answer is withheld.
  beforeAll(() => {
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-recorder-'))
    fs.mkdirSync(path.join(work, 'app'))
    fs.writeFileSync(
      path.join(work, 'wear.config.json'),
      JSON.stringify({ appId: 'com.example.recorded', appName: 'Recorded', appDir: 'app' }),
    )
    fs.writeFileSync(
      path.join(work, 'app', 'app.js'),
      [
        "import { getBridge } from '@wearjs/core'",
        'const bridge = getBridge()',
        'globalThis.received = []',
        'globalThis.drawn = Math.random()',
        "setTimeout(() => { Date.now(); new Date(); console.log('tick', Math.random()) }, 5)",
        "setTimeout(() => { throw new Error('in a timer') }, 9)",
        "bridge.call('Vault', 'read', { key: 'k' }, { redact: true }).then(data => { received.push(data); console.log('read ' + data.token) }, error => { received.push(error.code) })",
        "bridge.call('Clock', 'now', {}).then(data => { received.push(data) })",
        "bridge.addListener('Clock', 'tick', data => { received.push(data) })",
      ].join('\n'),
    )
    stagePackage(work, '@wearjs/core')
    bundle = buildDeviceBundleDetailed(work, {
      dev: true,
      entry: path.join(work, 'app', 'app.js'),
    }).code
  })

  afterAll(() => {
    fs.rmSync(work, { recursive: true, force: true })
  })

  const callbackOf = (run: Shell, method: string): string => {
    const op = run.ops.find(item => item[0] === 'bridge' && item[3] === method)
    if (!op) throw new Error(`no ${method} call`)
    return op[1] as string
  }

  const timerOf = (run: Shell, ms: number): number => {
    const op = run.ops.find(
      item =>
        item[0] === 'timer.set' && (JSON.parse(item[1] as string) as { ms: number }).ms === ms,
    )
    if (!op) throw new Error(`no ${ms} ms timer`)
    return (JSON.parse(op[1] as string) as { id: number }).id
  }

  it('does nothing without the developer-tools transport', () => {
    const run = shell({ transport: false })
    expect(run.evaluate('typeof __wearRecorder')).toBe('undefined')
    expect(run.evaluate('Object.getOwnPropertyDescriptor(globalThis, "__wearTimerFire").get')).toBe(
      undefined,
    )
    expect(run.evaluate('Date.now === Date.prototype.constructor.now')).toBe(true)
    expect(run.events).toEqual([])
  })

  it('posts a header first, then a record per entry with its call, clock, draws and operations', () => {
    const run = shell()
    run.evaluate(bundle)
    const read = callbackOf(run, 'read')
    const now = callbackOf(run, 'now')
    run.call('__wearTimerFire', timerOf(run, 5))
    run.call('__wearNativeResponse', now, '{"at":1}')
    run.call('__wearNativeEvent', 'Clock', 'tick', '{"n":2}')
    run.call('__wearNativeResponse', read, '{"token":"canary-7f3a","size":3,"ok":true}')
    run.evaluate('__wearRecorder.flush()')

    const [header] = records(run.events) as Record<string, unknown>[]
    expect(header).toEqual({
      format: 1,
      platform: 'watchos',
      engine: 'quickjs',
      bundleId: null,
      startedAt: expect.any(Number),
      zone: new Date().getTimezoneOffset(),
      seed: expect.any(Number),
      restore: null,
    })
    expect(Number.isInteger(header.seed)).toBe(true)
    const list = entries(run.events)
    expect(list.map(entry => entry.n)).toEqual([0, 1, 2, 3, 4])
    expect(list.map(entry => entry.enter)).toEqual([
      undefined,
      ['__wearTimerFire', `n:${timerOf(run, 5)}`],
      ['__wearNativeResponse', `s:${now}`, 's:{"at":1}'],
      ['__wearNativeEvent', 's:Clock', 's:tick', 's:{"n":2}'],
      ['__wearNativeResponse', `s:${read}`, 's:{"token":"[redacted]","size":0,"ok":true}'],
    ])
    // Entry 0: the app's evaluation. One draw, its timers, its calls.
    const first = list[0]
    expect(first.random).toBe(1)
    expect(first.ops).toEqual(
      expect.arrayContaining([
        ['timer.set', timerOf(run, 5), 5, false],
        ['timer.set', timerOf(run, 9), 9, false],
        ['bridge', 'Vault', 'read', read, expect.stringMatching(/^[0-9a-f]{8}$/)],
        ['bridge', 'Clock', 'now', now, expect.stringMatching(/^[0-9a-f]{8}$/)],
      ]),
    )
    // The timer: the app's two reads of the clock and the hook's, for the
    // time of the log event, the first whole and the others as differences;
    // a draw; and a console line as its level and a digest.
    const timer = list[1]
    expect(timer.clock).toHaveLength(3)
    expect(timer.clock[0]).toBeGreaterThan(1e12)
    for (const step of timer.clock.slice(1)) {
      expect(step).toBeGreaterThanOrEqual(0)
      expect(step).toBeLessThan(1000)
    }
    expect(timer.random).toBe(1)
    expect(timer.ops).toEqual([['console', 'log', expect.stringMatching(/^[0-9a-f]{8}$/)]])
    // The posts of the developer tools are not operations of an entry.
    for (const entry of list) {
      expect(entry.ops.some(op => op[0] === 'devchannel.post')).toBe(false)
    }
    // The records count on from the header.
    const seqs = run.events.filter(event => event.type === 'record').map(event => event.seq)
    expect(seqs).toEqual([0, 1, 2, 3, 4, 5])
    // The app received the answers as the shell gave them.
    expect(run.evaluate('JSON.stringify(received)')).toBe(
      '[{"at":1},{"n":2},{"token":"canary-7f3a","size":3,"ok":true}]',
    )
  })

  it('withholds the answer of a redacted call, and flags its entry', () => {
    const run = shell()
    run.evaluate(bundle)
    const read = callbackOf(run, 'read')
    run.call(
      '__wearNativeResponse',
      read,
      '{"token":"canary-7f3a","nested":{"list":["canary-2",4],"none":null},"ok":false}',
    )
    run.evaluate('__wearRecorder.flush()')
    const entry = entries(run.events)[1]
    expect(entry.enter).toEqual([
      '__wearNativeResponse',
      `s:${read}`,
      's:{"token":"[redacted]","nested":{"list":["[redacted]",0],"none":null},"ok":false}',
    ])
    expect(entry.flags).toEqual(['redacted'])
    const recordText = run.events
      .filter(event => event.type === 'record')
      .map(event => event.text)
      .join('\n')
    expect(recordText).not.toContain('canary')
    // A second answer for the id is no longer withheld: an id answers once.
    run.call('__wearNativeResponse', read, '"late"')
    run.evaluate('__wearRecorder.flush()')
    expect(entries(run.events)[2].enter).toEqual(['__wearNativeResponse', `s:${read}`, 's:"late"'])
  })

  it('withholds a failure answer of a redacted call as a text', () => {
    const run = shell()
    run.evaluate(bundle)
    const read = callbackOf(run, 'read')
    run.call('__wearNativeResponse', read, 'not json', undefined, undefined)
    run.evaluate('__wearRecorder.flush()')
    expect(entries(run.events)[1].enter).toEqual([
      '__wearNativeResponse',
      `s:${read}`,
      's:"[redacted]"',
      'u:',
      'u:',
    ])
  })

  describe('with the names of --redact', () => {
    it('withholds the answers and the events of a plugin it names, and no other', () => {
      const run = shell({ redact: ['Clock'] })
      run.evaluate(bundle)
      const now = callbackOf(run, 'now')
      run.call('__wearNativeResponse', now, '{"time":7,"who":"canary-91","list":["canary-92"]}')
      run.call('__wearNativeEvent', 'Clock', 'tick', '{"who":"canary-93","n":5}')
      run.call('__wearNativeEvent', 'Other', 'tick', '{"who":"visible"}')
      run.evaluate('__wearRecorder.flush()')
      const [, answer, event, other] = entries(run.events)
      expect(answer.enter).toEqual([
        '__wearNativeResponse',
        `s:${now}`,
        's:{"time":0,"who":"[redacted]","list":["[redacted]"]}',
      ])
      expect(answer.flags).toEqual(['redacted'])
      expect(event.enter).toEqual([
        '__wearNativeEvent',
        's:Clock',
        's:tick',
        's:{"who":"[redacted]","n":0}',
      ])
      expect(event.flags).toEqual(['redacted'])
      expect(other.enter).toEqual(['__wearNativeEvent', 's:Other', 's:tick', 's:{"who":"visible"}'])
      const text = run.events
        .filter(item => item.type === 'record')
        .map(item => item.text)
        .join('\n')
      expect(text).not.toContain('canary')
    })

    it('withholds the body of a response from a host it names, whatever its case, port and path', () => {
      const run = shell({ redact: ['api.example.test'] })
      run.evaluate(bundle)
      run.evaluate("fetch('https://API.Example.test:8443/v1/token?x=1')")
      run.evaluate("fetch('https://other.test/v1')")
      const ids = run.ops
        .filter(op => op[0] === 'fetch')
        .map(op => (JSON.parse(op[1] as string) as { id: number }).id)
      expect(ids).toHaveLength(2)
      run.call('__wearFetchDone', ids[0], 200, '{"token":"canary-77","n":3}', '')
      run.call('__wearFetchDone', ids[1], 200, '{"token":"visible"}', '')
      run.evaluate('__wearRecorder.flush()')
      const [, first, second] = entries(run.events)
      expect(first.enter).toEqual([
        '__wearFetchDone',
        `n:${ids[0]}`,
        'n:200',
        's:{"token":"[redacted]","n":0}',
        's:',
      ])
      expect(first.flags).toEqual(['redacted'])
      expect(second.enter).toEqual([
        '__wearFetchDone',
        `n:${ids[1]}`,
        'n:200',
        's:{"token":"visible"}',
        's:',
      ])
      expect(
        run.events
          .filter(item => item.type === 'record')
          .map(item => item.text)
          .join('\n'),
      ).not.toContain('canary')
    })

    it('leaves the recording as it was without names', () => {
      const plain = shell()
      const empty = shell({ redact: [] })
      for (const run of [plain, empty]) {
        run.evaluate(bundle)
        run.call('__wearNativeEvent', 'Clock', 'tick', '{"who":"shown"}')
        run.evaluate('__wearRecorder.flush()')
      }
      expect(entries(empty.events)[1].enter).toEqual(entries(plain.events)[1].enter)
      expect(entries(plain.events)[1].enter?.[3]).toBe('s:{"who":"shown"}')
    })

    it('takes no name of the app for a setting: the list is gone from the script after the start', () => {
      const run = shell({ redact: ['Clock'] })
      expect(run.evaluate('typeof __wearRecordRedact')).toBe('undefined')
    })
  })

  it('flags the entry in which the hook published an error', () => {
    const run = shell()
    run.evaluate(bundle)
    run.call('__wearTimerFire', timerOf(run, 9))
    run.call('__wearTimerFire', timerOf(run, 5))
    run.evaluate('__wearRecorder.flush()')
    const list = entries(run.events)
    expect(list[1].flags).toEqual(['error'])
    expect(list[2].flags).toBeUndefined()
  })

  it('flags the entry whose call threw, and lets the error through to the shell', () => {
    const run = shell()
    run.evaluate(bundle)
    run.evaluate("__wearFetchDone = function () { throw new Error('in a call') }")
    expect(() => run.call('__wearFetchDone', 1, 200, '', undefined)).toThrow('in a call')
    run.evaluate('__wearRecorder.flush()')
    expect(entries(run.events)[1]).toMatchObject({
      enter: ['__wearFetchDone', 'n:1', 'n:200', 's:', 'u:'],
      flags: ['thrown'],
    })
  })

  it('splits a long record into parts of ASCII text that join to it', () => {
    const run = shell()
    run.evaluate(bundle)
    const long = JSON.stringify({ text: 'é"\\'.repeat(30000) })
    run.call('__wearNativeEvent', 'Clock', 'tick', long)
    run.evaluate('__wearRecorder.flush()')
    const parts = run.events.filter(event => event.type === 'record' && event.of !== undefined)
    expect(parts.length).toBeGreaterThan(1)
    for (const part of parts) {
      expect(part.text).toMatch(/^[\x20-\x7e]*$/)
    }
    for (const post of run.posts) {
      expect(Buffer.byteLength(post)).toBeLessThan(48 * 1024)
    }
    expect(entries(run.events)[1].enter).toEqual([
      '__wearNativeEvent',
      's:Clock',
      's:tick',
      `s:${long}`,
    ])
  })

  it('posts at the start of an entry once enough waits, and on the way to the background', () => {
    const run = shell()
    run.evaluate(bundle)
    const posted = (): number => run.events.filter(event => event.type === 'record').length
    // The header is posted at once.
    expect(posted()).toBe(1)
    run.call('__wearNativeEvent', 'Clock', 'tick', '{}')
    // Entry 0 waits: neither 16 KB nor 250 ms have gathered.
    expect(posted()).toBe(1)
    run.call('__wearNativeEvent', 'Ui', 'lifecycle', '{"phase":"background"}')
    expect(posted()).toBe(3)
  })

  it('posts what waits when the app is told it is inactive, as a development reload tells the script it replaces', () => {
    const run = shell()
    run.evaluate(bundle)
    const posted = (): number => run.events.filter(event => event.type === 'record').length
    run.call('__wearNativeEvent', 'Clock', 'tick', '{}')
    run.call('__wearNativeEvent', 'Clock', 'tick', '{}')
    expect(posted()).toBe(1)
    run.call('__wearNativeEvent', 'Ui', 'lifecycle', '{"phase":"inactive"}')
    // The header and the three entries before the one that carries the phase;
    // that entry itself is posted with the next one.
    expect(posted()).toBe(4)
    expect(entries(run.events).map(record => record.n)).toEqual([0, 1, 2])
  })

  it('notes nothing of a harness turn after pause, until the next entry', () => {
    const shape = (harness: boolean): unknown[] => {
      const run = shell()
      run.evaluate(bundle)
      if (harness) {
        run.evaluate('__wearRecorder.pause()')
        run.evaluate("Date.now(); new Date(); Math.random(); console.log('harness')")
      }
      run.call('__wearNativeEvent', 'Clock', 'tick', '{}')
      run.evaluate('Date.now(); Math.random()')
      run.evaluate('__wearRecorder.flush()')
      return entries(run.events).map(entry => [
        entry.enter,
        entry.clock.length,
        entry.random,
        entry.ops.map(op => op.slice(0, 2)),
      ])
    }
    const plain = shape(false)
    expect(shape(true)).toEqual(plain)
    // After the entry began, the recorder notes again.
    expect((plain[1] as unknown[])[2]).toBe(1)
  })

  it('draws from the generator the header names', () => {
    const run = shell()
    run.evaluate(bundle)
    run.evaluate('__wearRecorder.flush()')
    const [header] = records(run.events) as { seed: number }[]
    const check = vm.createContext({})
    vm.runInContext(TRACE, check)
    check.seed = header.seed
    expect(run.evaluate('drawn')).toBe(
      vm.runInContext('__wearTrace.seededRandom(seed).next()', check),
    )
  })

  it('names the engine of the platform and keeps the offered snapshot', () => {
    const run = shell({ platform: 'wearos' })
    run.evaluate('__wearRecorder.flush()')
    expect((records(run.events)[0] as Record<string, unknown>).engine).toBe('rhino')
    // A snapshot offered before the script: the shell calls __wearRestore
    // after the bootstrap and before the app script, whose first text the
    // recorder is.
    const lowered = shell({ platform: 'watchos' })
    lowered.evaluate('__wearRecorder.flush()')
    expect(records(lowered.events)[0]).toMatchObject({ platform: 'watchos', engine: 'quickjs' })
    expect(records(lowered.events)[0]).not.toHaveProperty('form')
    // The script that is not lowered runs in QuickJS on watchOS and on Wear OS, and says so.
    const unlowered = shell({ platform: 'wearos', form: 'stage1' })
    const onWatch = shell({ platform: 'watchos', form: 'stage1' })
    onWatch.evaluate('__wearRecorder.flush()')
    expect(records(onWatch.events)[0]).toMatchObject({
      platform: 'watchos',
      engine: 'quickjs',
      form: 'stage1',
    })
    unlowered.evaluate('__wearRecorder.flush()')
    expect(records(unlowered.events)[0]).toMatchObject({
      platform: 'wearos',
      engine: 'quickjs',
      form: 'stage1',
    })
    const restored = shell({ restore: '{"screen":"detail"}' })
    expect((records(restored.events)[0] as Record<string, unknown>).restore).toEqual({
      screen: 'detail',
    })
  })
})
