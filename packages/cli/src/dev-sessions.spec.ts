import { WEAR_VERSIONS } from '@wearjs/core'
import { isDevtoolsCommand, isDevtoolsEvent } from '@wearjs/core/devtools'
import { compatibilityOf } from '@wearjs/devtools/model'
import { SCHEMA_VERSION } from '@wearjs/ui/schema'
import {
  createSessionRegistry,
  devtoolsMismatchMessage,
  isCommand,
  isEvent,
  parseHello,
} from './commands/dev-sessions'
import type { HelloInfo, RegistryOptions, SessionSummary } from './commands/dev-sessions'

const info = (clientId = 'c1', extra: Partial<HelloInfo> = {}): HelloInfo => ({
  clientId,
  platform: 'watchos',
  protocolVersion: 1,
  ...extra,
})
const ev = (n: number): { type: string; at: number; n: number } => ({ type: 'log', at: n, n })

describe('session registry', () => {
  let clock = 1000
  let counter = 0
  const make = (options: RegistryOptions = {}) =>
    createSessionRegistry({
      now: () => clock,
      newId: () => `s${++counter}`,
      ...options,
    })

  beforeEach(() => {
    clock = 1000
    counter = 0
    jest.useFakeTimers()
  })
  afterEach(() => jest.useRealTimers())

  it('creates a connected session on hello', () => {
    const registry = make()
    const session = registry.hello(info('c1', { appId: 'com.example', name: 'Series 9' }))
    expect(session).toEqual({
      id: 's1',
      platform: 'watchos',
      appId: 'com.example',
      name: 'Series 9',
      protocolVersion: 1,
      connectedAt: 1000,
      lastSeenAt: 1000,
      status: 'connected',
    })
    expect(registry.list()).toEqual([session])
    expect(registry.has('s1')).toBe(true)
    expect(registry.has('nope')).toBe(false)
    registry.close()
  })

  it('gives a relaunched client its session back with the buffer and queue cleared', () => {
    const registry = make()
    const first = registry.hello(info('c1'))
    registry.pushEvents(first.id, [ev(1), ev(2)])
    registry.sendCommand(first.id, { type: 'back' })
    const ended = jest.fn()
    registry.subscribeEvents(first.id, () => undefined, { onEnd: ended })
    clock = 5000
    const second = registry.hello(info('c1', { name: 'Relaunched' }))
    expect(second.id).toBe(first.id)
    expect(second.name).toBe('Relaunched')
    expect(second.connectedAt).toBe(5000)
    expect(registry.list()).toHaveLength(1)
    expect(registry.stats(first.id)).toMatchObject({ buffered: 0, queued: 0 })
    expect(ended).toHaveBeenCalledTimes(1)
    expect(registry.hello(info('c2')).id).toBe('s2')
    registry.close()
  })

  it('bounds the event buffer and counts what it drops', () => {
    const registry = make({ maxEvents: 3 })
    const { id } = registry.hello(info())
    expect(registry.pushEvents(id, [ev(1), ev(2), ev(3), ev(4), ev(5)])).toEqual({
      accepted: 5,
      invalid: 0,
    })
    expect(registry.stats(id)).toMatchObject({ buffered: 3, droppedEvents: 2 })
    const seen: number[] = []
    registry.subscribeEvents(id, event => seen.push((event as { n: number }).n))
    expect(seen).toEqual([3, 4, 5])
    registry.close()
  })

  it('bounds the command queue', async () => {
    const registry = make({ maxCommands: 2 })
    const { id } = registry.hello(info())
    for (const handlerId of ['a', 'b', 'c']) {
      expect(registry.sendCommand(id, { type: 'dispatchAction', handlerId })).toBe('queued')
    }
    expect(registry.stats(id)).toMatchObject({ queued: 2, droppedCommands: 1 })
    expect(await registry.takeCommands(id, 0)).toEqual([
      { type: 'dispatchAction', handlerId: 'b' },
      { type: 'dispatchAction', handlerId: 'c' },
    ])
    registry.close()
  })

  it('drops invalid events and commands without throwing', () => {
    const registry = make()
    const { id } = registry.hello(info())
    expect(
      registry.pushEvents(id, [ev(1), null, 'x', { type: 1, at: 1 }, { type: 'log' }, 4]),
    ).toEqual({ accepted: 1, invalid: 5 })
    expect(registry.sendCommand(id, { nope: true })).toBe('invalid')
    expect(registry.sendCommand(id, null)).toBe('invalid')
    expect(registry.sendCommand('missing', { type: 'back' })).toBe('unknown')
    expect(registry.pushEvents('missing', [ev(1)])).toBeUndefined()
    expect(registry.stats(id)).toMatchObject({ buffered: 1, invalidEvents: 5, invalidCommands: 2 })
    registry.close()
  })

  it('lists a session of another developer-tools protocol but delivers no command to it', async () => {
    const registry = make()
    const other = registry.hello(info('old', { protocolVersion: WEAR_VERSIONS.devtools + 1 }))
    const same = registry.hello(info('new', { protocolVersion: WEAR_VERSIONS.devtools }))
    expect(registry.list().map(session => session.id)).toEqual([other.id, same.id])
    expect(registry.sendCommand(other.id, { type: 'back' })).toBe('incompatible')
    expect(registry.sendCommand(same.id, { type: 'back' })).toBe('queued')
    expect(registry.stats(other.id)).toMatchObject({ queued: 0, invalidCommands: 0 })
    expect(await registry.takeCommands(other.id, 0)).toEqual([])
    // A malformed command stays invalid whatever the protocol.
    expect(registry.sendCommand(other.id, { nope: true })).toBe('invalid')
    registry.close()
  })

  it("answers a refused command with the inspector's own banner text", () => {
    const app = WEAR_VERSIONS.devtools + 1
    const banner = compatibilityOf(app, SCHEMA_VERSION)
    expect(banner.ok).toBe(false)
    expect(devtoolsMismatchMessage(app)).toBe(banner.ok ? '' : banner.message)
    expect(devtoolsMismatchMessage(app)).toBe(
      `This app speaks developer-tools protocol ${app}; these tools speak ${WEAR_VERSIONS.devtools}. ` +
        "Use the tools of the wear.js version the app was built with, or update the project's @wearjs packages and rebuild.",
    )
  })

  it('keeps a reported event out of the onEvent observer and hands it to subscribers', () => {
    const observed: unknown[] = []
    const registry = make({ onEvent: (_session, event) => observed.push(event) })
    const { id } = registry.hello(info())
    const seen: unknown[] = []
    registry.subscribeEvents(id, event => seen.push(event))
    const event = { type: 'error', at: 1, context: 'reload', name: 'ShellMismatch', message: 'm' }
    expect(registry.report(id, event)).toBe(true)
    expect(registry.report(id, { nope: true })).toBe(false)
    expect(registry.report('missing', event)).toBe(false)
    expect(seen).toEqual([event])
    expect(observed).toEqual([])
    expect(registry.stats(id)?.buffered).toBe(1)
    registry.close()
  })

  it('keeps the records of a recording out of the buffer, the subscribers and onEvent', () => {
    const observed: unknown[] = []
    const records: unknown[] = []
    const registry = make({
      onEvent: (_session, event) => observed.push(event),
      onRecord: (session, event, shell) => records.push([session.id, event, shell]),
    })
    const { id } = registry.hello({ ...info(), shell: '0123456789abcdef' })
    const seen: unknown[] = []
    registry.subscribeEvents(id, event => seen.push(event))
    const record = { type: 'record', at: 1, seq: 0, text: '{"format":1}' }
    const log = { type: 'log', at: 2, level: 'info', message: 'hi' }
    expect(registry.pushEvents(id, [record, log])).toEqual({ accepted: 2, invalid: 0 })
    expect(records).toEqual([[id, record, '0123456789abcdef']])
    expect(seen).toEqual([log])
    expect(observed).toEqual([log])
    expect(registry.stats(id)?.buffered).toBe(1)
    // Without a recording the records are dropped.
    const plain = make()
    const other = plain.hello(info())
    expect(plain.pushEvents(other.id, [record, record])).toEqual({ accepted: 2, invalid: 0 })
    expect(plain.stats(other.id)?.buffered).toBe(0)
    registry.close()
    plain.close()
  })

  it('agrees with the protocol guards of the core package', () => {
    const samples = [
      { type: 'log', at: 1 },
      { type: 'x', at: 'y' },
      { type: 'x' },
      { at: 1 },
      null,
      7,
      'str',
      [],
    ]
    for (const sample of samples) {
      expect(isEvent(sample)).toBe(isDevtoolsEvent(sample))
      expect(isCommand(sample)).toBe(isDevtoolsCommand(sample))
    }
  })

  describe('takeCommands', () => {
    it('resolves at once when commands are queued', async () => {
      const registry = make()
      const { id } = registry.hello(info())
      registry.sendCommand(id, { type: 'back' })
      expect(await registry.takeCommands(id, 5000)).toEqual([{ type: 'back' }])
      expect(registry.stats(id)?.queued).toBe(0)
      registry.close()
    })

    it('waits for a command and resolves when it arrives', async () => {
      const registry = make()
      const { id } = registry.hello(info())
      const pending = registry.takeCommands(id, 5000)
      registry.sendCommand(id, { type: 'back' })
      registry.sendCommand(id, { type: 'requestSnapshot' })
      expect(await pending).toEqual([{ type: 'back' }])
      expect(await registry.takeCommands(id, 0)).toEqual([{ type: 'requestSnapshot' }])
      registry.close()
    })

    it('resolves with an empty list when the wait ends', async () => {
      const registry = make()
      const { id } = registry.hello(info())
      const pending = registry.takeCommands(id, 5000)
      jest.advanceTimersByTime(4999)
      let settled = false
      void pending.then(() => {
        settled = true
      })
      await Promise.resolve()
      expect(settled).toBe(false)
      jest.advanceTimersByTime(1)
      expect(await pending).toEqual([])
      registry.close()
    })

    it('answers at once with an empty list for a zero wait', async () => {
      const registry = make()
      const { id } = registry.hello(info())
      expect(await registry.takeCommands(id, 0)).toEqual([])
      registry.close()
    })

    it('resolves a replaced waiter with an empty list', async () => {
      const registry = make()
      const { id } = registry.hello(info())
      const first = registry.takeCommands(id, 5000)
      const second = registry.takeCommands(id, 5000)
      expect(await first).toEqual([])
      registry.sendCommand(id, { type: 'back' })
      expect(await second).toEqual([{ type: 'back' }])
      registry.close()
    })

    it('releases a waiter whose signal aborts', async () => {
      const registry = make()
      const { id } = registry.hello(info())
      const controller = new AbortController()
      const pending = registry.takeCommands(id, 5000, controller.signal)
      controller.abort()
      expect(await pending).toEqual([])
      // The command is queued for the next poll, not lost to the dead waiter.
      registry.sendCommand(id, { type: 'back' })
      expect(registry.stats(id)?.queued).toBe(1)
      expect(await registry.takeCommands(id, 0, new AbortController().signal)).toEqual([
        { type: 'back' },
      ])
      registry.close()
    })

    it('gives null for an unknown session and settles every waiter on close', async () => {
      const registry = make()
      expect(await registry.takeCommands('missing', 0)).toBeNull()
      const a = registry.hello(info('a'))
      const b = registry.hello(info('b'))
      const waitA = registry.takeCommands(a.id, 60_000)
      const waitB = registry.takeCommands(b.id, 60_000)
      registry.close()
      expect(await waitA).toEqual([])
      expect(await waitB).toEqual([])
      expect(await registry.takeCommands(a.id, 1000)).toBeNull()
      expect(jest.getTimerCount()).toBe(0)
    })

    it('does not sweep a session while a poll is waiting', async () => {
      const registry = make({ removeMs: 1000 })
      const { id } = registry.hello(info())
      const pending = registry.takeCommands(id, 60_000)
      // A waiting poll is a sign of life, so it is never swept away mid-wait.
      clock += 5000
      registry.sweep()
      expect(registry.has(id)).toBe(true)
      registry.close()
      expect(await pending).toEqual([])
    })
  })

  describe('timing', () => {
    it('turns idle after 40 s without a request and recovers on the next one', () => {
      const registry = make()
      const changes: SessionSummary['status'][][] = []
      registry.subscribe(sessions => changes.push(sessions.map(s => s.status)))
      const { id } = registry.hello(info())
      clock += 39_999
      registry.sweep()
      expect(registry.get(id)?.status).toBe('connected')
      clock += 1
      registry.sweep()
      expect(registry.get(id)?.status).toBe('idle')
      registry.sweep()
      registry.pushEvents(id, [ev(1)])
      expect(registry.get(id)?.status).toBe('connected')
      expect(changes).toEqual([['connected'], ['idle'], ['connected']])
      registry.close()
    })

    it('removes a session after 10 minutes and ends its subscribers', () => {
      const registry = make()
      const { id } = registry.hello(info())
      const ended = jest.fn()
      registry.subscribeEvents(id, () => undefined, { onEnd: ended })
      const lists: number[] = []
      registry.subscribe(sessions => lists.push(sessions.length))
      clock += 10 * 60_000 - 1
      registry.sweep()
      expect(registry.has(id)).toBe(true)
      clock += 1
      registry.sweep()
      expect(registry.list()).toEqual([])
      expect(ended).toHaveBeenCalledTimes(1)
      expect(lists).toContain(0)
      expect(registry.pushEvents(id, [ev(1)])).toBeUndefined()
      registry.close()
    })

    it('uses the injected timings', () => {
      const registry = make({ idleMs: 10, removeMs: 30 })
      const { id } = registry.hello(info())
      clock += 10
      registry.sweep()
      expect(registry.get(id)?.status).toBe('idle')
      clock += 20
      expect(registry.list()).toEqual([])
      registry.close()
    })

    it('evicts the least recently seen session beyond the limit', () => {
      const registry = make({ maxSessions: 2 })
      const a = registry.hello(info('a'))
      clock += 10
      registry.hello(info('b'))
      clock += 10
      registry.pushEvents(a.id, [ev(1)])
      clock += 10
      registry.hello(info('c'))
      expect(registry.list().map(s => s.id)).toEqual([a.id, 's3'])
      registry.close()
    })
  })

  describe('subscriptions', () => {
    it('notifies list listeners of hello, status changes and removal, and stops after unsubscribe', () => {
      const registry = make()
      const sizes: number[] = []
      const off = registry.subscribe(sessions => sizes.push(sessions.length))
      registry.hello(info('a'))
      registry.hello(info('b'))
      registry.hello(info('a'))
      off()
      registry.hello(info('c'))
      expect(sizes).toEqual([1, 2, 2])
      registry.close()
    })

    it('replays buffered events, then delivers live ones in order', () => {
      const registry = make()
      const { id } = registry.hello(info())
      registry.pushEvents(id, [ev(1), ev(2)])
      const seen: number[] = []
      const off = registry.subscribeEvents(id, event => seen.push((event as { n: number }).n))
      registry.pushEvents(id, [ev(3)])
      registry.pushEvents(id, [ev(4), ev(5)])
      off?.()
      registry.pushEvents(id, [ev(6)])
      expect(seen).toEqual([1, 2, 3, 4, 5])
      expect(registry.subscribeEvents('missing', () => undefined)).toBeUndefined()
      registry.close()
    })

    it('can skip the replay', () => {
      const registry = make()
      const { id } = registry.hello(info())
      registry.pushEvents(id, [ev(1)])
      const seen: number[] = []
      registry.subscribeEvents(id, event => seen.push((event as { n: number }).n), {
        replay: false,
      })
      registry.pushEvents(id, [ev(2)])
      expect(seen).toEqual([2])
      registry.close()
    })

    it('ends event subscribers on close', () => {
      const registry = make()
      const { id } = registry.hello(info())
      const ended = jest.fn()
      registry.subscribeEvents(id, () => undefined, { onEnd: ended })
      registry.close()
      registry.close()
      expect(ended).toHaveBeenCalledTimes(1)
    })
  })
})

describe('the session of a replay', () => {
  it('is a session that says so, and takes no reload', () => {
    const registry = createSessionRegistry({
      newId: (() => {
        let n = 0
        return () => `s${++n}`
      })(),
    })
    const device = registry.hello(info('device'))
    const replay = registry.hello(info('replay', { replay: true, name: 'replay of a' }))
    expect(device).not.toHaveProperty('replay')
    expect(replay).toMatchObject({ replay: true, name: 'replay of a' })
    expect(registry.list().map(session => session.replay)).toEqual([undefined, true])
    expect(
      registry.broadcastInstruction({ channel: 'reload', bundle: '2' }, session => {
        expect(session.id).toBe(device.id)
        return true
      }),
    ).toBe(1)
    expect(registry.stats(replay.id)!.queued).toBe(0)
    // A later hello of the same client without the marker is a device again.
    expect(registry.hello(info('replay'))).not.toHaveProperty('replay')
    registry.close()
  })

  it('is marked by the hello body, and only by true', () => {
    const base = { clientId: 'c', platform: 'watchos', protocolVersion: 1 }
    expect(parseHello({ ...base, replay: true })).toMatchObject({ replay: true })
    expect(parseHello({ ...base, replay: 'yes' })).not.toHaveProperty('replay')
    expect(parseHello({ ...base, replay: false })).not.toHaveProperty('replay')
  })
})

describe('parseHello', () => {
  it('accepts a complete body and drops empty optional fields', () => {
    expect(
      parseHello({ clientId: 'c', platform: 'wearos', protocolVersion: 1, appId: 'a', name: '' }),
    ).toEqual({ clientId: 'c', platform: 'wearos', protocolVersion: 1, appId: 'a' })
  })

  it('rejects missing or malformed required fields', () => {
    expect(parseHello(null)).toBeUndefined()
    expect(parseHello({})).toBeUndefined()
    expect(parseHello({ clientId: 'c', platform: 'x' })).toBeUndefined()
    expect(parseHello({ clientId: '', platform: 'x', protocolVersion: 1 })).toBeUndefined()
    expect(parseHello({ clientId: 'c', platform: 'x', protocolVersion: 1.5 })).toBeUndefined()
    expect(parseHello({ clientId: 'c', platform: 'x', protocolVersion: '1' })).toBeUndefined()
    expect(
      parseHello({ clientId: 'x'.repeat(129), platform: 'x', protocolVersion: 1 }),
    ).toBeUndefined()
  })
})
