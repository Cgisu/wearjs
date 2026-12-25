# @wearjs/plugin-motion

Accelerometer, gyroscope, steps and altitude for [wear.js](https://github.com/Cgisu/wearjs), from
Core Motion on watchOS and `SensorManager` on Wear OS.

## Install

```sh
npm install @wearjs/plugin-motion@next
```

Turn the capability on in `wear.config.json`, then run `npx wear sync`:

```json
{
  "capabilities": { "motion": true },
  "watchos": { "motionUsageDescription": "Counts your steps and the height you climb." }
}
```

## Usage

```ts
import { Motion } from '@wearjs/plugin-motion'

const { accelerometer } = await Motion.getAvailability()

if (accelerometer) {
  await Motion.addListener('accelerometer', ({ samples }) => console.log(samples))
  await Motion.startUpdates({ sensor: 'accelerometer', hz: 20 })
}
```

## API

| Method                                  | Description                                       |
| --------------------------------------- | ------------------------------------------------- |
| `getAvailability`                       | The sensors of this watch                         |
| `checkPermissions` `requestPermissions` | Permission for `steps` and `altitude`             |
| `startUpdates` `stopUpdates`            | Readings of one sensor                            |
| `addListener`                           | `accelerometer`, `gyroscope`, `steps`, `altitude` |

## Platform notes

- Readings are delivered while the app is in front.
- Acceleration is in m/s² on each platform and includes gravity.
- `hz` is a request of at most 50; each sample carries its own time.

[REFERENCE.md](REFERENCE.md) covers units, batching, failures and the native behavior on each
platform.

## Documentation

- [Motion in the plugin guide](../../../docs/guide/plugins.md#motion)
- [API](../../../docs/api/plugin-motion.md)

## License

MIT
