import type { ShellDescriptor } from '../descriptor'

/**
 * Fragment over the old release that Google Play services libraries bring
 * along; several plugins and the phone module declare it.
 */
export const FRAGMENT_VERSION = '1.8.5'

/** The shell's own entries of the lists plugins add to; they come first. */
export const SHELL_DESCRIPTOR = {
  watchos: {
    // The scroll tracker of the restore snapshot (WearScrollTracker in
    // WearSnapshot.swift) times how long a row's position holds with
    // ProcessInfo.systemUptime (elapsed time between events in the app).
    privacy: [{ category: 'NSPrivacyAccessedAPICategorySystemBootTime', reasons: ['35F9.1'] }],
  },
  wearos: {
    permissions: [{ name: 'android.permission.INTERNET' }],
    features: [{ name: 'android.hardware.type.watch', required: true }],
  },
} as const satisfies ShellDescriptor

/**
 * `group:artifact` of every library the watch app's Gradle script declares
 * itself. A plugin outside the built-in table cannot declare one of them
 * (a spec checks the list against the generated script).
 */
export const SHELL_ARTIFACTS = [
  'androidx.activity:activity-compose',
  'androidx.core:core-splashscreen',
  'androidx.wear.compose:compose-material3',
  'androidx.wear.compose:compose-foundation',
  'androidx.wear:wear',
  'androidx.wear:wear-input',
  'androidx.compose.material:material-icons-core',
  'org.mozilla:rhino',
  'junit:junit',
  'org.json:json',
  'androidx.test.ext:junit',
  'androidx.test:runner',
  'androidx.test.espresso:espresso-core',
  'androidx.compose.ui:ui-test-junit4',
  'androidx.compose.ui:ui-test-manifest',
] as const
