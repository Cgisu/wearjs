# @wearjs/plugin-haptics

Haptic feedback for [wear.js](https://github.com/Cgisu/wearjs), from `WKHapticType` on watchOS and
`VibrationEffect` on Wear OS.

## Install

```sh
npm install @wearjs/plugin-haptics@next
```

The capability is on by default. Run `npx wear sync` after installing.

## Usage

```ts
import { Haptics } from '@wearjs/plugin-haptics'

await Haptics.play({ type: 'success' })
```

## API

| Method | Description                                                      |
| ------ | ---------------------------------------------------------------- |
| `play` | Play `success`, `warning`, `failure`, `click`, `start` or `stop` |

[REFERENCE.md](REFERENCE.md) covers the native handler and the failure table.

## Documentation

- [Haptics in the plugin guide](../../../docs/guide/plugins.md#haptics)
- [API](../../../docs/api/plugin-haptics.md)

## License

MIT
