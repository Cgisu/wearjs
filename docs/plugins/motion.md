# Motion

`@wearjs/plugin-motion` reads the motion sensors while the app is in front: `getAvailability()`, `checkPermissions()` and `requestPermissions()` (`{ motion }`, for steps and altitude; `checkPermissions` reads the state without asking), `startUpdates({ sensor, hz? })`, `stopUpdates({ sensor })`, and one event per sensor. The accelerometer reads m/s² with gravity included and the gyroscope rad/s, both in batches of `{ x, y, z, t }` samples; `steps` counts from the start of the updates, and `altitude` gives meters relative to the first reading with the air pressure in kPa.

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
