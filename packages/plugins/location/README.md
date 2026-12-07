# @wearjs/plugin-location

The watch's position:
[Core Location](https://developer.apple.com/documentation/corelocation) on
watchOS and the
[fused location provider](https://developer.android.com/training/wearables/apps/location-detection)
on Wear OS, which takes the position from the phone when that costs less
battery.

```ts
import { Location } from '@wearjs/plugin-location'

const { location } = await Location.requestPermissions()
if (location === 'granted') {
  const here = await Location.getCurrentPosition({ accuracy: 'high' })
  console.log(here.latitude, here.longitude, here.accuracy)

  await Location.addListener('position', position => console.log(position.speed))
  await Location.startUpdates({ distanceFilter: 10 })
}
```

## Positions

| Field               | Unit                              |
| ------------------- | --------------------------------- |
| `latitude`          | degrees, WGS 84                   |
| `longitude`         | degrees, WGS 84                   |
| `accuracy`          | meters, radius of uncertainty     |
| `altitude`?         | meters above sea level            |
| `altitudeAccuracy`? | meters                            |
| `speed`?            | meters per second                 |
| `heading`?          | degrees clockwise from true north |
| `timestamp`         | epoch milliseconds of the fix     |

Optional fields are left out when the fix has no valid value.

- `accuracy: 'high'` asks for the best fix the watch can give;
  `'balanced'` (the default) asks for about 100 m and saves battery.
- `getCurrentPosition({ accuracy?, timeoutMs?, maxAgeMs? })` resolves one
  position. `maxAgeMs` (default 0) accepts a position the watch already has
  when it is at most that old. `maxAgeMs` is at most 24 hours. `timeoutMs` defaults to 30 s, at most 120 s.
- `startUpdates({ accuracy?, distanceFilter? })` sends `position` events;
  `distanceFilter` is the distance in meters to move before the next one,
  at most 10000. Any other `accuracy` than `high` or `balanced`, and a value
  outside these limits, rejects with `INVALID_ARGUMENT`.
  `availability` events (`{ available }`) say when the watch loses or
  regains a fix while updates run.
- Location is for the app in front. The shell pauses updates when the app
  leaves the front and resumes them when it comes back; a
  `getCurrentPosition` still waiting then rejects. Location in the
  background belongs to a workout session.
- `requestPermissions()` asks for when-in-use location and resolves
  `{ location: 'granted' | 'denied' | 'prompt', precise }`. `precise` is
  false when the user allowed only an approximate location.
- A position without permission rejects with `code` `PERMISSION_DENIED`,
  with location off `UNAVAILABLE`, and without a fix in time `TIMEOUT`.

## Native handler contract

Each shell registers a `Location` handler. A call made while the capability
is off fails with the "disabled" message (`code` `DISABLED`) that names `capabilities.location`.

| Method               | Args                                      | Result                                                         |
| -------------------- | ----------------------------------------- | -------------------------------------------------------------- |
| `checkPermissions`   | —                                         | `{ "location": "granted" \| "denied" \| "prompt", "precise" }` |
| `requestPermissions` | —                                         | same as `checkPermissions`                                     |
| `getCurrentPosition` | `{ "accuracy", "timeoutMs", "maxAgeMs" }` | a position                                                     |
| `startUpdates`       | `{ "accuracy", "distanceFilter" }`        | —                                                              |
| `stopUpdates`        | —                                         | —                                                              |

Events: `position` (a position) and `availability` (`{ "available" }`,
sent only when the value changes while updates run).

Rejections, checked in this order:

- location turned off on the watch: `Location.<method> failed: location is off`
- without permission: `Location.<method> failed: call requestPermissions first`
- no fix in time: `Location.getCurrentPosition failed: no position within <timeoutMs> ms`
- the app is not in front, or leaves it while the call waits:
  `Location.getCurrentPosition failed: the app left the front`

`checkPermissions` reports the permission itself, also while location is
off. Fields without a valid value are left out: on watchOS a negative
`speed`, `course` or `verticalAccuracy`; on Wear OS when `hasSpeed()`,
`hasBearing()` or `hasAltitude()` (and `hasVerticalAccuracy()` for
`altitudeAccuracy`) is false.

### watchOS (Core Location)

- `CLLocationManager` with `requestWhenInUseAuthorization`. Status:
  `notDetermined` → `prompt`; `denied` and `restricted` → `denied`;
  `authorizedWhenInUse` and `authorizedAlways` → `granted`. `precise` is
  `accuracyAuthorization == .fullAccuracy` while granted.
- Location off: `CLLocationManager.locationServicesEnabled()` is false
  (asked off the main thread).
- `high` → `kCLLocationAccuracyBest`; `balanced` →
  `kCLLocationAccuracyHundredMeters`. `distanceFilter` 0 →
  `kCLDistanceFilterNone`.
- `getCurrentPosition` uses a manager of its own, so it does not disturb
  running updates. With `maxAgeMs` above 0 it first returns the manager's
  last `location` when that is at most `maxAgeMs` old. Otherwise it starts
  that manager's updates, takes the first fix newer than the call, and gives
  up after `timeoutMs`; `CLError.locationUnknown` meanwhile keeps it
  waiting.
- `availability` turns false on `CLError.locationUnknown` and true on the
  next fix.
- Project settings (generated with the capability):
  `NSLocationWhenInUseUsageDescription` from
  `watchos.locationUsageDescription`, required while the capability is on.

### Wear OS (fused location provider)

- `FusedLocationProviderClient` from `play-services-location`.
- `high` → `Priority.PRIORITY_HIGH_ACCURACY`, updates every second;
  `balanced` → `Priority.PRIORITY_BALANCED_POWER_ACCURACY`, updates once a
  minute, as the Wear OS location guidance advises for battery.
  `distanceFilter` → `setMinUpdateDistanceMeters`.
- `getCurrentPosition` → `getCurrentLocation` with a `CurrentLocationRequest`
  (`setDurationMillis(timeoutMs)`, `setMaxUpdateAgeMillis(maxAgeMs)`); a
  null result means no fix in time.
- Location off: `LocationManagerCompat.isLocationEnabled` is false.
- `prompt` and `denied` follow the shell's permission launcher: `prompt`
  until the app has asked once.
- `availability` follows `LocationCallback.onLocationAvailability`.
- `requestPermissions` asks for `ACCESS_FINE_LOCATION` and
  `ACCESS_COARSE_LOCATION` together; the user may allow only the
  approximate one, and `precise` is then false.
- Manifest (generated with the capability): both permissions, and
  `android.hardware.location.gps` and `android.hardware.location.network`
  as features that are not required, so the store lists the app for
  watches without GPS.

## Opt-in

`"capabilities": { "location": true }` with `watchos.locationUsageDescription`
in `wear.config.json`, then `wear sync`. Off a watch, `DevLocation` grants on
request, returns a fixed position, records running updates, and `emit`
delivers events.

## Failure table

`LOCATION_FAILURES` holds every failure of the plugin, with its code and where it is raised. The
package exports it, and so does `@wearjs/plugin-location/failures`, which holds the table and
nothing that registers the plugin. A scenario of `@wearjs/testing` answers a call with one of
its entries: `fail(LOCATION_FAILURES, id)`.

## License

MIT
