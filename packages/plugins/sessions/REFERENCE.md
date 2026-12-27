# Sessions reference

The details of `@wearjs/plugin-sessions`. The signatures are in the
[API reference](../../../docs/api/plugin-sessions.md).

A long-running task of the user — a timer, a breathing exercise —
that keeps running with the wrist down: an
[extended runtime session](https://developer.apple.com/documentation/watchkit/using-extended-runtime-sessions)
on watchOS and a foreground service on Wear OS whose notification is a
[Live Update](https://developer.android.com/training/wearables/notifications/live-updates)
on Wear OS 7 and higher and an
[ongoing activity](https://developer.android.com/training/wearables/notifications/ongoing-activity)
below that. Workouts belong to `@wearjs/plugin-health`.

## Calls

- `start({ title, endsAt? })` starts the session and resolves with its state.
  Only while the app is in front; rejects while a session runs. With `endsAt`
  (epoch milliseconds) it is a countdown that ends itself then (reason
  `ended`); without it, elapsed time.
- `update({ title?, endsAt? })` changes the running session.
- `end()` ends it; `ended` follows with reason `ended`.
- `getState()` resolves `{ active, title?, startedAt?, endsAt?, expiresAt? }`.
  Call it when the app starts: a session can outlive the script, and one that
  ended while nothing listened is reported only here.

Titles are 1 to 64 characters. The checks run in JS, with the same messages
on every platform.

## Events

| Event      | Fires when                                   | Data                   |
| ---------- | -------------------------------------------- | ---------------------- |
| `expiring` | the platform ends the session soon (watchOS) | `{}`                   |
| `ended`    | the session is over                          | `{ reason, message? }` |

Reasons: `ended` (by `end()` or at `endsAt`), `expired` (the platform's limit),
`left` (the user left the app; watchOS in-front types), `system` (the system
ended it), `error` (`message` says which).

## Platforms

**watchOS.** The session type comes from `watchos.sessionType` and must fit
what the app is for, which App Review checks:

| `watchos.sessionType` | Runs                           | Limit  |
| --------------------- | ------------------------------ | ------ |
| `self-care`           | in front, also with wrist down | 10 min |
| `mindfulness`         | in front, also with wrist down | 1 hour |
| `physical-therapy`    | also in the background         | 1 hour |

A general-purpose timer has no matching type. The script keeps running with
the wrist down while the session lasts; without a session the app is
suspended. `expiring` arrives about 15 seconds before `expiresAt`. watchOS
shows no elapsed time of its own: the app draws it.

**Wear OS.** A foreground service of the `specialUse` type keeps the process
alive, with an ongoing notification. On Wear OS 7 (API 37) and higher, when
the app may post promoted notifications, the notification is a Live Update that
counts with the chronometer; below that, or when promotion is
not allowed, an ongoing activity whose status the system ticks on the watch face
and in Recents carries it (a stopwatch, or a timer to `endsAt`). `wearos.sessionDescription` is the special-use subtype text that
Google Play reviews; the Play Console also asks for a foreground-service
declaration. From API 33 the notification is shown only with the
notification permission. The first session (or workout of
`@wearjs/plugin-health`) that starts asks for it, once per install, after
`start` has resolved, unless the app has asked through
`@wearjs/plugin-notifications` before; the service runs whatever the user
answers. Wear OS has no platform limit, so `expiresAt` is
absent and `expiring` does not fire.

A foreground service does not keep the processor awake, and the script's timers
stand still while it sleeps. The service therefore holds a partial wake lock:
to five seconds after `endsAt`, and for at most one hour from the start of the
session. After that hour the session goes on, and timers can pause while the
screen is off. Android vitals counts more than two hours in 24 as excessive
([Android: excessive wake locks](https://developer.android.com/topic/performance/vitals/excessive-wakelock)).

## Native handler contract

Each shell registers a `Sessions` handler and sends `expiring` and `ended` with
`runtime.emitPluginEvent("Sessions", …)`. The session's state lives outside
the script's runtime (it outlives the script on Wear OS, and a watchOS session
is owned by the app). A call made while the capability is off fails with the
"disabled" message (`code` `DISABLED`) that names `capabilities.sessions`.

| Method     | Args                      | Result                                                          |
| ---------- | ------------------------- | --------------------------------------------------------------- |
| `start`    | `{ "title", "endsAt"? }`  | the state, as `getState`                                        |
| `update`   | `{ "title"?, "endsAt"? }` | the state                                                       |
| `end`      | —                         | —                                                               |
| `getState` | —                         | `{ "active", "title"?, "startedAt"?, "endsAt"?, "expiresAt"? }` |

Rejections: `Sessions.start failed: the app must be in front`,
`Sessions.start failed: a session is already running`,
`Sessions.update failed: no session is running`.

### watchOS (WKExtendedRuntimeSession)

- `WKBackgroundModes` gets `watchos.sessionType` (with `workout-processing`
  when health is on). Generating the watchOS project with sessions on and no
  `watchos.sessionType` is an error.
- `start` → a `WKExtendedRuntimeSession` with a delegate owned by the app;
  `expiresAt` from `expirationDate`; with `endsAt`, the shell invalidates the
  session at that time (reason `ended`).
- Invalidation → `ended`: at or after `expirationDate` it is `expired` whatever
  reason the system gives (the system reports an error there);
  `resignedFrontmost` → `left`; `suppressedBySystem` and `sessionInProgress` →
  `system`; after `end()` or at `endsAt` → `ended`; `error` → `error` with the
  error's text.

### Wear OS (foreground service, Live Update and ongoing activity)

- Manifest: `POST_NOTIFICATIONS`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_SPECIAL_USE`, `WAKE_LOCK`,
  `POST_PROMOTED_NOTIFICATIONS` (a manifest permission, not a runtime one), the
  service with `foregroundServiceType="specialUse"` and the
  `PROPERTY_SPECIAL_USE_FGS_SUBTYPE` property from `wearos.sessionDescription`
  (required to generate the project with sessions on). Libraries:
  `androidx.core` 1.19.1 and `androidx.wear:wear-ongoing`.
- `start` → the service started from the visible activity, a low-importance
  channel and an ongoing notification (stopwatch or alarm category) with the
  title; the touch intent opens the app. At `endsAt` the service stops itself
  (`ended`). More than an hour after the start the watch may sleep, and the end
  then comes from an inexact alarm and may be later than `endsAt`; the timer
  shows the right time regardless.
- Wear OS 7 (API 37) and higher with
  `NotificationManagerCompat.canPostPromotedNotifications()` true: a Live Update
  ([Live Updates on Wear OS](https://developer.android.com/training/wearables/notifications/live-updates)).
  The notification requests promotion (`setRequestPromotedOngoing`) and counts
  with the chronometer: elapsed time up from `startedAt`, a countdown down to
  `endsAt`, without updates from the app. The system sets
  `FLAG_PROMOTED_ONGOING` when it promotes the notification. There is no short
  critical text and no ongoing activity.
- Below API 37, or when the app may not post promoted notifications: an
  `OngoingActivity` with a static icon, the title and a `StopwatchPart` or a
  `TimerPart` to `endsAt`, as
  [Wear OS 6 and lower](https://developer.android.com/training/wearables/always-on)
  need it.

## Opt-in

`"capabilities": { "sessions": true }` with `watchos.sessionType` and
`wearos.sessionDescription` in `wear.config.json`, then `wear sync`. Off a
watch, `DevSessions` keeps the session in memory; `expire()` and
`finish(reason)` stand in for the platform.

## Failure table

`SESSIONS_FAILURES` holds every failure of the plugin, with its code and where it is raised. The
package exports it, and so does `@wearjs/plugin-sessions/failures`, which holds the table and
nothing that registers the plugin. A scenario of `@wearjs/testing` answers a call with one of
its entries: `fail(SESSIONS_FAILURES, id)`.
