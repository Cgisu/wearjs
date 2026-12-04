import {
  bridgeErrorCount,
  bridgeEventNames,
  bridgePlugins,
  callStatus,
  emitEventCommand,
  filterCalls,
  isSlowPending,
  pendingAge,
  slowestCalls,
} from './bridge'
import type { BridgeCall, BridgeNativeEvent } from './types'

const call = (
  id: string,
  plugin: string,
  method: string,
  extra: Partial<BridgeCall> = {},
): BridgeCall => ({
  id,
  plugin,
  method,
  pending: false,
  at: 0,
  ...extra,
})

const calls: BridgeCall[] = [
  call('1', 'Storage', 'set', { durationMs: 12, at: 1 }),
  call('2', 'Storage', 'get', { error: 'storage unavailable', durationMs: 40, at: 2 }),
  call('3', 'Phone', 'ping', { pending: true, at: 3 }),
  call('4', 'Health', 'start', { durationMs: 900, at: 4 }),
]

const events: BridgeNativeEvent[] = [
  { id: 1, plugin: 'Health', event: 'heartRate', at: 1 },
  { id: 2, plugin: 'Phone', event: 'message', at: 2 },
  { id: 3, plugin: 'Health', event: 'steps', at: 3 },
  { id: 4, plugin: 'Health', event: 'heartRate', at: 4 },
]

describe('call status', () => {
  it('is pending, error or ok', () => {
    expect(calls.map(callStatus)).toEqual(['ok', 'error', 'pending', 'ok'])
    expect(bridgeErrorCount(calls)).toBe(1)
  })
})

describe('plugins and event names', () => {
  it('lists plugins in first-seen order across calls and events', () => {
    expect(bridgePlugins(calls, events)).toEqual(['Storage', 'Phone', 'Health'])
    expect(bridgePlugins([], [])).toEqual([])
  })

  it('lists event names, optionally for one plugin', () => {
    expect(bridgeEventNames(events)).toEqual(['heartRate', 'message', 'steps'])
    expect(bridgeEventNames(events, 'Health')).toEqual(['heartRate', 'steps'])
    expect(bridgeEventNames(events, 'Nope')).toEqual([])
  })
})

describe('filterCalls', () => {
  it('returns newest first without a filter', () => {
    expect(filterCalls(calls).map(c => c.id)).toEqual(['4', '3', '2', '1'])
    expect(calls.map(c => c.id)).toEqual(['1', '2', '3', '4'])
  })

  it('filters by plugin set', () => {
    expect(filterCalls(calls, { plugins: new Set(['Storage']) }).map(c => c.id)).toEqual(['2', '1'])
    expect(filterCalls(calls, { plugins: new Set(['Storage', 'Phone']) }).map(c => c.id)).toEqual([
      '3',
      '2',
      '1',
    ])
    expect(filterCalls(calls, { plugins: new Set() })).toHaveLength(4)
  })

  it('filters by text on plugin.method, status and error, ignoring case', () => {
    expect(filterCalls(calls, { text: 'storage.get' }).map(c => c.id)).toEqual(['2'])
    expect(filterCalls(calls, { text: ' PING ' }).map(c => c.id)).toEqual(['3'])
    expect(filterCalls(calls, { text: 'pending' }).map(c => c.id)).toEqual(['3'])
    expect(filterCalls(calls, { text: 'unavailable' }).map(c => c.id)).toEqual(['2'])
    expect(filterCalls(calls, { text: 'error' }).map(c => c.id)).toEqual(['2'])
  })

  it('filters by the code of a failure', () => {
    const withCode = [
      ...calls,
      call('5', 'Health', 'readHeartRate', {
        error: 'Health.readHeartRate failed: busy',
        code: 'NATIVE_ERROR',
      }),
    ]
    expect(filterCalls(withCode, { text: 'native_error' }).map(c => c.id)).toEqual(['5'])
  })

  it('combines both filters', () => {
    expect(
      filterCalls(calls, { plugins: new Set(['Storage']), text: 'set' }).map(c => c.id),
    ).toEqual(['1'])
    expect(filterCalls(calls, { plugins: new Set(['Phone']), text: 'set' })).toEqual([])
  })
})

describe('slow pending calls', () => {
  const pending = call('p', 'Phone', 'ping', { pending: true, at: 1000 })

  it('is slow only after the threshold, strictly, against the newest event time', () => {
    expect(pendingAge(pending, 6000)).toBe(5000)
    expect(isSlowPending(pending, 6000)).toBe(false)
    expect(isSlowPending(pending, 6001)).toBe(true)
    expect(isSlowPending(pending, 1000)).toBe(false)
  })

  it('takes the threshold as an option', () => {
    expect(isSlowPending(pending, 1600, 500)).toBe(true)
    expect(isSlowPending(pending, 1500, 500)).toBe(false)
  })

  it('never flags a settled call or measures a negative age', () => {
    expect(isSlowPending({ ...pending, pending: false }, 99999)).toBe(false)
    expect(pendingAge(pending, 0)).toBe(0)
  })
})

describe('slowestCalls', () => {
  it('lists settled calls with a duration, longest first, up to the limit', () => {
    expect(slowestCalls(calls).map(c => c.id)).toEqual(['4', '2', '1'])
    expect(slowestCalls(calls, 2).map(c => c.id)).toEqual(['4', '2'])
    expect(slowestCalls(calls, 0)).toEqual([])
    expect(slowestCalls([call('x', 'A', 'b')])).toEqual([])
  })
})

describe('emitEventCommand', () => {
  it('requires a plugin and an event name', () => {
    expect(emitEventCommand(' ', 'e', '').ok).toBe(false)
    expect(emitEventCommand('Health', ' ', '').ok).toBe(false)
  })

  it('omits data when none is typed and validates it otherwise', () => {
    expect(emitEventCommand(' Health ', ' heartRate ', '')).toEqual({
      ok: true,
      value: { type: 'emitPluginEvent', plugin: 'Health', event: 'heartRate' },
    })
    expect(emitEventCommand('Health', 'heartRate', '{"bpm":71}')).toEqual({
      ok: true,
      value: { type: 'emitPluginEvent', plugin: 'Health', event: 'heartRate', data: { bpm: 71 } },
    })
    expect(emitEventCommand('Health', 'heartRate', '0')).toMatchObject({
      ok: true,
      value: { data: 0 },
    })
    expect(emitEventCommand('Health', 'heartRate', '{bpm').ok).toBe(false)
  })
})
