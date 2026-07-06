import { BridgeGlobals, resetBridge, resetPlatform, setPlatform } from '@wearjs/core'
import {
  BridgePhoneLink,
  DevPhoneLink,
  PhoneLink,
  type PhoneMessage,
  type ReachabilityState,
} from './index'

afterEach(() => {
  resetPlatform()
  resetBridge()
  delete (globalThis as BridgeGlobals).WearAndroidBridge
  delete (globalThis as BridgeGlobals).WearWatchosBridge
})

describe('DevPhoneLink', () => {
  it('records sends and the latest context, and reports reachability', async () => {
    const dev = new DevPhoneLink()
    await expect(dev.isReachable()).resolves.toEqual({ reachable: false })

    await dev.send({ message: { kind: 'ping', n: 1 } })
    await dev.send({ message: { kind: 'ping', n: 2 } })
    expect(dev.sent).toEqual([
      { kind: 'ping', n: 1 },
      { kind: 'ping', n: 2 },
    ])

    // Context is coalesced: only the most recent survives.
    await dev.updateContext({ context: { hr: 70 } })
    await dev.updateContext({ context: { hr: 72 } })
    expect(dev.context).toEqual({ hr: 72 })

    dev.reachable = true
    await expect(dev.isReachable()).resolves.toEqual({ reachable: true })
  })

  it('delivers simulated phone events to listeners and stops on remove', async () => {
    const dev = new DevPhoneLink()
    const messages: PhoneMessage[] = []
    const reach: ReachabilityState[] = []

    const handle = await dev.addListener('message', data => messages.push(data))
    await dev.addListener('reachabilityChange', data => reach.push(data))

    dev.emit('message', { kind: 'sync', items: 3 })
    dev.emit('reachabilityChange', { reachable: true })
    expect(messages).toEqual([{ kind: 'sync', items: 3 }])
    expect(reach).toEqual([{ reachable: true }])

    handle.remove()
    dev.emit('message', { kind: 'after-remove' })
    expect(messages).toHaveLength(1)
  })
})

// registerPlugin resolves an implementation once and caches it, so the
// PhoneLink singleton is exercised in exactly one test (registry selection).
// The bridge mechanics use fresh BridgePhoneLink instances, mirroring how
// the storage suite uses `new DevStorage()` directly.
describe('PhoneLink registry', () => {
  it('routes the singleton through the native bridge on a watch platform', async () => {
    const messages: string[] = []
    ;(globalThis as BridgeGlobals).WearAndroidBridge = {
      postMessage: message => messages.push(message),
    }
    setPlatform('wearos')

    const call = PhoneLink.send({ message: { kind: 'open', screen: 'detail' } })
    await new Promise(resolve => setTimeout(resolve, 0)) // registry resolves lazily
    const request = JSON.parse(messages[0])
    expect(request).toMatchObject({
      plugin: 'PhoneLink',
      method: 'send',
      args: { message: { kind: 'open', screen: 'detail' } },
    })
    ;(globalThis as BridgeGlobals).__wearNativeResponse?.(request.callbackId)
    await expect(call).resolves.toBeUndefined()
  })
})

describe('BridgePhoneLink', () => {
  it('resolves isReachable from the native response', async () => {
    const messages: string[] = []
    ;(globalThis as BridgeGlobals).WearWatchosBridge = {
      postMessage: message => messages.push(message),
    }
    setPlatform('watchos')

    const call = new BridgePhoneLink().isReachable()
    await new Promise(resolve => setTimeout(resolve, 0))
    const request = JSON.parse(messages[0])
    expect(request).toMatchObject({ plugin: 'PhoneLink', method: 'isReachable' })
    ;(globalThis as BridgeGlobals).__wearNativeResponse?.(
      request.callbackId,
      JSON.stringify({ reachable: true }),
    )
    await expect(call).resolves.toEqual({ reachable: true })
  })

  it('routes native events to addListener subscribers', async () => {
    ;(globalThis as BridgeGlobals).WearAndroidBridge = {
      postMessage: () => undefined,
    }
    setPlatform('wearos')

    const received: PhoneMessage[] = []
    // Subscribing creates the shared bridge and installs __wearNativeEvent.
    await new BridgePhoneLink().addListener('message', data => received.push(data))
    ;(globalThis as BridgeGlobals).__wearNativeEvent?.(
      'PhoneLink',
      'message',
      JSON.stringify({ kind: 'reply', ok: true }),
    )
    expect(received).toEqual([{ kind: 'reply', ok: true }])
  })
})
