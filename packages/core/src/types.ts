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

/**
 * A handle returned by event subscriptions, used to unsubscribe. `remove()`
 * is synchronous on every plugin: the listener gets nothing more once it
 * returns, and native clean-up that follows runs on its own and reports its
 * failures.
 */
export interface PluginListenerHandle {
  remove(): void
}

/**
 * The state of one permission: `granted`, `denied`, or `prompt` while the
 * user has not been asked (or the platform cannot tell without asking).
 */
export type PermissionState = 'granted' | 'denied' | 'prompt'

/**
 * A plugin implementation for one platform: direct, factory, or async
 * factory (for lazy loading platform code).
 */
export type PluginImplementation<T> = T | (() => T | Promise<T>)

/**
 * Map of platform name to implementation. `dev` runs in development and
 * tests only: a watch uses its own entry, or the `fallback` option, never
 * `dev`.
 */
export type PluginImplementations<T> = Partial<Record<WearPlatform, PluginImplementation<T>>>

export interface RegisterPluginOptions<T> {
  /**
   * Fallback used when the platform has no entry. It is the explicit way to
   * run a JavaScript implementation on a watch; in development the `dev`
   * entry comes first.
   */
  fallback?: PluginImplementation<T>
  /**
   * Methods whose arguments and results the developer tools never show. On a
   * watch the bridge implementation keeps them out with `redact` on each call;
   * in the browser preview the calls of the plugin's API are traced by method,
   * so the plugin names them here. For calls that carry credentials.
   */
  redact?: readonly string[]
}
