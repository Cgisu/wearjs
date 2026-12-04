import type { WearPluginDescriptor } from '../descriptor'
import { FRAGMENT_VERSION } from './shell'

/** The Data Layer client library; the version that compiles with the shell's Kotlin 1.9. */
export const WEARABLE_VERSION = '20.0.1'

export const PHONE_LINK = {
  descriptor: 1,
  name: 'PhoneLink',
  capabilities: [
    {
      key: 'phoneLink',
      description:
        'Messages and shared state with a companion phone app through @wearjs/plugin-phone-link. On watchOS the iOS container becomes a companion iPhone app (WatchConnectivity) and the watch app keeps running without it. On Wear OS it adds a `phone` module with the same application id and signing (Data Layer).',
    },
  ],
  js: { api: 'PhoneLink', dev: 'DevPhoneLink' },
  watchos: {
    plugin: 'WearPhoneLinkPlugin',
    launch: true,
    sources: [
      { from: 'native/watchos/WearPhoneLinkPlugin.swift' },
      // The codec it shares with the iPhone side is embedded in it.
      { from: 'native/watchos/WearPhoneLink.swift' },
    ],
    // The iPhone app that carries the watch app, and its module.
    hostFeatures: ['companionApp'],
  },
  wearos: {
    plugin: 'wearjs.shell.WearPhoneLinkPlugin',
    sources: [
      { from: 'native/wearos/WearPhoneLinkPlugin.kt' },
      { from: 'native/wearos/WearPhoneLinkCodec.kt' },
      { from: 'native/wearos/WearPhoneLink.kt' },
    ],
    tests: [{ from: 'native/wearos/tests/WearPhoneLinkCodecTest.kt' }],
    resources: [
      { from: 'native/wearos/res/values/wear.xml', to: 'values/wear.xml' },
      { from: 'native/wearos/res/raw/keep.xml', to: 'raw/keep.xml' },
    ],
    components: [
      {
        kind: 'service',
        name: 'wearjs.shell.WearPhoneLinkWatchService',
        exported: true,
        intentFilters: [
          {
            actions: ['com.google.android.gms.wearable.DATA_CHANGED'],
            data: { scheme: 'wear', host: '*', pathPrefix: '/wearjs/queue/phone' },
          },
        ],
        comment:
          "Stores the phone's queued messages while the app is not running;\nthe Data Layer starts the service for them.",
      },
    ],
    dependencies: [
      {
        notation: `com.google.android.gms:play-services-wearable:${WEARABLE_VERSION}`,
        comment:
          'PhoneLink plugin: the Wearable Data Layer client (messages, context items,\ncapabilities) shared with the phone module.',
      },
      {
        notation: `androidx.fragment:fragment:${FRAGMENT_VERSION}`,
        comment:
          'play-services-base brings Fragment 1.1.0, which release lint rejects next\nto Activity 1.9 (InvalidFragmentVersionForActivityResult).',
      },
    ],
    // The phone application module, the other end of the wire format.
    hostFeatures: ['phoneModule'],
  },
} as const satisfies WearPluginDescriptor
