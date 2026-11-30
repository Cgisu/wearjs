/* eslint-disable no-console -- these tests exercise the console capture */
import { emitDevtools, onDevtoolsCommand, resetDevtools } from './devtools/hook'
import { reportError, setErrorReporter } from './report'

describe('reportError', () => {
  afterEach(() => {
    setErrorReporter()
    jest.restoreAllMocks()
  })

  it('logs one line with context, name and message, then the stack', () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    const error = new TypeError('boom')
    reportError(error, 'screen "home"')
    expect(spy).toHaveBeenCalledTimes(1)
    const text = String(spy.mock.calls[0][0])
    expect(text.split('\n')[0]).toBe('[wear] screen "home": TypeError: boom')
    expect(text).toContain(String(error.stack).split('\n')[1].trim())
  })

  it('reports non-Error values without a stack', () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    reportError('plain', 'ctx')
    expect(spy).toHaveBeenCalledWith('[wear] ctx: plain')
  })

  it('uses a custom reporter and restores the default', () => {
    const custom = jest.fn()
    setErrorReporter(custom)
    const error = new Error('x')
    reportError(error, 'ctx')
    expect(custom).toHaveBeenCalledWith(error, 'ctx')

    setErrorReporter()
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    reportError(error, 'ctx')
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('never throws when the reporter throws', () => {
    setErrorReporter(() => {
      throw new Error('reporter broke')
    })
    expect(() => reportError(new Error('x'), 'ctx')).not.toThrow()
  })

  describe('in a development build', () => {
    const g = globalThis as { __WEAR_DEV__?: boolean; __WEAR_DEVTOOLS__?: unknown }
    afterEach(() => {
      resetDevtools()
      delete g.__WEAR_DEV__
    })

    it('prints once and publishes one error event and no log event', () => {
      const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined)
      g.__WEAR_DEV__ = true
      onDevtoolsCommand('back', () => undefined)
      const seen: { type: string }[] = []
      ;(
        g.__WEAR_DEVTOOLS__ as { subscribe(l: (e: { type: string }) => void): () => void }
      ).subscribe(event => seen.push(event))

      reportError(new TypeError('boom'), 'screen "home"')

      expect(spy).toHaveBeenCalledTimes(1)
      expect(String(spy.mock.calls[0][0]).split('\n')[0]).toBe(
        '[wear] screen "home": TypeError: boom',
      )
      expect(seen.map(event => event.type)).toEqual(['error'])
    })

    it('still publishes an application console.error as a log event', () => {
      jest.spyOn(console, 'error').mockImplementation(() => undefined)
      g.__WEAR_DEV__ = true
      emitDevtools({ type: 'log', level: 'info', message: 'attach' })
      console.error('app problem')
      const hook = g.__WEAR_DEVTOOLS__ as { buffered(): { type: string; message?: string }[] }
      expect(hook.buffered().map(event => event.message)).toContain('app problem')
    })
  })
})
