import { defineFailures } from '@wearjs/core'

/**
 * The failures of the `Attestation` plugin, with the code each one has on
 * every platform. Apps tell the reasons one code covers apart by comparing
 * `error.message` with `ATTESTATION_FAILURES.error(id, params).message`.
 */
export const ATTESTATION_FAILURES = defineFailures('Attestation', {
  unsupportedMethod: {
    code: 'NOT_IMPLEMENTED',
    message: 'Attestation.{method} is not supported',
    sites: ['watchos', 'wearos'],
  },
  notSupported: {
    code: 'UNAVAILABLE',
    message: 'Attestation.{method} failed: not supported on this watch',
    sites: ['watchos', 'wearos', 'dev'],
  },
  invalidKey: {
    code: 'NATIVE_ERROR',
    message: 'Attestation.{method} failed: the key is not valid, create a new one',
    sites: ['watchos', 'dev'],
  },
  unreachable: {
    code: 'UNAVAILABLE',
    message: 'Attestation.{method} failed: the attestation service is not reachable, try again',
    sites: ['watchos', 'wearos', 'dev'],
  },
  tooManyRequests: {
    code: 'UNAVAILABLE',
    message: 'Attestation.{method} failed: too many requests, try again later',
    sites: ['wearos', 'dev'],
  },
  playStore: {
    code: 'UNAVAILABLE',
    message: 'Attestation.{method} failed: Google Play Store is missing or out of date',
    sites: ['wearos', 'dev'],
  },
  playServices: {
    code: 'UNAVAILABLE',
    message: 'Attestation.{method} failed: Google Play services is missing or out of date',
    sites: ['wearos', 'dev'],
  },
  projectNumber: {
    code: 'INVALID_ARGUMENT',
    message: 'Attestation.{method} failed: the cloud project number is not valid',
    sites: ['wearos', 'dev'],
  },
  appNotRecognized: {
    code: 'NATIVE_ERROR',
    message: 'Attestation.{method} failed: the app is not recognized on this watch',
    sites: ['wearos', 'dev'],
  },
  invalidArguments: {
    code: 'INVALID_ARGUMENT',
    message: 'Attestation.{method} failed: invalid arguments',
    sites: ['watchos', 'wearos', 'dev'],
  },
  cancelled: {
    code: 'CANCELLED',
    message: 'Attestation.{method} failed: cancelled',
    sites: ['watchos', 'wearos', 'dev'],
  },
  notOnWearos: {
    code: 'UNAVAILABLE',
    message: 'Attestation.{method} failed: not available on Wear OS',
    sites: ['wearos', 'dev'],
  },
  notPrepared: {
    code: 'NATIVE_ERROR',
    message: 'Attestation.assert failed: call prepare first',
    sites: ['wearos', 'dev'],
  },
  closing: {
    code: 'NATIVE_ERROR',
    message: 'Attestation.{method} failed: the app is closing',
    sites: ['wearos'],
  },
  errorCode: {
    code: 'NATIVE_ERROR',
    message: 'Attestation.{method} failed: error {code}',
    sites: ['watchos', 'wearos'],
  },
  unknownError: {
    code: 'NATIVE_ERROR',
    message: 'Attestation.{method} failed: error unknown',
    sites: ['wearos'],
  },
  needsCloudProjectNumber: {
    code: 'INVALID_ARGUMENT',
    message: 'Attestation.prepare needs cloudProjectNumber on Wear OS',
    sites: ['dev', 'js'],
  },
  needsKeyId: {
    code: 'INVALID_ARGUMENT',
    message: 'Attestation.assert needs keyId on watchOS',
    sites: ['dev', 'js'],
  },
})
