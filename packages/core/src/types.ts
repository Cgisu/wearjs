/**
 * Platforms wear.js runs on.
 *
 * - `watchos` — Apple Watch host shell (SwiftUI + bundled QuickJS; watchOS
 *   has neither WKWebView nor JavaScriptCore)
 * - `wearos` — Wear OS host shell (Compose + bundled JS engine; Wear OS has
 *   no WebView). Samsung Galaxy Watch 4+ is Wear OS.
 * - `dev` — plain node/browser during development and testing
 */
export type WearPlatform = 'watchos' | 'wearos' | 'dev'

/** Every {@link WearPlatform}. */
export const WEAR_PLATFORMS: readonly WearPlatform[] = ['watchos', 'wearos', 'dev']

/** Whether `value` is one of {@link WEAR_PLATFORMS}. */
export const isWearPlatform = (value: unknown): value is WearPlatform =>
  typeof value === 'string' && (WEAR_PLATFORMS as string[]).includes(value)

/** A handle returned by event subscriptions, used to unsubscribe. */
export interface PluginListenerHandle {
  remove(): void
}

/**
 * A plugin implementation for one platform: direct, factory, or async
 * factory (for lazy loading platform code).
 */
export type PluginImplementation<T> = T | (() => T | Promise<T>)

/**
 * Map of platform name to implementation. `dev` doubles as the fallback
 * when no implementation exists for the detected platform.
 */
export type PluginImplementations<T> = Partial<Record<WearPlatform, PluginImplementation<T>>>

export interface RegisterPluginOptions<T> {
  /** Fallback used when the platform has no entry. Defaults to `dev`. */
  fallback?: PluginImplementation<T>
}

/** Shape of `wear.config.json` at the root of a wear.js project. */
export interface WearConfig {
  /** JSON Schema reference for editors; it has no effect at run time. */
  $schema?: string
  /** Reverse-DNS application id, e.g. `com.example.mywatchapp`. */
  appId: string
  /** Human readable application name. */
  appName: string
  /** Directory containing the app source; its `app.js` bundle is the entry. */
  appDir: string
  /** Marketing version (dotted numbers). Default `1.0.0`. */
  version?: string
  /** Build number, a positive integer. Default 1. */
  build?: number
  /** Path, relative to the project, to a 1024x1024 opaque PNG app icon. */
  icon?: string
  watchos?: WatchosConfig
  wearos?: WearosConfig
  /** Opt-in platform capabilities; each gates a native handler + permissions. */
  capabilities?: WearCapabilities
  /** Network policy for `fetch` (release builds are HTTPS-only). */
  network?: WearNetworkConfig
}

/** Which hosts the app's `fetch` may reach. */
export interface WearNetworkConfig {
  /** Host names (`api.example.com`) or subdomain wildcards (`*.example.com`); empty allows any HTTPS host. */
  allow?: string[]
}

/** Native capabilities: `health`, `secureStorage`, `phoneLink`, `notifications`, `push`, `sessions`, `motion`, `location`, `buttons`, `speech`, `signIn` and `attestation` are opt-in; `haptics` and `storage` default to on. */
export interface WearCapabilities {
  /** Heart-rate / workout streaming via @wearjs/plugin-health. Default off. */
  health?: boolean
  /** Vibration via @wearjs/plugin-haptics. Default on. */
  haptics?: boolean
  /** Key-value storage via @wearjs/plugin-storage. Default on. */
  storage?: boolean
  /** Keystore-backed string values via @wearjs/plugin-secure-storage. Default off. */
  secureStorage?: boolean
  /** Messages with a companion phone app via @wearjs/plugin-phone-link. Default off. */
  phoneLink?: boolean
  /** Local notifications via @wearjs/plugin-notifications. Default off. */
  notifications?: boolean
  /** Push notifications via @wearjs/plugin-notifications; turns on `notifications`. Default off. */
  push?: boolean
  /** Long-running user sessions via @wearjs/plugin-sessions. Default off. */
  sessions?: boolean
  /** Motion sensor readings via @wearjs/plugin-motion. Default off. */
  motion?: boolean
  /** The watch's position via @wearjs/plugin-location. Default off. */
  location?: boolean
  /** Multifunction button presses via @wearjs/plugin-buttons. Default off. */
  buttons?: boolean
  /** Spoken text and cue sounds via @wearjs/plugin-speech. Default off. */
  speech?: boolean
  /** Sign in with Apple, Credential Manager and OAuth via @wearjs/plugin-sign-in. Default off. */
  signIn?: boolean
  /** App Attest, DeviceCheck and Play Integrity via @wearjs/plugin-attestation. Default off. */
  attestation?: boolean
}

/** Apple watchOS settings (developer.apple.com/watchos). */
export interface WatchosConfig {
  /**
   * Bundle identifier of the app in the store; defaults to appId in lower
   * case. The watch app itself is this identifier plus `.watchkitapp`.
   */
  bundleId?: string
  /** Minimum watchOS version, e.g. `9.0`. */
  deploymentTarget?: string
  /** Apple Developer team that signs real-watch builds (`wear run --device`). */
  teamId?: string
  /** Whether the app uses encryption Apple does not exempt. Default false. */
  usesNonExemptEncryption?: boolean
  /** NSHealthShareUsageDescription; required when `capabilities.health` is on. */
  healthShareUsageDescription?: string
  /** NSHealthUpdateUsageDescription; required when `capabilities.health` is on. */
  healthUpdateUsageDescription?: string
  /** The Sign in with Apple entitlement, with `capabilities.signIn`. Default false. */
  signInWithApple?: boolean
}

/** Wear OS settings (developer.android.com/training/wearables). */
export interface WearosConfig {
  /** Gradle applicationId; defaults to appId. */
  applicationId?: string
  minSdkVersion?: number
  targetSdkVersion?: number
}
