import { BridgeGlobals, resetBridge, resetPlatform, setPlatform } from '@wearjs/core'
import { fakeHost, type HostRequest } from '../../../../test-support/fake-host'
import { DevStorage, Storage } from './index'

afterEach(() => {
  resetPlatform()
  resetBridge()
  delete (globalThis as BridgeGlobals).WearAndroidBridge
})

describe('Storage', () => {
  it('round-trips values through the dev fallback', async () => {
    const dev = new DevStorage()
    await dev.set({ key: 'a', value: '1' })
    await expect(dev.get({ key: 'a' })).resolves.toEqual({ value: '1' })
    await dev.remove({ key: 'a' })
    await expect(dev.get({ key: 'a' })).resolves.toEqual({ value: null })
    await dev.set({ key: 'b', value: '2' })
    await dev.clear()
    await expect(dev.get({ key: 'b' })).resolves.toEqual({ value: null })
  })

  it('sends bridge requests with the documented method contract', async () => {
    const messages: HostRequest[] = []
    ;(globalThis as BridgeGlobals).WearAndroidBridge = fakeHost(request => messages.push(request))
    setPlatform('wearos')

    const call = Storage.get({ key: 'theme' })
    await new Promise(resolve => setTimeout(resolve, 0)) // registry resolves lazily
    const request = messages[0]
    expect(request).toMatchObject({ plugin: 'Storage', method: 'get', args: { key: 'theme' } })
    ;(globalThis as BridgeGlobals).__wearNativeResponse?.(
      request.callbackId,
      JSON.stringify({ value: 'dark' }),
    )
    await expect(call).resolves.toEqual({ value: 'dark' })
  })
})
