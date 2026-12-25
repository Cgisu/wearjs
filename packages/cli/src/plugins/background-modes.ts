/**
 * The Info.plist key that takes each background mode of a watch app. App
 * Store Connect refuses an upload that has a mode under the other key
 * ("The value for the key 'WKBackgroundModes' … is invalid"), and the system
 * ignores it there.
 *
 * - `WKBackgroundModes`:
 *   developer.apple.com/documentation/bundleresources/information-property-list/wkbackgroundmodes
 * - `UIBackgroundModes` on watchOS:
 *   developer.apple.com/documentation/xcode/configuring-background-execution-modes
 */
export const BACKGROUND_MODE_KEYS: Readonly<
  Record<string, 'WKBackgroundModes' | 'UIBackgroundModes'>
> = {
  'workout-processing': 'WKBackgroundModes',
  'self-care': 'WKBackgroundModes',
  mindfulness: 'WKBackgroundModes',
  'physical-therapy': 'WKBackgroundModes',
  alarm: 'WKBackgroundModes',
  'underwater-depth': 'WKBackgroundModes',
  audio: 'UIBackgroundModes',
  location: 'UIBackgroundModes',
  voip: 'UIBackgroundModes',
  'remote-notification': 'UIBackgroundModes',
}

/** Whether `mode` is a background mode of a watch app. */
export const isBackgroundMode = (mode: string): boolean => Object.hasOwn(BACKGROUND_MODE_KEYS, mode)

/** The problem with a mode that is none, for a plugin descriptor and for a configured value. */
export const unknownBackgroundMode = (mode: string): string =>
  `"${mode}" is not a background mode of a watch app (${Object.keys(BACKGROUND_MODE_KEYS).join(', ')})`
