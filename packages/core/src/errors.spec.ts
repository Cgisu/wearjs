import {
  BRIDGE_ERROR_CODES,
  BridgeNotFoundError,
  LOCAL_ERROR_CODES,
  UnimplementedError,
  WEAR_ERROR_CODES,
  WearError,
  answeredError,
  invalidArgument,
  isBridgeErrorCode,
  isWearErrorCode,
  sourceOfMessage,
} from './errors'
import { utf8Length } from './utf8'

describe('WearError', () => {
  it('keeps its prototype, code and source, and its subclasses theirs', () => {
    const error = new WearError('nope', 'CANCELLED', { plugin: 'SignIn', method: 'signOut' })
    expect(error).toBeInstanceOf(WearError)
    expect(error).toBeInstanceOf(Error)
    expect(error).toMatchObject({ code: 'CANCELLED', plugin: 'SignIn', method: 'signOut' })
    expect(error.name).toBe('WearError')
    const missing = new UnimplementedError('Health', 'dev')
    expect(missing).toBeInstanceOf(UnimplementedError)
    expect(missing).toBeInstanceOf(WearError)
    expect(missing.code).toBe('NOT_IMPLEMENTED')
    expect(new BridgeNotFoundError('watchos').code).toBe('BRIDGE_NOT_FOUND')
  })

  it('leaves plugin and method out when no source is given', () => {
    const error = new WearError('x', 'TIMEOUT')
    expect('plugin' in error).toBe(false)
    expect('method' in error).toBe(false)
  })

  it('knows its codes', () => {
    expect(isWearErrorCode('DISABLED')).toBe(true)
    expect(isWearErrorCode('UNIMPLEMENTED')).toBe(false)
    expect(isWearErrorCode(undefined)).toBe(false)
  })
})

describe('answeredError', () => {
  it('keeps a bridge code and names the call the message starts with', () => {
    const error = answeredError('PhoneLink.send failed: the watch is not reachable', 'UNAVAILABLE')
    expect(error).toBeInstanceOf(WearError)
    expect(error).toMatchObject({
      message: 'PhoneLink.send failed: the watch is not reachable',
      code: 'UNAVAILABLE',
      plugin: 'PhoneLink',
      method: 'send',
    })
  })

  it('gives NATIVE_ERROR for a code that is not a bridge code, and takes a source', () => {
    expect(answeredError('lost', 'UNIMPLEMENTED')).toMatchObject({ code: 'NATIVE_ERROR' })
    expect(answeredError('lost', undefined)).toMatchObject({ code: 'NATIVE_ERROR' })
    expect(answeredError('lost', 'INVALID_RESPONSE')).toMatchObject({ code: 'NATIVE_ERROR' })
    expect(answeredError('lost', 'TIMEOUT', { plugin: 'X', method: 'y' })).toMatchObject({
      code: 'TIMEOUT',
      plugin: 'X',
      method: 'y',
    })
  })
})

describe('invalidArgument', () => {
  it('throws INVALID_ARGUMENT named after the call the message starts with', () => {
    let caught: unknown
    try {
      invalidArgument('Motion.startUpdates hz must be above 0')
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(WearError)
    expect(caught).toMatchObject({
      code: 'INVALID_ARGUMENT',
      plugin: 'Motion',
      method: 'startUpdates',
      message: 'Motion.startUpdates hz must be above 0',
    })
  })

  it('takes an explicit source', () => {
    expect(() => invalidArgument('bad', { plugin: 'X', method: 'y' })).toThrow(
      expect.objectContaining({ plugin: 'X', method: 'y' }),
    )
  })
})

describe('the code list', () => {
  it('is the bridge codes in the order of the generated enums, then the local ones', () => {
    expect([...BRIDGE_ERROR_CODES]).toEqual([
      'CANCELLED',
      'PERMISSION_DENIED',
      'UNAVAILABLE',
      'DISABLED',
      'NOT_IMPLEMENTED',
      'INVALID_ARGUMENT',
      'TIMEOUT',
      'NATIVE_ERROR',
    ])
    expect([...LOCAL_ERROR_CODES]).toEqual([
      'INVALID_RESPONSE',
      'BRIDGE_NOT_FOUND',
      'ASYNC_IMPL',
      'INCOMPATIBLE_SHELL',
    ])
    expect(WEAR_ERROR_CODES).toEqual([...BRIDGE_ERROR_CODES, ...LOCAL_ERROR_CODES])
    expect(new Set(WEAR_ERROR_CODES).size).toBe(WEAR_ERROR_CODES.length)
  })

  it('tells a code a shell may send from one only the runtime raises', () => {
    expect(isBridgeErrorCode('TIMEOUT')).toBe(true)
    expect(isBridgeErrorCode('INVALID_RESPONSE')).toBe(false)
    expect(isBridgeErrorCode('INCOMPATIBLE_SHELL')).toBe(false)
    expect(isBridgeErrorCode('')).toBe(false)
    expect(isBridgeErrorCode(undefined)).toBe(false)
    expect(isWearErrorCode('INCOMPATIBLE_SHELL')).toBe(true)
  })

  it('names the call a message starts with, and nothing for other text', () => {
    expect(sourceOfMessage('SignIn.signInWithWeb failed: cancelled')).toEqual({
      plugin: 'SignIn',
      method: 'signInWithWeb',
    })
    expect(sourceOfMessage('no prefix here')).toEqual({})
  })
})

describe('utf8Length', () => {
  it('counts the bytes of the UTF-8 encoding', () => {
    for (const text of ['', 'abc', 'é', '€', '😀', 'a😀b€', '\ud800x', 'x\ud800']) {
      expect(utf8Length(text)).toBe(Buffer.byteLength(text, 'utf8'))
    }
  })
})
