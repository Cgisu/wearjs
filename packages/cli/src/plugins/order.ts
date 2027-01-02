import type { CapabilityKey } from './builtin'

/**
 * The order of the built-in plugins' entries in each list of a generated
 * project, by capability key. The lists were written by hand in these orders
 * before they were rendered from descriptors, and the tables keep the output
 * the same; a later change may replace them with the plugin order of the
 * built-in table, as a change of the generated output of its own.
 *
 * An entry belongs to the capability its `when` names first, otherwise to its
 * plugin's own capability (the push entries of the notifications plugin are
 * listed under `push`). Entries of a capability that is not in a table follow
 * the table's, in plugin order.
 */
export const LIST_ORDER = {
  /** `<uses-permission>` in the watch app's manifest; a name already written is skipped. */
  wearosPermissions: ['haptics', 'health', 'motion', 'location', 'notifications', 'sessions'],
  /** `<uses-feature>`. */
  wearosFeatures: ['location'],
  /** `<queries>`. */
  wearosQueries: ['speech'],
  /** Services and receivers inside `<application>`. */
  wearosComponents: ['health', 'sessions', 'phoneLink', 'notifications', 'push'],
  /** Maven repositories in settings.gradle; no built-in plugin declares one. */
  gradleRepositories: [],
  /** The app module's dependency blocks, one per capability, each followed by an empty line. */
  gradleDependencies: [
    'health',
    'location',
    'phoneLink',
    'sessions',
    'signIn',
    'attestation',
    'push',
    'widgets',
  ],
  /** Info.plist keys of the watch app. */
  infoPlist: ['location', 'motion', 'health'],
  /** `WKBackgroundModes` and `UIBackgroundModes` (background-modes.ts). */
  backgroundModes: ['sessions', 'health'],
  /** The watch app's entitlements. */
  entitlements: ['health', 'notifications', 'push', 'signIn'],
  /** Required-reason API categories, after the shell's; reasons merge per category. */
  privacy: ['motion', 'storage', 'notifications'],
  /** Plugin sources of the watchOS project (and the files of their host features). */
  watchosFiles: [
    'haptics',
    'storage',
    'secureStorage',
    'health',
    'sessions',
    'motion',
    'location',
    'buttons',
    'speech',
    'signIn',
    'attestation',
    'notifications',
    'phoneLink',
    'widgets',
  ],
  /** Plugin sources, tests and resources of the Wear OS project (and the files of their host features). */
  wearosFiles: [
    'haptics',
    'storage',
    'secureStorage',
    'health',
    'motion',
    'location',
    'buttons',
    'speech',
    'signIn',
    'attestation',
    'notifications',
    'sessions',
    'push',
    'phoneLink',
    'widgets',
  ],
} as const satisfies Record<string, readonly CapabilityKey[]>

export type ListName = keyof typeof LIST_ORDER
