import { defineFailures } from '@wearjs/core'

/** The failures of the `SecureStorage` plugin, with the code each one has on every platform. */
export const SECURE_STORAGE_FAILURES = defineFailures('SecureStorage', {
  unsupportedMethod: {
    code: 'NOT_IMPLEMENTED',
    message: 'SecureStorage.{method} is not supported',
    sites: ['watchos', 'wearos'],
  },
  getNeedsKey: {
    code: 'INVALID_ARGUMENT',
    message: 'SecureStorage.get needs a key',
    sites: ['watchos', 'wearos'],
  },
  setNeedsKeyAndValue: {
    code: 'INVALID_ARGUMENT',
    message: 'SecureStorage.set needs key and value',
    sites: ['watchos', 'wearos'],
  },
  removeNeedsKey: {
    code: 'INVALID_ARGUMENT',
    message: 'SecureStorage.remove needs a key',
    sites: ['watchos', 'wearos'],
  },
  keychain: {
    code: 'NATIVE_ERROR',
    message: 'SecureStorage.{method} failed: Keychain status {status}',
    sites: ['watchos'],
  },
  unknownFormat: {
    code: 'NATIVE_ERROR',
    message: 'SecureStorage.get: the stored value for key "{key}" is not in a known format',
    sites: ['watchos'],
  },
  notRead: {
    code: 'NATIVE_ERROR',
    message: 'SecureStorage.get: the stored value for key "{key}" could not be read: {reason}',
    sites: ['wearos'],
  },
  notWritten: {
    code: 'NATIVE_ERROR',
    message: 'SecureStorage.set: the value for key "{key}" could not be written',
    sites: ['wearos'],
  },
  notRemoved: {
    code: 'NATIVE_ERROR',
    message: 'SecureStorage.remove: key "{key}" could not be removed',
    sites: ['wearos'],
  },
  notCleared: {
    code: 'NATIVE_ERROR',
    message: 'SecureStorage.clear could not write',
    sites: ['wearos'],
  },
  failed: {
    code: 'NATIVE_ERROR',
    message: 'SecureStorage.{method} failed: {reason}',
    sites: ['wearos'],
  },
  failedWithKind: {
    code: 'NATIVE_ERROR',
    message: 'SecureStorage.{method} failed: {kind}: {reason}',
    sites: ['wearos'],
  },
})
