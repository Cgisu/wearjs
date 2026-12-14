# @wearjs/plugin-secure-storage

Encrypted key-value storage for [wear.js](https://github.com/cgisu/wearjs), kept in the Keychain
on watchOS and protected by an Android Keystore key on Wear OS.

## Install

```sh
npm install @wearjs/plugin-secure-storage@next
```

Turn the capability on in `wear.config.json`, then run `npx wear sync`:

```json
{
  "capabilities": { "secureStorage": true }
}
```

## Usage

```ts
import { SecureStorage } from '@wearjs/plugin-secure-storage'

await SecureStorage.set({ key: 'session', value: token })
const { value } = await SecureStorage.get({ key: 'session' }) // string | null
```

## API

| Method   | Description                             |
| -------- | --------------------------------------- |
| `get`    | The value of a key, or `null`           |
| `set`    | Store a string of up to 4096 characters |
| `keys`   | The stored keys, sorted                 |
| `remove` | Remove a key                            |
| `clear`  | Remove every key                        |

## Platform notes

- Values are not synchronized or restored to another device.
- On watchOS, values are readable after the first unlock.
- In development, values are kept in memory only.

[REFERENCE.md](REFERENCE.md) covers limits, encryption, backup rules and what the plugin does not
protect against.

## Documentation

- [Secure storage in the plugin guide](../../../docs/guide/plugins.md#secure-storage)
- [API](../../../docs/api/plugin-secure-storage.md)

## License

MIT
