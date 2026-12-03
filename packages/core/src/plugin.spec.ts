import { BridgeRequest, resetBridge } from './bridge'
import { WearError } from './errors'
import { resetPlatform, setPlatform } from './platform'
import { createBridgePlugin } from './plugin'
import { setErrorReporter } from './report'

type Globals = {
  WearWatchosBridge?: { postMessage(message: string): void }
  __wearNativeResponse?: (id: string, data?: string, error?: string, code?: string) => void
  __wearNativeEvent?: (plugin: string, event: string, data?: string) => void
}
const g = globalThis as Globals
const flush = () => new Promise(resolve => setTimeout(resolve, 0))

describe('createBridgePlugin', () => {
  let posted: BridgeRequest[]
  let reported: [unknown, string][]

  beforeEach(() => {
    posted = []
    reported = []
    g.WearWatchosBridge = { postMessage: json => posted.push(JSON.parse(json)) }
    setPlatform('watchos')
    setErrorReporter((error, context) => reported.push([error, context]))
  })

  afterEach(() => {
    resetBridge()
    resetPlatform()
    setErrorReporter()
    delete g.WearWatchosBridge
    delete g.__wearNativeResponse
    delete g.__wearNativeEvent
  })

  const answer = (index: number, data?: unknown, error?: string, code?: string) =>
    g.__wearNativeResponse!(
      posted[index].callbackId,
      data === undefined ? undefined : JSON.stringify(data),
      error,
      code,
    )

  it('can be made before a bridge exists, and calls the plugin on the shared bridge', async () => {
    resetBridge()
    const native = createBridgePlugin('Haptics')
    const call = native.call('play', { type: 'click' })
    expect(posted[0]).toMatchObject({ plugin: 'Haptics', method: 'play', args: { type: 'click' } })
    answer(0, { ok: true })
    await expect(call).resolves.toEqual({ ok: true })
  })

  it('names the call in a rejection and reads the code from a message without one', async () => {
    const native = createBridgePlugin('SignIn')
    const cancelled = native.call('signInWithWeb')
    const coded = native.call('signOut')
    const plain = native.call('getAvailability')
    answer(0, undefined, 'SignIn.signInWithWeb failed: cancelled')
    answer(1, undefined, 'went wrong', 'UNAVAILABLE')
    answer(2, undefined, 'went wrong')
    await expect(cancelled).rejects.toMatchObject({
      code: 'CANCELLED',
      plugin: 'SignIn',
      method: 'signInWithWeb',
      message: 'SignIn.signInWithWeb failed: cancelled',
    })
    await expect(cancelled).rejects.toBeInstanceOf(WearError)
    await expect(coded).rejects.toMatchObject({ code: 'UNAVAILABLE', method: 'signOut' })
    await expect(plain).rejects.toMatchObject({ code: 'NATIVE_ERROR', method: 'getAvailability' })
  })

  it('keeps the code a shell sent, NATIVE_ERROR included', async () => {
    const native = createBridgePlugin('SignIn')
    const call = native.call('signInWithWeb')
    answer(0, undefined, 'SignIn.signInWithWeb failed: cancelled', 'NATIVE_ERROR')
    await expect(call).rejects.toMatchObject({ code: 'NATIVE_ERROR', method: 'signInWithWeb' })
  })

  it('reads a disabled capability from the message the shells send for any plugin', async () => {
    const native = createBridgePlugin('Health')
    const call = native.call('requestPermissions')
    answer(
      0,
      undefined,
      'Health is disabled: set "capabilities": { "health": true } in wear.config.json and run wear sync',
    )
    await expect(call).rejects.toMatchObject({ code: 'DISABLED', plugin: 'Health' })
  })

  it('keeps redact on the call', async () => {
    const native = createBridgePlugin('SecureStorage')
    const call = native.call('get', { key: 'k' }, { redact: true })
    answer(0, { value: 'v' })
    await expect(call).resolves.toEqual({ value: 'v' })
  })

  it('delivers native events of the plugin only', () => {
    const native = createBridgePlugin('Health')
    const seen: unknown[] = []
    const handle = native.on('sample', data => seen.push(data))
    g.__wearNativeEvent!('Health', 'sample', JSON.stringify({ value: 1 }))
    g.__wearNativeEvent!('Motion', 'sample', JSON.stringify({ value: 2 }))
    handle.remove()
    g.__wearNativeEvent!('Health', 'sample', JSON.stringify({ value: 3 }))
    expect(seen).toEqual([{ value: 1 }])
  })

  describe('pullQueue', () => {
    it('takes nothing without listeners, delivers in order, then acknowledges', async () => {
      const native = createBridgePlugin('PhoneLink')
      const listeners: ((event: string) => void)[] = []
      const acked: string[][] = []
      const queue = native.pullQueue<{ id: string; text: string }, string>({
        take: () =>
          native
            .call<{ items: { id: string; text: string }[] }>('take')
            .then(result => result.items),
        listeners: () => listeners,
        eventOf: item => item.text,
        ack: async items => {
          acked.push(items.map(item => item.id))
        },
        context: 'queue',
        listenerContext: 'queue listener',
      })
      queue.pull()
      expect(posted).toHaveLength(0)

      const seen: string[] = []
      listeners.push(text => seen.push(text))
      listeners.push(() => {
        throw new Error('listener broke')
      })
      queue.pull()
      queue.pull() // overlaps: runs once more after the first pull
      expect(posted).toHaveLength(1)
      answer(0, {
        items: [
          { id: '1', text: 'a' },
          { id: '2', text: 'b' },
        ],
      })
      await flush()
      expect(seen).toEqual(['a', 'b'])
      expect(acked).toEqual([['1', '2']])
      expect(reported.map(([, context]) => context)).toEqual(['queue listener', 'queue listener'])
      expect(posted).toHaveLength(2)
      answer(1, { items: [] })
      await flush()
      expect(posted).toHaveLength(2)
    })

    it('reports a failed take', async () => {
      const native = createBridgePlugin('Notifications')
      const queue = native.pullQueue<string>({
        take: () => native.call<string[]>('takeActions'),
        listeners: () => [() => undefined],
        context: 'Notifications actions',
        listenerContext: 'Notifications action listener',
      })
      queue.pull()
      answer(0, undefined, 'boom')
      await flush()
      expect(reported).toHaveLength(1)
      expect(reported[0][1]).toBe('Notifications actions')
      expect(reported[0][0]).toMatchObject({ code: 'NATIVE_ERROR', method: 'takeActions' })
    })
  })
})
