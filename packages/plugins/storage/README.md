# @wearjs/plugin-storage

Key-value storage for [wear.js](https://github.com/cgisu/wearjs), kept in UserDefaults on watchOS
and SharedPreferences on Wear OS.

## Install

```sh
npm install @wearjs/plugin-storage@next
```

The capability is on by default. Run `npx wear sync` after installing.

## Usage

```ts
import { Storage } from '@wearjs/plugin-storage'

await Storage.set({ key: 'theme', value: 'dark' })
const { value } = await Storage.get({ key: 'theme' }) // 'dark'
```

For tokens and other secrets, use [`@wearjs/plugin-secure-storage`](../secure-storage/README.md).

## API

| Method   | Description                   |
| -------- | ----------------------------- |
| `get`    | The value of a key, or `null` |
| `set`    | Store a string                |
| `remove` | Remove a key                  |
| `clear`  | Remove every key              |

[REFERENCE.md](REFERENCE.md) covers the native handler and the failure table.

## Documentation

- [Storage in the plugin guide](../../../docs/guide/plugins.md#storage)
- [API](../../../docs/api/plugin-storage.md)

## License

MIT
