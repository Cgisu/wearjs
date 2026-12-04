import type { WearPluginDescriptor } from '../descriptor'

/**
 * Health Services client library. The 1.1 line is built with Kotlin 2.1, the
 * version of the shell's Kotlin compiler (KOTLIN_VERSION).
 */
export const HEALTH_SERVICES_VERSION = '1.1.0'

/**
 * Health Services returns Guava's ListenableFuture and brings Guava at run
 * time; this is the same version, declared so the type is on the compile
 * classpath as well.
 */
export const GUAVA_VERSION = '31.1-android'

export const HEALTH = {
  descriptor: 1,
  name: 'Health',
  capabilities: [
    {
      key: 'health',
      description:
        'Heart rate and workout streaming through @wearjs/plugin-health. On watchOS it adds the HealthKit capability, the workout-processing background mode and the two usage descriptions (`watchos.healthShareUsageDescription`, `watchos.healthUpdateUsageDescription`, both required). On Wear OS it adds the Health Services dependency, a foreground service for workouts and the permissions for the target API.',
    },
  ],
  config: [
    {
      path: 'watchos.healthShareUsageDescription',
      type: 'string',
      description:
        'Text of `NSHealthShareUsageDescription`, which the permission prompt shows when the app reads health data. Required when `capabilities.health` is true; say what the app reads and why.',
      pattern: '\\S',
      example: 'Workouts reads your heart rate and energy burned during a workout.',
      // Checked by requireHealthUsageDescriptions (config.ts), with its fixes.
      requiredWhen: { capability: 'health' },
    },
    {
      path: 'watchos.healthUpdateUsageDescription',
      type: 'string',
      description:
        'Text of `NSHealthUpdateUsageDescription`, which the permission prompt shows when the app saves a workout to Health. Required when `capabilities.health` is true; say what the app saves and why.',
      pattern: '\\S',
      example: 'Workouts saves your finished workouts to Health.',
      requiredWhen: { capability: 'health' },
    },
  ],
  js: { api: 'Health', dev: 'DevHealth' },
  watchos: {
    plugin: 'WearHealthPlugin',
    launch: true,
    sources: [
      { from: 'native/watchos/WearHealthPlugin.swift' },
      { from: 'native/watchos/WearHealthModel.swift' },
      { from: 'native/watchos/WearHealth.swift' },
    ],
    // Both usage descriptions, which App Review requires and the permission
    // prompt shows.
    infoPlist: [
      {
        key: 'NSHealthShareUsageDescription',
        value: { config: 'watchos.healthShareUsageDescription' },
      },
      {
        key: 'NSHealthUpdateUsageDescription',
        value: { config: 'watchos.healthUpdateUsageDescription' },
      },
    ],
    // Keeps a workout session running with the app out of front.
    backgroundModes: [{ mode: 'workout-processing' }],
    entitlements: [
      { key: 'com.apple.developer.healthkit', value: true },
      { key: 'com.apple.developer.healthkit.access', value: [] },
    ],
  },
  wearos: {
    plugin: 'wearjs.shell.WearHealthPlugin',
    sources: [
      { from: 'native/wearos/WearHealthPlugin.kt' },
      { from: 'native/wearos/WearHealthModel.kt' },
      { from: 'native/wearos/WearHealth.kt' },
    ],
    tests: [{ from: 'native/wearos/tests/WearHealthModelTest.kt' }],
    // BODY_SENSORS up to API 35 and READ_HEART_RATE from API 36,
    // ACTIVITY_RECOGNITION for steps and energy, and the foreground service
    // permissions a workout needs.
    permissions: [
      { name: 'android.permission.FOREGROUND_SERVICE' },
      { name: 'android.permission.FOREGROUND_SERVICE_HEALTH' },
      { name: 'android.permission.ACTIVITY_RECOGNITION' },
      {
        name: 'android.permission.BODY_SENSORS',
        maxSdkVersion: 35,
        when: { targetSdkAtLeast: 36 },
      },
      { name: 'android.permission.health.READ_HEART_RATE', when: { targetSdkAtLeast: 36 } },
      { name: 'android.permission.BODY_SENSORS', when: { not: { targetSdkAtLeast: 36 } } },
    ],
    components: [
      {
        kind: 'service',
        name: 'wearjs.shell.WearWorkoutService',
        exported: false,
        foregroundServiceType: 'health',
        comment:
          'Owns a workout: Health Services needs a foreground service of the\nhealth type for an exercise to run with the screen off.',
      },
    ],
    dependencies: [
      {
        notation: `androidx.health:health-services-client:${HEALTH_SERVICES_VERSION}`,
        comment:
          "Health plugin: Health Services for workouts and heart-rate readings. Its\ncalls return Guava's ListenableFuture; Guava is declared at the version\nthe library brings at run time, so the type compiles.",
      },
      { notation: `com.google.guava:guava:${GUAVA_VERSION}` },
    ],
  },
} as const satisfies WearPluginDescriptor
