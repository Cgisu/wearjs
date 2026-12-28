# Location

`@wearjs/plugin-location` gives the watch's position while the app is in front.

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

## Calls

| Call                                                       | What it does                                                                                                |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `checkPermissions()`                                       | `{ location, precise }`: `granted`, `denied` or `prompt`, and whether the exact position is allowed.        |
| `requestPermissions()`                                     | Asks the user and resolves with the same answer. It does not reject when the user refuses.                  |
| `getCurrentPosition({ accuracy?, timeoutMs?, maxAgeMs? })` | One position. Rejects without the permission, when location is off, and when none comes within `timeoutMs`. |
| `startUpdates({ accuracy?, distanceFilter? })`             | Starts `position` events, at least `distanceFilter` meters apart. A second call replaces the options.       |
| `stopUpdates()`                                            | Stops them.                                                                                                 |

## Events

| Event          | What it carries                                                                                                                                  |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `position`     | `latitude`, `longitude`, `accuracy` in meters and `timestamp`, plus `altitude`, `altitudeAccuracy`, `speed` and `heading` when the fix has them. |
| `availability` | `{ available }`: whether a position can be had right now.                                                                                        |

`getCurrentPosition` resolves with the fields of `position`. `addListener(event, callback)` resolves with a handle; its `remove()` stops the events.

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
