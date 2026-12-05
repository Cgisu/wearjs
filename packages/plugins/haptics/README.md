# @wearjs/plugin-haptics

Haptic feedback on the watch. With this package in the app's
`dependencies`, each shell registers the native handler by default
(`capabilities.haptics`); the handler is in the package's `native/` folder.

```ts
import { Haptics } from '@wearjs/plugin-haptics'

await Haptics.play({ type: 'success' })
```

## Types

`success | warning | failure | click | start | stop` — mapped to
`WKHapticType` on watchOS and predefined `VibrationEffect`s on Wear OS.
The dev fallback records plays for tests.

## Native handler contract

| Method | Args                         | Result |
| ------ | ---------------------------- | ------ |
| `play` | `{ "type": "<HapticType>" }` | —      |

## License

MIT
