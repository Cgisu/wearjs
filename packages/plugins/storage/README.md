# @wearjs/plugin-storage

Key-value storage: UserDefaults on watchOS, SharedPreferences on Wear OS,
in-memory in dev. With this package in the app's `dependencies`, each shell
registers the native handler by default (`capabilities.storage`); the
handler is in the package's `native/` folder.

```ts
import { Storage } from '@wearjs/plugin-storage'

await Storage.set({ key: 'theme', value: 'dark' })
const { value } = await Storage.get({ key: 'theme' }) // 'dark' | null
await Storage.remove({ key: 'theme' })
await Storage.clear()
```

## Native handler contract

| Method   | Args                                 | Result                        |
| -------- | ------------------------------------ | ----------------------------- |
| `get`    | `{ "key": string }`                  | `{ "value": string \| null }` |
| `set`    | `{ "key": string, "value": string }` | —                             |
| `remove` | `{ "key": string }`                  | —                             |
| `clear`  | `{}`                                 | —                             |

## License

MIT
