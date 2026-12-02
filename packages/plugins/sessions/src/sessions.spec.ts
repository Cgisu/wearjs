import { BridgeGlobals, resetBridge, resetPlatform, setPlatform } from '@wearjs/core'
import { BridgeSessions, DevSessions, MAX_TITLE_LENGTH, Sessions, type SessionEnded } from './index'

afterEach(() => {
  resetPlatform()
  resetBridge()
  delete (globalThis as BridgeGlobals).WearAndroidBridge
  delete (globalThis as BridgeGlobals).WearWatchosBridge
})

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

describe('DevSessions', () => {
  it('starts one session at a time, updates it and ends it', async () => {
    const dev = new DevSessions(() => 1000)
    const ended: SessionEnded[] = []
    await dev.addListener('ended', event => ended.push(event))
    await expect(dev.getState()).resolves.toEqual({ active: false })
    await expect(dev.start({ title: 'Breathe', endsAt: 61000 })).resolves.toEqual({
      active: true,
      title: 'Breathe',
      startedAt: 1000,
      endsAt: 61000,
    })
    await expect(dev.start({ title: 'Again' })).rejects.toThrow(
      'Sessions.start failed: a session is already running',
    )
    await expect(dev.update({ title: 'Slow breaths' })).resolves.toMatchObject({
      title: 'Slow breaths',
      endsAt: 61000,
    })
    await dev.end()
    expect(ended).toEqual([{ reason: 'ended' }])
    await expect(dev.getState()).resolves.toEqual({ active: false })
    await dev.end()
    expect(ended).toHaveLength(1)
    await expect(dev.update({ title: 'x' })).rejects.toThrow('no session is running')
  })

  it('simulates the platform ending the session', async () => {
    const dev = new DevSessions()
    const events: string[] = []
    await dev.addListener('expiring', () => events.push('expiring'))
    await dev.addListener('ended', event => events.push(event.reason))
    await dev.start({ title: 'Timer' })
    dev.expire()
    dev.finish('expired')
    expect(events).toEqual(['expiring', 'expired'])
  })

  it.each([
    [{ title: '' }, 'Sessions.start failed: it needs a title'],
    [{ title: 'x'.repeat(MAX_TITLE_LENGTH + 1) }, `the limit is ${MAX_TITLE_LENGTH}`],
    [{ title: 'ok', endsAt: 500 }, 'endsAt must be a time in the future'],
    [{ title: 'ok', endsAt: NaN }, 'endsAt must be a time in the future'],
  ])('rejects %j', async (options, message) => {
    await expect(new DevSessions(() => 1000).start(options)).rejects.toThrow(message)
  })
})

describe('BridgeSessions', () => {
  const fakeShell = (results: Record<string, unknown> = {}) => {
    const calls: { method: string; args: unknown }[] = []
    ;(globalThis as BridgeGlobals).WearWatchosBridge = {
      postMessage: raw => {
        const request = JSON.parse(raw)
        calls.push({ method: request.method, args: request.args })
        const result = results[request.method]
        setTimeout(() =>
          (globalThis as BridgeGlobals).__wearNativeResponse?.(
            request.callbackId,
            result === undefined ? undefined : JSON.stringify(result),
          ),
        )
      },
    }
    setPlatform('watchos')
    return calls
  }

  // registerPlugin resolves once and caches, so the singleton is exercised here only.
  it('routes the singleton through the native bridge on a watch', async () => {
    const calls = fakeShell({ getState: { active: false } })
    await expect(Sessions.getState()).resolves.toEqual({ active: false })
    expect(calls).toEqual([{ method: 'getState', args: {} }])
  })

  it('sends checked arguments and nothing when they are invalid', async () => {
    const state = { active: true, title: 'Breathe', startedAt: 1, expiresAt: 600001 }
    const calls = fakeShell({ start: state, update: state })
    const plugin = new BridgeSessions()
    await expect(plugin.start({ title: 'Breathe' })).resolves.toEqual(state)
    const later = Date.now() + 60000
    await plugin.update({ endsAt: later })
    await expect(plugin.start({ title: ' ' })).rejects.toThrow('it needs a title')
    await plugin.end()
    expect(calls).toEqual([
      { method: 'start', args: { title: 'Breathe' } },
      { method: 'update', args: { endsAt: Math.floor(later) } },
      { method: 'end', args: {} },
    ])
  })

  it('delivers expiring and ended, and rejects an unknown event', async () => {
    fakeShell()
    const plugin = new BridgeSessions()
    const seen: unknown[] = []
    await plugin.addListener('expiring', data => seen.push(['expiring', data]))
    await plugin.addListener('ended', data => seen.push(['ended', data]))
    ;(globalThis as BridgeGlobals).__wearNativeEvent?.('Sessions', 'expiring', '{}')
    ;(globalThis as BridgeGlobals).__wearNativeEvent?.('Sessions', 'ended', '{"reason":"left"}')
    await flush()
    expect(seen).toEqual([
      ['expiring', {}],
      ['ended', { reason: 'left' }],
    ])
    await expect(plugin.addListener('tick' as never, () => undefined)).rejects.toThrow(
      'Sessions has no event tick',
    )
  })
})
