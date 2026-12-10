import { createBridgePlugin, describePlugin, registerPlugin } from '@wearjs/core'
import { HAPTICS_FAILURES } from './failures'

/**
 * Semantic haptic types, mapped to:
 * watchOS `WKHapticType` / Wear OS `VibrationEffect` predefined effects.
 */
export type HapticType = 'success' | 'warning' | 'failure' | 'click' | 'start' | 'stop'

export interface HapticsPlugin {
  play(options: { type: HapticType }): Promise<void>
}

/** Watch implementation: one bridge call, handled by the shell. */
class BridgeHaptics implements HapticsPlugin {
  private native = createBridgePlugin('Haptics')

  async play(options: { type: HapticType }): Promise<void> {
    await this.native.call('play', options)
  }
}

/** Dev fallback so app code and tests run without a watch. */
export class DevHaptics implements HapticsPlugin {
  played: HapticType[] = []

  async play(options: { type: HapticType }): Promise<void> {
    this.played.push(options.type)
  }
}

/** Defined by the CLI: `true` in development bundles, `false` in release bundles. */
declare const __WEAR_DEV__: unknown

/** The `Haptics` plugin: `BridgeHaptics` on watchOS and Wear OS, {@link DevHaptics} in development. */
export const Haptics = registerPlugin<HapticsPlugin>('Haptics', {
  watchos: () => new BridgeHaptics(),
  wearos: () => new BridgeHaptics(),
  // A release bundle defines `__WEAR_DEV__` false and leaves the fallback out.
  dev:
    typeof __WEAR_DEV__ === 'undefined' || __WEAR_DEV__ !== false
      ? () => new DevHaptics()
      : undefined,
})

// A development build describes the plugin to the developer tools, which can
// then answer its calls as a shell would; a release bundle leaves this out.
if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
  describePlugin({
    failures: HAPTICS_FAILURES,
    capability: 'haptics',
  })
}

export { HAPTICS_FAILURES }
