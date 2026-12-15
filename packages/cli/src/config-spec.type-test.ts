/**
 * Compile-time agreement between `WearConfig` (config.ts) and `CONFIG_SPEC`
 * (config-spec.ts), checked by `pnpm typecheck` and never shipped. At every
 * level the key sets, the value kinds and the required keys must be equal.
 * `FULL_CONFIG` sets every key of the type, so adding a key to `WearConfig`
 * also fails here until the sample (and then the spec) has it; the spec test
 * walks it at run time.
 */
import type { WearConfig } from './config'
import type { CONFIG_SPEC } from './config-spec'

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
type Assert<T extends true> = T

type KindOf<T> = [T] extends [string]
  ? 'string'
  : [T] extends [number]
    ? 'integer'
    : [T] extends [boolean]
      ? 'boolean'
      : [T] extends [readonly string[]]
        ? 'string[]'
        : 'object'

type RequiredKeys<T> = { [P in keyof T]-?: object extends Pick<T, P> ? never : P }[keyof T]
type SpecRequired<S> = {
  [P in keyof S]: S[P] extends { required: true } ? P : never
}[keyof S]

/** True when the key sets, value kinds and required keys of one level are the same. */
type Agree<S extends Record<string, { type: string }>, T> =
  Equal<keyof S, keyof T> extends true
    ? Equal<
        { [K in keyof S & keyof T]: S[K]['type'] },
        { [K in keyof S & keyof T]: KindOf<NonNullable<T[K]>> }
      > extends true
      ? Equal<SpecRequired<S>, RequiredKeys<T>>
      : false
    : false

type Spec = typeof CONFIG_SPEC
type Config = Omit<WearConfig, '$schema'>

export type TopLevel = Assert<Agree<Spec, Config>>
export type Watchos = Assert<Agree<Spec['watchos']['fields'], NonNullable<WearConfig['watchos']>>>
export type Wearos = Assert<Agree<Spec['wearos']['fields'], NonNullable<WearConfig['wearos']>>>
export type Capabilities = Assert<
  Agree<Spec['capabilities']['fields'], NonNullable<WearConfig['capabilities']>>
>
export type Network = Assert<Agree<Spec['network']['fields'], NonNullable<WearConfig['network']>>>
export type Links = Assert<Agree<Spec['links']['fields'], NonNullable<WearConfig['links']>>>
export type Display = Assert<Agree<Spec['display']['fields'], NonNullable<WearConfig['display']>>>

type DeepRequired<T> = { [P in keyof T]-?: T[P] extends object ? Required<T[P]> : T[P] }

/** A config that sets every key; the spec test passes it through the validator and the spec. */
export const FULL_CONFIG: DeepRequired<Config> = {
  appId: 'com.example.mywatchapp',
  appName: 'My Watch App',
  appDir: 'app',
  version: '1.2.0',
  build: 7,
  icon: 'assets/icon.png',
  watchos: {
    bundleId: 'com.example.mywatchapp',
    deploymentTarget: '10.0',
    teamId: 'ABCDE12345',
    usesNonExemptEncryption: true,
    healthShareUsageDescription: 'Reads your heart rate during a workout.',
    healthUpdateUsageDescription: 'Saves your workouts to Health.',
    motionUsageDescription: 'Counts your steps.',
    locationUsageDescription: 'Shows how far you walked.',
    sessionType: 'mindfulness',
    signInWithApple: true,
  },
  wearos: {
    applicationId: 'com.example.mywatchapp',
    minSdkVersion: 33,
    targetSdkVersion: 35,
    engine: 'quickjs',
    googleServicesFile: 'firebase/google-services.json',
    sessionDescription: 'Keeps a breathing exercise running.',
  },
  capabilities: {
    health: true,
    haptics: true,
    storage: true,
    secureStorage: true,
    phoneLink: true,
    notifications: true,
    push: true,
    sessions: true,
    motion: true,
    location: true,
    buttons: true,
    speech: true,
    signIn: true,
    attestation: true,
  },
  plugins: { 'wear-plugin-echo': { enabled: true, greeting: 'Hello' } },
  network: { allow: ['api.example.com'] },
  links: { schemes: ['myapp'] },
  display: { alwaysOn: true },
  phoneLink: { phoneApp: 'external' },
  push: {
    apnsKeyId: 'ABC123DEFG',
    apnsKeyPath: '~/.wearjs/AuthKey_ABC123DEFG.p8',
    fcmServiceAccountPath: '~/.wearjs/firebase-service-account.json',
  },
}
