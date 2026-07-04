# @wearjs/plugin-storage

One key-value storage API for every watch: UserDefaults on watchOS,
SharedPreferences on Wear OS, in-memory in dev. Both shells register the
native handler out of the box.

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
