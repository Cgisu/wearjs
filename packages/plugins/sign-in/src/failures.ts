import { defineFailures } from '@wearjs/core'

/**
 * The failures of the `SignIn` plugin, with the code each one has on every
 * platform. Apps tell the reasons one code covers apart by comparing
 * `error.message` with `SIGN_IN_FAILURES.error(id, params).message`.
 */
export const SIGN_IN_FAILURES = defineFailures('SignIn', {
  unsupportedMethod: {
    code: 'NOT_IMPLEMENTED',
    message: 'SignIn.{method} is not supported',
    sites: ['watchos', 'wearos'],
  },
  cancelled: {
    code: 'CANCELLED',
    message: 'SignIn.{method} failed: cancelled',
    sites: ['watchos', 'wearos', 'dev'],
  },
  noCredential: {
    code: 'UNAVAILABLE',
    message: 'SignIn.{method} failed: no saved credential',
    sites: ['wearos', 'dev'],
  },
  notSetUp: {
    code: 'DISABLED',
    message:
      'SignIn.{method} failed: Sign in with Apple is not set up for this app (set "watchos.signInWithApple": true in wear.config.json, run wear sync, and give the App ID the Sign in with Apple capability)',
    sites: ['watchos', 'dev'],
  },
  phoneUnreachable: {
    code: 'UNAVAILABLE',
    message: 'SignIn.{method} failed: the phone is not reachable',
    sites: ['wearos', 'dev'],
  },
  inProgress: {
    code: 'NATIVE_ERROR',
    message: 'SignIn.{method} failed: a sign-in is already in progress',
    sites: ['watchos', 'wearos'],
  },
  invalidArguments: {
    code: 'INVALID_ARGUMENT',
    message: 'SignIn.{method} failed: invalid arguments',
    sites: ['watchos', 'wearos'],
  },
  errorCode: {
    code: 'NATIVE_ERROR',
    message: 'SignIn.{method} failed: error {code}',
    sites: ['watchos'],
  },
  noProvider: {
    code: 'UNAVAILABLE',
    message: 'SignIn.{method} failed: Credential Manager is not available on this watch',
    sites: ['wearos'],
  },
  interrupted: {
    code: 'NATIVE_ERROR',
    message: 'SignIn.{method} failed: interrupted, try again',
    sites: ['wearos'],
  },
  unexpectedCredential: {
    code: 'NATIVE_ERROR',
    message: 'SignIn.{method} failed: an unexpected credential type',
    sites: ['wearos'],
  },
  closing: {
    code: 'NATIVE_ERROR',
    message: 'SignIn.{method} failed: the app is closing',
    sites: ['wearos'],
  },
  failed: {
    code: 'NATIVE_ERROR',
    message: 'SignIn.{method} failed: {kind}',
    sites: ['wearos'],
  },
  needsGoogleServerClientId: {
    code: 'INVALID_ARGUMENT',
    message: 'SignIn.signInWithPlatform needs googleServerClientId on Wear OS',
    sites: ['wearos', 'js'],
  },
  needsCallbackScheme: {
    code: 'INVALID_ARGUMENT',
    message: 'SignIn.signInWithWeb needs callbackScheme on watchOS',
    sites: ['watchos', 'js'],
  },
  passwordNotOnWatchos: {
    code: 'UNAVAILABLE',
    message: 'SignIn.signInWithPassword failed: not available on watchOS',
    sites: ['watchos'],
  },
  credentialStateNotOnWearos: {
    code: 'UNAVAILABLE',
    message: 'SignIn.getCredentialState failed: not available on Wear OS',
    sites: ['wearos'],
  },
  noIdentityToken: {
    code: 'NATIVE_ERROR',
    message: 'SignIn.signInWithPlatform failed: the credential has no identity token',
    sites: ['watchos'],
  },
  noSubject: {
    code: 'NATIVE_ERROR',
    message: 'SignIn.signInWithPlatform failed: the id token has no subject',
    sites: ['wearos'],
  },
  webError: {
    code: 'NATIVE_ERROR',
    message: 'SignIn.signInWithWeb failed: {error}',
    sites: ['watchos', 'wearos'],
  },
  stateMismatch: {
    code: 'NATIVE_ERROR',
    message: 'SignIn.signInWithWeb failed: the state in the response does not match',
    sites: ['watchos', 'wearos'],
  },
  noCode: {
    code: 'NATIVE_ERROR',
    message: 'SignIn.signInWithWeb failed: the response has no code',
    sites: ['watchos', 'wearos'],
  },
  pageNotOpened: {
    code: 'NATIVE_ERROR',
    message: 'SignIn.signInWithWeb failed: the sign-in page could not be opened',
    sites: ['watchos'],
  },
  noRandom: {
    code: 'NATIVE_ERROR',
    message: 'SignIn.signInWithWeb failed: no secure random numbers',
    sites: ['watchos'],
  },
  phoneUnsupported: {
    code: 'UNAVAILABLE',
    message: 'SignIn.signInWithWeb failed: the phone cannot open the sign-in page',
    sites: ['wearos'],
  },
  urlNotAllowed: {
    code: 'INVALID_ARGUMENT',
    message: 'SignIn.signInWithWeb: {reason}',
    sites: ['watchos'],
  },
  hostNotAllowed: {
    code: 'INVALID_ARGUMENT',
    message: 'SignIn.signInWithWeb: host {host} is not in network.allow',
    sites: ['wearos'],
  },
})
