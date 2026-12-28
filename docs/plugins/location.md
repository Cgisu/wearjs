# Location

`@wearjs/plugin-location` gives the watch's position while the app is in front: `checkPermissions()`, `requestPermissions()`, `getCurrentPosition({ accuracy?, timeoutMs?, maxAgeMs? })`, `startUpdates({ accuracy?, distanceFilter? })`, `stopUpdates()`, and the `position` and `availability` events. A position has `latitude`, `longitude`, `accuracy` in meters and `timestamp`, plus `altitude`, `speed` and `heading` when the fix has them.

## Install

```sh
npm install @wearjs/plugin-location@next
```

Turn the capability on in `wear.config.json`, then run `npx wear sync`:

```json wear.config.json fragment
{
  "capabilities": { "location": true },
  "watchos": { "locationUsageDescription": "Shows your position on the route." }
}
```

## Example

```ts
import { Location } from '@wearjs/plugin-location'

const { location, precise } = await Location.requestPermissions()
if (location === 'granted') {
  const here = await Location.getCurrentPosition({ accuracy: precise ? 'high' : 'balanced' })
  console.log('within', here.accuracy, 'm')
}
```

## Things to know

- `accuracy: 'balanced'` (the default) asks for about 100 m and saves battery; `'high'` asks for the best fix the watch can give.
- The user may allow only an approximate location; `precise` is then false and positions are accurate to a few kilometers.
- Updates run only while the app is in front; the shell pauses them when it leaves and resumes them when it returns, and a `getCurrentPosition` still waiting rejects.
- A watch without GPS on Wear OS takes its position from the phone; with neither, `availability` reports `{ available: false }`.
- On watchOS, `watchos.locationUsageDescription` is required with the capability: the location permission prompt shows it.

## Reference

- [What the package exports](../api/plugin-location.md), with every type
- [Methods, results and failures of the native handler](../../packages/plugins/location/REFERENCE.md)
