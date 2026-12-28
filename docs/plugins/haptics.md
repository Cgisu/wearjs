# Haptics

`@wearjs/plugin-haptics` makes the watch vibrate: `WKHapticType` on watchOS and predefined `VibrationEffect`s on Wear OS.

## Install

```sh
npm install @wearjs/plugin-haptics@next
```

The capability is on by default. Run `npx wear sync` after installing.

The handler is in each shell when the package is a dependency and `capabilities.haptics` is on (the default), and on Wear OS that capability adds the `VIBRATE` permission.

## Calls

| Call             | What it does                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------- |
| `play({ type })` | Plays one vibration. `type` is `success`, `warning`, `failure`, `click`, `start` or `stop`. |

## Example

```js
// run
import { defineApp, WScreen, WButton } from '@wearjs/ui'
import { Haptics } from '@wearjs/plugin-haptics'

defineApp({
  state: {},
  screens: {
    home: () =>
      WScreen({
        title: 'Haptics',
        body: [
          WButton({ label: 'Success', onTap: () => Haptics.play({ type: 'success' }) }),
          WButton({ label: 'Click', onTap: () => Haptics.play({ type: 'click' }) }),
        ],
      }),
  },
}).start()
// expect: Haptics
```

`play` returns a promise. It rejects when the handler is missing (for example `capabilities.haptics` is `false`), so a call that must not break the app takes a `.catch`, as in the [tutorial](../guide/tutorial.md#step-6-a-haptic).

The development fallback records the types it was asked to play.

## Reference

- [What the package exports](../api/plugin-haptics.md), with every type
- [Methods, results and failures of the native handler](../../packages/plugins/haptics/REFERENCE.md)
