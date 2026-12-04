import { createBridgePlugin, registerPlugin } from '@wearjs/core'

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

export { BridgeHaptics }

/** The `Haptics` plugin: {@link BridgeHaptics} on watchOS and Wear OS, {@link DevHaptics} in development. */
export const Haptics = registerPlugin<HapticsPlugin>('Haptics', {
  watchos: () => new BridgeHaptics(),
  wearos: () => new BridgeHaptics(),
  dev: () => new DevHaptics(),
})

export { HAPTICS_FAILURES } from './failures'
