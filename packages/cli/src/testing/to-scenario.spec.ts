import { transformSync } from 'esbuild'
import type { TestPlugin } from './config'
import type { Recording, RecordingHeader, RecordLine, ReplayResult } from './replay'
import {
  literal,
  matchFailure,
  quote,
  recordingToScenario,
  type LoadedTable,
  type ScenarioOptions,
} from './to-scenario'

/**
 * `recordingToScenario` on recordings made by hand: each entry is written as
 * the recorder writes it, so each rule of the translation is one small case.
 */

const encode = (value: unknown): string =>
  value === undefined
    ? 'u:'
    : typeof value === 'number'
      ? `n:${value}`
      : typeof value === 'boolean'
        ? value
          ? 'b:1'
          : 'b:0'
        : `s:${String(value)}`

type Entry = Exclude<RecordLine, { gap: [number, number] }>

const entry = (
  n: number,
  call: string | undefined,
  args: unknown[] = [],
  extra: Partial<Entry> = {},
): Entry => ({
  n,
  ...(call === undefined ? {} : { enter: [call, ...args.map(encode)] }),
  clock: [],
  random: 0,
  ops: [],
  ...extra,
})

const HEADER: RecordingHeader = {
  format: 1,
  platform: 'watchos',
  engine: 'quickjs',
  bundleId: null,
  startedAt: 1000,
  zone: 0,
  seed: 1,
  restore: null,
}

const recording = (
  records: RecordLine[],
  header: Partial<RecordingHeader> = {},
  events?: Record<string, unknown>[],
): Recording => ({
  name: '2026-12-04-0905-series-10',
  dir: '',
  header: { ...HEADER, ...header },
  records,
  bootstrap: '',
  app: '',
  ...(events === undefined ? {} : { events }),
})

type Node = Record<string, unknown>

const payload = (renderId: number, title: string, body: Node[]): Record<string, unknown> => ({
  version: 1,
  screen: { type: 'screen', title, body },
  depth: 0,
  canGoBack: false,
  renderId,
})

/** The op of a render and the replay's copy of its payload. */
const drawn = (
  renderId: number,
  title: string,
  body: Node[],
  entryNumber = 0,
): { op: unknown[]; render: { entry: number; id: string; data: string } } => ({
  op: ['bridge', 'Ui', 'render', `Ui.render.${renderId}`, '00000000'],
  render: {
    entry: entryNumber,
    id: `Ui.render.${renderId}`,
    data: JSON.stringify(payload(renderId, title, body)),
  },
})

const replayOf = (
  renders: { entry: number; id: string; data: string }[] = [],
  flushes: number[] = [],
  extra: Partial<ReplayResult> = {},
): ReplayResult => ({
  entries: 0,
  stopped: null,
  until: null,
  differences: [],
  collected: { renders, flushes },
  ...extra,
})

const NO_PLUGINS: TestPlugin[] = []

const write = (
  source: Recording,
  replay: ReplayResult,
  options: Partial<ScenarioOptions> = {},
): ReturnType<typeof recordingToScenario> =>
  recordingToScenario(source, { projectDir: '', replay, plugins: NO_PLUGINS, ...options })

/** The statements of the step, without the comments. */
const statements = (text: string): string[] =>
  text
    .split('\n')
    .filter(line => /^ {6}\S/.test(line) && !line.trimStart().startsWith('//'))
    .map(line => line.trim())

const comments = (text: string): string[] =>
  text
    .split('\n')
    .filter(line => line.trimStart().startsWith('//'))
    .map(line => line.trim())

/** The file must be a module that the bundler can read. */
const parses = (text: string): void => {
  expect(() => transformSync(text, { loader: 'js', format: 'esm' })).not.toThrow()
}

const button = (label: string, handler: string, extra: Node = {}): Node => ({
  type: 'button',
  label,
  onTap: handler,
  ...extra,
})

describe('the literals of a scenario file', () => {
  it('writes strings in single quotes with the escapes a JavaScript string needs', () => {
    expect(quote("it's")).toBe("'it\\'s'")
    expect(quote('a\\b\n\r\t\u0000 ')).toBe("'a\\\\b\\n\\r\\t\\u0000\\u2028'")
    expect(quote('</script>😀')).toBe("'</script>😀'")
  })

  it('writes data on one line when it fits and over several lines when it does not', () => {
    expect(literal({ a: 1, 'b-c': [true, null, 'x'] })).toBe("{ a: 1, 'b-c': [true, null, 'x'] }")
    const long = { text: 'x'.repeat(60), more: 'y'.repeat(60) }
    expect(literal(long, 4, 4)).toBe(
      `{\n      text: '${'x'.repeat(60)}',\n      more: '${'y'.repeat(60)}',\n    }`,
    )
  })
})

describe('an action, resolved to the node it hit', () => {
  const act = (n: number, handlerId: string, renderId: number, value?: string): Entry =>
    entry(n, '__wearNativeEvent', [
      'Ui',
      'action',
      JSON.stringify({ handlerId, renderId, ...(value === undefined ? {} : { value }) }),
    ])

  const scenarioOf = (body: Node[], actions: Entry[]): ReturnType<typeof write> => {
    const screen = drawn(1, 'Run', body)
    return write(
      recording([entry(0, undefined, [], { ops: [screen.op] as never }), ...actions]),
      replayOf([screen.render]),
    )
  }

  it('writes a tap, a selection and a change on the node, by its label', () => {
    const { text, actions } = scenarioOf(
      [
        button('Start', 'h1'),
        button('Stop', 'h2'),
        { type: 'list', items: [{ id: 'easy', label: 'Easy' }], onSelect: 'h3' },
        { type: 'toggle', label: 'Sound', value: true, onChange: 'h4' },
        { type: 'toggle', label: 'Haptics', value: true, onChange: 'h5' },
      ],
      [act(1, 'h1', 1), act(2, 'h3', 1, 'easy'), act(3, 'h4', 1, 'false')],
    )
    expect(actions).toBe(3)
    expect(statements(text)).toEqual([
      "await t.tap(t.get('button', 'Start'))",
      "await t.select(t.get('list'), 'easy')",
      "await t.change(t.get('toggle', 'Sound'), 'false')",
    ])
    expect(comments(text)).toContain("// Entry 1, on 'Run'")
    parses(text)
  })

  it('takes the key when two nodes share a label, and props when they have no key', () => {
    const keyed = scenarioOf(
      [button('Go', 'h1', { key: 'a' }), button('Go', 'h2', { key: 'b' })],
      [act(1, 'h2', 1)],
    )
    expect(statements(keyed.text)).toEqual(["await t.tap(t.get('button', '#b'))"])
    const props = scenarioOf(
      [button('Go', 'h1'), button('Go', 'h2', { role: 'destructive' })],
      [act(1, 'h2', 1)],
    )
    expect(statements(props.text)).toEqual([
      "await t.tap(t.get('button', { role: 'destructive' }))",
    ])
    // A label that starts with # would read as a key.
    const hash = scenarioOf(
      [button('#1', 'h1', { key: 'one' }), button('#2', 'h2')],
      [act(1, 'h1', 1)],
    )
    expect(statements(hash.text)).toEqual(["await t.tap(t.get('button', '#one'))"])
  })

  it('finds a node inside a card', () => {
    const { text } = scenarioOf(
      [{ type: 'card', title: 'Today', children: [button('Open', 'h1')] }, button('Close', 'h2')],
      [act(1, 'h1', 1)],
    )
    expect(statements(text)).toEqual(["await t.tap(t.get('button', 'Open'))"])
  })

  it('leaves an action that no one node can be told from as a comment, and the file still parses', () => {
    const { text, actions, skipped } = scenarioOf(
      [button('Go', 'h1'), button('Go', 'h2')],
      [act(1, 'h1', 1)],
    )
    expect(actions).toBe(0)
    expect(skipped).toBe(1)
    expect(statements(text)).toEqual([])
    expect(comments(text)).toContain(
      '// Entry 1: an action (handler h1) is left out. The button it hit has no label, key or prop that no other button of the screen shares.',
    )
    parses(text)
  })

  it('says why an action has no node', () => {
    const body = [button('Go', 'h1')]
    const reasons = (actions: Entry[]): string[] =>
      comments(scenarioOf(body, actions).text).filter(line => line.startsWith('// Entry'))
    // A handler that is not on the screen.
    expect(reasons([act(1, 'h9', 1)])).toEqual([
      '// Entry 1: an action (handler h9) is left out. No node of the screen "Run" holds the handler h9, so no t.get can reach it.',
    ])
    // A render that was not the one on top.
    expect(reasons([act(1, 'h1', 7)])).toEqual([
      '// Entry 1: an action (handler h1) is left out. It was sent for render 7, and the screen on top was render 1. t.tap, t.select and t.change act on the screen on top.',
    ])
    // No render id.
    const named = scenarioOf(body, [
      entry(1, '__wearNativeEvent', ['Ui', 'action', JSON.stringify({ handlerId: 'h1' })]),
    ])
    expect(comments(named.text).join('\n')).toContain('It names no render')
    // A value that t cannot send to a button, and a list row that is not text.
    const value = scenarioOf(body, [act(1, 'h1', 1, 'x')])
    expect(comments(value.text).join('\n')).toContain('which t cannot send with the value')
  })

  it('writes the back action and lifecycle phases, and any other event with its data', () => {
    const { text } = scenarioOf(
      [button('Go', 'h1')],
      [
        act(1, '__back', 1),
        entry(2, '__wearNativeEvent', ['Ui', 'lifecycle', '{"phase":"background"}']),
        entry(3, '__wearNativeEvent', [
          'Health',
          'sample',
          '{"metric":"steps","value":1500,"timestamp":1000}',
        ]),
        entry(4, '__wearNativeEvent', ['Ui', 'lifecycle', '{"phase":"sleeping"}']),
        entry(5, '__wearNativeEvent', ['Motion', 'stopped']),
      ],
    )
    expect(statements(text)).toEqual([
      'await t.back()',
      "await t.phase('background')",
      "await t.event('Health', 'sample', { metric: 'steps', value: 1500, timestamp: 1000 })",
      "await t.event('Ui', 'lifecycle', { phase: 'sleeping' })",
      "await t.event('Motion', 'stopped')",
    ])
    parses(text)
  })

  it('writes an open request the shell handed over as t.open, and one it offered as open', () => {
    const request = { v: 1, source: 'notification', route: 'run', params: { id: 'r1' } }
    const screen = drawn(1, 'Run', [button('Go', 'h1')])
    const { text, skipped } = write(
      recording(
        [
          entry(0, undefined, [], { ops: [screen.op] as never }),
          entry(1, '__wearNativeEvent', ['Ui', 'open', '{}'], {
            ops: [['bridge', 'Ui', 'takeOpen', 'Ui.takeOpen.2', '00000000']] as never,
          }),
          entry(2, '__wearNativeResponse', ['Ui.takeOpen.2', JSON.stringify(request)]),
          // An event whose take was answered without a request.
          entry(3, '__wearNativeEvent', ['Ui', 'open', '{}'], {
            ops: [['bridge', 'Ui', 'takeOpen', 'Ui.takeOpen.3', '00000000']] as never,
          }),
          entry(4, '__wearNativeResponse', ['Ui.takeOpen.3']),
        ],
        { open: JSON.stringify({ v: 1, source: 'surface', route: 'summary' }) },
      ),
      replayOf([screen.render]),
    )
    expect(statements(text)).toEqual([
      "await t.open({ v: 1, source: 'notification', route: 'run', params: { id: 'r1' } })",
    ])
    expect(text).toContain("  open: { v: 1, source: 'surface', route: 'summary' },")
    expect(comments(text).join('\n')).toContain(
      'Entry 3: an open request is left out. The recording holds no request the shell handed over.',
    )
    expect(skipped).toBe(1)
    parses(text)
  })

  it('writes a display event and the phase event after it as t.dim or t.wake, and a lone one as t.event', () => {
    const display = (n: number, data: unknown) =>
      entry(n, '__wearNativeEvent', ['Ui', 'display', JSON.stringify(data)])
    const phase = (n: number, name: string) =>
      entry(n, '__wearNativeEvent', ['Ui', 'lifecycle', JSON.stringify({ phase: name })])
    const dimmed = { state: 'dimmed', updates: 'minute', burnIn: false, lowBit: false }
    const { text } = scenarioOf(
      [button('Go', 'h1')],
      [
        display(1, dimmed),
        phase(2, 'inactive'),
        display(3, { state: 'on' }),
        phase(4, 'active'),
        display(5, { ...dimmed, updates: 'second', burnIn: true }),
        phase(6, 'inactive'),
        // Not a pair: the phase does not follow the display state.
        display(7, { state: 'on' }),
        phase(8, 'background'),
        display(9, { state: 'on' }),
      ],
    )
    expect(statements(text)).toEqual([
      'await t.dim()',
      'await t.wake()',
      "await t.dim({ updates: 'second', burnIn: true })",
      "await t.event('Ui', 'display', { state: 'on' })",
      "await t.phase('background')",
      "await t.event('Ui', 'display', { state: 'on' })",
    ])
    parses(text)
  })

  it('writes the tool commands, and an action sent as one is resolved like any other', () => {
    const { text } = scenarioOf(
      [button('Go', 'h1')],
      [
        entry(1, '__wearDevtoolsCommand', [
          JSON.stringify({ type: 'dispatchAction', handlerId: 'h1', renderId: 1 }),
        ]),
        entry(2, '__wearDevtoolsCommand', [
          JSON.stringify({
            type: 'emitPluginEvent',
            plugin: 'Ui',
            event: 'action',
            data: { handlerId: 'h1', renderId: 1 },
          }),
        ]),
        entry(3, '__wearDevtoolsCommand', [
          JSON.stringify({ type: 'setState', partial: { n: 2 } }),
        ]),
        entry(4, '__wearDevtoolsCommand', [JSON.stringify({ type: 'requestSnapshot' })]),
      ],
    )
    expect(statements(text)).toEqual([
      "await t.tap(t.get('button'))",
      "await t.tap(t.get('button'))",
      "await t.command({ type: 'setState', partial: { n: 2 } })",
    ])
  })

  it('takes the screens from events.jsonl when the recording has it', () => {
    // The replay draws two buttons, the watch drew others, and the label tells which render was used.
    const screen = drawn(1, 'Run', [button('Start', 'h1'), button('Stop', 'h2')])
    const events = [
      {
        type: 'bridge',
        phase: 'request',
        plugin: 'Ui',
        method: 'render',
        callbackId: 'Ui.render.1',
        args: payload(1, 'Run', [button('Begin', 'h1'), button('End', 'h2')]),
      },
    ]
    const source = recording(
      [entry(0, undefined, [], { ops: [screen.op] as never }), act(1, 'h1', 1)],
      {},
      events,
    )
    // The watch's screen wins over the replay's.
    expect(statements(write(source, replayOf([screen.render])).text)).toEqual([
      "await t.tap(t.get('button', 'Begin'))",
    ])
    const withoutReplay = write(source, replayOf())
    expect(statements(withoutReplay.text)).toEqual(["await t.tap(t.get('button', 'Begin'))"])
    // Without events, the replay's screen is the one.
    const plain = recording([
      entry(0, undefined, [], { ops: [screen.op] as never }),
      act(1, 'h1', 1),
    ])
    expect(statements(write(plain, replayOf([screen.render])).text)).toEqual([
      "await t.tap(t.get('button', 'Start'))",
    ])
  })

  it('does not let text of the recording end a comment, so it cannot become code', () => {
    const screen = drawn(1, 'Run\r\u2028await evil()\u2029', [button('Go', 'h1')])
    const source = recording(
      [
        entry(0, undefined, [], { ops: [screen.op] as never }),
        act(1, 'zz', 1),
        entry(2, '__wearNativeEvent', ['Mo\rtion', 'stop\u2028ped\nawait evil()']),
      ],
      { engine: 'quick\u2028js' },
    )
    const named = { ...source, name: 'series\u2028await evil()' }
    const { text, skipped } = write(named, replayOf([screen.render]))
    expect(skipped).toBe(1)
    expect(text).not.toMatch(/[\r\u2028\u2029]/)
    expect(text.split('\n').filter(line => /^\s*await evil/.test(line))).toEqual([])
    expect(statements(text)).toEqual([
      "await t.event('Mo\\rtion', 'stop\\u2028ped\\nawait evil()')",
    ])
    parses(text)
  })

  it('does not count a question to the tools as input', () => {
    const asked = (command: string): Entry =>
      entry(1, '__wearDevtoolsCommand', [JSON.stringify({ type: command })])
    const source = (command: Entry): Recording =>
      recording([
        entry(0, undefined, [], {
          ops: [['bridge', 'Storage', 'get', 'Storage.get.1', '00000000']] as never,
        }),
        command,
        entry(2, '__wearNativeResponse', ['Storage.get.1', '{"value":null}']),
      ])
    // Nothing is written for the question, so the answer did not come after input.
    const quiet = write(source(asked('requestSnapshot')), replayOf())
    expect(quiet.text).toContain("'Storage.get': ok({ value: null }),")
    expect(quiet.text).not.toContain('hold()')
    // A command that is written is input.
    const written = write(
      source(
        entry(1, '__wearDevtoolsCommand', [JSON.stringify({ type: 'setState', partial: {} })]),
      ),
      replayOf(),
    )
    expect(written.text).toContain("'Storage.get': hold(),")
  })

  it('does not trust a replayed screen that differs from the watch, and says so', () => {
    const screen = drawn(1, 'Run', [button('Start', 'h1')])
    const source = recording([
      entry(0, undefined, [], { ops: [screen.op] as never }),
      act(1, 'h1', 1),
    ])
    const { text } = write(
      source,
      replayOf([screen.render], [], {
        differences: [{ entry: 0, kind: 'digest', op: screen.op as never }],
      }),
    )
    expect(statements(text)).toEqual([])
    expect(comments(text).join('\n')).toContain(
      'The replay draws the screen it was sent for (Ui.render.1) differently from the watch (entry 0)',
    )
    const stopped = write(source, replayOf([], [], { stopped: 0 }))
    expect(comments(stopped.text).join('\n')).toContain('The replay stopped at entry 0')
  })

  it('ends the scenario before a gap in the recording', () => {
    const screen = drawn(1, 'Run', [button('Start', 'h1')])
    const source = recording([
      entry(0, undefined, [], { ops: [screen.op] as never }),
      act(1, 'h1', 1),
      { gap: [2, 3] },
      act(4, 'h1', 1),
    ])
    const { text, notes } = write(source, replayOf([screen.render]))
    expect(statements(text)).toEqual(["await t.tap(t.get('button'))"])
    expect(comments(text)).toContain(
      '// The recording has a gap: entries 2 to 3 did not arrive. The scenario ends before it.',
    )
    expect(notes).toEqual(['The recording has a gap from entry 2; the scenario ends before it.'])
  })

  it('stops after the entry that until names', () => {
    const screen = drawn(1, 'Run', [button('Start', 'h1')])
    const source = recording([
      entry(0, undefined, [], { ops: [screen.op] as never }),
      act(1, 'h1', 1),
      act(2, 'h1', 1),
    ])
    const { text } = write(source, replayOf([screen.render]), { until: 1 })
    expect(statements(text)).toEqual(["await t.tap(t.get('button'))"])
    expect(text).toContain('up to entry 1')
  })
})

describe('the answers of plugin calls', () => {
  const answer = (n: number, id: string, data?: string, code?: string, message?: string): Entry =>
    entry(n, '__wearNativeResponse', [id, data, code, message])
  const starts = (ops: unknown[][]): Entry => entry(0, undefined, [], { ops: ops as never })
  const bridge = (plugin: string, method: string, id: number): unknown[] => [
    'bridge',
    plugin,
    method,
    `${plugin}.${method}.${id}`,
    '00000000',
  ]

  it('writes one answer for a key whose calls were all answered alike, and one per call otherwise', () => {
    const source = recording([
      starts([
        bridge('Storage', 'get', 1),
        bridge('Storage', 'get', 2),
        bridge('Storage', 'get', 3),
        bridge('Haptics', 'play', 4),
      ]),
      answer(1, 'Storage.get.1', '{"value":null}'),
      answer(2, 'Storage.get.2', '{"value":null}'),
      answer(3, 'Storage.get.3', '{"value":"[1]"}'),
      answer(4, 'Haptics.play.4'),
    ])
    const { text } = write(source, replayOf())
    expect(text).toContain(
      [
        '  plugins: {',
        "    'Storage.get': [",
        '      ok({ value: null }),',
        '      ok({ value: null }),',
        "      ok({ value: '[1]' }),",
        '    ],',
        "    'Haptics.play': ok(),",
        '  },',
      ].join('\n'),
    )
    // Equal answers at the end add nothing: the last one repeats.
    const alike = write(
      recording([
        starts([bridge('Storage', 'get', 1), bridge('Storage', 'get', 2)]),
        answer(1, 'Storage.get.1', '1'),
        answer(2, 'Storage.get.2', '1'),
      ]),
      replayOf(),
    )
    expect(alike.text).toContain("    'Storage.get': ok(1),")
    expect(text).toContain("import { scenario, ok } from '@wearjs/testing'")
    parses(text)
  })

  it('orders the answers by the calls, not by the answers', () => {
    const source = recording([
      starts([bridge('Storage', 'get', 1), bridge('Storage', 'get', 2)]),
      answer(1, 'Storage.get.2', '"second"'),
      answer(2, 'Storage.get.1', '"first"'),
    ])
    expect(write(source, replayOf()).text).toContain(
      "    'Storage.get': [\n      ok('first'),\n      ok('second'),\n    ],",
    )
  })

  it('writes data that is not JSON as raw, and a call that was never answered as hold', () => {
    const source = recording([
      starts([bridge('A', 'one', 1), bridge('A', 'two', 2)]),
      answer(1, 'A.one.1', '{not json'),
    ])
    const { text } = write(source, replayOf())
    expect(text).toContain("    'A.one': raw('{not json'),")
    expect(text).toContain("    // No answer came in the recording.\n    'A.two': hold(),")
    expect(text).toContain("import { scenario, hold, raw } from '@wearjs/testing'")
  })

  it('gives the answer that came after other input to t.answer at its place', () => {
    const screen = drawn(1, 'Run', [button('Go', 'h1')])
    const source = recording([
      entry(0, undefined, [], { ops: [screen.op, bridge('Health', 'readHeartRate', 1)] as never }),
      entry(1, '__wearNativeEvent', [
        'Ui',
        'action',
        JSON.stringify({ handlerId: 'h1', renderId: 1 }),
      ]),
      answer(2, 'Health.readHeartRate.1', '{"bpm":64}'),
    ])
    const { text } = write(source, replayOf([screen.render]))
    expect(text).toContain(
      "    // The answer came after other input; it is given by t.answer at entry 2.\n    'Health.readHeartRate': hold(),",
    )
    expect(statements(text)).toEqual([
      "await t.tap(t.get('button'))",
      "await t.answer(t.calls('Health.readHeartRate')[0], ok({ bpm: 64 }))",
    ])
    parses(text)
  })

  describe('a failure', () => {
    const HEALTH: LoadedTable = {
      plugin: 'Health',
      exportName: 'HEALTH_FAILURES',
      module: '@wearjs/plugin-health/failures',
      specs: {
        noHeartRateSensor: {
          code: 'UNAVAILABLE',
          message: 'Health.readHeartRate failed: this watch has no heart-rate sensor',
          sites: ['wearos'],
        },
        startUpdatesFailed: {
          code: 'NATIVE_ERROR',
          message: 'Health.startUpdates failed: {reason}',
          sites: ['watchos', 'wearos'],
        },
        jsOnly: {
          code: 'INVALID_ARGUMENT',
          message: 'Health.{method} needs a metric',
          sites: ['js'],
        },
      },
    }
    const health: TestPlugin = {
      name: 'Health',
      capability: 'health',
      on: true,
      setting: '"capabilities": { "health": true }',
      package: '@wearjs/plugin-health',
    }
    const failing = (
      method: string,
      code: string,
      message: string,
      platform: 'watchos' | 'wearos' = 'wearos',
    ): ReturnType<typeof write> =>
      write(
        recording(
          [
            starts([bridge('Health', method, 1)]),
            answer(1, `Health.${method}.1`, undefined, code, message),
          ],
          { platform },
        ),
        replayOf(),
        { plugins: [health], table: () => HEALTH },
      )

    it('comes from the failure table of its plugin, with the values of its placeholders', () => {
      const sensor = failing(
        'readHeartRate',
        'UNAVAILABLE',
        'Health.readHeartRate failed: this watch has no heart-rate sensor',
      )
      expect(sensor.text).toContain(
        "'Health.readHeartRate': fail(HEALTH_FAILURES, 'noHeartRateSensor'),",
      )
      expect(sensor.text).toContain(
        "import { HEALTH_FAILURES } from '@wearjs/plugin-health/failures'",
      )
      const params = failing('startUpdates', 'NATIVE_ERROR', 'Health.startUpdates failed: busy now')
      expect(params.text).toContain(
        "'Health.startUpdates': fail(HEALTH_FAILURES, 'startUpdatesFailed', { reason: 'busy now' }),",
      )
      parses(sensor.text)
    })

    it('is a comment and a failure written by hand when no entry gives it on that platform', () => {
      // The entry is raised on Wear OS only.
      const wrongShell = failing(
        'readHeartRate',
        'UNAVAILABLE',
        'Health.readHeartRate failed: this watch has no heart-rate sensor',
        'watchos',
      )
      expect(wrongShell.text).toContain(
        '// No entry of the failure table of @wearjs/plugin-health gives this failure',
      )
      expect(wrongShell.text).toContain(
        "'Health.readHeartRate': fail('UNAVAILABLE', 'Health.readHeartRate failed: this watch has no heart-rate sensor'),",
      )
      const other = failing('startUpdates', 'UNAVAILABLE', 'Health.startUpdates failed: busy')
      expect(other.text).toContain("fail('UNAVAILABLE', 'Health.startUpdates failed: busy')")
    })

    it('says when the failure table could not be read', () => {
      const source = recording([
        starts([bridge('Health', 'readHeartRate', 1)]),
        answer(
          1,
          'Health.readHeartRate.1',
          undefined,
          'UNAVAILABLE',
          'Health.readHeartRate failed: x',
        ),
      ])
      const { text } = write(source, replayOf(), {
        plugins: [health],
        table: () => '@wearjs/plugin-health exports no ./failures',
      })
      expect(text).toContain(
        '// The failure table of @wearjs/plugin-health could not be read (@wearjs/plugin-health exports no ./failures), so this failure is written by hand',
      )
      expect(text).not.toContain('No entry of the failure table')
      expect(text).toContain("fail('UNAVAILABLE', 'Health.readHeartRate failed: x')")
    })

    it('is written with its code for a plugin of the app', () => {
      const source = recording([
        starts([bridge('Own', 'ask', 1)]),
        answer(1, 'Own.ask.1', undefined, 'UNAVAILABLE', 'Own.ask failed: as asked'),
      ])
      const { text } = write(source, replayOf())
      expect(text).toContain("'Own.ask': fail('UNAVAILABLE', 'Own.ask failed: as asked'),")
      expect(text).not.toContain('No entry of the failure table')
    })

    it('is the capability of a plugin that the shell answered DISABLED', () => {
      const source = recording([
        starts([bridge('Health', 'startWorkout', 1)]),
        answer(
          1,
          'Health.startWorkout.1',
          undefined,
          'DISABLED',
          'Health is disabled: set "capabilities": { "health": true } in wear.config.json and run wear sync',
        ),
      ])
      const { text } = write(source, replayOf(), { plugins: [health] })
      expect(text).toContain('  capabilities: { health: false },')
      expect(text).not.toContain('plugins: {')
    })
  })

  it('matches a failure to its table entry only when the entry gives the recorded text back', () => {
    const table: LoadedTable = {
      plugin: 'Motion',
      exportName: 'MOTION_FAILURES',
      module: '@wearjs/plugin-motion/failures',
      specs: {
        noSensor: {
          code: 'UNAVAILABLE',
          message: 'Motion.startUpdates failed: this watch has no {sensor} sensor',
          sites: ['watchos', 'wearos', 'dev'],
        },
        unsupported: {
          code: 'NOT_IMPLEMENTED',
          message: 'Motion.{method} is not supported',
          sites: ['watchos', 'wearos'],
        },
      },
    }
    const call = { plugin: 'Motion', method: 'startUpdates', platform: 'wearos' }
    expect(
      matchFailure(table, call, {
        code: 'UNAVAILABLE',
        message: 'Motion.startUpdates failed: this watch has no altitude sensor',
      }),
    ).toEqual({ id: 'noSensor', params: { sensor: 'altitude' } })
    expect(
      matchFailure(table, call, {
        code: 'NOT_IMPLEMENTED',
        message: 'Motion.startUpdates is not supported',
      }),
    ).toEqual({ id: 'unsupported' })
    // Another method, another code, or another text is not the entry.
    expect(
      matchFailure(table, call, {
        code: 'NOT_IMPLEMENTED',
        message: 'Motion.stopUpdates is not supported',
      }),
    ).toBeUndefined()
    expect(
      matchFailure(table, call, {
        code: 'NATIVE_ERROR',
        message: 'Motion.startUpdates failed: this watch has no altitude sensor',
      }),
    ).toBeUndefined()
    expect(
      matchFailure(
        table,
        { ...call, method: 'readOnce' },
        {
          code: 'UNAVAILABLE',
          message: 'Motion.startUpdates failed: this watch has no altitude sensor',
        },
      ),
    ).toBeUndefined()
  })
})

describe('request results', () => {
  const done = (
    n: number,
    id: number,
    status: number,
    body: string,
    error = '',
    flags: string[] = [],
  ): Entry =>
    entry(n, '__wearFetchDone', [id, status, body, error], flags.length > 0 ? { flags } : {})

  it('writes a result for a URL, a failure, and a request that got none', () => {
    const { text } = write(
      recording([
        entry(0, undefined, [], {
          ops: [
            ['fetch', 1, 'GET', 'https://a.example/item', 'x'],
            ['fetch', 2, 'GET', 'http://b.example/', 'x'],
            ['fetch', 3, 'GET', 'https://c.example/', 'x'],
          ] as never,
        }),
        done(1, 1, 200, '{"id":7}'),
        done(2, 2, 0, '', 'only https URLs are allowed'),
      ]),
      replayOf(),
    )
    expect(text).toContain(
      [
        '  fetch: {',
        "    'https://a.example/item': { status: 200, body: '{\"id\":7}' },",
        "    'http://b.example/': { error: 'only https URLs are allowed' },",
        '    // No result came in the recording.',
        "    'https://c.example/': { hold: true },",
        '  },',
      ].join('\n'),
    )
    parses(text)
  })

  it('answers a URL requested twice by the number of the request', () => {
    const { text } = write(
      recording([
        entry(0, undefined, [], {
          ops: [
            ['fetch', 1, 'GET', 'https://a.example/', 'x'],
            ['fetch', 2, 'GET', 'https://a.example/', 'x'],
          ] as never,
        }),
        done(1, 1, 500, ''),
        done(2, 2, 200, 'fine'),
      ]),
      replayOf(),
    )
    expect(text).toContain(
      [
        "    'https://a.example/': (request, t) =>",
        "      [{ status: 500 }, { status: 200, body: 'fine' }][",
        '        Math.min(t.fetches().filter(call => call.url === request.url).length - 1, 1)',
        '      ],',
      ].join('\n'),
    )
    parses(text)
  })
})

describe('time', () => {
  const timerSet = (id: number, ms: number, repeat = false): unknown[] => [
    'timer.set',
    id,
    ms,
    repeat,
  ]
  const fire = (n: number, id: number): Entry => entry(n, '__wearTimerFire', [id])
  const phase = (n: number, clock: number[]): Entry =>
    entry(n, '__wearNativeEvent', ['Ui', 'lifecycle', '{"phase":"active"}'], { clock })

  it('moves the clock to the time the watch read before an input, and to the due time before a timer', () => {
    const { text } = write(
      recording([
        entry(0, undefined, [], { clock: [1000], ops: [timerSet(1, 500)] as never }),
        phase(1, [1200]),
        fire(2, 1),
        phase(3, [1900]),
      ]),
      replayOf(),
    )
    expect(statements(text)).toEqual([
      'await t.advance(200)',
      "await t.phase('active')",
      'await t.advance(300)',
      'await t.advance(400)',
      "await t.phase('active')",
    ])
    expect(text).toContain('  clock: 1000,')
  })

  it('moves the clock by the delay of the timer: 499 and 1 are 500', () => {
    const { text } = write(
      recording([entry(0, undefined, [], { ops: [timerSet(1, 500)] as never }), fire(1, 1)]),
      replayOf(),
    )
    expect(statements(text)).toEqual(['await t.advance(500)'])
  })

  it('does not move the clock past a timer that fired after the input', () => {
    const { text } = write(
      recording([
        entry(0, undefined, [], { clock: [1000], ops: [timerSet(1, 500)] as never }),
        phase(1, [1800]),
        fire(2, 1),
      ]),
      replayOf(),
    )
    expect(statements(text)).toEqual([
      'await t.advance(499)',
      "await t.phase('active')",
      'await t.advance(1)',
    ])
  })

  it('leaves out the timers that flush the developer-tools hook, which a run of wear test has no part of', () => {
    const { text } = write(
      recording([
        entry(0, undefined, [], { clock: [1000] }),
        entry(1, '__wearNativeEvent', ['Motion', 'stopped'], { ops: [timerSet(7, 100)] as never }),
        fire(2, 7),
        phase(3, [1000]),
      ]),
      replayOf([], [2]),
    )
    expect(statements(text)).toEqual([
      "await t.event('Motion', 'stopped')",
      "await t.phase('active')",
    ])
  })

  it('follows a repeating timer, one firing per entry', () => {
    const { text } = write(
      recording([
        entry(0, undefined, [], { ops: [timerSet(1, 1000, true)] as never }),
        fire(1, 1),
        fire(2, 1),
        fire(3, 1),
      ]),
      replayOf(),
    )
    expect(statements(text)).toEqual([
      'await t.advance(1000)',
      'await t.advance(1000)',
      'await t.advance(1000)',
    ])
  })

  it('does not run a timer that the script cleared, and says when one fires that the scenario does not have', () => {
    const { text } = write(
      recording([
        entry(0, undefined, [], { ops: [timerSet(1, 500)] as never }),
        entry(1, '__wearNativeEvent', ['Motion', 'stopped'], {
          ops: [['timer.clear', 1]] as never,
        }),
        fire(2, 1),
      ]),
      replayOf(),
    )
    expect(statements(text)).toEqual(["await t.event('Motion', 'stopped')"])
    expect(comments(text)).toContain(
      '// Entry 2: timer 1 fired on the watch; the scenario has no such timer (it was set before the recording began, or the scenario cleared it).',
    )
  })

  it('says when a timer that is due at once fired later on the watch than the scenario fires it', () => {
    const { text } = write(
      recording([
        entry(0, undefined, [], { ops: [timerSet(1, 0)] as never }),
        entry(1, '__wearNativeEvent', ['Motion', 'stopped']),
        fire(2, 1),
      ]),
      replayOf(),
    )
    expect(comments(text)).toContain(
      '// Entry 2: timer 1 fired here on the watch; the scenario fires it earlier, when its time comes.',
    )
  })

  it('names the time zone, the seed and the platform of the watch', () => {
    const { text, notes } = write(
      recording([entry(0, undefined)], { zone: -120, seed: -5, platform: 'wearos' }),
      replayOf(),
    )
    expect(text).toContain("  platforms: ['wearos'],")
    expect(text).toContain('  seed: -5,')
    expect(text).toContain("  timeZone: 'Etc/GMT-2',")
    expect(notes).toEqual([])
    const odd = write(recording([entry(0, undefined)], { zone: -330 }), replayOf())
    expect(odd.text).not.toContain('timeZone')
    expect(odd.notes[0]).toContain('no zone of whole hours matches')
  })
})

describe('data that is not copied, and data that is withheld', () => {
  const CANARY = 'canary-4f1c9e'

  it('leaves out the snapshot and the state, and says where they would go', () => {
    const screen = drawn(1, 'Run', [button('Go', 'h1')])
    const source = recording(
      [
        entry(0, undefined, [], { ops: [screen.op] as never }),
        entry(1, '__wearNativeEvent', ['Ui', 'action', '{"handlerId":"h1","renderId":1}']),
      ],
      { restore: { v: 1, state: { secret: CANARY }, stack: [] }, appData: true },
      [
        { type: 'state', scope: 'app', state: { secret: CANARY }, changedKeys: ['secret'], at: 1 },
        { type: 'hello', platform: 'watchos', protocolVersion: 1, schemaVersion: 1, at: 0 },
      ],
    )
    const { text, notes } = write(source, replayOf([screen.render]))
    expect(text).not.toContain(CANARY)
    expect(text).toContain('saved snapshot before it ran')
    expect(text).toContain("await t.command({ type: 'setState', partial: { … } })")
    expect(notes).toEqual([
      'The recording began from a saved snapshot, which the scenario does not copy.',
    ])
    parses(text)
  })

  it('does not mention app data for a recording made without it', () => {
    const { text } = write(recording([entry(0, undefined)]), replayOf())
    expect(text).not.toContain('setState')
    expect(text).not.toContain('snapshot')
    expect(comments(text).join('\n')).toContain('Read it before you share it.')
  })

  it('keeps a withheld answer as the stand-in it is and marks it', () => {
    const source = recording(
      [
        entry(0, undefined, [], {
          ops: [['bridge', 'SignIn', 'signIn', 'SignIn.signIn.1', '00000000']] as never,
        }),
        entry(
          1,
          '__wearNativeResponse',
          ['SignIn.signIn.1', '{"token":"[redacted]","expires":0}'],
          {
            flags: ['redacted'],
          },
        ),
        entry(2, '__wearNativeEvent', ['Health', 'sample', '{"value":0}'], { flags: ['redacted'] }),
      ],
      { redact: ['Health'] },
    )
    const { text } = write(source, replayOf())
    expect(text).toContain(
      [
        '    // Withheld on the watch: the values here are stand-ins of the same shape ("[redacted]", 0). Fill in what the app needs.',
        "    'SignIn.signIn': ok({ token: '[redacted]', expires: 0 }),",
      ].join('\n'),
    )
    expect(text).toContain('// Withheld when it was recorded (--redact): Health.')
    // The event's data is marked as well.
    const lines = text.split('\n')
    const event = lines.findIndex(line => line.includes("await t.event('Health', 'sample'"))
    expect(lines[event - 1]).toContain('Withheld on the watch')
    parses(text)
  })
})
