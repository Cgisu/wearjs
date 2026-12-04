import type { WearPluginDescriptor } from '../descriptor'
import { FRAGMENT_VERSION } from './shell'

/**
 * Fused location provider of the Location plugin (play-services-location).
 * 21.4.0 carries Kotlin 2.3 metadata, which the shell's Kotlin 2.1 compiler
 * rejects; 21.3.0 compiles.
 */
export const PLAY_SERVICES_LOCATION_VERSION = '21.3.0'

export const LOCATION = {
  descriptor: 1,
  name: 'Location',
  capabilities: [
    {
      key: 'location',
      description:
        "The watch's position through @wearjs/plugin-location, while the app is in front. On watchOS it adds NSLocationWhenInUseUsageDescription from `watchos.locationUsageDescription`; on Wear OS the fine and coarse location permissions and the fused location provider.",
    },
  ],
  config: [
    {
      path: 'watchos.locationUsageDescription',
      type: 'string',
      description:
        'Text of `NSLocationWhenInUseUsageDescription`, which the permission prompt shows before the app reads its position. Required to generate the watchOS project with `capabilities.location` on.',
      pattern: '\\S',
      example: 'Shows how far you have walked.',
      requiredWhen: { capability: 'location' },
      requiredMessage:
        'capabilities.location needs watchos.locationUsageDescription: the text the location permission prompt shows',
    },
  ],
  js: { api: 'Location', dev: 'DevLocation' },
  watchos: {
    plugin: 'WearLocationPlugin',
    sources: [
      { from: 'native/watchos/WearLocationPlugin.swift' },
      { from: 'native/watchos/WearLocation.swift' },
    ],
    infoPlist: [
      {
        key: 'NSLocationWhenInUseUsageDescription',
        value: { config: 'watchos.locationUsageDescription' },
      },
    ],
  },
  wearos: {
    plugin: 'wearjs.shell.WearLocationPlugin',
    sources: [
      { from: 'native/wearos/WearLocationPlugin.kt' },
      { from: 'native/wearos/WearLocationModel.kt' },
      { from: 'native/wearos/WearLocationSource.kt' },
    ],
    tests: [{ from: 'native/wearos/tests/WearLocationModelTest.kt' }],
    permissions: [
      { name: 'android.permission.ACCESS_COARSE_LOCATION' },
      { name: 'android.permission.ACCESS_FINE_LOCATION' },
    ],
    features: [
      { name: 'android.hardware.location.gps', required: false },
      { name: 'android.hardware.location.network', required: false },
    ],
    dependencies: [
      {
        notation: `com.google.android.gms:play-services-location:${PLAY_SERVICES_LOCATION_VERSION}`,
        comment:
          'Location plugin: the fused location provider, which may take the position from the phone.',
      },
      {
        notation: `androidx.fragment:fragment:${FRAGMENT_VERSION}`,
        comment:
          'play-services-base brings Fragment 1.1.0, which release lint rejects next\nto Activity 1.9 (InvalidFragmentVersionForActivityResult).',
      },
    ],
  },
} as const satisfies WearPluginDescriptor
