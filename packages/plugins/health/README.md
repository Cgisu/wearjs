# @wearjs/plugin-health

Heart rate, steps, energy and workouts for [wear.js](https://github.com/Cgisu/wearjs), from
HealthKit on watchOS and Health Services on Wear OS.

## Install

```sh
npm install @wearjs/plugin-health@next
```

Turn the capability on in `wear.config.json`, then run `npx wear sync`:

```json
{
  "capabilities": { "health": true },
  "watchos": {
    "healthShareUsageDescription": "Reads your heart rate during a workout.",
    "healthUpdateUsageDescription": "Saves your finished workouts to Health."
  }
}
```

## Usage

```ts
import { Health } from '@wearjs/plugin-health'

const { heartRate } = await Health.requestPermissions({ read: ['heartRate'] })

if (heartRate === 'granted') {
  await Health.addListener('sample', ({ metric, value }) => console.log(metric, value))
  await Health.startWorkout({ activity: 'running' })
  await Health.startUpdates({ metric: 'heartRate' })
}
```

## API

| Method                                                                  | Description                               |
| ----------------------------------------------------------------------- | ----------------------------------------- |
| `checkPermissions` `requestPermissions`                                 | Permission state of each metric           |
| `startUpdates` `stopUpdates`                                            | Live `heartRate`, `steps`, `activeEnergy` |
| `startWorkout` `pauseWorkout` `resumeWorkout` `endWorkout` `getWorkout` | Workout session                           |
| `getDailyTotals`                                                        | Steps, distance and energy of today       |
| `readHeartRate`                                                         | Latest heart rate                         |
| `addListener`                                                           | `sample`, `workout`, `dailyTotals`        |

## Platform notes

- On watchOS a refused read permission is reported as `granted`, and the metric delivers no samples.
- On Wear OS, live `steps` and `activeEnergy` are available only during a workout, and energy
  includes the resting rate.
- On Wear OS, the notification of a running workout is a Live Update or an ongoing activity with
  the active time. The first workout asks for the permission to show notifications; a refusal
  hides that entry and does not stop the workout.

[REFERENCE.md](REFERENCE.md) covers units, recovery after a relaunch, and the native behavior on
each platform.

## Documentation

- [Health in the plugin guide](../../../docs/guide/plugins.md#health)
- [API](../../../docs/api/plugin-health.md)

## License

MIT
