# Attestation reference

The details of `@wearjs/plugin-attestation`. The signatures are in the
[API reference](../../../docs/api/plugin-attestation.md).

Evidence for the app's own server that a request comes from the genuine app
on a genuine device:
[App Attest](https://developer.apple.com/documentation/devicecheck/establishing-your-app-s-integrity)
and [DeviceCheck](https://developer.apple.com/documentation/devicecheck/dcdevice)
on watchOS, the
[Play Integrity API](https://developer.android.com/google/play/integrity/overview)
(standard requests) on Wear OS.

The plugin hands the platform's attestation, assertion or token to the
script. Nothing is verified on the watch: the app sends it to its own
server, and the server checks it before it answers a request it wants to
protect. The guide lists what the server checks
([Attestation](../../../docs/plugins/attestation.md#verifying-on-the-server)).

## Example

```ts
import { getPlatform } from '@wearjs/core'
import { Attestation } from '@wearjs/plugin-attestation'
import { SecureStorage } from '@wearjs/plugin-secure-storage'

const post = async (path: string, body: object) => {
  const response = await fetch(`https://api.example.com${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return response.json()
}

const wearos = getPlatform() === 'wearos'

// Wear OS, when the app starts: warm up the token provider.
if (wearos) await Attestation.prepare({ cloudProjectNumber: '123456789012' })

// watchOS, once per install: a key, attested with a challenge from the server.
async function registerKey(): Promise<string> {
  const { challenge } = await post('/attest/challenge', {})
  const { keyId } = await Attestation.createKey()
  const { attestation } = await Attestation.attestKey({ keyId, challenge })
  await post('/attest/register', { keyId, attestation, challenge })
  await SecureStorage.set({ key: 'attestKeyId', value: keyId })
  return keyId
}

// Each protected request, on each platform.
async function protectedPost(path: string, payload: object) {
  const { challenge } = await post('/attest/challenge', {})
  const clientData = JSON.stringify({ challenge, payload })
  const stored = wearos ? undefined : (await SecureStorage.get({ key: 'attestKeyId' })).value
  const keyId = wearos ? undefined : (stored ?? (await registerKey()))
  const { platform, token } = await Attestation.assert({ clientData, keyId })
  // The server hashes clientData exactly as it arrives.
  return post(path, { clientData, platform, token, keyId })
}
```

## The flow

1. The server issues a one-time random challenge of at least 16 bytes and
   remembers it until it is used or expires.
2. watchOS, once per install: `createKey()`, then `attestKey` with the key
   id and the server's challenge. The app sends the attestation and the key
   id to the server and stores the key id. A key stays valid
   through app updates; it does not survive a reinstall of the app, a move to
   another device, or a restore from a backup.
3. Each protected request: `assert({ clientData, keyId })`, where
   `clientData` is a string that includes a fresh challenge from the server
   and whatever the request should be bound to. The app sends `clientData`,
   the token and, on watchOS, the key id.
4. Wear OS: `prepare({ cloudProjectNumber })` when the app starts, then
   `assert({ clientData })` just before the protected request. There is no
   key and no attestation step.

The challenge and the client data are hashed with SHA-256 over their UTF-8
bytes on each platform, so a server differs only in the verifier it runs.
The server hashes the exact string it received: parsing the JSON and writing
it again can change the bytes.

## Methods

| Method                             | Result                |
| ---------------------------------- | --------------------- |
| `getAvailability()`                | `{ supported }`       |
| `prepare({ cloudProjectNumber? })` | nothing               |
| `createKey()`                      | `{ keyId }`           |
| `attestKey({ keyId, challenge })`  | `{ attestation }`     |
| `assert({ clientData, keyId? })`   | `{ platform, token }` |
| `getDeviceToken()`                 | `{ token }`           |

|                   | watchOS                                        | Wear OS                                            |
| ----------------- | ---------------------------------------------- | -------------------------------------------------- |
| `getAvailability` | `DCAppAttestService.shared.isSupported`        | whether the standard integrity manager can be made |
| `prepare`         | resolves at once                               | prepares the integrity token provider              |
| `createKey`       | a new App Attest key                           | rejects: not available on Wear OS                  |
| `attestKey`       | Apple's attestation of the key, as base64      | rejects: not available on Wear OS                  |
| `assert`          | an assertion, as base64; `platform` is `apple` | an integrity token; `platform` is `google`         |
| `getDeviceToken`  | a DeviceCheck token, as base64                 | rejects: not available on Wear OS                  |

- `cloudProjectNumber` is the number of the Google Cloud project, as a
  string of 1 to 20 digits. Wear OS needs it:
  `Attestation.prepare needs cloudProjectNumber on Wear OS`. watchOS does not
  use it.
- `challenge` has 16 to 512 characters, `clientData` 1 to 4096 characters,
  and `keyId` 1 to 256 characters, all counted as JavaScript counts them.
- `keyId` is required for `assert` on watchOS:
  `Attestation.assert needs keyId on watchOS`. On Wear OS it is checked when
  given and not sent to the shell.
- On Wear OS, `assert` before a successful `prepare` rejects with
  `Attestation.assert failed: call prepare first`. A token provider can
  expire; `assert` then prepares a new one with the project number it
  remembers and asks once more, so the app does not call `prepare` again
  for that.
- Call `prepare` once when the app starts, not before each request: Google
  Play limits how often a provider can be prepared.
- `getDeviceToken` is DeviceCheck, apart from App Attest: the server sends
  the token to Apple's DeviceCheck service to read or set two bits it keeps
  for the device.
- `getAvailability().supported` is the platform's own answer: App Attest's
  `isSupported` on watchOS, and on Wear OS only that the integrity manager
  could be created, so a missing Google Play Store still shows up at
  `prepare`. An app that works without attestation falls back when it is
  false or when a call rejects; the server decides what such a client may
  do.

### Failures and what to do

- `the key is not valid, create a new one`: the key was already attested,
  was not attested yet, or the service does not accept it. Discard the
  stored key id and run step 2 again.
- When `attestKey` fails because the service is not reachable (the message
  ends with `try again`), keep the key and try again later. When it fails
  with anything else, discard the key id and create a new key before the
  next attempt. This is Apple's rule for App Attest keys.
- On Wear OS, after `too many requests, try again later` or a service that
  is not reachable, wait before the next attempt, longer each time, and
  give up after a few.
- A missing or outdated Google Play Store or Google Play services, and
  `not supported on this watch`, are nothing the app can retry: the user
  has to update, or the watch cannot attest.

## Setup

### watchOS

The shell uses the DeviceCheck framework and adds no entitlement. Without
`com.apple.developer.devicecheck.appattest-environment`, an app uses the App
Attest sandbox service during development and the production service once it
is distributed through TestFlight, the App Store or the Apple Developer
Enterprise Program. Keys made in one environment do not work in the other,
so the server keeps development keys and production keys apart and tells
them apart by the attestation itself (see the guide).

App Attest and DeviceCheck exist from watchOS 9; the shell needs watchOS 10.

### Wear OS

1. Enable the Play Integrity API in a Google Cloud project.
2. Link that project to the app in Play Console. Google asks for the link
   before it grants a higher quota or the optional settings.
3. Pass the project's number (not its id) to `prepare`.
4. Give the server a service account of that project, for the call that
   decodes tokens.

The default quota of a Cloud project is 10,000 requests a day: that many
token preparations on watches, and as many decodes on the server. Google
raises it on request for a linked project. A build that did not come from
Google Play, a sideloaded file for example, gets a token whose licensing
verdict is not `LICENSED`, so a server that requires a licensed app refuses
it. Plan a test setup for that.

## Native handler contract

Each shell registers an `Attestation` handler. A call made while the
capability is off fails with the "disabled" message (`code` `DISABLED`) that names
`capabilities.attestation`.

| Method            | Args                         | Result                                         |
| ----------------- | ---------------------------- | ---------------------------------------------- |
| `getAvailability` | —                            | `{ "supported" }`                              |
| `prepare`         | `{ "cloudProjectNumber"? }`  | —                                              |
| `createKey`       | —                            | `{ "keyId" }`                                  |
| `attestKey`       | `{ "keyId", "challenge" }`   | `{ "attestation" }` (base64)                   |
| `assert`          | `{ "clientData", "keyId"? }` | `{ "platform": "apple" \| "google", "token" }` |
| `getDeviceToken`  | —                            | `{ "token" }` (base64)                         |

No events.

Rejections, each starting with `Attestation.<method> failed: `:

- `not supported on this watch`: watchOS `isSupported` is false, or
  `DCError.featureUnsupported`; Wear OS `API_NOT_AVAILABLE`,
  `CANNOT_BIND_TO_SERVICE`, or no integrity manager
- `the key is not valid, create a new one`: `DCError.invalidKey`
- `the attestation service is not reachable, try again`:
  `DCError.serverUnavailable`; Wear OS `NETWORK_ERROR`,
  `GOOGLE_SERVER_UNAVAILABLE`, `CLIENT_TRANSIENT_ERROR`, `INTERNAL_ERROR`
- `too many requests, try again later`: Wear OS `TOO_MANY_REQUESTS`
- `Google Play Store is missing or out of date`: `PLAY_STORE_NOT_FOUND`,
  `PLAY_STORE_VERSION_OUTDATED`
- `Google Play services is missing or out of date`:
  `PLAY_SERVICES_NOT_FOUND`, `PLAY_SERVICES_VERSION_OUTDATED`
- `the cloud project number is not valid`:
  `CLOUD_PROJECT_NUMBER_IS_INVALID`
- `the app is not recognized on this watch`: `APP_NOT_INSTALLED`,
  `APP_UID_MISMATCH`
- `invalid arguments`: `DCError.invalidInput`, `REQUEST_HASH_TOO_LONG`, and
  an argument that fails the shell's own check, a project number too large
  for a 64-bit integer among them
- `call prepare first`: `assert` on Wear OS without a token provider
- `not available on Wear OS`: `createKey`, `attestKey`, `getDeviceToken`
- `cancelled`: a development reload replaced the script while the call
  waited
- anything else: `error <code>` with the platform's error code (`error -19`
  when a token provider is invalid again right after it was prepared anew;
  `error unknown` on Wear OS for a failure without a code). Messages never
  contain an exception's text, a token or a key id.

The `code` of the `WearError`: `CANCELLED` for `cancelled`; `UNAVAILABLE`
for `not supported on this watch`, `the attestation service is not
reachable`, `too many requests`, the two Google Play messages and `not
available on Wear OS`; `INVALID_ARGUMENT` for `invalid arguments` and `the
cloud project number is not valid`; `NATIVE_ERROR` for the rest.

The JavaScript side checks every argument first and rejects
(`INVALID_ARGUMENT`) with a message that names the argument, for example
`Attestation.attestKey challenge must be 16 to 512 characters`.

### Tokens in the developer tools

`createKey`, `attestKey`, `assert` and `getDeviceToken` are made with the
bridge's `redact` option: in a development build with the developer tools
attached, the inspector and the device session see each call, its duration
and its error message, and `[redacted]` in place of its arguments and
result. Neither shell prints or logs them, and neither stores them.

### Reload

A development reload of the script settles the calls that wait as
`cancelled` for the old script, and what the platform answers afterwards is
ignored. On Wear OS the token provider and the remembered project number are
dropped too, so the new script calls `prepare` again.

### watchOS (DeviceCheck)

- `getAvailability`: `DCAppAttestService.shared.isSupported`.
- `createKey`: `generateKey`; the key id is the string the service returns.
- `attestKey`: `attestKey(keyId, clientDataHash:)` with the SHA-256
  (CryptoKit) of the UTF-8 bytes of `challenge`; the attestation object as
  base64.
- `assert`: `generateAssertion(keyId, clientDataHash:)` with the SHA-256 of
  the UTF-8 bytes of `clientData`; the assertion object as base64.
- `getDeviceToken`: `DCDevice.current.generateToken` after
  `DCDevice.current.isSupported`; the token as base64.
- `createKey`, `attestKey` and `assert` check `isSupported` first.
- Errors of the `DCError` domain map as listed above; an error of another
  domain gives `error <code>`.

### Wear OS (Play Integrity)

- Library, added with the capability: `com.google.android.play:integrity`
  1.6.0.
- `getAvailability`: true when `IntegrityManagerFactory.createStandard`
  returns a manager.
- `prepare`: `prepareIntegrityToken` with `setCloudProjectNumber` (the
  digits as a `Long`). The token provider and the project number are kept in
  memory. A failed `prepare` leaves an earlier provider in place.
- `assert`: `StandardIntegrityTokenProvider.request` with `setRequestHash`
  set to the SHA-256 of the UTF-8 bytes of `clientData`, base64url without
  padding (43 characters). `token` is the token string as returned. On
  `INTEGRITY_TOKEN_PROVIDER_INVALID` the shell prepares once more with the
  remembered project number and repeats the request once; a failure of that
  `prepare` is reported as a failure of `assert`.
- The token is encrypted for Google's servers. The shell does not decrypt
  it, and the app's server asks Google to.

## Opt-in

`"capabilities": { "attestation": true }` in `wear.config.json`, then
`wear sync`. Off a watch, `DevAttestation` answers at once: `keyId`,
`attestation`, `token` and `deviceToken` set what it returns, `availability`
what `getAvailability` reports, and `nextFailure` makes the next call reject
with one of the native messages (`notSupported`, `invalidKey`,
`unreachable`, `tooManyRequests`, `playStore`, `playServices`,
`projectNumber`, `appNotRecognized`, `invalidArguments`). `platform` chooses
the watch it behaves like: `apple` (the default) needs a `keyId` for
`assert`; `google` needs `prepare` first and rejects the watchOS-only calls.
What it returns proves nothing, so a server must not accept it outside a
test setup.

## Vendor documentation

- Apple:
  [Establishing your app's integrity](https://developer.apple.com/documentation/devicecheck/establishing-your-app-s-integrity),
  [Validating apps that connect to your server](https://developer.apple.com/documentation/devicecheck/validating-apps-that-connect-to-your-server),
  [the App Attest environment entitlement](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.developer.devicecheck.appattest-environment)
- Google:
  [standard requests](https://developer.android.com/google/play/integrity/standard),
  [verdicts](https://developer.android.com/google/play/integrity/verdicts),
  [error codes](https://developer.android.com/google/play/integrity/error-codes),
  [setup](https://developer.android.com/google/play/integrity/setup)

## Failure table

`ATTESTATION_FAILURES` holds every failure of the plugin, with its code and where it is raised. The
package exports it, and so does `@wearjs/plugin-attestation/failures`, which holds the table and
nothing that registers the plugin. A scenario of `@wearjs/testing` answers a call with one of
its entries: `fail(ATTESTATION_FAILURES, id)`.
