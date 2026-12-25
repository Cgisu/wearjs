# Health reference

Units, events, the behavior of each platform and the native handler contract of
`@wearjs/plugin-health`. The signatures are in the [API reference](../../../docs/api/plugin-health.md).

## Metrics and units

Samples carry a normalized `value` whose unit is implied by `metric`:

| Metric         | Unit                    | watchOS type                        | Wear OS `DataType`              |
| -------------- | ----------------------- | ----------------------------------- | ------------------------------- |
| `heartRate`    | beats per minute        | `HKQuantityType.heartRate`          | `HEART_RATE_BPM`                |
| `steps`        | cumulative count        | `HKQuantityType.stepCount`          | `STEPS_TOTAL` (workout only)    |
| `activeEnergy` | cumulative kilocalories | `HKQuantityType.activeEnergyBurned` | `CALORIES_TOTAL` (workout only) |

Heart rate is rounded to a whole number, steps are whole numbers and energy
has one decimal. `timestamp` is epoch milliseconds.

`steps` and `activeEnergy` are cumulative. During a workout they count from
its start; outside a workout (watchOS only) they count from the call to
`startUpdates`. Differences between the platforms:

- Wear OS reports total calories (`CALORIES_TOTAL` includes the basal
  rate), so `activeEnergy` there is larger than the active energy HealthKit
  reports on watchOS.
- On Wear OS, `steps` and `activeEnergy` exist only during a workout, because
  `MeasureClient` offers heart rate only. `startUpdates` for either one
  outside a workout rejects with a message that says to start a workout.
- A metric the watch or the granted permissions do not offer during a
  workout makes `startUpdates` reject for that metric.

`requestPermissions` never rejects on denial. It resolves with the state of
every permission, `granted`, `denied` or `prompt`: the metrics by name
(`heartRate`, `steps`, `activeEnergy`) and the daily totals as `dailySteps`,
`dailyDistance` and `dailyEnergy`. A requested permission is `granted` or
`denied`; one the app has not asked about is `prompt`, so app code degrades
gracefully:

- **Wear OS** reports exactly what the user granted.
- **watchOS** cannot: HealthKit never tells an app whether _read_ access was
  refused. The requested metrics come back `granted` once the prompt has been
  answered without an error; a refused metric delivers no samples. The
  request always includes permission to save workouts, which `startWorkout`
  needs.

`checkPermissions()` resolves the same shape without asking. Wear OS checks
each permission: `granted` when held, `denied` when asked for before and not
held, `prompt` otherwise. HealthKit does not tell an app whether read access
was granted, so on watchOS it reports what `requestPermissions` resolved
since the app started, and `prompt` for the rest.

## Workouts and readings

`startWorkout` matters for heart rate. On watchOS an `HKWorkoutSession` raises
sampling to workout frequency; **outside a workout watchOS samples heart rate
only at the system's own rate**, which is lower, and `startUpdates` delivers
whatever HealthKit records. On Wear OS an `ExerciseClient` session delivers
heart rate continuously, and `MeasureClient` serves `startUpdates` for heart
rate outside a workout for as long as the app is in front.

`startWorkout` rejects while a workout runs; `endWorkout` rejects when none
does. `endWorkout({ save })` keeps the finished workout in Apple Health when
`save` is `true` (the default) and discards it when `false`. Wear OS has no
workout store in Health Services, so `save` has no effect there.

A workout can also end without `endWorkout` (another app starts one, a
permission is revoked, the system ends the session). The `workout` event
reports `{ active: false }` once in every case.

`pauseWorkout()` and `resumeWorkout()` resolve once the platform reports
the new state, and at once when the workout is in that state already. On
watchOS that is the session's state (`HKWorkoutSession.pause()` and
`resume()`, reported to the session's delegate); on Wear OS it is the state
of an `ExerciseUpdate` after `pauseExerciseAsync()` or `resumeExerciseAsync()`,
because Health Services says to use the state from `ExerciseUpdate` as the
source of truth. Without a workout the calls reject with
`Health.pauseWorkout failed: no workout is running` (`NATIVE_ERROR`) and
`Health.resumeWorkout failed: no workout is running` (`NATIVE_ERROR`). While
the workout starts or ends, or while the opposite change is on its way, they
reject with `Health.pauseWorkout failed: <reason>` (`NATIVE_ERROR`) or
`Health.resumeWorkout failed: <reason>` (`NATIVE_ERROR`), the reason being
for example `the workout is resuming`.

On watchOS the system's pause control, and pressing the Digital Crown and
the side button together, ask the app to pause or resume
(`HKWorkoutEventType.pauseOrResumeRequest`);
the shell pauses a running session and resumes a paused one, and the
`workout` event reports the new state. On Wear OS the plugin turns
auto-pause off, so only the app pauses an exercise. The plugin does not
react to watchOS motion pause events, and it gives no elapsed time.

Recovery: a workout outlives the app's process. If the app is relaunched
while its workout session still exists (watchOS keeps the session when the
app quits; on Wear OS the exercise stays with its foreground service), the
app receives `{ active: true, activity, paused }` when the workout is found
and again with its first call. `getWorkout()` answers the same state: on
watchOS after the recovery requests in flight
(`HKHealthStore.recoverActiveWorkoutSession`), on Wear OS after
`ExerciseClient.getCurrentExerciseInfoAsync()` and, for an exercise of this
app, the first update of the callback set again, which says whether it is
paused. Call it when the app starts, and listen for `workout` as well: on
watchOS the system can hand a workout back to a relaunched app after that
answer, so `getWorkout()` may answer `{ active: false }` and a `workout`
event with the workout follows. The new script has no streams running; it
calls `startUpdates` for its metrics again.

## Daily totals and a heart-rate reading

`getDailyTotals({ metrics })` returns today's totals from local midnight for
`steps` (count), `distance` (meters) and `energy` (kilocalories burned in all,
resting energy included), with `from` (the midnight, epoch ms) and
`updatedAt`. Ask for them with `requestPermissions({ daily: [...] })`, which
resolves `dailySteps`, `dailyDistance` and `dailyEnergy` among the other
permissions. A metric without a value yet is absent. `metrics` is a list of
one or more of `steps`, `distance` and `energy`; anything else rejects with
`INVALID_ARGUMENT`.

- watchOS sums the Health store (`HKStatisticsQuery`, `.cumulativeSum`;
  energy is active plus basal energy). HealthKit does not reveal a refused
  read: a refused metric reads as absent, like a day without data. A metric
  the app never asked for rejects and names `requestPermissions`.
- Wear OS has no "read now" for daily totals: the platform delivers them in
  batches to a passive listener the shell registers while the app is in
  front, once the app has asked. The shell keeps the last values of the day
  they belong to, so a first call may come back without values, and
  `dailyTotals` events follow as batches arrive. Energy is the platform's
  daily calories, which include the resting rate.

`readHeartRate({ maxAgeMs? })` resolves `{ bpm, timestamp, source }` or
`null`. watchOS returns the newest sample the watch stored on its own
schedule (`source: 'stored'`); there is no on-demand reading outside a
workout. Wear OS reads the sensor with the app in front (`MeasureClient`,
up to 30 seconds, `source: 'measured'`). With a heart-rate stream or a
workout running, both return its live value. `maxAgeMs` turns an older
reading into `null`.

## Events

Subscribe with `addListener(event, cb)`; `await` the handle and call
`handle.remove()` to stop.

| Event         | Fires when                                 | Data                                              |
| ------------- | ------------------------------------------ | ------------------------------------------------- |
| `sample`      | a new reading for a live metric            | `{ metric, value, timestamp }`                    |
| `workout`     | the workout session changes                | `{ active, activity?, paused? }`                  |
| `dailyTotals` | new daily totals while the app is in front | `{ steps?, distance?, energy?, from, updatedAt }` |

The dev fallback answers each requested permission still at `prompt` with
`answer` (default `granted`, so app flow proceeds off-device), leaves a
decided one, and reports `permissions`, which tests can set. It records streaming/workout state, emits `workout` on
start, end, pause and resume (a pause or resume takes effect at once), and lets tests simulate readings via
`DevHealth.emit('sample', …)`; a simulated `workout` event becomes the state `getWorkout()` answers.
It records the `save` option of `endWorkout` in `lastWorkoutSaved`.

## Native handler contract

Each shell registers a `Health` handler for these methods and sends the
events above with `runtime.emitPluginEvent("Health", <event>, <json>)`, which
calls the script's `__wearNativeEvent`. A call made while the capability is
off fails with the "disabled" message (`code` `DISABLED`) that names `capabilities.health`.

| Method               | Args                                                  | Result                                                        |
| -------------------- | ----------------------------------------------------- | ------------------------------------------------------------- |
| `checkPermissions`   | — (Wear OS only)                                      | `{ "<permission>": "granted" \| "denied" \| "prompt" }`       |
| `requestPermissions` | `{ "read": [<metric>…], "daily": [<daily metric>…] }` | `{ "granted": [<metric>…], "daily": [<daily metric>…] }`      |
| `readHeartRate`      | `{ "maxAgeMs": <number> }` (optional)                 | `{ "reading": { "bpm", "timestamp", "source" } \| null }`     |
| `getDailyTotals`     | `{ "metrics": [<daily metric>…] }`                    | `{ "steps"?, "distance"?, "energy"?, "from", "updatedAt" }`   |
| `startUpdates`       | `{ "metric": "<metric>" }`                            | —                                                             |
| `stopUpdates`        | `{ "metric": "<metric>" }`                            | —                                                             |
| `startWorkout`       | `{ "activity": "<activity>" }`                        | —                                                             |
| `endWorkout`         | `{ "save": <boolean> }` (optional)                    | —                                                             |
| `pauseWorkout`       | `{}`                                                  | — (once the state is reported)                                |
| `resumeWorkout`      | `{}`                                                  | — (once the state is reported)                                |
| `getWorkout`         | `{}`                                                  | `{ "active": false }` or `{ "active", "activity", "paused" }` |

### watchOS (HealthKit)

- `requestPermissions` → `HKHealthStore.requestAuthorization(toShare:read:)`
  with the workout type to share and the workout type plus the mapped
  `HKQuantityType`s to read.
- `startWorkout` → an `HKWorkoutSession` with an `HKWorkoutConfiguration` for
  the activity, its `HKLiveWorkoutBuilder` and an `HKLiveWorkoutDataSource`
  (step counting enabled), started with `startActivity(with:)` and
  `beginCollection(withStart:)`. The builder's delegate turns the collected
  statistics into `sample` events for the metrics that have `startUpdates`.
- `endWorkout` → `end()` on the session, then `endCollection(withEnd:)` and
  `finishWorkout` (or `discardWorkout`).
- `pauseWorkout` / `resumeWorkout` → `pause()` / `resume()` on the session;
  `workoutSession(_:didChangeTo:from:date:)` with `.paused` or `.running`
  answers the call and sends `workout`. A `pauseOrResumeRequest` event pauses
  a running session and resumes a paused one.
- `getWorkout` → the plugin's state, after the recovery requests in flight.
- `startUpdates` outside a workout → an `HKAnchoredObjectQuery` for samples
  that start after the call, with an update handler (heart rate in
  `HKUnit.count().unitDivided(by: .minute())`). A workout takes over the
  metrics being streamed and the queries resume when it ends.
- Recovery → the app delegate's `handleActiveWorkoutRecovery` calls
  `HKHealthStore.recoverActiveWorkoutSession`; the recovered session and
  builder get their delegates back and are not started again.
- Project settings (generated with the capability): the HealthKit
  entitlement on the watch app, `NSHealthShareUsageDescription` and
  `NSHealthUpdateUsageDescription` from `watchos.healthShareUsageDescription`
  and `watchos.healthUpdateUsageDescription` in `wear.config.json` (both
  required), the `workout-processing` value of `WKBackgroundModes`, and the
  `audio` value of `UIBackgroundModes` when the haptics or speech capability is
  on (a workout session that plays audio or gives haptic feedback needs it).

### Wear OS (Health Services)

- `requestPermissions` → runtime permissions per metric: heart rate needs
  `BODY_SENSORS` (up to API 35) or `READ_HEART_RATE` (from API 36, for an app
  that targets 36 or higher, the default); steps and energy need
  `ACTIVITY_RECOGNITION`. The manifest carries the set that fits
  `wearos.targetSdkVersion`: at 36 or higher `READ_HEART_RATE` and
  `BODY_SENSORS` with `maxSdkVersion="35"`, at 35 or lower `BODY_SENSORS`
  alone. An app that targets 35 asks for `BODY_SENSORS` on every watch; on
  Wear OS 6 the system asks for `READ_HEART_RATE` on its behalf. No background health permission
  is declared: the workout service starts while the app is in front, and the
  daily totals are read only then.
- `checkPermissions` → `checkSelfPermission` for each permission, without
  asking; `granted` when held, `denied` when asked for before and not held,
  `prompt` otherwise.
- `startWorkout` → the capabilities of the activity are checked, then a
  foreground service of the `health` type starts and calls
  `ExerciseClient.startExerciseAsync` with the data types the device supports
  and the granted permissions cover.
- The notification of that service leads back to the app and shows the
  workout's active time, which stands still while the workout is paused. On
  Wear OS 7 (API 37) and higher, when
  `NotificationManagerCompat.canPostPromotedNotifications()` is true, it is a
  [Live Update](https://developer.android.com/training/wearables/notifications/live-updates)
  that counts with the chronometer; a paused workout shows its time as text.
  Otherwise it is an
  [ongoing activity](https://developer.android.com/training/wearables/notifications/ongoing-activity)
  on the watch face and in Recents, with a static icon and a stopwatch that is
  paused with the workout. The time is the `activeDurationCheckpoint` of the
  exercise updates; the notification is posted again when the workout is
  paused or resumed, or when the time it shows is off by a second or more, not
  with each update.
- From API 33, the user sees that notification only with the
  [notification permission](https://developer.android.com/develop/ui/views/notifications/notification-permission).
  The first workout or session that starts asks for it, once per install, after
  `startWorkout` or `Sessions.start` has resolved, unless the app has asked through
  `@wearjs/plugin-notifications` before. A refusal does not stop the workout.
  An app that wants to choose the moment calls
  `Notifications.requestPermissions()` earlier.
- A workout and a session of `@wearjs/plugin-sessions` that run at the same
  time are two services with a notification each, and each ends with its own
  task. Which of them the watch face shows is the system's choice, by the
  notification's category
  ([priority](https://developer.android.com/training/wearables/notifications/ongoing-activity#additional-customizations)):
  a workout is `CATEGORY_WORKOUT`, a countdown `CATEGORY_ALARM`, and elapsed
  time `CATEGORY_STOPWATCH`.
- `endWorkout` → `ExerciseClient.endExerciseAsync`; the ended state stops the
  service.
- `pauseWorkout` / `resumeWorkout` → `ExerciseClient.pauseExerciseAsync` /
  `resumeExerciseAsync`; an update whose state is paused (`isPaused`) or
  `ACTIVE` answers the call and sends `workout`. `isAutoPauseAndResumeEnabled`
  is `false`.
- `getWorkout` → after `getCurrentExerciseInfoAsync` and, for an
  `OWNED_EXERCISE_IN_PROGRESS`, the first update of the callback set again.
- `startUpdates` → inside a workout, the exercise updates
  (`HEART_RATE_BPM`, `STEPS_TOTAL`, `CALORIES_TOTAL`). Outside a workout,
  `MeasureClient.registerMeasureCallback(DataType.HEART_RATE_BPM, …)` after a
  capability check, and only while the app is in front.

- Recovery → the service ends with its process. When the app finds an exercise
  of its own that has none, it starts the service again, if a sensor permission
  is still granted.

Generated sources use `androidx.health:health-services-client` 1.1.0, which
is built with Kotlin 2.1. The generated project compiles with Kotlin 2.1.
The notification uses `androidx.core` 1.19.1 and `androidx.wear:wear-ongoing`,
and the manifest declares `POST_NOTIFICATIONS` and
`POST_PROMOTED_NOTIFICATIONS` (a manifest permission, not a runtime one).

## Opt-in

Health is not registered in the generated shells by default: it needs
platform capabilities, permissions and user consent. Setting
`"capabilities": { "health": true }` in `wear.config.json` generates the
native source described above, together with the two usage descriptions
(`watchos.healthShareUsageDescription` and `watchos.healthUpdateUsageDescription`,
required while the capability is on). Run `wear sync` after changing either.
Generated shell sources are overwritten by `wear sync`; the app-owned
`platforms/watchos/Native/AppPlugins.swift` and
`platforms/wearos/app/src/main/java/wearjs/app/AppPlugins.kt` are not, and a
handler registered there replaces the generated one. Off a watch, the JS API
and its dev fallback work everywhere, including a simulated sample stream.

## Failure table

`HEALTH_FAILURES` holds every failure of the plugin, with its code and where it is raised. The
package exports it, and so does `@wearjs/plugin-health/failures`, which holds the table and
nothing that registers the plugin. A scenario of `@wearjs/testing` answers a call with one of
its entries: `fail(HEALTH_FAILURES, id)`.
