# @wearjs/plugin-motion

Motion sensors:
[Core Motion](https://developer.apple.com/documentation/coremotion) on watchOS
(`CMMotionManager`, `CMPedometer`, `CMAltimeter`) and
[`SensorManager`](https://developer.android.com/develop/sensors-and-location/sensors/sensors_motion)
on Wear OS.

```ts
import { Motion } from '@wearjs/plugin-motion'

const available = await Motion.getAvailability()
if (available.accelerometer) {
  await Motion.addListener('accelerometer', ({ samples }) => {
    const last = samples[samples.length - 1]
    console.log(last.x, last.y, last.z) // m/s²
  })
  await Motion.startUpdates({ sensor: 'accelerometer', hz: 20 })
}
```

## Sensors and units

| Sensor          | Event data                          | Unit                                |
| --------------- | ----------------------------------- | ----------------------------------- |
| `accelerometer` | `{ samples: [{ x, y, z, t }] }`     | m/s², gravity included              |
| `gyroscope`     | `{ samples: [{ x, y, z, t }] }`     | rad/s                               |
| `steps`         | `{ steps, t }`                      | steps since `startUpdates`          |
| `altitude`      | `{ relativeAltitude, pressure, t }` | meters since the first reading; kPa |

`t` is epoch milliseconds. watchOS reports acceleration in g; the plugin
multiplies by standard gravity so every platform reads m/s². Axis readings
arrive in batches (about ten a second) so a fast rate does not flood the
bridge. `hz` (default 10, above 0 and at most 50; another value rejects with
`INVALID_ARGUMENT`) is a request; the platform decides the
real rate, and each sample carries its own time.

- Updates run while the app is in front. The shell pauses them when the app
  leaves the front and resumes them when it comes back.
- `getAvailability()` says which sensors this watch has; `startUpdates`
  rejects for a missing one.
- `requestPermissions()` asks for what steps and altitude need (Core
  Motion's motion permission on watchOS; `ACTIVITY_RECOGNITION` on Wear OS)
  and resolves `{ motion }`, `granted`, `denied` or `prompt`. The axis
  sensors need no permission. `checkPermissions()` resolves the same shape
  without asking.

## Native handler contract

Each shell registers a `Motion` handler and sends each sensor's readings as
the event of the same name. A call made while the capability is off fails
with the "disabled" message (`code` `DISABLED`) that names `capabilities.motion`.

| Method               | Args                                              | Result                                                             |
| -------------------- | ------------------------------------------------- | ------------------------------------------------------------------ |
| `getAvailability`    | —                                                 | `{ "accelerometer", "gyroscope", "steps", "altitude" }` (booleans) |
| `checkPermissions`   | —                                                 | `{ "display": "granted" \| "denied" \| "prompt" }`, without asking |
| `requestPermissions` | —                                                 | `{ "display": "granted" \| "denied" \| "prompt" }`                 |
| `startUpdates`       | `{ "sensor", "hz"? }` (`hz` for the axis sensors) | —                                                                  |
| `stopUpdates`        | `{ "sensor" }`                                    | —                                                                  |

The plugin maps `display` to `motion`. In an app-owned shell without
`checkPermissions` (`code` `NOT_IMPLEMENTED`), `checkPermissions()` reports
what `requestPermissions` resolved since the app started, else `prompt`.

Rejection when a sensor is missing (`code` `UNAVAILABLE`): `Motion.startUpdates
failed: this watch has no <sensor> sensor`. Steps or altitude without
permission (`code` `PERMISSION_DENIED`): `Motion.startUpdates failed: call
requestPermissions first`.

### watchOS (Core Motion)

- One shared `CMMotionManager`. `accelerometer` → accelerometer updates in g
  (converted in JS). `gyroscope` → gyro updates when `isGyroAvailable`, else
  `rotationRate` of device-motion updates (rad/s). Samples are collected on
  an operation queue and sent every 100 ms.
- `steps` → `CMPedometer.startUpdates(from:)` with `numberOfSteps`.
- `altitude` → `CMAltimeter.startRelativeAltitudeUpdates` (meters, kPa).
- `requestPermissions` → the pedometer's authorization (a short query
  triggers the prompt); status from `CMPedometer.authorizationStatus()`.
  `checkPermissions` reads the same status without asking.
- Project settings (generated with the capability): `NSMotionUsageDescription`
  from `watchos.motionUsageDescription`, required while the capability is on.

### Wear OS (SensorManager)

- `accelerometer` → `TYPE_ACCELEROMETER`, `gyroscope` → `TYPE_GYROSCOPE`,
  sampling period `1_000_000 / hz` µs (below the 200 Hz limit that needs no
  extra permission), batched every 100 ms.
- `steps` → `TYPE_STEP_COUNTER` (steps since boot; the shell reports the
  difference from the first reading).
- `altitude` → `TYPE_PRESSURE` (hPa, sent as kPa) with
  `SensorManager.getAltitude` against the first reading.
- Listeners unregister when the app leaves the front (the system does not
  disable sensors when the screen turns off).
- `checkPermissions` → `checkSelfPermission(ACTIVITY_RECOGNITION)` (always
  `granted` below API 29, which has no such permission), without asking:
  `granted` when held, `denied` when asked for before and not held, `prompt`
  otherwise.
- Manifest (generated with the capability): `ACTIVITY_RECOGNITION`.

## Opt-in

`"capabilities": { "motion": true }` with `watchos.motionUsageDescription`
in `wear.config.json`, then `wear sync`. Off a watch, `DevMotion` reports
every sensor available, records what runs, and `emit` delivers readings. Its
permission behaves as on a watch: `requestPermissions` answers a `prompt`
with `answer` (default `granted`) and leaves a decided one; set `permission`
to start from any state.

## Failure table

`MOTION_FAILURES` holds every failure of the plugin, with its code and where it is raised. The
package exports it, and so does `@wearjs/plugin-motion/failures`, which holds the table and
nothing that registers the plugin. A scenario of `@wearjs/testing` answers a call with one of
its entries: `fail(MOTION_FAILURES, id)`.

## License

MIT
