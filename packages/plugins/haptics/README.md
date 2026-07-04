# @wearjs/plugin-haptics

One haptic feedback API for every watch. Both shells register the native
handler out of the box.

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
