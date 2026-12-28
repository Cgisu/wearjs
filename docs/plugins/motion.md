# Motion

`@wearjs/plugin-motion` reads the motion sensors while the app is in front: the accelerometer, the gyroscope, steps, and altitude.

## Install

```sh
npm install @wearjs/plugin-motion@next
```

Turn the capability on in `wear.config.json`, then run `npx wear sync`:

```json wear.config.json fragment
{
  "capabilities": { "motion": true },
  "watchos": { "motionUsageDescription": "Counts your steps and the height you climb." }
}
```

## Calls

| Call                            | What it does                                                                                                                      |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `getAvailability()`             | Which of `accelerometer`, `gyroscope`, `steps` and `altitude` this watch has, each `true` or `false`.                             |
| `checkPermissions()`            | `{ motion }`, without asking the user: `granted`, `denied` or `prompt`. Steps and altitude need it; the other two sensors do not. |
| `requestPermissions()`          | Asks the user and resolves with the same answer. It does not reject when the user refuses.                                        |
| `startUpdates({ sensor, hz? })` | Starts the events of a sensor. `hz` is for the accelerometer and the gyroscope. Rejects when the watch lacks the sensor.          |
| `stopUpdates({ sensor })`       | Stops them.                                                                                                                       |

## Events

| Event           | What it carries                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------ |
| `accelerometer` | `{ samples }`, a batch of `{ x, y, z, t }` in m/s², with gravity included.                       |
| `gyroscope`     | `{ samples }`, a batch of `{ x, y, z, t }` in rad/s.                                             |
| `steps`         | `{ steps, t }`: the steps since `startUpdates`.                                                  |
| `altitude`      | `{ relativeAltitude, pressure, t }`: meters from the first reading, and the air pressure in kPa. |

The time `t` is in epoch milliseconds. `addListener(event, callback)` resolves with a handle; its `remove()` stops the events.

## Example

```ts
import { Motion } from '@wearjs/plugin-motion'

await Motion.addListener('steps', ({ steps }) => console.log('steps so far', steps))
if ((await Motion.requestPermissions()).motion === 'granted') {
  await Motion.startUpdates({ sensor: 'steps' })
}
```

## Things to know

- Updates run only while the app is in front; the shell pauses them when it leaves and resumes them when it returns. A session from `@wearjs/plugin-sessions` keeps a watchOS app in front with the wrist down.
- `hz` (default 10, at most 50) is a request; each sample carries its own time.
- On watchOS, `watchos.motionUsageDescription` is required with the capability: the motion permission prompt shows it.

## Reference

- [What the package exports](../api/plugin-motion.md), with every type
- [Methods, results and failures of the native handler](../../packages/plugins/motion/REFERENCE.md)
