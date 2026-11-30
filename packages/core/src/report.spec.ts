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
})
