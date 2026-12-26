import type { DevtoolsEvent } from '@wearjs/core/devtools'
import {
  ACTIVITY_FILTERS,
  activityCounts,
  activityItems,
  activityListText,
  activityProblems,
  activityText,
  filterActivity,
} from './activity'
import { createSession } from './session'
import type { Session } from './types'

const play = (events: readonly unknown[]): Session => {
  const session = createSession()
  session.pushAll(events)
  return session
}
const call = (id: string, at: number, plugin = 'Storage', method = 'get'): DevtoolsEvent =>
  ({
    type: 'bridge',
    phase: 'request',
    plugin,
    method,
    callbackId: id,
    args: { key: 'k' },
    at,
  }) as DevtoolsEvent
const answer = (id: string, at: number, part: object = {}): DevtoolsEvent =>
  ({
    type: 'bridge',
    phase: 'response',
    plugin: 'Storage',
    method: 'get',
    callbackId: id,
    durationMs: 3,
    at,
    ...part,
  }) as DevtoolsEvent
const render = (renderId: number, body: unknown[], at = 1): DevtoolsEvent =>
  ({
    type: 'render',
    screenId: 'home',
    renderId,
    depth: 0,
    payload: { version: 1, renderId, depth: 0, screen: { type: 'screen', title: 'T', body } },
    durationMs: 1,
    bytes: 1,
    at,
  }) as DevtoolsEvent
const tap = (at: number, part: object = {}): DevtoolsEvent =>
  ({
    type: 'action',
    handlerId: 'h1',
    renderId: 1,
    outcome: 'handled',
    at,
    ...part,
  }) as DevtoolsEvent
const log = (message: string, at: number, level = 'info'): DevtoolsEvent =>
  ({ type: 'log', level, message, at }) as DevtoolsEvent
const button = { type: 'button', label: 'Load plan', onTap: 'h1' }

const titles = (session: Session): string[] =>
  activityItems(session.snapshot).map(item => `${item.kind} ${item.title}`)

describe('activityItems', () => {
  it('puts every kind on one line of time, newest first', () => {
    const session = play([
      render(1, [button]),
      call('a', 10),
      answer('a', 13),
      {
        type: 'request',
        phase: 'request',
        id: 1,
        method: 'GET',
        url: 'https://a.test/x?q=1',
        at: 20,
      },
      { type: 'bridge', phase: 'event', plugin: 'Health', event: 'sample', data: {}, at: 30 },
      log('hello', 40),
      tap(50, { startedAt: 50 }),
    ])
    expect(titles(session)).toEqual([
      'tap Load plan',
      'log hello',
      'event Health.sample',
      'request GET a.test/x',
      'call Storage.get',
    ])
  })

  it('keeps the order of arrival when the times are equal', () => {
    const session = play([log('one', 5), call('a', 5), log('two', 5)])
    expect(titles(session)).toEqual(['log two', 'call Storage.get', 'log one'])
  })

  it('puts a tap before what its handler did, and after what came earlier', () => {
    // The app reports an action when its handler returned.
    const session = play([
      render(1, [button]),
      log('earlier', 90),
      call('a', 100),
      log('from the handler', 101),
      tap(102, { startedAt: 100 }),
      log('later', 103),
    ])
    expect(titles(session)).toEqual([
      'log later',
      'log from the handler',
      'call Storage.get',
      'tap Load plan',
      'log earlier',
    ])
    // The times read in the same order.
    const times = activityItems(session.snapshot).map(item => item.at)
    expect(times).toEqual([103, 101, 100, 100, 90])
  })

  it('leaves a tap where it arrived when the app does not say when it started', () => {
    const session = play([render(1, [button]), call('a', 100), tap(102)])
    expect(titles(session)).toEqual(['tap Load plan', 'call Storage.get'])
  })

  it('names a tap by the render it came from, also after a newer render', () => {
    const session = play([
      render(1, [button]),
      render(2, [{ ...button, label: 'Reload plan' }]),
      tap(5),
      tap(6, { renderId: 2 }),
      tap(7, { renderId: 9 }),
      tap(8, { handlerId: '__back', outcome: 'back' }),
    ])
    expect(titles(session)).toEqual(['tap Back', 'tap h1', 'tap Reload plan', 'tap Load plan'])
  })

  it('names the row of a list whose rows share a handler', () => {
    const list = {
      type: 'list',
      onSelect: 'h1',
      items: [
        { id: 'run', label: 'Run' },
        { id: 'swim', label: 'Swim' },
      ],
    }
    const session = play([render(1, [list]), tap(5, { value: 'swim' })])
    expect(session.snapshot.actions[0].label).toBe('Swim')
  })

  it('says what became of a call, a request and a tap', () => {
    const session = play([
      call('a', 1),
      answer('a', 2, { error: 'no', code: 'PERMISSION_DENIED', simulated: true }),
      call('b', 3),
      { type: 'request', phase: 'request', id: 1, method: 'GET', url: 'https://b.test/', at: 4 },
      {
        type: 'request',
        phase: 'response',
        id: 1,
        method: 'GET',
        url: 'https://b.test/',
        error: 'blocked by network policy: host b.test is not in network.allow',
        code: 'BLOCKED',
        refused: 'host b.test is not in network.allow',
        at: 5,
      },
      tap(6, { outcome: 'dropped-stale' }),
      tap(7, { outcome: 'error' }),
    ])
    const seen = activityItems(session.snapshot).map(item => [item.status, item.tone, item.code])
    expect(seen).toEqual([
      ['The handler threw', 'problem', undefined],
      ['Dropped: the render it came from is gone', 'warn', undefined],
      ['Refused', 'problem', 'BLOCKED'],
      ['Waiting', 'none', undefined],
      ['Failed', 'problem', 'PERMISSION_DENIED'],
    ])
    expect(activityItems(session.snapshot).at(-1)?.answeredBy).toBe('tools')
    expect(activityProblems(session.snapshot)).toBe(3)
  })

  it('warns about a call that waits longer than the threshold', () => {
    const session = play([call('a', 0), log('x', 6000)])
    expect(activityItems(session.snapshot)[1]).toMatchObject({ pending: true, tone: 'warn' })
  })

  it("leaves out the runtime's own traffic, but not its failures", () => {
    const session = play([
      call('r1', 1, 'Ui', 'render'),
      answer('r1', 2, { plugin: 'Ui', method: 'render' }),
      { type: 'bridge', phase: 'event', plugin: 'Ui', event: 'action', data: {}, at: 3 },
      {
        type: 'bridge',
        phase: 'event',
        plugin: 'Ui',
        event: 'display',
        data: { state: 'dimmed' },
        at: 4,
      },
      {
        type: 'bridge',
        phase: 'event',
        plugin: 'Ui',
        event: 'lifecycle',
        data: { phase: 'inactive' },
        at: 5,
      },
      call('r2', 6, 'Ui', 'render'),
      answer('r2', 7, { plugin: 'Ui', method: 'render', error: 'bad payload' }),
    ])
    expect(titles(session)).toEqual([
      'call Ui.render',
      'event App is inactive',
      'event Screen dimmed',
    ])
  })

  it('moves a repeated log to its latest occurrence', () => {
    const session = play([log('tick', 1), log('tick', 2), call('a', 3), log('tick', 4)])
    const [first, second] = activityItems(session.snapshot)
    expect(first).toMatchObject({ title: 'tick', count: 3, at: 4 })
    expect(second.kind).toBe('call')
  })
})

describe('filterActivity', () => {
  const session = play([
    render(1, [button]),
    call('a', 1),
    answer('a', 2),
    call('b', 3, 'Health', 'readHeartRate'),
    log('careful', 4, 'warn'),
    log('broken', 5, 'error'),
    tap(6),
  ])
  const items = activityItems(session.snapshot)

  it('filters by kind, by what stands out and by what is waiting', () => {
    const shown = (filter: Parameters<typeof filterActivity>[1]): string[] =>
      filterActivity(items, filter).map(item => item.title)
    expect(shown('all')).toHaveLength(5)
    expect(shown('call')).toEqual(['Health.readHeartRate', 'Storage.get'])
    expect(shown('problem')).toEqual(['broken'])
    expect(shown('warn')).toEqual(['careful'])
    expect(shown('pending')).toEqual(['Health.readHeartRate'])
  })

  it('looks for the text in titles, codes, errors and addresses', () => {
    expect(filterActivity(items, 'all', ' heartrate ').map(item => item.title)).toEqual([
      'Health.readHeartRate',
    ])
    expect(filterActivity(items, 'tap', 'storage')).toEqual([])
  })

  it('counts what each filter shows', () => {
    const counts = activityCounts(items)
    for (const { id } of ACTIVITY_FILTERS) {
      expect(counts[id]).toBe(filterActivity(items, id).length)
    }
  })
})

describe('activityText', () => {
  it('writes an item with everything the details show', () => {
    const session = play([
      call('a', 0),
      answer('a', 3, { error: 'no key', code: 'INVALID_ARGUMENT' }),
    ])
    const text = activityText(activityItems(session.snapshot)[0])
    expect(text).toMatch(
      /^\d\d:\d\d:\d\d\.\d{3} {2}Call {2}Storage\.get {2}Failed {2}INVALID_ARGUMENT {2}3 ms\n/,
    )
    expect(text).toContain('Arguments: {\n  "key": "k"\n}')
    expect(text).toContain('Error: no key')
  })

  it('writes a list oldest first', () => {
    const session = play([log('one', 1), log('two', 2)])
    const lines = activityListText(activityItems(session.snapshot)).split('\n')
    expect(lines.map(line => line.split('  ').at(-1))).toEqual(['one', 'two'])
  })
})
