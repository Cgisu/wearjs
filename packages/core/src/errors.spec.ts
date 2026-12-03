import {
  BridgeNotFoundError,
  UnimplementedError,
  WearError,
  codeOfMessage,
  invalidArgument,
  isWearErrorCode,
  pluginError,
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

describe('codeOfMessage', () => {
  it.each([
    [
      'Health is disabled: set "capabilities": { "health": true } in wear.config.json and run wear sync',
      'DISABLED',
    ],
    [
      'SignIn.signInWithPlatform failed: Sign in with Apple is not set up for this app (…)',
      'DISABLED',
    ],
    ['SignIn.signInWithWeb failed: cancelled', 'CANCELLED'],
    ['Attestation.prepare failed: cancelled', 'CANCELLED'],
    ['Greeter.greet is not implemented on watchos', 'NOT_IMPLEMENTED'],
    ['SignIn.signInWithPassword failed: no saved credential', 'UNAVAILABLE'],
    ['Notifications.schedule failed: at most 64 notifications can be pending', 'INVALID_ARGUMENT'],
    [
      'Notifications.registerForPush failed: no answer from the push service within 30 seconds',
      'TIMEOUT',
    ],
    ['Location.getCurrentPosition failed: call requestPermissions first', 'PERMISSION_DENIED'],
    [
      'Health.startUpdates failed: the permission for heartRate is not granted; call requestPermissions first',
      'PERMISSION_DENIED',
    ],
    ['Location.getCurrentPosition failed: no position within 5000 ms', 'TIMEOUT'],
    ['Location.startUpdates failed: location is off', 'UNAVAILABLE'],
    ['PhoneLink.send failed: the phone is not reachable', 'UNAVAILABLE'],
    ['Attestation.createKey failed: not available on Wear OS', 'UNAVAILABLE'],
    ['Speech.speak failed: no voice for de-DE', 'UNAVAILABLE'],
    ['Motion.startUpdates failed: this watch has no altitude sensor', 'UNAVAILABLE'],
    ['PhoneLink.send needs a message that is a JSON object', 'INVALID_ARGUMENT'],
    [
      'PhoneLink.send failed: the message is 70000 bytes as JSON; the limit is 65536',
      'INVALID_ARGUMENT',
    ],
    ['Sessions.start failed: a session is already running', 'NATIVE_ERROR'],
    ['boom', 'NATIVE_ERROR'],
  ])('%s → %s', (message, code) => {
    expect(codeOfMessage(message)).toBe(code)
  })

  it('makes a plugin error from a message', () => {
    expect(pluginError('SignIn.signInWithWeb failed: cancelled')).toMatchObject({
      code: 'CANCELLED',
      plugin: 'SignIn',
      method: 'signInWithWeb',
    })
    expect(pluginError('Sessions.start failed: x', 'UNAVAILABLE').code).toBe('UNAVAILABLE')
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
