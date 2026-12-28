# Secure storage

`@wearjs/plugin-secure-storage` keeps string values in the platform keystore: Keychain Services on watchOS, an Android Keystore key that encrypts the values on Wear OS, and memory only in development.

## Install

```sh
npm install @wearjs/plugin-secure-storage@next
```

Turn the capability on in `wear.config.json`, then run `npx wear sync`:

```json wear.config.json fragment
{
  "capabilities": { "secureStorage": true }
}
```

## Calls

| Call                  | Result                                        |
| --------------------- | --------------------------------------------- |
| `get({ key })`        | `{ value }`, where `value` is `null` if unset |
| `set({ key, value })` | nothing                                       |
| `remove({ key })`     | nothing                                       |
| `clear()`             | nothing                                       |
| `keys()`              | `{ keys }`, the stored keys in sorted order   |

A key is 1 to 128 characters and a value 0 to 4096 characters (UTF-16 code units). A call outside those limits rejects before it reaches the watch, with a message that starts with the call:

```text message
SecureStorage.<method>: key must not be empty
```

## Example

```js
// run
import { defineApp, WScreen, WMetric } from '@wearjs/ui'
import { SecureStorage } from '@wearjs/plugin-secure-storage'

defineApp({
  state: { session: 'checking' },
  screens: {
    home: {
      render: ({ state }) =>
        WScreen({
          title: 'Session',
          body: [WMetric({ label: 'Token', value: state.session })],
        }),
      onEnter: async ({ set }) => {
        const { value } = await SecureStorage.get({ key: 'session' })
        if (value === null) {
          await SecureStorage.set({ key: 'session', value: 'token-1' })
          set({ session: 'created' })
        } else {
          set({ session: 'restored' })
        }
      },
    },
  },
}).start()
// expect: Session
```

## How values are kept

On watchOS the values are generic-password Keychain items that are readable after the first unlock, are not synchronized and are not restored to another device; no entitlement is added. On Wear OS each value is sealed with AES-256-GCM under a key that cannot leave the keystore, bound to its key name, and the preferences file is excluded from cloud backup and device transfer by generated backup rules.

A value that no longer decrypts, for example after the key is lost, rejects `get` with the key's name instead of returning `null`.

The [package reference](../../packages/plugins/secure-storage/REFERENCE.md) lists the storage formats and what the plugin does not protect against. The development fallback keeps values in memory only.

## Reference

- [What the package exports](../api/plugin-secure-storage.md), with every type
- [Methods, results and failures of the native handler](../../packages/plugins/secure-storage/REFERENCE.md)
