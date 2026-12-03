import { EventEmitter } from './events'
import { setErrorReporter } from './report'

describe('EventEmitter', () => {
  it('delivers events and removes listeners via the handle', () => {
    const emitter = new EventEmitter()
    const listener = jest.fn()
    const handle = emitter.addListener('tick', listener)

    emitter.emit('tick', { at: 1 })
    expect(listener).toHaveBeenCalledWith({ at: 1 })

    handle.remove()
    emitter.emit('tick', { at: 2 })
    expect(listener).toHaveBeenCalledTimes(1)
    expect(emitter.listenerCount('tick')).toBe(0)
  })

  it('isolates listener errors', () => {
    const emitter = new EventEmitter()
    const second = jest.fn()
    emitter.addListener('tick', () => {
      throw new Error('boom')
    })
    emitter.addListener('tick', second)
    const reporter = jest.fn()
    setErrorReporter(reporter)
    try {
      expect(() => emitter.emit('tick')).not.toThrow()
    } finally {
      setErrorReporter()
    }
    expect(second).toHaveBeenCalled()
    expect(reporter).toHaveBeenCalledTimes(1)
    expect(reporter.mock.calls[0][0]).toBeInstanceOf(Error)
    expect(reporter.mock.calls[0][1]).toContain('tick')
  })

  it('keeps listeners added after an old handle is removed a second time', () => {
    const emitter = new EventEmitter()
    const a = jest.fn()
    const b = jest.fn()
    const handleA = emitter.addListener('tick', a)
    handleA.remove()
    emitter.addListener('tick', b)
    handleA.remove()
    emitter.emit('tick', 1)
    expect(b).toHaveBeenCalledWith(1)
    expect(a).not.toHaveBeenCalled()
    expect(emitter.listenerCount('tick')).toBe(1)
  })

  it('removes all listeners per event or globally', () => {
    const emitter = new EventEmitter()
    emitter.addListener('a', jest.fn())
    emitter.addListener('b', jest.fn())
    emitter.removeAllListeners('a')
    expect(emitter.listenerCount('a')).toBe(0)
    expect(emitter.listenerCount('b')).toBe(1)
    emitter.removeAllListeners()
    expect(emitter.listenerCount('b')).toBe(0)
  })
})
