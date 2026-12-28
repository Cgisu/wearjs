# Sessions

`@wearjs/plugin-sessions` keeps a long-running task of the user running with the wrist down: a timer, a breathing exercise. Workouts stay in the [health plugin](health.md).

## Install

```sh
npm install @wearjs/plugin-sessions@next
```

Turn the capability on in `wear.config.json`, then run `npx wear sync`:

```json wear.config.json fragment
{
  "capabilities": { "sessions": true },
  "watchos": { "sessionType": "mindfulness" },
  "wearos": { "sessionDescription": "Keeps a breathing exercise running with the wrist down." }
}
```

With `capabilities.sessions` set to `true`, the watchOS shell runs an extended runtime session of the type `watchos.sessionType` names, and the Wear OS shell a foreground service whose notification is a Live Update on Wear OS 7 and later and an ongoing activity on earlier versions.

## Calls

| Call                          | What it does                                                                                                           |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `start({ title, endsAt? })`   | Starts the session: a countdown with `endsAt` in epoch milliseconds, else elapsed time. Rejects while one runs.        |
| `update({ title?, endsAt? })` | Changes the title or the countdown of the running session. Rejects when none runs.                                     |
| `end()`                       | Ends the running session. Without one, nothing happens.                                                                |
| `getState()`                  | `{ active: false }`, or `{ active: true }` with `title`, `startedAt`, and `endsAt` and `expiresAt` when there are any. |

`start` and `update` resolve with the state that `getState()` answers.

## Events

| Event      | What it carries                                                                                                                                                                                    |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `expiring` | Nothing. The time limit is close (watchOS).                                                                                                                                                        |
| `ended`    | `{ reason, message? }`: `ended` (by the app, or the countdown is over), `expired` (the time limit, watchOS), `left` (the user left the app, watchOS), `system`, or `error`, which has the message. |

`addListener(event, callback)` resolves with a handle; its `remove()` stops the events.

## Example

```ts
import { Sessions } from '@wearjs/plugin-sessions'

const current = await Sessions.getState() // a session can outlive the script
if (!current.active) {
  await Sessions.start({ title: 'Breathe', endsAt: Date.now() + 5 * 60 * 1000 })
}
```

## Things to know

- On watchOS the type must fit what the app is for, and App Review checks it: `self-care` (up to 10 minutes), `mindfulness` (up to 1 hour), both while the app stays in front, also with the wrist down, or `physical-therapy` (up to 1 hour, also in the background). A general-purpose timer has no matching type. `expiring` arrives about 15 seconds before the limit, and leaving the app ends an in-front session with reason `left`.
- watchOS shows no elapsed time of its own; the app draws it. On Wear OS the system shows the stopwatch or the countdown on the watch face and in Recents, from the ongoing activity.
- On Wear OS, `wearos.sessionDescription` is the text Google Play reviews for the foreground service, and from API 33 the ongoing notification shows only with the notification permission. The first session (or workout) that starts asks for it, once per install, unless the app has asked with `Notifications.requestPermissions()`; a refusal does not stop the session.
- On Wear OS the shell keeps the processor awake during a session, because the script's timers stand still while it sleeps: to the end of a countdown, and for at most one hour from the start. After that hour the session and its notification go on, and timers can pause while the screen is off. Android vitals counts more than two hours a day of this as excessive ([Android: excessive wake locks](https://developer.android.com/topic/performance/vitals/excessive-wakelock)), so end a session when its task is done.
- Start a session while the app is in front with the screen on: while the screen is dimmed, `start` rejects with `NATIVE_ERROR` and the message of `SESSIONS_FAILURES.error('notInFront')`. Call `getState()` at start-up.

## Reference

- [What the package exports](../api/plugin-sessions.md), with every type
- [Methods, results and failures of the native handler](../../packages/plugins/sessions/REFERENCE.md)
