# Notifications reference

The details of `@wearjs/plugin-notifications`. The signatures are in the
[API reference](../../../docs/api/plugin-notifications.md).

Local notifications:
[UserNotifications](https://developer.apple.com/documentation/usernotifications)
on watchOS and
[`NotificationManager`](https://developer.android.com/develop/ui/views/notifications)
with alarms on Wear OS. The system draws the notification; the script
supplies its content and receives the action the user chose, while the app
runs or when it opens for that action.

## Notifications

| Field      | Type                           | Notes                                                                      |
| ---------- | ------------------------------ | -------------------------------------------------------------------------- |
| `id`       | string                         | 1 to 64 letters, digits, `.`, `_` or `-`; scheduling it again replaces it  |
| `title`    | string                         | required                                                                   |
| `body`     | string                         | optional                                                                   |
| `at`       | number                         | epoch milliseconds; omitted or in the past shows it now                    |
| `repeat`   | `{ hour, minute?, weekdays? }` | shows it again and again ([Repeating](#repeating)); not together with `at` |
| `priority` | `low` \| `default` \| `high`   | default `default`                                                          |
| `actions`  | `{ id, title, open? }[]`       | up to 3 buttons; an action id cannot be `tap`                              |
| `data`     | JSON object                    | up to 4096 bytes as UTF-8 JSON; handed back with the chosen action         |
| `open`     | `{ route, params? }`           | the screen a tap opens, and a button without its own `open`                |

At most 64 notifications can be pending at once; `schedule` rejects past
that with `Notifications.schedule failed: at most 64 notifications can be
pending`. Notifications are checked in JS, so an invalid one is rejected with
the same message on every platform and nothing reaches the shell.

A notification that repeats on some weekdays counts once for each of them.

A scheduled notification never shows early. On Wear OS it uses an inexact
alarm, the kind the platform recommends for a time the user picked, and the
system may deliver it later than `at` to save battery. A watch notification
shows on that watch only.

| Priority  | watchOS `interruptionLevel` | Wear OS channel importance |
| --------- | --------------------------- | -------------------------- |
| `low`     | `.passive`                  | `IMPORTANCE_LOW`           |
| `default` | `.active`                   | `IMPORTANCE_DEFAULT`       |
| `high`    | `.timeSensitive`            | `IMPORTANCE_HIGH`          |

A time-sensitive notification breaks through Focus on watchOS unless the
user turned that off for the app.

## Repeating

`repeat` names a time of the day in the watch's own time zone, every day or on
some weekdays (`sun`, `mon`, `tue`, `wed`, `thu`, `fri`, `sat`):

```ts
await Notifications.schedule({
  notifications: [
    { id: 'plan', title: 'Plan the day', repeat: { hour: 8 } },
    { id: 'run', title: 'Run', repeat: { hour: 18, minute: 30, weekdays: ['mon', 'thu'] } },
  ],
})
```

| Field      | Type     | Notes                               |
| ---------- | -------- | ----------------------------------- |
| `hour`     | number   | 0 to 23                             |
| `minute`   | number   | 0 to 59; default 0                  |
| `weekdays` | string[] | at least one; without it, every day |

It shows until `cancel` removes it or the id is scheduled again without
`repeat`. `getPending` lists it once, with the next time it shows as `at`.

On Wear OS the shell computes the next time each time one is shown, after a
restart, when the time zone changes and when the app starts. A time that the
change to summer time skips comes later by the length of the gap, and one that
the clocks show twice is taken the first time. One that was due while the watch
was off shows once after the start. On watchOS the system repeats it from the
hour, the minute and the weekday; Apple does not document what a change of the
time zone or of the clocks does to it.

## Permission

`checkPermissions()` and `requestPermissions()` resolve with
`{ display: 'granted' | 'denied' | 'prompt' }`; `prompt` means the user has
not been asked. `requestPermissions` never rejects on denial. On Wear OS
below API 33 there is no runtime permission and the answer reflects whether
notifications are on for the app.

## Actions

`addListener('action', listener)` receives `{ id, actionId, data }`. A tap on
the notification itself is `actionId: 'tap'`. Choosing any action opens the
app, so the script receives it the same way on each platform; a tap that
launched the app is held until the first `action` listener is added. On
watchOS, a notification shown while the app is in front is not reported when
its banner is tapped: the app is already open.

## Opening a screen

A notification with `open`, or a button with its own, opens the app at that
screen: each tap and each button hands the shell an open request with the
source `notification`, the route and params of the chosen button's `open`,
else of the notification's, and `detail` `{ id, actionId, data }`. A choice
without `open` makes a request without a route, which `onOpen` may map to a
place. The screen must declare `open`, which checks `params`
([Opening the app at a screen](../../../docs/guide/app-model.md#opening-the-app-at-a-screen)).
`route` has 1 to 64 characters and `params` is a JSON object of at most 4096
bytes.

```ts
await Notifications.schedule({
  notifications: [
    {
      id: 'run-42',
      title: 'Run done',
      open: { route: 'summary', params: { run: '42' } },
      actions: [{ id: 'share', title: 'Share', open: { route: 'share', params: { run: '42' } } }],
    },
  ],
})
```

The `action` event still fires for every tap and button, with or without
`open`. When a notification or a button has `open`, the app opens at that
screen; do not also navigate in the `action` listener for it. A navigation
there that comes before the request is opened leaves the request nothing to
change, and one that comes after opens the screen a second time. An app that chose the screen in its `action` listener can
move that choice into `onOpen` and return the place: then a launch shows it
first, without the restored screen before it.

## Push

`registerForPush()` resolves with `{ token, platform: 'apns' | 'fcm',
environment: 'development' | 'production' }`. It needs
`"capabilities": { "push": true }` in `wear.config.json` and works on both
platforms: APNs on watchOS, Firebase Cloud Messaging (`platform: 'fcm'`,
`environment: 'production'`) on Wear OS. The first registration after an install can take
minutes, so register at each start and send the token to whoever sends
pushes. Without notification permission, alert pushes arrive silently: call
`requestPermissions()` first.

The shell reads this payload:

```json
{
  "aps": {
    "alert": { "title": "Run done", "body": "5.2 km" },
    "sound": "default",
    "interruption-level": "time-sensitive"
  },
  "wearjs": "{\"id\":\"run-42\",\"priority\":\"high\",\"data\":{\"run\":42}}"
}
```

`wearjs` is a JSON string `{ id, priority, data, open?, category? }`. A tap reaches the
`action` listener with that `id` and `data`. `wear push` sends one from the
developer's machine. On watchOS the shell also writes the token to
`Library/Application Support/wearjs/push-token.json` in the app container
(`token`, `environment`, `topic`, `updated`) for tools.

On Wear OS, push goes through Firebase Cloud Messaging. The app needs the
`google-services.json` of its Firebase Android app, set as
`"wearos": { "googleServicesFile": "…" }`; `wear sync` copies it into the
project and checks that it lists the app's application id. The shell
declares a `FirebaseMessagingService` (not exported) and receives data
messages only, with the notification in `data.wearjs`:

```json
{
  "message": {
    "token": "<registration token>",
    "data": {
      "wearjs": "{\"id\":\"run-42\",\"title\":\"Run done\",\"body\":\"5.2 km\",\"priority\":\"high\",\"data\":{\"run\":42}}"
    },
    "android": { "priority": "high" }
  }
}
```

`wearjs` is a JSON string `{ id, title, body?, priority?, data?, open?, category? }`. The shell
shows it like a local notification (same channels, icon, tap and `action`
path); a message without `data.wearjs`, or with a damaged one, is ignored.
The token is also written to `files/wearjs/push-token.json` in the app's
data (`token`, `environment`, `topic` with the application id, `updated`);
on a debug build read it with
`adb exec-out run-as <applicationId> cat files/wearjs/push-token.json`.

### Buttons on a pushed notification

A push shows the buttons of a category that the app registered on the watch
before it arrived. `registerForPush` takes the categories, by name, with the
buttons of each (`{ id, title, open? }`, as in [Actions](#actions)):

```ts
await Notifications.registerForPush({
  categories: {
    run: [
      { id: 'share', title: 'Share', open: { route: 'share' } },
      { id: 'later', title: 'Later' },
    ],
  },
})
```

A call with `categories` replaces the ones registered before; a call without
it leaves them. A name has 1 to 64 letters, digits, `.`, `_` or `-` and does
not start with `wearjs.`; there are at most 16 categories, each with 1 to 3
buttons. The shells keep them across launches.

The push names the category in its `wearjs` string as `category`, and on APNs
also as `aps.category`, the APNs field that names a category. A category
the watch does not know shows the notification without buttons. A chosen
button reaches the `action` listener and opens its screen as on a local
notification. `wear push --category run` sets both.

## Native handler contract

Each shell registers a `Notifications` handler for these methods. The
arguments always carry the complete shape that `normalizeNotification`
produces (`body` `""`, `at` `0` for now and for a repeat, `priority`, `actions`
`[]`, `data` `{}` when not given; `repeat` with its three fields, `weekdays` `[]`
for every day, only when given). A call made while the capability is off fails with the
"disabled" message (`code` `DISABLED`) that names `capabilities.notifications`.

| Method               | Args                                          | Result                                                                       |
| -------------------- | --------------------------------------------- | ---------------------------------------------------------------------------- |
| `checkPermissions`   | —                                             | `{ "display": "granted" \| "denied" \| "prompt" }`                           |
| `requestPermissions` | —                                             | `{ "display": … }`                                                           |
| `schedule`           | `{ "notifications": [<notification>…] }`      | `{ "ids": [<id>…] }`                                                         |
| `cancel`             | `{ "ids": [<id>…] }`                          | —                                                                            |
| `getPending`         | —                                             | `{ "notifications": [<notification>…] }`, earliest first                     |
| `registerForPush`    | `{ "categories"?: [{ "name", "actions" }…] }` | `{ "token", "platform", "environment" }`; rejects when push is off           |
| `takeActions`        | —                                             | `{ "actions": [{ "id", "actionId", "data" }…] }`, oldest first; removes them |

`schedule` replaces pending and shown notifications with the same id, and
rejects with the pending-limit message when the pending count would pass 64
(notifications shown now do not count). `getPending` returns the scheduled
ones not yet shown and the ones that repeat, in the shape they were scheduled
with, a repeat with its next time as `at`. The shell holds
chosen actions (at most 20, oldest dropped) and emits the event `actions`
(`{}`) each time one arrives; the plugin then calls `takeActions`. A
`takeActions` that fails is reported as `[wear] Notifications actions: ...`.

### watchOS (UserNotifications)

- `requestPermissions` → `UNUserNotificationCenter.requestAuthorization`
  with `.alert` and `.sound`; `checkPermissions` maps `notDetermined` to
  `prompt`, `denied` to `denied`, everything else to `granted`.
- `schedule` → a `UNNotificationRequest` per notification, with no trigger
  for now and a `UNTimeIntervalNotificationTrigger` for a later `at`. A repeat
  is a `UNCalendarNotificationTrigger` with `repeats`, which names one weekday
  at most: on some weekdays it is one request for each, with the identifier
  `<id>#<weekday>` (1 is Sunday). The
  notification JSON rides in `userInfo`, so `getPending` reads it back from
  `pendingNotificationRequests`. Actions become a `UNNotificationCategory`
  per action list, registered with the categories already set; every
  `UNNotificationAction` has the `.foreground` option.
- The app delegate sets the notification center's delegate when the app
  finishes launching, so a tap that launches the app is not missed.
  `willPresent` shows a notification that arrives while the app is in front
  (banner, list and sound; list only for `low`). `didReceive` records the
  action in memory owned by the app, not by the script's runtime, and
  submits the open request of the choice to the shell (`WearOpen`), which
  offers it before the app script runs when the tap launched the app.
- Project settings (generated with the capability): the
  `com.apple.developer.usernotifications.time-sensitive` entitlement on the
  watch app.

### Wear OS (NotificationManager and AlarmManager)

- `requestPermissions` → the `POST_NOTIFICATIONS` runtime permission from
  API 33; `checkPermissions` also reads `areNotificationsEnabled`. The first
  session or workout of the sessions and health plugins asks for the same
  permission when nothing has asked before; `checkPermissions` then answers
  `granted` or `denied`, and `requestPermissions` can still ask.
- Three channels, created before the first notification: one per priority.
- `schedule` → posts now, or keeps the notification in the app's files and
  arms `AlarmManager.setAndAllowWhileIdle` for `at`. A receiver posts it when
  the alarm fires, and arms the next time of a repeat; a second one arms the
  stored ones again after a restart (`RECEIVE_BOOT_COMPLETED`) and when the time
  zone changes (`TIMEZONE_CHANGED`), and shows those whose time passed. The
  same happens when the app starts, since a forced stop clears the alarms.
- A tap and each action open the app's activity through
  `PendingIntent.getActivity`; the activity hands the chosen action to the
  handler, which removes the notification it came from. The intent also
  carries the open request of the choice (`wearjs.open.request`) and the
  install's secret (`wearjs.open.secret`), which the shell checks; the
  secret is kept under the preference key of earlier versions, so the
  notifications posted before an update keep matching.
- Manifest entries (generated with the capability): `POST_NOTIFICATIONS`,
  `RECEIVE_BOOT_COMPLETED`, the two receivers (not exported), and a
  monochrome notification icon.
- `registerForPush` (with `capabilities.push`) → asks Firebase Cloud
  Messaging for a registration token and answers with it
  (`platform: "fcm"`); a token already known in the process answers at once,
  a call that gets no token within 300 seconds rejects. The service
  `WearPushService` posts each data message through the same code as
  `schedule`, and adds the Firebase messaging dependency, the
  `google-services` Gradle plugin and `app/google-services.json` to the
  project.

## Opt-in

Notifications are not registered in the generated shells by default.
Setting `"capabilities": { "notifications": true }` in `wear.config.json`
generates the native source, entitlement and manifest entries described
above. Run `wear sync` after changing it. Off a watch, the JS API and its dev
fallback work everywhere: `DevNotifications` records what was shown, keeps
scheduled ones pending until `deliver()` (a repeat stays, with its next time), and `choose(id, actionId)`
simulates the user: it hands the app the open request of the choice, as a
shell does, then emits `action`.

## Failure table

`NOTIFICATIONS_FAILURES` holds every failure of the plugin, with its code and where it is raised. The
package exports it, and so does `@wearjs/plugin-notifications/failures`, which holds the table and
nothing that registers the plugin. A scenario of `@wearjs/testing` answers a call with one of
its entries: `fail(NOTIFICATIONS_FAILURES, id)`.
