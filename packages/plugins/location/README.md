# @wearjs/plugin-location

The watch's position for [wear.js](https://github.com/Cgisu/wearjs), from Core Location on watchOS
and the fused location provider on Wear OS.

## Install

```sh
npm install @wearjs/plugin-location@next
```

Turn the capability on in `wear.config.json`, then run `npx wear sync`:

```json
{
  "capabilities": { "location": true },
  "watchos": { "locationUsageDescription": "Shows your position on the route." }
}
```

## Usage

```ts
import { Location } from '@wearjs/plugin-location'

const { location } = await Location.requestPermissions()

if (location === 'granted') {
  const { latitude, longitude } = await Location.getCurrentPosition({ accuracy: 'high' })

  await Location.addListener('position', ({ speed }) => console.log(speed))
  await Location.startUpdates({ distanceFilter: 10 })
}
```

## API

| Method                                  | Description                                           |
| --------------------------------------- | ----------------------------------------------------- |
| `checkPermissions` `requestPermissions` | Permission state, and whether the position is precise |
| `getCurrentPosition`                    | One position                                          |
| `startUpdates` `stopUpdates`            | Positions as the watch moves                          |
| `addListener`                           | `position`, `availability`                            |

## Platform notes

- Positions are delivered while the app is in front.
- `accuracy` is `balanced` by default: about 100 m, and on Wear OS one update a minute.

[REFERENCE.md](REFERENCE.md) covers units, time limits, failures and the native behavior on each
platform.

## Documentation

- [Location in the plugin guide](../../../docs/guide/plugins.md#location)
- [API](../../../docs/api/plugin-location.md)

## License

MIT
