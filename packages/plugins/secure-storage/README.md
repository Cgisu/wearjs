# @wearjs/plugin-secure-storage

String values kept by the platform's keystore: Keychain Services on watchOS,
an Android Keystore key protecting the values on Wear OS, and memory only in
development. The calls match `@wearjs/plugin-storage`, so moving a value from
one to the other is a change of import, and `keys()` lists what is stored.

The native handlers are generated only when `capabilities.secureStorage` is
`true` in `wear.config.json` (default `false`). With it off, a call fails with
`SecureStorage is disabled: set "capabilities": { "secureStorage": true } in
wear.config.json and run wear sync`.

```ts
import { SecureStorage } from '@wearjs/plugin-secure-storage'

await SecureStorage.set({ key: 'session', value: token })
const { value } = await SecureStorage.get({ key: 'session' }) // string | null
const { keys } = await SecureStorage.keys() // sorted
await SecureStorage.remove({ key: 'session' })
await SecureStorage.clear()
```

## Limits

| Argument | Limit                                                                 |
| -------- | --------------------------------------------------------------------- |
| `key`    | A string of 1 to 128 UTF-16 code units (`key.length`).                |
| `value`  | A string of 0 to 4096 UTF-16 code units; the empty string is allowed. |

A call outside the limits, or with an argument that is not a string, rejects
with a `SecureStorageError`, a `WearError` of `@wearjs/core` (`code` is
`INVALID_ARGUMENT`, and the message starts with `SecureStorage.<method>:`)
before anything reaches the bridge.
The development fallback enforces the same limits.

## What each platform does

| Platform | Storage                                                                                                        | Guarantee                                                                                                                       |
| -------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| watchOS  | One Keychain generic-password item per key (`kSecClassGenericPassword`).                                       | Encrypted by the system. Readable by the app after the first unlock. Not synchronized and not restored to another device.       |
| Wear OS  | AES-256-GCM with a non-exportable key in the `AndroidKeyStore` provider; values in a private preferences file. | The key never leaves the keystore. A value cannot be read, altered or moved under another key without detection. Not backed up. |
| dev      | A `Map` in the plugin instance.                                                                                | None. Nothing is written to disk or `localStorage`; a reload forgets everything.                                                |

### watchOS

- Item attributes: `kSecAttrService` is the bundle identifier followed by
  `.wear.secure-storage`, `kSecAttrAccount` is the key,
  `kSecAttrAccessible` is `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`
  and `kSecAttrSynchronizable` is `false`.
- The item data is one format byte (`1`) followed by the UTF-8 value, so an
  empty value is still a non-empty item.
- `set` updates an existing item and adds one when none exists. `clear` and
  `keys` are limited to the service above.
- No entitlement is added. An app's own items belong to its default access
  group, which comes from the application identifier that code signing adds.
- Keychain Services is not a required-reason API, so the generated privacy
  manifest is the same with the capability on or off.
- A Keychain failure other than "not found" rejects with
  `SecureStorage.<method> failed: Keychain status <code> (<system message>)`.

### Wear OS

- Key: AES-256 in `AndroidKeyStore` under the alias `wearjs.secure-storage.v1`,
  `PURPOSE_ENCRYPT | PURPOSE_DECRYPT`, GCM, no padding, randomized encryption
  required. It is created on the first `set`. Where the device has secure
  hardware, the platform keeps the key material there; the plugin does not
  require it.
- Values: the preferences file `wear_secure_storage` holds, under each key,
  the standard Base64 (no line breaks) of
  `version byte (1) | 12-byte IV | ciphertext | 16-byte GCM tag`.
  The associated data is the version byte followed by the UTF-8 key, so a
  stored value does not decrypt under another key or another version.
- Backup: `android:dataExtractionRules` (Android 12 and later) and
  `android:fullBackupContent` (Android 11 and earlier) point to generated rule
  files that exclude only that preferences file, from cloud backup and from
  device transfer. Everything else keeps the default backup behavior. The key
  is not restored with a backup, so a restored copy of the values could not be
  read.
- A value that fails to decrypt (the key was lost, or the value was altered)
  rejects `get` with
  `SecureStorage.get: the stored value for key "<key>" could not be read: <reason>`.
  It is not returned as `null`. `remove` and `set` replace it.
- Keystore calls run on the script thread, not the UI thread.

## What it does not protect against

- A device that is compromised or attached to a debugger: code running as the
  app can ask the keystore to decrypt, and on watchOS any code in the app can
  read the items.
- Another app on the device. Each platform isolates the values to the app, so
  this is not a concern the plugin has to address.
- The development tools. In a debug build with the developer tools attached,
  the inspector shows bridge requests and responses; the arguments of `set`
  and of `get` and the value `get` returns show as `[redacted]`, while key
  names from `keys` and `remove` stay readable. Release builds do not
  include the tools. The development fallback holds plain values in memory.
- A value that is the app's own secret to begin with: the plugin protects data
  at rest on the watch, not data in the app's memory or in a network request.

## Native handler contract

Plugin name `SecureStorage`.

| Method   | Args                                 | Result                        |
| -------- | ------------------------------------ | ----------------------------- |
| `get`    | `{ "key": string }`                  | `{ "value": string \| null }` |
| `set`    | `{ "key": string, "value": string }` | none                          |
| `remove` | `{ "key": string }`                  | none                          |
| `clear`  | `{}`                                 | none                          |
| `keys`   | `{}`                                 | `{ "keys": string[] }`        |

Each handler completes exactly once. `keys` is sorted again in JavaScript, so
the order is the same on every platform.

## Failure table

`SECURE_STORAGE_FAILURES` holds every failure of the plugin, with its code and where it is raised. The
package exports it, and so does `@wearjs/plugin-secure-storage/failures`, which holds the table and
nothing that registers the plugin. A scenario of `@wearjs/testing` answers a call with one of
its entries: `fail(SECURE_STORAGE_FAILURES, id)`.

## License

MIT
