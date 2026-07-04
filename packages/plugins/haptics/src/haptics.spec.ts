import { BridgeGlobals, resetBridge, resetPlatform, setPlatform } from '@wearjs/core'
import { DevHaptics, Haptics } from './index'

afterEach(() => {
  resetPlatform()
  resetBridge()
  delete (globalThis as BridgeGlobals).WearWatchosBridge
})

describe('Haptics', () => {
  it('sends a bridge request on watch platforms', async () => {
    const messages: string[] = []
    ;(globalThis as BridgeGlobals).WearWatchosBridge = {
      postMessage: message => messages.push(message),
    }
    setPlatform('watchos')

    const call = Haptics.play({ type: 'success' })
    await new Promise(resolve => setTimeout(resolve, 0)) // registry resolves lazily
    const request = JSON.parse(messages[0])
    expect(request).toMatchObject({ plugin: 'Haptics', method: 'play', args: { type: 'success' } })
    ;(globalThis as BridgeGlobals).__wearNativeResponse?.(request.callbackId)
    await expect(call).resolves.toBeUndefined()
  })

  it('records plays in the dev fallback', async () => {
    const dev = new DevHaptics()
    await dev.play({ type: 'click' })
    await dev.play({ type: 'stop' })
    expect(dev.played).toEqual(['click', 'stop'])
  })
})
