import type { WearPluginDescriptor } from '../descriptor'
import { FRAGMENT_VERSION } from './shell'

/** Play Integrity library of the Attestation plugin: standard requests. */
export const PLAY_INTEGRITY_VERSION = '1.6.0'

/**
 * No entitlement on watchOS: the app uses the sandbox App Attest service in
 * development and the production service once distributed.
 */
export const ATTESTATION = {
  descriptor: 1,
  name: 'Attestation',
  capabilities: [
    {
      key: 'attestation',
      description:
        "Evidence for the app's own server through @wearjs/plugin-attestation; nothing is verified on the watch. On watchOS App Attest keys, attestations and assertions and DeviceCheck tokens (DeviceCheck framework, no entitlement); on Wear OS Play Integrity standard requests (com.google.android.play:integrity).",
    },
  ],
  js: { api: 'Attestation', dev: 'DevAttestation' },
  watchos: {
    plugin: 'WearAttestationPlugin',
    sources: [
      { from: 'native/watchos/WearAttestationPlugin.swift' },
      { from: 'native/watchos/WearAttestation.swift' },
    ],
  },
  wearos: {
    plugin: 'wearjs.shell.WearAttestationPlugin',
    sources: [
      { from: 'native/wearos/WearAttestationPlugin.kt' },
      { from: 'native/wearos/WearAttestationModel.kt' },
      { from: 'native/wearos/WearAttestationSource.kt' },
    ],
    tests: [{ from: 'native/wearos/tests/WearAttestationModelTest.kt' }],
    dependencies: [
      {
        notation: `com.google.android.play:integrity:${PLAY_INTEGRITY_VERSION}`,
        comment:
          "Attestation plugin: Play Integrity standard requests (a token provider,\nthen one token for each request the app's server protects).",
      },
      {
        notation: `androidx.fragment:fragment:${FRAGMENT_VERSION}`,
        comment:
          'play-services-basement brings Fragment 1.1.0, which release lint rejects next\nto Activity 1.9 (InvalidFragmentVersionForActivityResult).',
      },
    ],
  },
} as const satisfies WearPluginDescriptor
