import * as fs from 'fs'
import * as path from 'path'
import {
  BRIDGE_ERROR_CODES,
  BRIDGE_VERSION,
  ERROR_CODE_MARKER,
  ERROR_CODE_RULES,
  classifyErrorMessage,
  resolveError,
  type BridgeErrorCode,
} from './platforms/error-codes'
import { makeBootstrapJs } from './platforms/shell-bootstrap'
import { wearPolicySwift, wearPolicyTestsSwift } from './platforms/watchos-policy'
import { wearRuntimeSwift } from './platforms/watchos-swift'
import { wearPolicyKt, wearPolicyTestKt } from './platforms/wearos-policy'
import { wearRuntimeKt } from './platforms/wearos-kotlin'
import { BUILTIN_PLUGINS } from './plugins/builtin'

const PLATFORMS_DIR = path.join(__dirname, 'platforms')
const NATIVE_DIR = path.join(__dirname, '..', 'native')
/** The bridge names: the render sink and the built-in plugins. */
const PLUGINS = ['Ui', ...BUILTIN_PLUGINS.map(plugin => plugin.descriptor.name)].join('|')

/** The Swift and Kotlin sources of the shells under native/, relative to it. */
const nativeSources = (dir = ''): string[] =>
  fs
    .readdirSync(path.join(NATIVE_DIR, dir), { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap(entry => {
      const rel = dir ? `${dir}/${entry.name}` : entry.name
      if (entry.isDirectory()) return nativeSources(rel)
      return /\.(swift|kt)$/.test(entry.name) ? [rel] : []
    })

/**
 * A real file written as the template literal that held it before the
 * sources moved to native/, so the messages read as they were reviewed.
 */
const asTemplate = (text: string): string =>
  text.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${')

/**
 * Every literal in the shell templates that starts like a plugin's error
 * message, with interpolations shown as "…": the messages the shells reject
 * calls with (and the ones their native tests expect).
 */
const templateMessages = (): Map<string, string> => {
  const literal = new RegExp(`"((?:${PLUGINS})\\.(?:[^"\\\\\\n]|\\\\.)*)"`, 'g')
  const found = new Map<string, string>()
  const texts = [
    ...fs
      .readdirSync(PLATFORMS_DIR)
      .sort()
      .filter(file => /^(watchos|wearos)-.*\.ts$/.test(file))
      .map(file => fs.readFileSync(path.join(PLATFORMS_DIR, file), 'utf8')),
    ...nativeSources().map(file =>
      asTemplate(fs.readFileSync(path.join(NATIVE_DIR, file), 'utf8')),
    ),
  ]
  for (const text of texts) {
    for (const match of text.matchAll(literal)) {
      if (!/ |:/.test(match[1])) continue
      const shown = match[1]
        .replace(/\\\\\([^)]*\)/g, '…')
        .replace(/\\\$\{[^}]*\}/g, '…')
        .replace(/\$[A-Za-z_]+/g, '…')
      found.set(shown, match[1])
    }
  }
  return found
}

/**
 * The code each message of the shells gets when a handler completes with it
 * unmarked. Reviewed by hand: a new message, or a change of wording that
 * changes a code, fails the first test until it is added here.
 */
const EXPECTED: Record<string, BridgeErrorCode> = {
  'Attestation.assert failed: call prepare first': 'NATIVE_ERROR',
  'Attestation.assert failed: error -19': 'NATIVE_ERROR',
  'Attestation.assert failed: invalid arguments': 'INVALID_ARGUMENT',
  'Attestation.assert failed: the app is closing': 'NATIVE_ERROR',
  'Attestation.assert failed: the attestation service is not reachable, try again': 'UNAVAILABLE',
  'Attestation.assert failed: too many requests, try again later': 'UNAVAILABLE',
  'Attestation.assert failed: …': 'NATIVE_ERROR',
  'Attestation.createKey failed: not available on Wear OS': 'UNAVAILABLE',
  'Attestation.prepare failed: cancelled': 'CANCELLED',
  'Attestation.prepare failed: error unknown': 'NATIVE_ERROR',
  'Attestation.prepare failed: the cloud project number is not valid': 'INVALID_ARGUMENT',
  'Attestation.… failed: ': 'NATIVE_ERROR',
  'Attestation.… failed: cancelled': 'CANCELLED',
  'Attestation.… failed: error …': 'NATIVE_ERROR',
  'Attestation.… failed: invalid arguments': 'INVALID_ARGUMENT',
  'Attestation.… failed: not available on Wear OS': 'UNAVAILABLE',
  'Attestation.… failed: not supported on this watch': 'UNAVAILABLE',
  'Attestation.… failed: the app is closing': 'NATIVE_ERROR',
  'Attestation.… failed: the attestation service is not reachable, try again': 'UNAVAILABLE',
  'Attestation.… failed: the key is not valid, create a new one': 'NATIVE_ERROR',
  'Attestation.… is not supported': 'NOT_IMPLEMENTED',
  'Buttons.… is not supported': 'NOT_IMPLEMENTED',
  'Haptics.… is not supported': 'NOT_IMPLEMENTED',
  'Health.endWorkout failed': 'NATIVE_ERROR',
  'Health.endWorkout failed: …': 'NATIVE_ERROR',
  'Health.getDailyTotals failed': 'NATIVE_ERROR',
  'Health.getDailyTotals failed: call requestPermissions with { daily: [...] } first':
    'PERMISSION_DENIED',
  "Health.getDailyTotals needs metrics from steps, distance, energy, e.g. { metrics: ['steps'] }":
    'INVALID_ARGUMENT',
  'Health.readHeartRate failed': 'NATIVE_ERROR',
  'Health.readHeartRate failed: the app must be in front to read the sensor': 'NATIVE_ERROR',
  'Health.readHeartRate failed: the heart-rate permission is not granted; call requestPermissions first':
    'PERMISSION_DENIED',
  'Health.readHeartRate failed: this watch cannot measure heart rate': 'UNAVAILABLE',
  'Health.requestPermissions failed': 'NATIVE_ERROR',
  'Health.requestPermissions failed: the app has no screen to ask on': 'NATIVE_ERROR',
  'Health.startUpdates failed: the permission for … is not granted; call requestPermissions first':
    'PERMISSION_DENIED',
  'Health.startUpdates failed: … is not available in this workout on this watch': 'UNAVAILABLE',
  'Health.startUpdates failed: … is only available during a workout on Wear OS; call startWorkout first':
    'NATIVE_ERROR',
  'Health.startUpdates failed: …': 'NATIVE_ERROR',
  'Health.startUpdates needs a metric: heartRate, steps or activeEnergy': 'INVALID_ARGUMENT',
  'Health.startWorkout failed': 'NATIVE_ERROR',
  'Health.startWorkout failed: no sensor permission is granted; call requestPermissions first':
    'PERMISSION_DENIED',
  'Health.startWorkout failed: the workout could not begin': 'NATIVE_ERROR',
  'Health.startWorkout failed: this watch does not support the … activity': 'UNAVAILABLE',
  'Health.startWorkout failed: …': 'NATIVE_ERROR',
  'Health.startWorkout needs an activity: running, walking, cycling, swimming or other':
    'INVALID_ARGUMENT',
  'Health.stopUpdates needs a metric: heartRate, steps or activeEnergy': 'INVALID_ARGUMENT',
  'Health.… failed: health data is not available on this device': 'UNAVAILABLE',
  'Health.… is not supported': 'NOT_IMPLEMENTED',
  'Location.getCurrentPosition failed: boom': 'NATIVE_ERROR',
  'Location.getCurrentPosition failed: call requestPermissions first': 'PERMISSION_DENIED',
  'Location.getCurrentPosition failed: no position within 5000 ms': 'TIMEOUT',
  'Location.getCurrentPosition failed: no position within … ms': 'TIMEOUT',
  'Location.getCurrentPosition failed: the app left the front': 'NATIVE_ERROR',
  'Location.requestPermissions failed: the app has no screen to ask on': 'NATIVE_ERROR',
  'Location.startUpdates failed: location is off': 'UNAVAILABLE',
  'Location.stopUpdates failed: the app is closing': 'NATIVE_ERROR',
  'Location.… failed: call requestPermissions first': 'PERMISSION_DENIED',
  'Location.… failed: location is off': 'UNAVAILABLE',
  'Location.… failed: the app is closing': 'NATIVE_ERROR',
  'Location.… failed: …': 'NATIVE_ERROR',
  'Location.… is not supported': 'NOT_IMPLEMENTED',
  'Motion.requestPermissions failed: the app has no screen to ask on': 'NATIVE_ERROR',
  'Motion.startUpdates failed: call requestPermissions first': 'PERMISSION_DENIED',
  'Motion.startUpdates failed: this watch has no … sensor': 'UNAVAILABLE',
  'Motion.startUpdates failed: unknown sensor': 'INVALID_ARGUMENT',
  'Motion.startUpdates needs a sensor from accelerometer, gyroscope, steps, altitude':
    'INVALID_ARGUMENT',
  'Motion.stopUpdates failed: unknown sensor': 'INVALID_ARGUMENT',
  'Motion.stopUpdates needs a sensor from accelerometer, gyroscope, steps, altitude':
    'INVALID_ARGUMENT',
  'Motion.… failed: the app is closing': 'NATIVE_ERROR',
  'Motion.… is not supported': 'NOT_IMPLEMENTED',
  'Notifications.registerForPush failed': 'NATIVE_ERROR',
  'Notifications.registerForPush failed: ': 'NATIVE_ERROR',
  'Notifications.registerForPush failed: no answer from the push service within … seconds':
    'TIMEOUT',
  'Notifications.registerForPush is disabled: set \\\\': 'DISABLED',
  'Notifications.requestPermissions failed': 'NATIVE_ERROR',
  'Notifications.requestPermissions failed: the app has no screen to ask on': 'NATIVE_ERROR',
  'Notifications.schedule failed': 'NATIVE_ERROR',
  'Notifications.schedule failed: at most 64 notifications can be pending': 'INVALID_ARGUMENT',
  'Notifications.schedule failed: each notification needs an id and a title': 'INVALID_ARGUMENT',
  'Notifications.… failed: ': 'NATIVE_ERROR',
  'Notifications.… is not supported': 'NOT_IMPLEMENTED',
  'PhoneLink.send failed': 'NATIVE_ERROR',
  'PhoneLink.send failed: \\${it.message ?: ': 'NATIVE_ERROR',
  'PhoneLink.send failed: start() has not been called': 'NATIVE_ERROR',
  'PhoneLink.send failed: the message is 65537 bytes as JSON; the limit is 65536':
    'INVALID_ARGUMENT',
  'PhoneLink.send failed: the message is 65538 bytes as JSON; the limit is 65536':
    'INVALID_ARGUMENT',
  'PhoneLink.send failed: the phone is not reachable': 'UNAVAILABLE',
  'PhoneLink.send failed: the watch is not reachable': 'UNAVAILABLE',
  'PhoneLink.send failed: …': 'NATIVE_ERROR',
  'PhoneLink.send needs a message that is a JSON object': 'INVALID_ARGUMENT',
  'PhoneLink.transfer failed: \\${it.message ?: ': 'NATIVE_ERROR',
  'PhoneLink.transfer failed: start() has not been called': 'NATIVE_ERROR',
  'PhoneLink.transfer failed: the message is 65537 bytes as JSON; the limit is 65536':
    'INVALID_ARGUMENT',
  'PhoneLink.transfer needs a message that is a JSON object': 'INVALID_ARGUMENT',
  'PhoneLink.updateContext failed': 'NATIVE_ERROR',
  'PhoneLink.updateContext failed: \\${it.message ?: ': 'NATIVE_ERROR',
  'PhoneLink.updateContext failed: start() has not been called': 'NATIVE_ERROR',
  'PhoneLink.updateContext failed: the context is 65537 bytes as JSON; the limit is 65536':
    'INVALID_ARGUMENT',
  'PhoneLink.updateContext needs a context that is a JSON object': 'INVALID_ARGUMENT',
  'PhoneLink.… failed: WatchConnectivity is not available on this device': 'UNAVAILABLE',
  'PhoneLink.… failed: the … is … bytes as JSON; the limit is …': 'INVALID_ARGUMENT',
  'PhoneLink.… is not supported': 'NOT_IMPLEMENTED',
  'PhoneLink.… needs a … that is a JSON object': 'INVALID_ARGUMENT',
  'SecureStorage.clear could not write': 'NATIVE_ERROR',
  'SecureStorage.get needs a key': 'INVALID_ARGUMENT',
  'SecureStorage.get: the stored value for key \\\\': 'NATIVE_ERROR',
  'SecureStorage.remove needs a key': 'INVALID_ARGUMENT',
  'SecureStorage.remove: key \\\\': 'NATIVE_ERROR',
  'SecureStorage.set needs key and value': 'INVALID_ARGUMENT',
  'SecureStorage.set: the value for key \\\\': 'NATIVE_ERROR',
  'SecureStorage.… failed: Keychain status …': 'NATIVE_ERROR',
  'SecureStorage.… failed: …': 'NATIVE_ERROR',
  'SecureStorage.… failed: …: …': 'NATIVE_ERROR',
  'SecureStorage.… is not supported': 'NOT_IMPLEMENTED',
  'Sessions.start failed: \\${e.message ?: ': 'NATIVE_ERROR',
  'Sessions.start failed: \\\\(ended.message ?? ': 'NATIVE_ERROR',
  'Sessions.start failed: a session is already running': 'NATIVE_ERROR',
  'Sessions.start failed: it needs a title and an endsAt in the future': 'INVALID_ARGUMENT',
  'Sessions.start failed: the app must be in front': 'NATIVE_ERROR',
  'Sessions.update failed: no session is running': 'NATIVE_ERROR',
  'Sessions.update failed: the title or endsAt is not valid': 'INVALID_ARGUMENT',
  'Sessions.… is not supported': 'NOT_IMPLEMENTED',
  'SignIn.getCredentialState failed: not available on Wear OS': 'UNAVAILABLE',
  'SignIn.signInWithPassword failed: Credential Manager is not available on this watch':
    'UNAVAILABLE',
  'SignIn.signInWithPassword failed: GetCredentialUnknownException': 'NATIVE_ERROR',
  'SignIn.signInWithPassword failed: cancelled': 'CANCELLED',
  'SignIn.signInWithPassword failed: interrupted, try again': 'NATIVE_ERROR',
  'SignIn.signInWithPassword failed: no saved credential': 'UNAVAILABLE',
  'SignIn.signInWithPassword failed: not available on watchOS': 'UNAVAILABLE',
  'SignIn.signInWithPlatform failed: the credential has no identity token': 'NATIVE_ERROR',
  'SignIn.signInWithPlatform failed: the id token has no subject': 'NATIVE_ERROR',
  'SignIn.signInWithPlatform needs googleServerClientId on Wear OS': 'INVALID_ARGUMENT',
  'SignIn.signInWithWeb failed: ': 'NATIVE_ERROR',
  'SignIn.signInWithWeb failed: a sign-in is already in progress': 'NATIVE_ERROR',
  'SignIn.signInWithWeb failed: access_denied': 'NATIVE_ERROR',
  'SignIn.signInWithWeb failed: error 7': 'NATIVE_ERROR',
  'SignIn.signInWithWeb failed: no secure random numbers': 'NATIVE_ERROR',
  'SignIn.signInWithWeb failed: the phone cannot open the sign-in page': 'UNAVAILABLE',
  'SignIn.signInWithWeb failed: the phone is not reachable': 'UNAVAILABLE',
  'SignIn.signInWithWeb failed: the response has no code': 'NATIVE_ERROR',
  'SignIn.signInWithWeb failed: the sign-in page could not be opened': 'NATIVE_ERROR',
  'SignIn.signInWithWeb failed: the state in the response does not match': 'NATIVE_ERROR',
  'SignIn.signInWithWeb failed: …': 'NATIVE_ERROR',
  'SignIn.signInWithWeb needs callbackScheme on watchOS': 'INVALID_ARGUMENT',
  'SignIn.signInWithWeb: host login.example.com is not in network.allow': 'INVALID_ARGUMENT',
  'SignIn.signInWithWeb: host login.example.com.evil.test is not in network.allow':
    'INVALID_ARGUMENT',
  'SignIn.signInWithWeb: host … is not in network.allow': 'INVALID_ARGUMENT',
  'SignIn.signInWithWeb: …': 'NATIVE_ERROR',
  'SignIn.… failed: Credential Manager is not available on this watch': 'UNAVAILABLE',
  'SignIn.… failed: Sign in with Apple is not set up for this app (set \\\\': 'DISABLED',
  'SignIn.… failed: a sign-in is already in progress': 'NATIVE_ERROR',
  'SignIn.… failed: an unexpected credential type': 'NATIVE_ERROR',
  'SignIn.… failed: cancelled': 'CANCELLED',
  'SignIn.… failed: error …': 'NATIVE_ERROR',
  'SignIn.… failed: interrupted, try again': 'NATIVE_ERROR',
  'SignIn.… failed: invalid arguments': 'INVALID_ARGUMENT',
  'SignIn.… failed: no saved credential': 'UNAVAILABLE',
  'SignIn.… failed: the app is closing': 'NATIVE_ERROR',
  'SignIn.… failed: …': 'NATIVE_ERROR',
  'SignIn.… is not supported': 'NOT_IMPLEMENTED',
  'Speech.playCue failed: no audio output': 'UNAVAILABLE',
  'Speech.playTones takes 1 to 16 tones, each of 20 to 2000 ms at 0 or 100 to 4000 Hz':
    'INVALID_ARGUMENT',
  'Speech.speak failed: no audio output': 'UNAVAILABLE',
  'Speech.speak failed: no voice for en-US': 'UNAVAILABLE',
  'Speech.speak failed: no voice for fr-CA': 'UNAVAILABLE',
  'Speech.speak failed: no voice for …': 'UNAVAILABLE',
  'Speech.speak failed: the text-to-speech engine is not ready': 'UNAVAILABLE',
  'Speech.speak failed: this watch has no text-to-speech engine': 'UNAVAILABLE',
  'Speech.speak text must be from 1 to 500 characters': 'INVALID_ARGUMENT',
  'Speech.… failed: the app is closing': 'NATIVE_ERROR',
  'Speech.… is not supported': 'NOT_IMPLEMENTED',
  'Storage.get needs a key': 'INVALID_ARGUMENT',
  'Storage.remove needs a key': 'INVALID_ARGUMENT',
  'Storage.set needs key and value': 'INVALID_ARGUMENT',
  'Storage.… is not supported': 'NOT_IMPLEMENTED',
  'Ui.… is not supported': 'NOT_IMPLEMENTED',
}

describe('error codes of rejected bridge calls', () => {
  it('gives every message in the shell templates its reviewed code', () => {
    const actual: Record<string, BridgeErrorCode> = {}
    for (const [shown, message] of templateMessages()) {
      actual[shown] = classifyErrorMessage(message)
    }
    expect(actual).toEqual(EXPECTED)
  })

  it('uses the codes of the bridge contract, with NATIVE_ERROR for anything else', () => {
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
    expect(classifyErrorMessage('something else went wrong')).toBe('NATIVE_ERROR')
    for (const rule of ERROR_CODE_RULES) expect(rule.code).not.toBe('NATIVE_ERROR')
  })

  it('lets a marked message carry its code, without the marker', () => {
    const marked = `${ERROR_CODE_MARKER}PERMISSION_DENIED${ERROR_CODE_MARKER}Health.readHeartRate failed: no`
    expect(resolveError(marked, true)).toEqual({
      code: 'PERMISSION_DENIED',
      message: 'Health.readHeartRate failed: no',
    })
    expect(resolveError('Greeter.greet needs a name', false)).toEqual({
      code: 'NATIVE_ERROR',
      message: 'Greeter.greet needs a name',
    })
  })

  it('generates the same rules into both shells, with tests', () => {
    for (const rule of ERROR_CODE_RULES) {
      for (const phrase of rule.phrases) {
        expect(wearPolicySwift).toContain(JSON.stringify(phrase))
        expect(wearPolicyKt()).toContain(JSON.stringify(phrase))
      }
    }
    expect(wearPolicyTestsSwift).toContain(
      'func testErrorMessagesOfBuiltInPluginsAreClassifiedByTheirWording()',
    )
    expect(wearPolicyTestKt()).toContain(
      'fun errorMessagesOfBuiltInPluginsAreClassifiedByTheirWording()',
    )
  })

  it('answers an error with its code as the fourth argument, and a success with three', () => {
    const swift = wearRuntimeSwift()
    expect(swift).toContain('[callbackId, dataJson ?? "", error.message, error.code.rawValue]')
    expect(swift).toContain('[callbackId, dataJson ?? "", ""], generation: generation')
    expect(swift).toContain('.disabled,')
    expect(swift).toContain('WearError.message(.notImplemented,')
    const kotlin = wearRuntimeKt()
    expect(kotlin).toContain('listOf(callbackId, dataJson ?: "", message, code.name)')
    expect(kotlin).toContain('listOf(callbackId, dataJson ?: "", "")')
    expect(kotlin).toContain('WearErrorCode.DISABLED,')
    expect(kotlin).toContain('WearError.message(WearErrorCode.NOT_IMPLEMENTED,')
  })

  it('classifies only the built-in plugins: an app plugin registered later is NATIVE_ERROR', () => {
    const swift = wearRuntimeSwift()
    expect(swift.indexOf('builtInPlugins = Set(plugins.keys)')).toBeLessThan(
      swift.indexOf('registerAppPlugins(self)'),
    )
    expect(swift).toContain('builtInPlugins.remove(name)')
    const kotlin = wearRuntimeKt()
    expect(kotlin.indexOf('builtInPlugins.addAll(plugins.keys)')).toBeLessThan(
      kotlin.indexOf('wearjs.app.registerAppPlugins(this)'),
    )
    expect(kotlin).toContain('builtInPlugins.remove(name)')
  })

  it('sets the bridge version before the app runs, in both shells', () => {
    for (const platform of ['watchos', 'wearos'] as const) {
      expect(makeBootstrapJs(platform)).toContain(`global.__wearBridgeVersion = ${BRIDGE_VERSION}`)
    }
    expect(BRIDGE_VERSION).toBe(1)
  })
})
