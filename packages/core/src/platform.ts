import type { WearPlatform } from './types'
import { isWearPlatform } from './types'

/**
 * Globals wear.js inspects for platform detection. Host shells inject their
 * bridge object (and may set WEAR_PLATFORM explicitly) before app code runs.
 */
export interface PlatformGlobals {
  /** Explicit override, set by host shells or tests. */
  WEAR_PLATFORM?: string
  /** Apple Watch host bridge injected into QuickJS by the SwiftUI shell. */
  WearWatchosBridge?: unknown
  /** Wear OS host bridge injected into the JS engine by the Compose shell. */
  WearAndroidBridge?: unknown
}

/**
 * Detect the platform: explicit override first, then injected host bridges
 * (watches have no user agents worth sniffing — shells always inject),
 * then `dev` for plain node/browser development.
 */
export function detectPlatform(globals: PlatformGlobals): WearPlatform {
  if (isWearPlatform(globals.WEAR_PLATFORM)) {
    return globals.WEAR_PLATFORM
  }
  if (globals.WearWatchosBridge !== undefined) {
    return 'watchos'
  }
  if (globals.WearAndroidBridge !== undefined) {
    return 'wearos'
  }
  return 'dev'
}

let currentPlatform: WearPlatform | undefined

const globalScope = (): PlatformGlobals => globalThis as PlatformGlobals

/** The platform the app is running on, detected once and cached. */
export function getPlatform(): WearPlatform {
  if (currentPlatform === undefined) {
    currentPlatform = detectPlatform(globalScope())
  }
  return currentPlatform
}

/** Force the platform. Host shells call this; tests use it to simulate. */
export function setPlatform(platform: WearPlatform): void {
  currentPlatform = platform
}

/** Clear the cached detection so the next `getPlatform()` re-detects. */
export function resetPlatform(): void {
  currentPlatform = undefined
}

/** True when running inside a watch host shell (not plain dev). */
export function isWatch(): boolean {
  return getPlatform() !== 'dev'
}
