import { onDevPluginEvent, resetDevPluginEvents } from './dev-events'
import { onDevtoolsCommand, resetDevtools } from './devtools/hook'
import type { DevtoolsEvent } from './devtools/protocol'
import { resetPlatform, setPlatform } from './platform'

const g = globalThis as { __WEAR_DEV__?: boolean; __WEAR_DEVTOOLS__?: unknown }

type Hook = { send(command: unknown): void; buffered(): DevtoolsEvent[] }
const hook = (): Hook => g.__WEAR_DEVTOOLS__ as Hook
const emit = (plugin: string, event: string, data?: unknown): void =>
  hook().send({ type: 'emitPluginEvent', plugin, event, data })
const bridgeEvents = () =>
  hook()
    .buffered()
    .filter(event => event.type === 'bridge')

afterEach(() => {
  resetDevPluginEvents()
  resetDevtools()
  resetPlatform()
  delete g.__WEAR_DEV__
})

describe('onDevPluginEvent', () => {
  it('does nothing without developer tools', () => {
    const receive = jest.fn()
    const off = onDevPluginEvent('Health', receive)
    expect(g.__WEAR_DEVTOOLS__).toBeUndefined()
    expect(off()).toBeUndefined()
  })

  describe('with developer tools', () => {
    beforeEach(() => {
      g.__WEAR_DEV__ = true
      setPlatform('dev')
    })

    it('hands emitPluginEvent to the receivers of that plugin and reports it as a bridge event', () => {
      const health = jest.fn()
      const motion = jest.fn()
      onDevPluginEvent('Health', health)
      onDevPluginEvent('Motion', motion)

      emit('Health', 'sample', { metric: 'heartRate', value: 72, timestamp: 1 })

      expect(health).toHaveBeenCalledWith('sample', {
        metric: 'heartRate',
        value: 72,
        timestamp: 1,
      })
      expect(motion).not.toHaveBeenCalled()
      expect(bridgeEvents()).toEqual([
        expect.objectContaining({
          phase: 'event',
          plugin: 'Health',
          event: 'sample',
          data: { metric: 'heartRate', value: 72, timestamp: 1 },
        }),
      ])
    })

    it('reports an event for a plugin without a receiver', () => {
      onDevPluginEvent('Health', jest.fn())
      emit('Location', 'availability', { available: false })
      expect(bridgeEvents()).toEqual([
        expect.objectContaining({ plugin: 'Location', event: 'availability' }),
      ])
    })

    it('stops delivering after the unsubscribe', () => {
      const receive = jest.fn()
      const off = onDevPluginEvent('Health', receive)
      off()
      emit('Health', 'sample', {})
      expect(receive).not.toHaveBeenCalled()
      expect(bridgeEvents()).toHaveLength(1)
    })

    it('leaves the command to the native bridge on a watch', () => {
      const receive = jest.fn()
      onDevPluginEvent('Health', receive)
      setPlatform('watchos')
      emit('Health', 'sample', {})
      expect(receive).not.toHaveBeenCalled()
      expect(bridgeEvents()).toHaveLength(0)
    })

    it('routes once however many receivers there are', () => {
      onDevtoolsCommand('requestSnapshot', () => undefined)
      const first = jest.fn()
      const second = jest.fn()
      onDevPluginEvent('Buttons', first)
      onDevPluginEvent('Buttons', second)
      emit('Buttons', 'press', { button: 'stem1' })
      expect(first).toHaveBeenCalledTimes(1)
      expect(second).toHaveBeenCalledTimes(1)
      expect(bridgeEvents()).toHaveLength(1)
    })
  })
})
