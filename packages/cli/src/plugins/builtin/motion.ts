import type { WearPluginDescriptor } from '../descriptor'

export const MOTION = {
  descriptor: 1,
  name: 'Motion',
  capabilities: [
    {
      key: 'motion',
      description:
        'Accelerometer, gyroscope, step and altitude readings through @wearjs/plugin-motion, while the app is in front. On watchOS it adds NSMotionUsageDescription from `watchos.motionUsageDescription`; on Wear OS the activity-recognition permission for steps.',
    },
  ],
  config: [
    {
      path: 'watchos.motionUsageDescription',
      type: 'string',
      description:
        'Text of `NSMotionUsageDescription`, which the permission prompt shows before the app reads steps or altitude. Required to generate the watchOS project with `capabilities.motion` on.',
      pattern: '\\S',
      example: 'Counts your steps and tracks climbs during a session.',
      // The app crashes on the first pedometer or altimeter call without it.
      requiredWhen: { capability: 'motion' },
      requiredMessage:
        'capabilities.motion needs watchos.motionUsageDescription: the text the motion permission prompt shows',
    },
  ],
  js: { api: 'Motion', dev: 'DevMotion' },
  watchos: {
    plugin: 'WearMotionPlugin',
    sources: [
      { from: 'native/watchos/WearMotionPlugin.swift' },
      { from: 'native/watchos/WearMotion.swift' },
    ],
    infoPlist: [
      { key: 'NSMotionUsageDescription', value: { config: 'watchos.motionUsageDescription' } },
    ],
    // Core Motion's time-since-boot stamps become dates (absolute timestamps
    // of events in the app).
    privacy: [{ category: 'NSPrivacyAccessedAPICategorySystemBootTime', reasons: ['8FFB.1'] }],
  },
  wearos: {
    plugin: 'wearjs.shell.WearMotionPlugin',
    sources: [
      { from: 'native/wearos/WearMotionPlugin.kt' },
      { from: 'native/wearos/WearMotionModel.kt' },
      { from: 'native/wearos/WearMotion.kt' },
    ],
    tests: [{ from: 'native/wearos/tests/WearMotionModelTest.kt' }],
    permissions: [{ name: 'android.permission.ACTIVITY_RECOGNITION' }],
  },
} as const satisfies WearPluginDescriptor
