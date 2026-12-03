import { getBridge, getPlatform, registerPlugin } from '@wearjs/core'

/** Whether the platform's attestation service can be used on this watch. */
export interface AttestationAvailability {
  supported: boolean
}

export interface PrepareOptions {
  /**
   * The number of the Google Cloud project that has the Play Integrity API
   * enabled, as a string of digits. Required on Wear OS, unused on watchOS.
   */
  cloudProjectNumber?: string
}

export interface AttestKeyOptions {
  /** The key id `createKey` returned. */
  keyId: string
  /** The one-time challenge the app's server issued. Its UTF-8 bytes are hashed with SHA-256. */
  challenge: string
}

export interface AssertOptions {
  /**
   * What the request is bound to, with a fresh server challenge in it. Its
   * UTF-8 bytes are hashed with SHA-256 on both platforms, so the server
   * hashes the same string it received.
   */
  clientData: string
  /** The attested key id; required on watchOS, unused on Wear OS. */
  keyId?: string
}

/**
 * - `platform` — which verifier the server needs: `apple` for an App Attest
 *   assertion, `google` for a Play Integrity token
 * - `token` — the assertion as base64 (watchOS) or the integrity token as
 *   Google Play returned it (Wear OS)
 */
export interface AssertResult {
  platform: 'apple' | 'google'
  token: string
}

export const MIN_CHALLENGE_LENGTH = 16
export const MAX_CHALLENGE_LENGTH = 512
export const MAX_CLIENT_DATA_LENGTH = 4096
export const MAX_KEY_ID_LENGTH = 256
export const MAX_PROJECT_NUMBER_DIGITS = 20

/** The rejections the shells send. */
export const ATTESTATION_MESSAGES = {
  notSupported: (method: string) => `Attestation.${method} failed: not supported on this watch`,
  invalidKey: (method: string) =>
    `Attestation.${method} failed: the key is not valid, create a new one`,
  unreachable: (method: string) =>
    `Attestation.${method} failed: the attestation service is not reachable, try again`,
  tooManyRequests: (method: string) =>
    `Attestation.${method} failed: too many requests, try again later`,
  playStore: (method: string) =>
    `Attestation.${method} failed: Google Play Store is missing or out of date`,
  playServices: (method: string) =>
    `Attestation.${method} failed: Google Play services is missing or out of date`,
  projectNumber: (method: string) =>
    `Attestation.${method} failed: the cloud project number is not valid`,
  appNotRecognized: (method: string) =>
    `Attestation.${method} failed: the app is not recognized on this watch`,
  invalidArguments: (method: string) => `Attestation.${method} failed: invalid arguments`,
  cancelled: (method: string) => `Attestation.${method} failed: cancelled`,
  notOnWearos: (method: string) => `Attestation.${method} failed: not available on Wear OS`,
  notPrepared: 'Attestation.assert failed: call prepare first',
  needsCloudProjectNumber: 'Attestation.prepare needs cloudProjectNumber on Wear OS',
  needsKeyId: 'Attestation.assert needs keyId on watchOS',
} as const

/** Failures {@link DevAttestation.nextFailure} can simulate. */
export type AttestationFailure =
  | 'notSupported'
  | 'invalidKey'
  | 'unreachable'
  | 'tooManyRequests'
  | 'playStore'
  | 'playServices'
  | 'projectNumber'
  | 'appNotRecognized'
  | 'invalidArguments'

const DIGITS = /^[0-9]+$/

const checkLength = (label: string, value: unknown, min: number, max: number): string => {
  if (typeof value !== 'string' || value.length < min || value.length > max) {
    throw new Error(`${label} must be ${min} to ${max} characters`)
  }
  return value
}

const keyIdArg = (method: string, value: unknown): string =>
  checkLength(`Attestation.${method} keyId`, value, 1, MAX_KEY_ID_LENGTH)

const prepareArgs = (options: PrepareOptions | undefined): PrepareOptions => {
  const number = options?.cloudProjectNumber as unknown
  if (number === undefined) return {}
  if (
    typeof number !== 'string' ||
    number.length > MAX_PROJECT_NUMBER_DIGITS ||
    !DIGITS.test(number)
  ) {
    throw new Error(
      `Attestation.prepare cloudProjectNumber must be a string of 1 to ${MAX_PROJECT_NUMBER_DIGITS} digits`,
    )
  }
  return { cloudProjectNumber: number }
}

const attestKeyArgs = (options: AttestKeyOptions | undefined): AttestKeyOptions => ({
  keyId: keyIdArg('attestKey', options?.keyId),
  challenge: checkLength(
    'Attestation.attestKey challenge',
    options?.challenge,
    MIN_CHALLENGE_LENGTH,
    MAX_CHALLENGE_LENGTH,
  ),
})

const assertArgs = (options: AssertOptions | undefined): AssertOptions => {
  const args: AssertOptions = {
    clientData: checkLength(
      'Attestation.assert clientData',
      options?.clientData,
      1,
      MAX_CLIENT_DATA_LENGTH,
    ),
  }
  if (options?.keyId !== undefined) args.keyId = keyIdArg('assert', options.keyId)
  return args
}

/**
 * Evidence for the app's own server that a request comes from the genuine
 * app on a genuine device: App Attest and DeviceCheck on watchOS, the Play
 * Integrity API on Wear OS. The plugin hands the platform's attestation,
 * assertion or token to the script. Nothing is verified on the watch: the
 * app sends it to its server, and the server checks it.
 */
export interface AttestationPlugin {
  getAvailability(): Promise<AttestationAvailability>
  /** Wear OS: warms up the integrity token provider. watchOS: resolves at once. */
  prepare(options?: PrepareOptions): Promise<void>
  /** A new App Attest key (watchOS only). The app stores the key id. */
  createKey(): Promise<{ keyId: string }>
  /** Apple's attestation of a key, as base64, bound to the server's challenge (watchOS only). */
  attestKey(options: AttestKeyOptions): Promise<{ attestation: string }>
  /** An assertion (watchOS) or an integrity token (Wear OS) bound to `clientData`. */
  assert(options: AssertOptions): Promise<AssertResult>
  /** A DeviceCheck token, as base64 (watchOS only). */
  getDeviceToken(): Promise<{ token: string }>
}

/** Calls that carry key ids, attestations, assertions or tokens stay out of developer-tools events. */
const SECRET = { redact: true }

/** Watch implementation: bridge calls handled by the shell natively. */
class BridgeAttestation implements AttestationPlugin {
  getAvailability(): Promise<AttestationAvailability> {
    return getBridge(getPlatform()).call<AttestationAvailability>('Attestation', 'getAvailability')
  }

  async prepare(options?: PrepareOptions): Promise<void> {
    const args = prepareArgs(options)
    if (getPlatform() === 'wearos' && args.cloudProjectNumber === undefined) {
      throw new Error(ATTESTATION_MESSAGES.needsCloudProjectNumber)
    }
    await getBridge(getPlatform()).call('Attestation', 'prepare', args)
  }

  createKey(): Promise<{ keyId: string }> {
    return getBridge(getPlatform()).call<{ keyId: string }>('Attestation', 'createKey', {}, SECRET)
  }

  async attestKey(options: AttestKeyOptions): Promise<{ attestation: string }> {
    const args = attestKeyArgs(options)
    return getBridge(getPlatform()).call<{ attestation: string }>(
      'Attestation',
      'attestKey',
      args,
      SECRET,
    )
  }

  async assert(options: AssertOptions): Promise<AssertResult> {
    const args = assertArgs(options)
    const platform = getPlatform()
    if (platform === 'watchos' && args.keyId === undefined) {
      throw new Error(ATTESTATION_MESSAGES.needsKeyId)
    }
    // Wear OS has no key: the id stays on the script's side of the bridge.
    if (platform === 'wearos') delete args.keyId
    return getBridge(platform).call<AssertResult>('Attestation', 'assert', args, SECRET)
  }

  getDeviceToken(): Promise<{ token: string }> {
    return getBridge(getPlatform()).call<{ token: string }>(
      'Attestation',
      'getDeviceToken',
      {},
      SECRET,
    )
  }
}

/**
 * Dev fallback: every call succeeds at once with the results set on the
 * instance, unless {@link DevAttestation.nextFailure} names a failure for
 * the next call. {@link DevAttestation.platform} chooses which watch it
 * behaves like: `apple` needs a `keyId` for `assert`; `google` needs
 * `prepare` first and rejects the calls Wear OS does not have. What it
 * returns proves nothing, and a server must not accept it.
 */
export class DevAttestation implements AttestationPlugin {
  availability: AttestationAvailability = { supported: true }
  platform: 'apple' | 'google' = 'apple'
  /** Returned by createKey. */
  keyId = 'dev-key-id'
  /** Returned by attestKey. */
  attestation = 'ZGV2LWF0dGVzdGF0aW9u'
  /** Returned by assert. */
  token = 'ZGV2LXRva2Vu'
  /** Returned by getDeviceToken. */
  deviceToken = 'ZGV2LWRldmljZS10b2tlbg=='
  /** The next call other than getAvailability rejects with this failure, then it is cleared. */
  nextFailure: AttestationFailure | undefined
  /** Whether prepare has succeeded with `platform` set to `google`. */
  prepared = false

  async getAvailability(): Promise<AttestationAvailability> {
    return { ...this.availability }
  }

  private fail(method: string): void {
    const failure = this.nextFailure
    if (failure === undefined) return
    this.nextFailure = undefined
    throw new Error(ATTESTATION_MESSAGES[failure](method))
  }

  private appleOnly(method: string): void {
    if (this.platform === 'google') throw new Error(ATTESTATION_MESSAGES.notOnWearos(method))
  }

  async prepare(options?: PrepareOptions): Promise<void> {
    const args = prepareArgs(options)
    if (this.platform === 'google' && args.cloudProjectNumber === undefined) {
      throw new Error(ATTESTATION_MESSAGES.needsCloudProjectNumber)
    }
    this.fail('prepare')
    if (this.platform === 'google') this.prepared = true
  }

  async createKey(): Promise<{ keyId: string }> {
    this.appleOnly('createKey')
    this.fail('createKey')
    return { keyId: this.keyId }
  }

  async attestKey(options: AttestKeyOptions): Promise<{ attestation: string }> {
    attestKeyArgs(options)
    this.appleOnly('attestKey')
    this.fail('attestKey')
    return { attestation: this.attestation }
  }

  async assert(options: AssertOptions): Promise<AssertResult> {
    const args = assertArgs(options)
    if (this.platform === 'apple' && args.keyId === undefined) {
      throw new Error(ATTESTATION_MESSAGES.needsKeyId)
    }
    if (this.platform === 'google' && !this.prepared) {
      throw new Error(ATTESTATION_MESSAGES.notPrepared)
    }
    this.fail('assert')
    return { platform: this.platform, token: this.token }
  }

  async getDeviceToken(): Promise<{ token: string }> {
    this.appleOnly('getDeviceToken')
    this.fail('getDeviceToken')
    return { token: this.deviceToken }
  }
}

export { BridgeAttestation }

/** The `Attestation` plugin: {@link BridgeAttestation} on watchOS and Wear OS, {@link DevAttestation} in development. */
export const Attestation = registerPlugin<AttestationPlugin>('Attestation', {
  watchos: () => new BridgeAttestation(),
  wearos: () => new BridgeAttestation(),
  dev: () => new DevAttestation(),
})
