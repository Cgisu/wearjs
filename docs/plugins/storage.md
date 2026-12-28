# Storage

`@wearjs/plugin-storage` keeps string values under string keys: UserDefaults on watchOS, SharedPreferences on Wear OS, and memory in development.

## Install

```sh
npm install @wearjs/plugin-storage@next
```

The capability is on by default. Run `npx wear sync` after installing.

The handler is in each shell when the package is a dependency and `capabilities.storage` is on (the default); with it on, the generated watchOS project also carries the privacy manifest entry that declares the UserDefaults use.

## Calls

| Call                  | Result                                        |
| --------------------- | --------------------------------------------- |
| `get({ key })`        | `{ value }`, where `value` is `null` if unset |
| `set({ key, value })` | nothing                                       |
| `remove({ key })`     | nothing                                       |
| `clear()`             | nothing                                       |

Values are strings, so structured data goes through `JSON.stringify` and `JSON.parse`.

## Example

```js
// run
import { defineApp, WScreen, WMetric, WButton } from '@wearjs/ui'
import { Storage } from '@wearjs/plugin-storage'

defineApp({
  state: { launches: 0 },
  screens: {
    home: {
      render: ({ state, set }) =>
        WScreen({
          title: 'Launches',
          body: [
            WMetric({ label: 'Count', value: state.launches }),
            WButton({
              label: 'Reset',
              onTap: async () => {
                await Storage.remove({ key: 'launches' })
                set({ launches: 0 })
              },
            }),
          ],
        }),
      onEnter: async ({ set }) => {
        const { value } = await Storage.get({ key: 'launches' })
        const launches = (value === null ? 0 : Number(value)) + 1
        await Storage.set({ key: 'launches', value: String(launches) })
        set({ launches })
      },
    },
  },
}).start()
// expect: Launches
```

## Reference

- [What the package exports](../api/plugin-storage.md), with every type
- [Methods, results and failures of the native handler](../../packages/plugins/storage/REFERENCE.md)
