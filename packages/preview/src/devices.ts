/** Logical screen size of a watch, in CSS pixels (points on watchOS, dp on Wear OS). */
export interface DeviceSize {
  readonly width: number
  readonly height: number
  /** True for a circular display; the frame is drawn as a circle. */
  readonly round: boolean
}

/**
 * Logical sizes of common watches. watchOS values are the point sizes Apple
 * documents per case size; the Wear OS values are the small and large round
 * classes from the Wear OS design guidance.
 */
export const DEVICE_SIZES = {
  'watchos-41': { width: 176, height: 215, round: false },
  'watchos-45': { width: 198, height: 242, round: false },
  'watchos-49': { width: 205, height: 251, round: false },
  'wearos-small': { width: 192, height: 192, round: true },
  'wearos-large': { width: 227, height: 227, round: true },
} as const satisfies Record<string, DeviceSize>

export type DeviceSizeName = keyof typeof DEVICE_SIZES

export type Skin = 'watchos' | 'wearos'

export interface PreviewOptions {
  skin: Skin
  /** Defaults to the 45 mm watch for `watchos` and the large round watch for `wearos`. */
  size?: DeviceSizeName
  /**
   * URL prefix put before the `src` of an image node (for example
   * `/__wear/`, so `assets/route.png` is requested as `/__wear/assets/route.png`).
   * Without it images are drawn as labelled boxes and nothing is requested.
   */
  assetBase?: string
  /**
   * The always-on display's dimmed screen: the frame takes the skin's dimmed
   * look and each node's `dimmed` hint applies (`hide` keeps the node's space
   * and draws nothing; `placeholder` draws `--` in place of the value of a
   * text or a metric).
   */
  dimmed?: boolean
}

export const defaultSize = (skin: Skin): DeviceSizeName =>
  skin === 'watchos' ? 'watchos-45' : 'wearos-large'

export const resolveSize = (options: PreviewOptions): DeviceSize => {
  const name = options.size ?? defaultSize(options.skin)
  return DEVICE_SIZES[name] ?? DEVICE_SIZES[defaultSize(options.skin)]
}
