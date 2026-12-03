# @wearjs/plugin-haptics

Haptic feedback on the watch. Each shell registers the native handler by
default (`capabilities.haptics`).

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
