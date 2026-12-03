import type { ShellDescriptor } from '../descriptor'

/**
 * Fragment over the old release that Google Play services libraries bring
 * along; several plugins and the phone module declare it.
 */
export const FRAGMENT_VERSION = '1.8.5'

/** The shell's own entries of the lists plugins add to; they come first. */
export const SHELL_DESCRIPTOR = {
  watchos: {
    // The render view times how long a scroll position holds with
    // ProcessInfo.systemUptime (elapsed time between events in the app).
    privacy: [{ category: 'NSPrivacyAccessedAPICategorySystemBootTime', reasons: ['35F9.1'] }],
  },
  wearos: {
    permissions: [{ name: 'android.permission.INTERNET' }],
    features: [{ name: 'android.hardware.type.watch', required: true }],
  },
} as const satisfies ShellDescriptor
