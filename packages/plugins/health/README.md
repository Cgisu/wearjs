# @wearjs/plugin-health

One heart-rate and workout API for every watch. Two native sources sit
behind it — [HealthKit](https://developer.apple.com/documentation/healthkit)
(`HKAnchoredObjectQuery` / `HKWorkoutSession`) on watchOS and
[Health Services](https://developer.android.com/health-and-fitness/guides/health-services)
(`MeasureClient` / `ExerciseClient`) on Wear OS — normalized to the same
sample shape and units here so app code never branches per platform.

```ts
import { Health } from '@wearjs/plugin-health'

const { granted } = await Health.requestPermissions({ read: ['heartRate'] })
if (granted.includes('heartRate')) {
  const handle = await Health.addListener('sample', s => {
    console.log(s.metric, s.value) // e.g. "heartRate 72"
  })
  await Health.startWorkout({ activity: 'running' })
  await Health.startUpdates({ metric: 'heartRate' })
  // …later
  await Health.stopUpdates({ metric: 'heartRate' })
  await Health.endWorkout()
  handle.remove()
}
```

## Metrics and units

Samples carry a normalized `value` whose unit is implied by `metric`:

| Metric         | Unit             | watchOS type               | Wear OS `DataType` |
| -------------- | ---------------- | -------------------------- | ------------------ |
| `heartRate`    | beats per minute | `HKQuantityType.heartRate` | `HEART_RATE_BPM`   |
| `steps`        | cumulative count | `HKQuantityType.stepCount` | `STEPS`            |
| `activeEnergy` | kilocalories     | `activeEnergyBurned`       | `CALORIES`         |

`requestPermissions` never rejects on denial — it resolves with the subset
the user actually `granted`, so app code degrades gracefully.

`startWorkout` matters for heart rate: on watchOS an `HKWorkoutSession`
raises sampling to workout frequency; on Wear OS an `ExerciseClient` session
does the same. Streaming a metric without a workout still works for
on-demand readings.

## Events

Subscribe with `addListener(event, cb)`; `await` the handle and call
`handle.remove()` to stop.

| Event     | Fires when                      | Data                           |
| --------- | ------------------------------- | ------------------------------ |
| `sample`  | a new reading for a live metric | `{ metric, value, timestamp }` |
| `workout` | the workout session changes     | `{ active, activity? }`        |

The dev fallback grants requested permissions (so app flow proceeds
off-device), records streaming/workout state, emits `workout` on
start/end, and lets tests simulate readings via `DevHealth.emit('sample', …)`.

## Native handler contract

Both shells must register a `Health` handler for these methods and push the
events above through `__wearNativeEvent("Health", <event>, <json>)`.

| Method               | Args                           | Result                       |
| -------------------- | ------------------------------ | ---------------------------- |
| `requestPermissions` | `{ "read": [<metric>…] }`      | `{ "granted": [<metric>…] }` |
| `startUpdates`       | `{ "metric": "<metric>" }`     | —                            |
| `stopUpdates`        | `{ "metric": "<metric>" }`     | —                            |
| `startWorkout`       | `{ "activity": "<activity>" }` | —                            |
| `endWorkout`         | —                              | —                            |

### watchOS (HealthKit)

`requestPermissions` → `HKHealthStore.requestAuthorization(toShare:read:)`
for the mapped `HKQuantityType`s. `startUpdates` → an `HKAnchoredObjectQuery`
whose update handler emits `sample` (heart rate in
`HKUnit.count().unitDivided(by: .minute())`). `startWorkout` /
`endWorkout` → `HKWorkoutSession` with an `HKWorkoutConfiguration` for the
activity. Requires the HealthKit capability and the
`NSHealthShareUsageDescription` Info.plist key.

### Wear OS (Health Services)

`requestPermissions` → the `BODY_SENSORS` (and `ACTIVITY_RECOGNITION`)
runtime permissions. `startUpdates` →
`MeasureClient.registerMeasureCallback(DataType.HEART_RATE_BPM, …)` emitting
`sample`. `startWorkout` / `endWorkout` →
`ExerciseClient.startExercise` / `endExercise`. Requires the `BODY_SENSORS`
manifest permission.

## Opt-in

Health is **not** registered in the generated shells by default: it needs
platform capabilities/permissions and user consent. Setting
`"capabilities": { "health": true }` in `wear.config.json` generates a
synthetic handler for development. Register the real native handler above
from the app-owned files `platforms/watchos/Native/AppPlugins.swift` and
`platforms/wearos/app/src/main/java/wearjs/app/AppPlugins.kt` (a handler
registered there replaces the generated one). Generated shell sources are
overwritten by `wear sync`; those two files are not. The JS API and dev fallback work
everywhere in the meantime — including driving the sample stream that the
starter app's heart-rate metric displays.

## License

MIT
