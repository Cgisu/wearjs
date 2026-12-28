# Attestation

`@wearjs/plugin-attestation` gives the app's own server evidence that a request comes from the genuine app on a genuine device. It uses App Attest and DeviceCheck on watchOS and the Play Integrity API on Wear OS. The script receives the platform's attestation, assertion or token and sends it to the server; nothing is verified on the watch.

## Install

```sh
npm install @wearjs/plugin-attestation@next
```

Turn the capability on in `wear.config.json`, then run `npx wear sync`:

```json wear.config.json fragment
{
  "capabilities": { "attestation": true }
}
```

## Calls

| Call                               | What it does                                                                                |
| ---------------------------------- | ------------------------------------------------------------------------------------------- |
| `getAvailability()`                | `{ supported }`: whether the platform's service can be used on this watch.                  |
| `prepare({ cloudProjectNumber? })` | Gets ready for `assert`. Wear OS needs the number of the Google Cloud project, as a string. |
| `createKey()`                      | `{ keyId }` of a new key, which the app stores (watchOS).                                   |
| `attestKey({ keyId, challenge })`  | `{ attestation }` of a key, bound to the server's challenge (watchOS).                      |
| `assert({ clientData, keyId? })`   | `{ platform, token }`, bound to `clientData`. watchOS needs the `keyId`.                    |
| `getDeviceToken()`                 | `{ token }`, for DeviceCheck (watchOS).                                                     |

## What each platform offers

|                  | watchOS                                     | Wear OS                                 |
| ---------------- | ------------------------------------------- | --------------------------------------- |
| `prepare`        | resolves at once                            | prepares the integrity token provider   |
| `createKey`      | a new App Attest key                        | not available                           |
| `attestKey`      | Apple's attestation of the key, as base64   | not available                           |
| `assert`         | an assertion, as base64 (`platform: apple`) | an integrity token (`platform: google`) |
| `getDeviceToken` | a DeviceCheck token, as base64              | not available                           |

## The flow

1. The server issues a one-time random challenge of at least 16 bytes.
2. watchOS, once per install: `createKey()`, then `attestKey` with the key id and the challenge. The app sends the attestation and the key id to the server and stores the key id. The key stays valid through app updates; it does not survive a reinstall of the app or a restore from a backup.
3. Each protected request: `assert` with client data that includes a fresh challenge from the server. The app sends the client data, the token and, on watchOS, the key id.
4. Wear OS: `prepare` when the app starts, then `assert` just before the protected request. There is no key and no attestation step.

```ts
import { getPlatform } from '@wearjs/core'
import { Attestation } from '@wearjs/plugin-attestation'
import { SecureStorage } from '@wearjs/plugin-secure-storage'

const wearos = getPlatform() === 'wearos'
// Wear OS, when the app starts (step 4).
if (wearos) await Attestation.prepare({ cloudProjectNumber: '123456789012' })

// watchOS, once per install (step 2), with a challenge from the server.
const { keyId } = await Attestation.createKey()
const { attestation } = await Attestation.attestKey({ keyId, challenge })
// The server verifies { keyId, attestation }; then the app keeps the key id.
await SecureStorage.set({ key: 'attestKeyId', value: keyId })

// Each protected request (step 3), with a fresh challenge from the server.
const clientData = JSON.stringify({ challenge: nextChallenge, order: 'A-1001' })
const { platform, token } = await Attestation.assert({
  clientData,
  keyId: wearos ? undefined : keyId,
})
await fetch('https://api.example.com/orders', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ clientData, platform, token, keyId }),
})
```

The sample shows the calls in the order of the steps; an app runs step 2 on watchOS only, and the [package reference](../../packages/plugins/attestation/REFERENCE.md) has the flow as functions.

## Things to know

- `challenge` has 16 to 512 characters, `clientData` 1 to 4096, `keyId` 1 to 256, and `cloudProjectNumber` is a string of 1 to 20 digits. The challenge and the client data are hashed with SHA-256 over their UTF-8 bytes on each platform, so the server runs the same hash and differs only in the verifier. It hashes the string exactly as it arrived: JSON that is parsed and written again can have other bytes.
- `assert` needs `keyId` on watchOS (`Attestation.assert needs keyId on watchOS`), and `prepare` needs `cloudProjectNumber` on Wear OS. On Wear OS, `assert` without a prepared provider rejects:

```text message
Attestation.assert failed: call prepare first
```

- A token provider on Wear OS can expire. `assert` then prepares a new one with the project number it remembers and asks once more.
- A key the service does not accept rejects with `Attestation.<method> failed: the key is not valid, create a new one`: discard the stored key id and attest a new key. Apple's rule for `attestKey`: when it fails because the service is not reachable, try again later with the same key; when it fails with anything else, discard the key id and create a new key.
- watchOS needs no entitlement for this. Without `com.apple.developer.devicecheck.appattest-environment`, an app uses the App Attest sandbox service during development and the production service after distribution. Keys of one environment do not work in the other, so the server keeps development keys and production keys apart.
- Wear OS needs a Google Cloud project with the Play Integrity API enabled, linked to the app in Play Console; the project's number goes to `prepare`. The default quota is 10,000 requests a day. A build that did not come from Google Play is not licensed, and the verdict in its token says so.
- `getDeviceToken` returns a DeviceCheck token on watchOS, which the server sends to Apple to read or set two bits kept for the device. `getAvailability()` answers `{ supported }`: App Attest's own answer on watchOS, and on Wear OS only that the integrity manager could be created, so a missing Google Play Store still shows up at `prepare`. An app that works without attestation falls back when it is false or when a call rejects, and the server decides what such a client may do.
- In a development build with the developer tools attached, the inspector shows the calls that carry key ids, attestations, assertions and tokens with `[redacted]` in place of their arguments and results. Outside a watch, the development fallback returns fixed strings that prove nothing.

## Verifying on the server

The server decides, and it never trusts a field the watch could have written. It issues each challenge itself, keeps it until it is used or expires, and accepts it once.

**An App Attest attestation** (watchOS, once per key). The attestation is base64 of a CBOR object with the format `apple-appattest`, a certificate chain, a receipt and the authenticator data.

- Decode the base64 and the CBOR, then verify the certificate chain up to Apple's App Attest root certificate.
- Compute the client data hash, SHA-256 of the challenge, and the nonce, SHA-256 of the authenticator data followed by that hash. The nonce must equal the value in the leaf certificate's extension `1.2.840.113635.100.8.2`.
- SHA-256 of the leaf certificate's public key must equal the key id, which the app holds as base64, and so must the credential id in the authenticator data.
- The app id hash in the authenticator data must be SHA-256 of `<team id>.<bundle id>`. The bundle id of the watch app is `watchos.bundleId` followed by `.watchkitapp`.
- The counter must be 0.
- The `aaguid` field is `appattestdevelop` for a development key and `appattest` followed by seven zero bytes for a production key. Refuse development keys on a production server.
- Store the public key and the receipt with the key id, for this user and device, and a counter of 0.

**An App Attest assertion** (watchOS, each request). The token is base64 of a CBOR object with a signature and the authenticator data.

- Compute the client data hash, SHA-256 of the client data as it arrived, and the nonce, SHA-256 of the authenticator data followed by that hash. Verify the signature over the nonce with the public key stored for the key id.
- The app id hash must be the same as at attestation.
- The counter must be greater than the stored one; store the new value.
- The challenge inside the client data must be one the server issued and has not accepted before.

**A Play Integrity token** (Wear OS, each request). The token is encrypted for Google, and the watch never decrypts it.

- The server calls Google's `decodeIntegrityToken` for the application id, authorized as a service account of the Cloud project, and reads the verdict from the answer.
- `requestDetails.requestHash` must equal the server's own digest of the client data as it arrived: SHA-256, base64url without padding. `requestDetails.requestPackageName` must be the application id, and `requestDetails.timestampMillis` recent.
- `appIntegrity.appRecognitionVerdict` must be `PLAY_RECOGNIZED`, `accountDetails.appLicensingVerdict` must be `LICENSED`, and `deviceIntegrity.deviceRecognitionVerdict` must contain `MEETS_DEVICE_INTEGRITY`. A sideloaded build is not `LICENSED`, so a test setup needs its own rule.
- The challenge inside the client data must be one the server issued and has not accepted before.
- The default quota of a Cloud project is 10,000 requests a day, for the preparations on watches and again for the decodes on the server.

## Reference

- [What the package exports](../api/plugin-attestation.md), with every type
- [Methods, results and failures of the native handler](../../packages/plugins/attestation/REFERENCE.md)
