import {
  BridgeGlobals,
  resetBridge,
  resetPlatform,
  setErrorReporter,
  setPlatform,
} from '@wearjs/core'
import { BridgeButtons, Buttons, DevButtons, type ButtonPress } from './index'

afterEach(() => {
  resetPlatform()
  resetBridge()
  delete (globalThis as BridgeGlobals).WearAndroidBridge
  delete (globalThis as BridgeGlobals).WearWatchosBridge
})

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

const fakeShell = (platform: 'watchos' | 'wearos', results: Record<string, unknown> = {}) => {
  const calls: { method: string; args: unknown }[] = []
  const bridge = {
    postMessage: (raw: string) => {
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
  if (platform === 'watchos') (globalThis as BridgeGlobals).WearWatchosBridge = bridge
  else (globalThis as BridgeGlobals).WearAndroidBridge = bridge
  setPlatform(platform)
  return calls
}

describe('BridgeButtons', () => {
  // registerPlugin resolves once and caches, so the singleton is exercised here only.
  it('routes the singleton through the native bridge on a watch', async () => {
    const buttons = { buttons: [{ id: 'stem1', label: 'Top right' }] }
    const calls = fakeShell('wearos', { getButtons: buttons })
    await expect(Buttons.getButtons()).resolves.toEqual(buttons)
    expect(calls).toEqual([{ method: 'getButtons', args: {} }])
  })

  it('captures the buttons from the first listener until the last one is removed', async () => {
    const calls = fakeShell('wearos')
    const plugin = new BridgeButtons()
    const presses: ButtonPress[] = []
    const first = await plugin.addListener('press', press => presses.push(press))
    const second = await plugin.addListener('press', () => undefined)
    ;(globalThis as BridgeGlobals).__wearNativeEvent?.('Buttons', 'press', '{"button":"stem2"}')
    await flush()
    expect(presses).toEqual([{ button: 'stem2' }])
    first.remove()
    first.remove()
    await flush()
    expect(calls).toEqual([{ method: 'setCapture', args: { capture: true } }])
    second.remove()
    await flush()
    expect(calls).toEqual([
      { method: 'setCapture', args: { capture: true } },
      { method: 'setCapture', args: { capture: false } },
    ])
  })

  it('undoes a listener whose capture fails, so a later one asks again', async () => {
    const calls: unknown[] = []
    let failures = 1
    ;(globalThis as BridgeGlobals).WearAndroidBridge = {
      postMessage: (raw: string) => {
        const request = JSON.parse(raw)
        calls.push(request.args)
        const error = failures-- > 0 ? 'capture refused' : undefined
        setTimeout(() =>
          (globalThis as BridgeGlobals).__wearNativeResponse?.(
            request.callbackId,
            undefined,
            error,
          ),
        )
      },
    }
    setPlatform('wearos')
    const reported: [string, string][] = []
    setErrorReporter((error, context) => reported.push([(error as Error).message, context]))
    const plugin = new BridgeButtons()
    const failed: ButtonPress[] = []
    const both = [
      plugin.addListener('press', press => failed.push(press)),
      plugin.addListener('press', press => failed.push(press)),
    ]
    await expect(both[0]).rejects.toThrow('capture refused')
    await expect(both[1]).rejects.toThrow('capture refused')
    setErrorReporter()
    expect(calls).toEqual([{ capture: true }])
    expect(reported).toEqual([
      ['capture refused', 'Buttons capture'],
      ['capture refused', 'Buttons capture'],
    ])

    const presses: ButtonPress[] = []
    const handle = await plugin.addListener('press', press => presses.push(press))
    expect(calls).toEqual([{ capture: true }, { capture: true }])
    ;(globalThis as BridgeGlobals).__wearNativeEvent?.('Buttons', 'press', '{"button":"stem1"}')
    await flush()
    expect(presses).toEqual([{ button: 'stem1' }])
    expect(failed).toEqual([])
    handle.remove()
    await flush()
    expect(calls).toEqual([{ capture: true }, { capture: true }, { capture: false }])
  })

  it('rejects other event names', async () => {
    fakeShell('watchos')
    await expect(new BridgeButtons().addListener('hold' as never, () => undefined)).rejects.toThrow(
      'Buttons.addListener needs press',
    )
  })
})

describe('DevButtons', () => {
  it('has no buttons unless set and delivers simulated presses', async () => {
    const dev = new DevButtons()
    await expect(dev.getButtons()).resolves.toEqual({ buttons: [] })
    dev.buttons = [{ id: 'stem1' }]
    await expect(dev.getButtons()).resolves.toEqual({ buttons: [{ id: 'stem1' }] })
    const presses: ButtonPress[] = []
    const handle = await dev.addListener('press', press => presses.push(press))
    dev.press('stem1')
    handle.remove()
    dev.press('stem1')
    expect(presses).toEqual([{ button: 'stem1' }])
  })
})
