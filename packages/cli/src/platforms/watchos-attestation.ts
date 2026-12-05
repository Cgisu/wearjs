/**
 * Swift source of the Attestation plugin on watchOS, generated into the shell
 * only when `capabilities.attestation` is on: App Attest keys, attestations
 * and assertions through DCAppAttestService, and DeviceCheck tokens through
 * DCDevice. The shell adds no entitlement: without
 * `com.apple.developer.devicecheck.appattest-environment` the app uses the
 * sandbox service during development and the production service after
 * distribution. Results carry key ids, attestations, assertions and tokens;
 * nothing in this file prints them, and nothing is verified here.
 */

import { readRepoPluginFile } from './native-files'

export const wearAttestationSwift = readRepoPluginFile(
  'attestation',
  'watchos/WearAttestation.swift',
)
