import {
  answer as answerRequest,
  emit,
  fail,
  installFakeHost,
  removeFakeHosts,
  type HostRequest,
} from '../../../test-support/fake-host'
import { resetBridge } from './bridge'
import { WearError } from './errors'
import { resetPlatform } from './platform'
import { createBridgePlugin } from './plugin'
import { setErrorReporter } from './report'

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

describe('createBridgePlugin', () => {
  let posted: HostRequest[]
  let reported: [unknown, string][]

  beforeEach(() => {
    reported = []
    posted = installFakeHost('watchos')
    setErrorReporter((error, context) => reported.push([error, context]))
  })

  afterEach(() => {
    resetBridge()
    resetPlatform()
    setErrorReporter()
    removeFakeHosts()
  })

  const answer = (index: number, data?: unknown) => answerRequest(posted[index].callbackId, data)
  const reject = (index: number, code: string, message: string) =>
    fail(posted[index].callbackId, code, message)

  it('can be made before a bridge exists, and calls the plugin on the shared bridge', async () => {
    resetBridge()
    const native = createBridgePlugin('Haptics')
    const call = native.call('play', { type: 'click' })
    expect(posted[0]).toMatchObject({
      plugin: 'Haptics',
      method: 'play',
      argsJson: '{"type":"click"}',
    })
    answer(0, { ok: true })
    await expect(call).resolves.toEqual({ ok: true })
  })

  it('names the call in a rejection and keeps the code the shell sent', async () => {
    const native = createBridgePlugin('SignIn')
    const cancelled = native.call('signInWithWeb')
    const coded = native.call('signOut')
    const plain = native.call('getAvailability')
    reject(0, 'CANCELLED', 'SignIn.signInWithWeb failed: cancelled')
    reject(1, 'UNAVAILABLE', 'went wrong')
    reject(2, 'NATIVE_ERROR', 'SignIn.signInWithWeb failed: cancelled')
    await expect(cancelled).rejects.toMatchObject({
      code: 'CANCELLED',
      plugin: 'SignIn',
      method: 'signInWithWeb',
      message: 'SignIn.signInWithWeb failed: cancelled',
    })
    await expect(cancelled).rejects.toBeInstanceOf(WearError)
    await expect(coded).rejects.toMatchObject({ code: 'UNAVAILABLE', method: 'signOut' })
    // The wording does not change the code.
    await expect(plain).rejects.toMatchObject({ code: 'NATIVE_ERROR', method: 'getAvailability' })
  })

  it('takes a disabled capability from its code', async () => {
    const native = createBridgePlugin('Health')
    const call = native.call('requestPermissions')
    reject(
      0,
      'DISABLED',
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
    emit('Health', 'sample', { value: 1 })
    emit('Motion', 'sample', { value: 2 })
    handle.remove()
    emit('Health', 'sample', { value: 3 })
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
      reject(0, 'NATIVE_ERROR', 'boom')
      await flush()
      expect(reported).toHaveLength(1)
      expect(reported[0][1]).toBe('Notifications actions')
      expect(reported[0][0]).toMatchObject({ code: 'NATIVE_ERROR', method: 'takeActions' })
    })
  })
})
