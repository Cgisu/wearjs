import { resetBridge, resetPlatform } from '@wearjs/core'
import { answer, installFakeHost, removeFakeHosts } from '../../../../test-support/fake-host'
import { DevHaptics, Haptics } from './index'

afterEach(() => {
  resetPlatform()
  resetBridge()
  removeFakeHosts()
})

describe('Haptics', () => {
  it('sends a bridge request on watch platforms', async () => {
    const requests = installFakeHost('watchos')

    const call = Haptics.play({ type: 'success' })
    await new Promise(resolve => setTimeout(resolve, 0)) // registry resolves lazily
    expect(requests[0]).toMatchObject({
      plugin: 'Haptics',
      method: 'play',
      argsJson: '{"type":"success"}',
    })
    answer(requests[0].callbackId)
    await expect(call).resolves.toBeUndefined()
  })

  it('records plays in the dev fallback', async () => {
    const dev = new DevHaptics()
    await dev.play({ type: 'click' })
    await dev.play({ type: 'stop' })
    expect(dev.played).toEqual(['click', 'stop'])
  })
})
