# Health

`@wearjs/plugin-health` is one API for heart rate, steps, and active energy, and it runs workouts.

## Install

```sh
npm install @wearjs/plugin-health@next
```

Turn the capability on in `wear.config.json`, then run `npx wear sync`:

```json wear.config.json fragment
{
  "capabilities": { "health": true },
  "watchos": {
    "healthShareUsageDescription": "Reads your heart rate during a workout.",
    "healthUpdateUsageDescription": "Saves your finished workouts to Health."
  }
}
```

With the capability on, `wear.config.json` has to hold the two texts the watchOS permission prompt shows: `watchos.healthShareUsageDescription` (what the app reads) and `watchos.healthUpdateUsageDescription` (what it saves to Health). A configuration without them is rejected in a project that has watchOS (`platforms/watchos` exists) and when `wear add watchos` generates it; `wear add watchos` stops before it writes anything. A project with Wear OS only needs no text for Apple's prompt. A text that is present is checked in every project, and the placeholder that `wear doctor` offers is refused until you replace it.

## Read a metric

```js
// run
import { defineApp, WScreen, WMetric } from '@wearjs/ui'
import { Health } from '@wearjs/plugin-health'

defineApp({
  state: { hr: 0, granted: 'asking' },
  screens: {
    home: {
      render: ({ state }) =>
        WScreen({
          title: 'Heart rate',
          body: [
            WMetric({ label: 'Heart rate', value: state.hr, unit: 'bpm' }),
            WMetric({ label: 'Permission', value: state.granted }),
          ],
        }),
      onEnter: async ({ set }) => {
        const { heartRate } = await Health.requestPermissions({ read: ['heartRate'] })
        set({ granted: heartRate })
        if (heartRate === 'granted') {
          await Health.addListener('sample', sample => set({ hr: sample.value }))
          await Health.startUpdates({ metric: 'heartRate' })
        }
      },
    },
  },
}).start()
// expect: Heart rate
```

In development this program grants the permission and starts a stream that emits nothing until a test calls the fallback's `emit` or the inspector sends a preset such as the heart rate ramp ([Simulating sensors](../guide/developer-tools.md#simulating-sensors)). On a watch with `capabilities.health` on, the platform's sensor source emits the samples.

## Follow a workout

A screen that follows the workout starts from the one the platform knows, then takes each change from the `workout` event, whether the app or the system made it:

```js
// run
import { defineApp, WScreen, WButton, WText } from '@wearjs/ui'
import { Health } from '@wearjs/plugin-health'

const shown = workout => (!workout.active ? 'No workout' : workout.paused ? 'Paused' : 'Running')

defineApp({
  state: { workout: { active: false } },
  screens: {
    home: {
      render: ({ state }) =>
        WScreen({
          title: 'Workout',
          body: [
            WText(shown(state.workout)),
            ...(state.workout.active
              ? [
                  WButton({
                    label: state.workout.paused ? 'Resume' : 'Pause',
                    onTap: () =>
                      state.workout.paused ? Health.resumeWorkout() : Health.pauseWorkout(),
                  }),
                ]
              : []),
          ],
        }),
      onEnter: async ({ set }) => {
        await Health.addListener('workout', workout => set({ workout }))
        // A workout outlives the app's process: start from the one that runs.
        set({ workout: await Health.getWorkout() })
      },
    },
  },
}).start()
// expect: Workout
```

## Calls

| Call                                                  | What it does                                                                                                                                                                                                                                                           |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `requestPermissions({ read, daily })`                 | `read` takes `heartRate`, `steps` and `activeEnergy`; `daily` takes `steps`, `distance` and `energy`. Resolves `granted`, `denied` or `prompt` for each permission (the daily ones are `dailySteps`, `dailyDistance` and `dailyEnergy`); it does not reject on denial. |
| `checkPermissions()`                                  | The same answer without asking the user.                                                                                                                                                                                                                               |
| `startUpdates({ metric })`, `stopUpdates({ metric })` | Starts and stops the samples of a metric.                                                                                                                                                                                                                              |
| `startWorkout({ activity })`, `endWorkout({ save })`  | Starts and ends a workout.                                                                                                                                                                                                                                             |
| `pauseWorkout()`, `resumeWorkout()`                   | Pauses the workout and goes on with it.                                                                                                                                                                                                                                |
| `getWorkout()`                                        | `{ active: false }`, or `{ active: true, activity, paused }` while a workout runs.                                                                                                                                                                                     |
| `getDailyTotals({ metrics })`                         | Today's totals, once the daily permissions are granted.                                                                                                                                                                                                                |
| `readHeartRate({ maxAgeMs })`                         | The latest heart rate, or `null` when there is none, or none newer than `maxAgeMs`.                                                                                                                                                                                    |
| `addListener('sample', callback)`                     | Samples `{ metric, value, timestamp }`: beats per minute, a cumulative step count, or cumulative kilocalories.                                                                                                                                                         |
| `addListener('workout', callback)`                    | Each change of the workout, in the form `getWorkout()` answers.                                                                                                                                                                                                        |
| `addListener('dailyTotals', callback)`                | Daily totals that arrive after the call.                                                                                                                                                                                                                               |

## On the watch

With `capabilities.health` set to `true`, each shell reads the platform's health sources. On watchOS a workout is an `HKWorkoutSession` with an `HKLiveWorkoutBuilder`, and readings outside a workout come from an anchored HealthKit query.

On Wear OS a workout is an `ExerciseClient` exercise owned by a foreground service, whose notification is a Live Update on Wear OS 7 and later and an ongoing activity on earlier versions, or when the app may not post promoted notifications, and readings outside a workout come from `MeasureClient` while the app is in front.

The sources, units, and the places where the platforms differ are in the [package reference](../../packages/plugins/health/REFERENCE.md).

The development fallback grants every permission requested, records what is streaming, emits `workout` on start, end, pause and resume, and accepts simulated samples from tests and from the inspector ([Simulating sensors](../guide/developer-tools.md#simulating-sensors)).

## Things to know

- On watchOS, heart rate is sampled at workout frequency only during a workout. Outside one, the system's own rate applies.
- On watchOS, the requested metrics come back `granted` once the prompt was answered, because HealthKit does not report refused read access; a refused metric delivers no samples. `checkPermissions()` reports what `requestPermissions` resolved since the app started, and `prompt` for the rest, because HealthKit does not reveal read access. On Wear OS it checks each permission: `granted` when held, `denied` when asked for before and not held, `prompt` otherwise.
- `endWorkout()` saves the finished workout to Apple Health unless `save` is `false`. On Wear OS the option has no effect.
- `pauseWorkout()` and `resumeWorkout()` resolve once the platform reports the new state: the session's state on watchOS, the state of an exercise update on Wear OS. A call for the state the workout is in resolves at once. Without a workout each rejects with `NATIVE_ERROR` and the message of `HEALTH_FAILURES.error('pauseNoWorkout')` or `HEALTH_FAILURES.error('resumeNoWorkout')`; a call while the workout starts or ends, or while the opposite change is on its way, rejects as well.
- On watchOS the pause control of the system's workout display, and pressing the Digital Crown and the side button together, pause and resume the workout, and the app receives a `workout` event with the new `paused`. On Wear OS only the app pauses an exercise: the plugin leaves the platform's auto-pause off.
- Quitting the app does not end a workout: watchOS keeps the session and starts the app again, which finds the workout, and on Wear OS the exercise stays with its foreground service when the activity ends. Only `endWorkout()` ends it. Call `getWorkout()` when the app starts, and listen for `workout` as well: `getWorkout()` answers once the shell has asked the platform for a workout of this app (on Wear OS, once the exercise has reported whether it is paused). On watchOS the system can hand a workout back to a relaunched app after that answer, so `getWorkout()` may answer `{ active: false }` and a `workout` event with the workout follows.
- On Wear OS the workout's notification carries its active time for the system to show, as an ongoing activity on the watch face and in Recents, and a tap opens the app. The time stands still while the workout is paused. From API 33 the first workout asks for the permission to show notifications, once per install; a refusal hides the entry and does not stop the workout. A session that runs at the same time has a notification of its own, and the system chooses which one the watch face shows.
- On Wear OS, steps and energy are available during a workout only, and energy is the platform's total calories, which include the basal rate.
- On a physical watch, heart rate needs the watch to be worn.
- `getDailyTotals({ metrics })` returns today's `steps`, `distance` (meters) and `energy` (kilocalories in all, resting energy included) after `requestPermissions({ daily: [...] })`. On watchOS a refused metric reads as absent, like a day without data. On Wear OS the platform delivers daily totals in batches once the app has asked, so a first call may come back without values and `dailyTotals` events follow.
- `readHeartRate()` returns the newest stored sample on watchOS (the watch measures on its own schedule) and reads the sensor on Wear OS with the app in front; with a stream or workout running, its live value.

## Reference

- [What the package exports](../api/plugin-health.md), with every type
- [Methods, results and failures of the native handler](../../packages/plugins/health/REFERENCE.md)
