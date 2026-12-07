import * as fs from 'fs'
import * as path from 'path'
import * as ts from 'typescript'
import { DEVTOOLS_PROTOCOL_VERSION } from '@wearjs/core/devtools'
import type { DevtoolsEvent } from '@wearjs/core/devtools'
import { SCHEMA_VERSION } from '@wearjs/ui'
import { validatePayload } from '@wearjs/ui/schema'
import { createPlaybackAdapter } from '../host'
import { createEventLog, UNKNOWN_EVENT_LIMIT } from './event-log'
import { framePositions } from './frames'
import { createSession, DEFAULT_LIMITS } from './session'
import {
  createSessionFile,
  defaultSessionName,
  EVENT_FIELD_RULES,
  frameTable,
  LEFT_OUT_EVENT_TYPES,
  parseSessionFile,
  readSessionFile,
  REMOVED_SEPARATOR,
  REMOVED_TEXT,
  serializeSessionFile,
  SESSION_FILE_FORMAT,
  SESSION_FILE_VERSION,
  sessionFileName,
  shapeOf,
  urlWithoutAppData,
  withoutAppData,
} from './session-file'
import type { SessionFile } from './session-file'
import { buildTree } from './tree'
import type { ResolvedFrame, Session, SessionSnapshot, TreeNode } from './types'

const fixture = (name: string): Record<string, unknown> =>
  JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', '..', '..', 'ui', 'src', 'fixtures', name), 'utf8'),
  ) as Record<string, unknown>

const DEMO = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', '..', 'fixtures', 'demo-session.json'), 'utf8'),
) as DevtoolsEvent[]

const SECRET = 'secret-4711'
const SCRIPT = 'http://127.0.0.1:5180/__wear/app.js'
const SAVED = new Date('2026-12-05T10:15:30.000Z')

const MAPPED: ResolvedFrame = {
  file: 'app/app.js',
  line: 12,
  column: 5,
  name: 'onTap',
  inProject: true,
}

/** A session that has seen one of each event, with app data marked by SECRET. */
function sampleSession(): Session {
  const session = createSession()
  const payload = fixture('all-nodes.json')
  session.pushAll([
    {
      type: 'hello',
      appId: 'com.example.workouts',
      platform: 'watchos',
      protocolVersion: DEVTOOLS_PROTOCOL_VERSION,
      schemaVersion: SCHEMA_VERSION,
      bundleId: 'b1',
      capabilities: { health: true },
      at: 1,
    },
    {
      type: 'render',
      screenId: 'home',
      renderId: 4,
      depth: 1,
      payload,
      durationMs: 2,
      bytes: 900,
      at: 2,
    },
    { type: 'action', handlerId: 'h1', value: 'run', renderId: 4, outcome: 'handled', at: 3 },
    {
      type: 'navigation',
      stack: [
        { screenId: 'home', params: {} },
        { screenId: 'details', params: { id: SECRET, laps: 3 } },
      ],
      reason: 'push',
      at: 4,
    },
    {
      type: 'state',
      scope: 'app',
      state: { user: SECRET, count: 7, on: true },
      changedKeys: ['user'],
      at: 5,
    },
    {
      type: 'state',
      scope: 'store',
      store: 'profile',
      state: { name: SECRET },
      changedKeys: ['name'],
      at: 6,
    },
    {
      type: 'bridge',
      phase: 'request',
      plugin: 'Storage',
      method: 'get',
      callbackId: 'c1',
      args: { key: SECRET },
      at: 7,
    },
    {
      type: 'bridge',
      phase: 'response',
      plugin: 'Storage',
      method: 'get',
      callbackId: 'c1',
      data: { value: SECRET },
      durationMs: 3,
      at: 8,
    },
    {
      type: 'bridge',
      phase: 'response',
      plugin: 'Health',
      method: 'start',
      callbackId: 'c2',
      error: 'Permission denied',
      code: 'PERMISSION_DENIED',
      durationMs: 4,
      at: 9,
    },
    {
      type: 'bridge',
      phase: 'event',
      plugin: 'Health',
      event: 'heartRate',
      data: { bpm: 71 },
      at: 10,
    },
    { type: 'log', level: 'info', message: 'workout started', at: 11 },
    {
      type: 'error',
      context: 'handler on screen "home"',
      name: 'TypeError',
      message: 'x is not a function',
      stack: `TypeError: x is not a function\n    at onTap (${SCRIPT}:2171:9)\n    at dispatch (${SCRIPT}:40:3)`,
      at: 12,
    },
    { type: 'fetch', url: `https://example.com/${SECRET}`, status: 200, at: 13 },
    {
      type: 'request',
      phase: 'request',
      id: 1,
      method: 'POST',
      url: `https://${SECRET}:pw@api.example.com/v1/items?user=${SECRET}&page=2&${SECRET}#${SECRET}`,
      headers: { 'Content-Type': 'application/json', 'X-User': SECRET },
      body: `{"name":"${SECRET}"}`,
      requestBytes: 22,
      at: 14,
    },
    {
      type: 'request',
      phase: 'response',
      id: 1,
      method: 'POST',
      url: `https://${SECRET}:pw@api.example.com/v1/items?user=${SECRET}&page=2&${SECRET}#${SECRET}`,
      error: 'blocked by network policy: host api.example.com is not in network.allow',
      code: 'BLOCKED',
      refused: 'host api.example.com is not in network.allow',
      durationMs: 1,
      at: 15,
    },
  ])
  // The host answered for the frames: the first maps to the project, the second has no source.
  const entry = session.snapshot.console.entries[1]
  session.resolveStack(entry.id, entry.stack, [MAPPED, null])
  return session
}

/** Every string anywhere in a value. */
const strings = (value: unknown): string[] =>
  typeof value === 'string'
    ? [value]
    : Array.isArray(value)
      ? value.flatMap(strings)
      : typeof value === 'object' && value !== null
        ? Object.values(value).flatMap(strings)
        : []

const eventOf = (file: SessionFile, type: string, index = 0): Record<string, unknown> =>
  file.events.filter(event => event.type === type)[index] as Record<string, unknown>

/** Open a file as the inspector does: play it back and answer frames from its table. */
async function open(file: SessionFile): Promise<SessionSnapshot> {
  const session = createSession()
  const adapter = createPlaybackAdapter(file.events as unknown as DevtoolsEvent[], {
    frames: file.frames,
  })
  adapter.connect(event => session.push(event))
  for (const entry of session.snapshot.console.entries) {
    const positions = framePositions(entry.stack)
    const wanted = positions.filter(item => item !== null)
    const answers = await adapter.resolveFrames!(wanted as never)
    let at = 0
    session.resolveStack(
      entry.id,
      entry.stack,
      positions.map(position => (position === null ? undefined : answers[at++])),
    )
  }
  return session.snapshot
}

describe('session events', () => {
  it('keeps the events of a session in order, the latest hello always', () => {
    const session = sampleSession()
    expect(session.events().map(event => event.type)).toEqual([
      'hello',
      'render',
      'action',
      'navigation',
      'state',
      'state',
      'bridge',
      'bridge',
      'bridge',
      'bridge',
      'log',
      'error',
      'fetch',
      'request',
      'request',
    ])
  })

  it('bounds each kind like the list it is shown in', () => {
    const session = createSession({ limits: { renders: 3, console: 2, bridge: 1 } })
    session.push({
      type: 'hello',
      platform: 'web',
      protocolVersion: DEVTOOLS_PROTOCOL_VERSION,
      schemaVersion: SCHEMA_VERSION,
      at: 0,
    })
    for (let at = 1; at <= 10; at++) {
      session.push({
        type: 'render',
        screenId: 's',
        renderId: at,
        depth: 0,
        payload: {},
        durationMs: 0,
        bytes: 0,
        at,
      })
      session.push({ type: 'log', level: 'info', message: `m${at}`, at })
      session.push({ type: 'bridge', phase: 'event', plugin: 'P', event: 'e', at })
    }
    const events = session.events()
    expect(events[0].type).toBe('hello')
    expect(events.filter(event => event.type === 'render').map(event => event.renderId)).toEqual([
      8, 9, 10,
    ])
    expect(events.filter(event => event.type === 'log').map(event => event.message)).toEqual([
      'm9',
      'm10',
    ])
    expect(events.filter(event => event.type === 'bridge').map(event => event.at)).toEqual([10])
  })

  it('keeps one hello, a bounded number of unknown events, and nothing that is not an event', () => {
    const log = createEventLog(DEFAULT_LIMITS)
    log.add({ type: 'hello', platform: 'a', at: 1 })
    log.add({ type: 'hello', platform: 'b', at: 2 })
    for (let at = 0; at < UNKNOWN_EVENT_LIMIT + 5; at++) {
      log.add({ type: 'later', at })
    }
    log.add('text')
    log.add({ type: 'log' })
    const events = log.events()
    expect(events.filter(event => event.type === 'hello')).toEqual([
      { type: 'hello', platform: 'b', at: 2 },
    ])
    expect(events.filter(event => event.type === 'later')).toHaveLength(UNKNOWN_EVENT_LIMIT)
    expect(events).toHaveLength(UNKNOWN_EVENT_LIMIT + 1)
  })

  it('forgets what reset and clear forget', () => {
    const session = sampleSession()
    session.push({
      type: 'render',
      screenId: 'two',
      renderId: 5,
      depth: 0,
      payload: {},
      durationMs: 0,
      bytes: 0,
      at: 20,
    })
    session.push({
      type: 'bridge',
      phase: 'request',
      plugin: 'P',
      method: 'wait',
      callbackId: 'c9',
      at: 21,
    })
    session.push({
      type: 'request',
      phase: 'request',
      id: 9,
      method: 'GET',
      url: 'https://api.example.com/slow',
      at: 22,
    })
    session.clear('console')
    session.clear('renders')
    session.clear('actions')
    session.clear('bridge')
    session.clear('navigation')
    session.clear('state')
    session.clear('requests')
    const types = session
      .events()
      .map(
        event =>
          `${event.type}:${String(event.renderId ?? event.callbackId ?? event.scope ?? event.id ?? '')}`,
      )
    expect(types).toEqual([
      'hello:',
      'navigation:',
      'state:app',
      'state:store',
      'fetch:',
      'render:5',
      'bridge:c9',
      'request:9',
    ])
    session.reset()
    expect(session.events()).toEqual([])
  })
})

describe('session files', () => {
  it('round-trips through its text and plays back into the same panels', async () => {
    const session = sampleSession()
    const file = createSessionFile(session, { name: 'Run crash', includeAppData: true, now: SAVED })
    expect(file).toMatchObject({
      format: SESSION_FILE_FORMAT,
      version: SESSION_FILE_VERSION,
      name: 'Run crash',
      savedAt: '2026-12-05T10:15:30.000Z',
      appData: 'included',
    })
    const parsed = parseSessionFile(serializeSessionFile(file))
    if (!parsed.ok) throw new Error(parsed.message)
    expect(parsed.file).toEqual(file)

    const live = session.snapshot
    const opened = await open(parsed.file)
    expect(opened.connection).toEqual(live.connection)
    expect(opened.render?.payload).toEqual(live.render?.payload)
    expect(opened.navigation).toEqual(live.navigation)
    expect(opened.state).toEqual(live.state)
    expect(opened.bridge).toEqual(live.bridge)
    expect(opened.requests).toEqual(live.requests)
    expect(opened.actions).toEqual(live.actions)
    expect(opened.unknownEvents).toBe(live.unknownEvents)
    // Errors keep the source positions the host had found.
    expect(opened.console.entries.map(entry => entry.stack.map(frame => frame.resolved))).toEqual(
      live.console.entries.map(entry => entry.stack.map(frame => frame.resolved)),
    )
    expect(opened.console.entries[1].stack[0].resolved).toEqual(MAPPED)
    expect(opened.console.entries[1].stack[1].resolved).toBeNull()
  })

  it('plays back a recorded session of the real runtime with app data left out', async () => {
    const session = createSession()
    session.pushAll(DEMO)
    const file = createSessionFile(session, { now: SAVED })
    const parsed = parseSessionFile(serializeSessionFile(file))
    if (!parsed.ok) throw new Error(parsed.message)
    const opened = await open(parsed.file)
    const live = session.snapshot
    expect(opened.connection).toEqual(live.connection)
    expect(opened.renders.map(render => [render.screenId, render.nodeCount])).toEqual(
      live.renders.map(render => [render.screenId, render.nodeCount]),
    )
    expect(opened.navigation.stack.map(entry => entry.screenId)).toEqual(
      live.navigation.stack.map(entry => entry.screenId),
    )
    expect(opened.bridge.calls.map(call => [call.plugin, call.method, call.error])).toEqual(
      live.bridge.calls.map(call => [call.plugin, call.method, call.error]),
    )
    expect(opened.console.entries.map(entry => entry.text)).toEqual(
      live.console.entries.map(entry => entry.text),
    )
  })

  it('leaves app data out by default and says so', () => {
    const file = createSessionFile(sampleSession(), { now: SAVED })
    expect(file.appData).toBe('removed')
    expect(strings(file.events).filter(text => text.includes(SECRET))).toEqual([])
    expect(strings(file.events)).not.toContain('Hello')
    expect(strings(file.events)).not.toContain('Heart rate')
  })

  it('replaces state, params, action values and plugin data by their shape', () => {
    const file = createSessionFile(sampleSession(), { now: SAVED })
    expect(eventOf(file, 'state', 0)).toEqual({
      type: 'state',
      scope: 'app',
      state: { user: REMOVED_TEXT, count: 0, on: false },
      changedKeys: ['user'],
      at: 5,
    })
    expect(eventOf(file, 'state', 1)).toMatchObject({
      store: 'profile',
      state: { name: REMOVED_TEXT },
    })
    expect(eventOf(file, 'navigation')).toEqual({
      type: 'navigation',
      stack: [
        { screenId: 'home', params: {} },
        { screenId: 'details', params: { id: REMOVED_TEXT, laps: 0 } },
      ],
      reason: 'push',
      at: 4,
    })
    // A tapped row keeps the stand-in its row has on the screen.
    expect(eventOf(file, 'action')).toEqual({
      type: 'action',
      handlerId: 'h1',
      value: 'row-1',
      renderId: 4,
      outcome: 'handled',
      at: 3,
    })
    expect(eventOf(file, 'bridge', 0)).toMatchObject({
      args: { key: REMOVED_TEXT },
      plugin: 'Storage',
      method: 'get',
    })
    expect(eventOf(file, 'bridge', 1)).toMatchObject({
      data: { value: REMOVED_TEXT },
      durationMs: 3,
    })
    // The failure message and a field these tools do not name (a code) stay.
    expect(eventOf(file, 'bridge', 2)).toMatchObject({
      error: 'Permission denied',
      code: 'PERMISSION_DENIED',
    })
    expect(eventOf(file, 'bridge', 3)).toMatchObject({ event: 'heartRate', data: { bpm: 0 } })
  })

  it('replaces the headers, the body and the query values of a request by their shape', () => {
    const file = createSessionFile(sampleSession(), { now: SAVED })
    const url = `https://${REMOVED_TEXT}@api.example.com/v1/items?user=${REMOVED_TEXT}&page=${REMOVED_TEXT}&${REMOVED_TEXT}#${REMOVED_TEXT}`
    expect(eventOf(file, 'request', 0)).toEqual({
      type: 'request',
      phase: 'request',
      id: 1,
      method: 'POST',
      url,
      headers: { 'Content-Type': REMOVED_TEXT, 'X-User': REMOVED_TEXT },
      body: REMOVED_TEXT,
      requestBytes: 22,
      at: 14,
    })
    // The failure, its kind and the policy's reason stay.
    expect(eventOf(file, 'request', 1)).toEqual({
      type: 'request',
      phase: 'response',
      id: 1,
      method: 'POST',
      url,
      error: 'blocked by network policy: host api.example.com is not in network.allow',
      code: 'BLOCKED',
      refused: 'host api.example.com is not in network.allow',
      durationMs: 1,
      at: 15,
    })
  })

  it('keeps the scheme, host, port and path of a URL and the names of its query', () => {
    expect(urlWithoutAppData('https://api.example.com:8443/v1/a?x=1&y=&=z&&w')).toBe(
      `https://api.example.com:8443/v1/a?x=${REMOVED_TEXT}&y=${REMOVED_TEXT}&${REMOVED_TEXT}&&${REMOVED_TEXT}`,
    )
    expect(urlWithoutAppData('https://api.example.com/plain')).toBe('https://api.example.com/plain')
    expect(urlWithoutAppData('https://api.example.com/a?#')).toBe('https://api.example.com/a?#')
    expect(urlWithoutAppData('/relative?token=t')).toBe(`/relative?token=${REMOVED_TEXT}`)
    expect(urlWithoutAppData(42)).toBe(0)
  })

  it('leaves the answers to plugin calls out, and keeps the failure tables and the marks of a call', () => {
    const tables = {
      type: 'failureTables',
      tables: [
        {
          plugin: 'Health',
          failures: [{ id: 'denied', code: 'PERMISSION_DENIED', message: 'No.', sites: ['dev'] }],
        },
      ],
      plugins: ['Health'],
      platform: 'dev',
      at: 1,
    }
    const answers = {
      type: 'pluginAnswers',
      answers: [
        {
          plugin: 'Health',
          method: 'start',
          answer: { kind: 'failure', failure: 'denied', params: { who: SECRET } },
          repeat: true,
          code: 'PERMISSION_DENIED',
          message: `No ${SECRET}.`,
        },
      ],
      at: 2,
    }
    const answered = {
      type: 'bridge',
      phase: 'response',
      plugin: 'Health',
      method: 'start',
      callbackId: 'c3',
      error: 'No.',
      code: 'PERMISSION_DENIED',
      simulated: true,
      at: 3,
    }
    expect(withoutAppData([tables, answers, answered])).toEqual([tables, answered])
    // A part of a scenario's result holds its screens and calls: left out too.
    const result = { type: 'test', run: 'r1', part: 0, of: 1, text: `{"title":"${SECRET}"}`, at: 2 }
    expect(withoutAppData([tables, result])).toEqual([tables])
    // A record of a recording holds the answers the app received: left out too.
    const record = { type: 'record', seq: 1, text: `{"enter":["s:${SECRET}"]}`, at: 2 }
    expect(withoutAppData([tables, record])).toEqual([tables])
    const session = createSession()
    session.pushAll([tables, answers, { ...answers, at: 4 }])
    expect(session.events().map(event => [event.type, event.at])).toEqual([
      ['failureTables', 1],
      ['pluginAnswers', 4],
    ])
    expect(createSessionFile(session, { includeAppData: true }).events).toHaveLength(2)
  })

  it('keeps hello, logs and errors as they were, and keeps only the type and time of an unknown event', () => {
    const session = sampleSession()
    const file = createSessionFile(session, { now: SAVED })
    const original = session.events()
    for (const type of ['hello', 'log', 'error']) {
      expect(eventOf(file, type)).toEqual(original.find(event => event.type === type))
    }
    expect(eventOf(file, 'fetch')).toEqual({ type: 'fetch', url: REMOVED_TEXT, status: 0, at: 13 })
  })

  it('removes the text of screens and keeps their structure', () => {
    const file = createSessionFile(sampleSession(), { now: SAVED })
    const payload = eventOf(file, 'render').payload as Record<string, unknown>
    const screen = payload.screen as { title: string; body: Record<string, unknown>[] }
    expect(payload).toMatchObject({
      version: 1,
      canGoBack: true,
      renderId: 4,
      depth: 1,
      theme: { accent: '#33aaff' },
    })
    expect(screen.title).toBe(REMOVED_TEXT)
    const byType = (type: string, index = 0) =>
      screen.body.filter(node => node.type === type)[index]
    expect(byType('text')).toEqual({
      type: 'text',
      value: REMOVED_TEXT,
      role: 'title',
      color: 'accent',
    })
    expect(byType('metric')).toEqual({
      type: 'metric',
      label: REMOVED_TEXT,
      value: REMOVED_TEXT,
      unit: REMOVED_TEXT,
      color: 'positive',
      dimmed: 'placeholder',
    })
    expect(byType('progressRing')).toEqual({
      type: 'progressRing',
      value: 0,
      label: REMOVED_TEXT,
      color: 'warning',
      dimmed: 'hide',
    })
    expect(byType('list')).toEqual({
      type: 'list',
      items: [
        { id: 'row-1', label: REMOVED_TEXT, detail: REMOVED_TEXT, icon: 'location' },
        { id: 'row-2', label: REMOVED_TEXT },
      ],
      onSelect: 'h1',
    })
    expect(byType('button')).toEqual({
      type: 'button',
      label: REMOVED_TEXT,
      role: 'destructive',
      onTap: 'h2',
      icon: 'close',
    })
    expect(byType('toggle')).toEqual({
      type: 'toggle',
      label: REMOVED_TEXT,
      value: false,
      onChange: 'h3',
    })
    const card = byType('card') as { key: string; body: Record<string, unknown>[] }
    expect(card.key).toBe('key-1')
    // A key inside a handler id gets the same stand-in as the node's key.
    expect(card.body[1]).toEqual({
      type: 'button',
      label: REMOVED_TEXT,
      role: 'primary',
      onTap: 'k:key-1/key-2#onTap',
      primaryAction: true,
      key: 'key-2',
    })
    expect(byType('image')).toEqual({
      type: 'image',
      src: 'assets/route.png',
      alt: REMOVED_TEXT,
      height: 80,
      fit: 'cover',
      radius: 12,
    })
    expect(byType('slider')).toMatchObject({
      value: 0,
      min: 0,
      max: 1,
      step: 0.1,
      label: REMOVED_TEXT,
      onChange: 'k:key-4#onChange',
      key: 'key-4',
    })
    expect(byType('stepper')).toMatchObject({
      value: 0,
      min: 0,
      max: 10,
      step: 1,
      unit: REMOVED_TEXT,
    })
    expect(byType('chip', 0)).toEqual({
      type: 'chip',
      label: REMOVED_TEXT,
      selected: true,
      icon: 'heart',
      onTap: 'h5',
    })
    // The value of a picker keeps the stand-in of its option, or becomes the lowest number.
    const sport = byType('picker', 0) as { options: { id: string }[]; value: string }
    expect(sport).toMatchObject({
      label: REMOVED_TEXT,
      options: [{ label: REMOVED_TEXT }, { label: REMOVED_TEXT }],
    })
    expect(sport.options.map(option => option.id)).toContain(sport.value)
    expect(sport.value).not.toBe('swim')
    // A group keeps its structure; its separator becomes one fixed character.
    expect(byType('pickerGroup')).toMatchObject({ label: REMOVED_TEXT, separator: '-' })
    expect(byType('picker', 1)).toMatchObject({
      label: REMOVED_TEXT,
      min: 0,
      max: 59,
      minDigits: 2,
      unit: REMOVED_TEXT,
      wrap: true,
      value: '0',
    })
  })

  it('replaces the separator of a picker group by one fixed character', () => {
    const picker = { type: 'picker', label: 'H', min: 0, max: 23, value: '1', onChange: 'h1' }
    const [render] = withoutAppData([
      {
        type: 'render',
        screenId: 's',
        renderId: 1,
        depth: 0,
        payload: {
          version: 1,
          canGoBack: false,
          renderId: 1,
          depth: 0,
          screen: {
            type: 'screen',
            body: [{ type: 'pickerGroup', label: 'Time', separator: 'h', body: [picker, picker] }],
          },
        },
        durationMs: 0,
        bytes: 0,
        at: 1,
      },
    ])
    const group = (render.payload as { screen: { body: Record<string, unknown>[] } }).screen.body[0]
    expect(group.separator).toBe(REMOVED_SEPARATOR)
    expect(validatePayload(render.payload)).toEqual([])
  })

  it.each(['all-nodes.json', 'workouts-home.json'])(
    'keeps %s a valid payload with the same outline',
    name => {
      const payload = fixture(name)
      const [render] = withoutAppData([
        {
          type: 'render',
          screenId: 's',
          renderId: 1,
          depth: 0,
          payload,
          durationMs: 0,
          bytes: 0,
          at: 1,
        },
      ])
      const redacted = render.payload
      expect(validatePayload(redacted)).toEqual(validatePayload(payload))
      const outline = (tree: TreeNode | null): unknown[] => {
        const rows: unknown[] = []
        const walk = (node: TreeNode): void => {
          rows.push([
            node.type,
            node.path.replace(/k:[^.]+/g, 'k:*'),
            node.children.length,
            node.action?.handlerId.replace(/^k:.*#/, 'k:*#'),
          ])
          node.children.forEach(walk)
        }
        if (tree) walk(tree)
        return rows
      }
      expect(outline(buildTree(redacted, 1)).length).toBeGreaterThan(3)
      expect(outline(buildTree(redacted, 1))).toEqual(outline(buildTree(payload, 1)))
    },
  )

  it('replaces the keys in a handler id of an action as on the screen', () => {
    const [action] = withoutAppData([
      { type: 'action', handlerId: 'k:a%2Fb/c#onTap', value: 'true', outcome: 'handled', at: 1 },
    ])
    expect(action).toEqual({
      type: 'action',
      handlerId: 'k:key-1/key-2#onTap',
      value: REMOVED_TEXT,
      outcome: 'handled',
      at: 1,
    })
  })

  it('gives the same stand-in to the same key in every render, and another to another key', () => {
    const render = (keys: string[], at: number) => ({
      type: 'render',
      screenId: 's',
      renderId: at,
      depth: 0,
      durationMs: 0,
      bytes: 0,
      at,
      payload: {
        version: 1,
        canGoBack: false,
        renderId: at,
        depth: 0,
        screen: { type: 'screen', body: keys.map(key => ({ type: 'text', value: key, key })) },
      },
    })
    const events = withoutAppData([render(['a', 'b'], 1), render(['b', 'c'], 2)])
    const keys = events.map(event =>
      (event.payload as { screen: { body: { key: string }[] } }).screen.body.map(node => node.key),
    )
    expect(keys).toEqual([
      ['key-1', 'key-2'],
      ['key-2', 'key-3'],
    ])
  })

  it('makes a node of a type the schema does not know into its shape, with types and handlers kept', () => {
    const [render] = withoutAppData([
      {
        type: 'render',
        at: 1,
        payload: {
          screen: {
            type: 'screen',
            body: [
              {
                type: 'later',
                title: SECRET,
                size: 3,
                body: [{ type: 'text', value: SECRET, onTap: 'h9' }],
              },
            ],
            extra: { note: SECRET },
          },
        },
      },
    ])
    expect(render.payload).toEqual({
      screen: {
        type: 'screen',
        body: [
          {
            type: 'later',
            title: REMOVED_TEXT,
            size: 0,
            body: [{ type: 'text', value: REMOVED_TEXT, onTap: 'h9' }],
          },
        ],
        extra: { note: REMOVED_TEXT },
      },
    })
  })

  it('includes app data when asked', () => {
    const session = sampleSession()
    const file = createSessionFile(session, { includeAppData: true, now: SAVED })
    expect(file.appData).toBe('included')
    expect(file.events).toEqual(JSON.parse(JSON.stringify(session.events())))
  })

  it('keeps the source positions the host answered, once each', () => {
    const file = createSessionFile(sampleSession(), { now: SAVED })
    expect(file.frames).toEqual([
      { file: SCRIPT, line: 2171, column: 9, resolved: MAPPED },
      { file: SCRIPT, line: 40, column: 3, resolved: null },
    ])
    expect(frameTable(createSession().snapshot)).toEqual([])
  })

  it('names a session after its app and a file after the name and the time', () => {
    const session = sampleSession()
    expect(defaultSessionName(session.snapshot)).toBe('com.example.workouts on watchos')
    expect(defaultSessionName(createSession().snapshot)).toBe('wear.js session')
    const file = createSessionFile(session, { now: SAVED })
    expect(file.name).toBe('com.example.workouts on watchos')
    expect(sessionFileName(file)).toBe(
      'com-example-workouts-on-watchos-20261205T101530.wear-session.json',
    )
    expect(sessionFileName({ name: '***', savedAt: file.savedAt })).toBe(
      'session-20261205T101530.wear-session.json',
    )
  })

  it('refuses a file of another version, or one that is not a session file, with one sentence', () => {
    const file = createSessionFile(sampleSession(), { now: SAVED })
    expect(parseSessionFile(JSON.stringify({ ...file, version: 2 }))).toEqual({
      ok: false,
      message:
        'This session file has version 2; these tools open version 1. Open it with the wear.js tools that saved it.',
    })
    expect(parseSessionFile('{"format":')).toEqual({
      ok: false,
      message: 'This file is not a wear.js session file. It is not JSON.',
    })
    expect(parseSessionFile('{"name":"x"}')).toEqual({
      ok: false,
      message: 'This file is not a wear.js session file.',
    })
    expect(readSessionFile({ format: SESSION_FILE_FORMAT, version: 1 })).toEqual({
      ok: false,
      message: 'This session file has no list of events.',
    })
  })

  it('leaves out events and frames of another shape when reading', () => {
    const result = readSessionFile({
      format: SESSION_FILE_FORMAT,
      version: 1,
      name: '',
      events: [
        { type: 'log', level: 'info', message: 'kept', at: 1 },
        { type: 'log' },
        'text',
        null,
      ],
      frames: [{ file: 'a', line: 1, resolved: null }, { file: 'b' }],
    })
    if (!result.ok) throw new Error(result.message)
    expect(result.file.name).toBe('Session')
    expect(result.file.savedAt).toBe('')
    expect(result.file.appData).toBe('removed')
    expect(result.file.events).toHaveLength(1)
    expect(result.file.frames).toEqual([{ file: 'a', line: 1, resolved: null }])
  })
})

/**
 * Every event type of the developer-tools protocol and its fields, read from
 * the source: the interfaces in the `DevtoolsEvent` union, with the fields of
 * the interfaces they extend.
 */
function protocolEvents(): Map<string, string[]> {
  const file = path.join(__dirname, '..', '..', '..', 'core', 'src', 'devtools', 'protocol.ts')
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest)
  const interfaces = new Map<string, ts.InterfaceDeclaration>()
  let union: string[] = []
  for (const statement of source.statements) {
    if (ts.isInterfaceDeclaration(statement)) {
      interfaces.set(statement.name.text, statement)
    } else if (
      ts.isTypeAliasDeclaration(statement) &&
      statement.name.text === 'DevtoolsEvent' &&
      ts.isUnionTypeNode(statement.type)
    ) {
      union = statement.type.types.map(member => member.getText(source))
    }
  }
  const fieldsOf = (name: string): ts.PropertySignature[] => {
    const declaration = interfaces.get(name)
    if (!declaration) {
      throw new Error(`protocol.ts has no interface ${name}`)
    }
    const inherited = (declaration.heritageClauses ?? []).flatMap(clause =>
      clause.types.flatMap(type => fieldsOf(type.expression.getText(source))),
    )
    return [...inherited, ...declaration.members.filter(ts.isPropertySignature)]
  }
  const events = new Map<string, string[]>()
  for (const name of union) {
    const fields = fieldsOf(name)
    const type = fields.find(field => field.name.getText(source) === 'type')?.type
    if (!type || !ts.isLiteralTypeNode(type) || !ts.isStringLiteral(type.literal)) {
      throw new Error(`${name} has no string literal type`)
    }
    events.set(
      type.literal.text,
      fields.map(field => field.name.getText(source)),
    )
  }
  return events
}

describe('a rule for every field of the protocol', () => {
  const events = protocolEvents()

  it('reads the event types of the protocol', () => {
    expect([...events.keys()]).toEqual(
      expect.arrayContaining([
        'hello',
        'render',
        'bridge',
        'failureTables',
        'pluginAnswers',
        'test',
        'record',
      ]),
    )
  })

  it('has a rule for every field of every event type, or leaves the type out', () => {
    const missing: string[] = []
    for (const [type, fields] of events) {
      if (LEFT_OUT_EVENT_TYPES.has(type)) {
        continue
      }
      const rules = EVENT_FIELD_RULES[type]
      for (const field of fields) {
        if (!rules || !(field in rules)) {
          missing.push(`${type}.${field}`)
        }
      }
    }
    expect(missing).toEqual([])
  })

  it('has no rule for a type or a field the protocol does not have', () => {
    const stale: string[] = []
    for (const [type, rules] of Object.entries(EVENT_FIELD_RULES)) {
      const fields = events.get(type)
      for (const field of Object.keys(rules)) {
        if (!fields?.includes(field)) {
          stale.push(`${type}.${field}`)
        }
      }
    }
    for (const type of LEFT_OUT_EVENT_TYPES) {
      if (!events.has(type)) {
        stale.push(type)
      }
    }
    expect(stale).toEqual([])
  })

  it('leaves out a field it has no rule for, unless app data is included', () => {
    const later = {
      type: 'bridge',
      phase: 'response',
      plugin: 'Storage',
      method: 'get',
      callbackId: 'c1',
      data: { value: SECRET },
      origin: SECRET,
      at: 1,
    }
    const [saved] = withoutAppData([later])
    expect(saved).toEqual({
      type: 'bridge',
      phase: 'response',
      plugin: 'Storage',
      method: 'get',
      callbackId: 'c1',
      data: { value: REMOVED_TEXT },
      at: 1,
    })
    const [navigation] = withoutAppData([
      {
        type: 'navigation',
        stack: [{ screenId: 'home', params: { id: SECRET }, title: SECRET }],
        reason: 'push',
        at: 2,
      },
    ])
    expect(navigation.stack).toEqual([{ screenId: 'home', params: { id: REMOVED_TEXT } }])
    const session = createSession()
    session.push(later)
    expect(createSessionFile(session, { includeAppData: true }).events).toEqual([later])
  })
})

describe('shapeOf', () => {
  it('keeps structure and nothing else', () => {
    expect(shapeOf({ a: 'x', b: [1, true, null], c: { d: 2.5 } })).toEqual({
      a: REMOVED_TEXT,
      b: [0, false, null],
      c: { d: 0 },
    })
    expect(shapeOf(undefined)).toBeUndefined()
  })
})
