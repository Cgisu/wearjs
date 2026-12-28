# Notifications

`@wearjs/plugin-notifications` shows local notifications, now, at a time or repeatedly, and hands the script what the user chose on them. With push on, it also registers the watch for push notifications.

## Install

```sh
npm install @wearjs/plugin-notifications@next
```

Turn the capability on in `wear.config.json`, then run `npx wear sync`:

```json wear.config.json fragment
{
  "capabilities": { "notifications": true }
}
```

With `capabilities.notifications` set to `true`, each shell carries the handler: UserNotifications on watchOS, and `NotificationManager` with alarms on Wear OS.

## Calls

| Call                               | What it does                                                                                      |
| ---------------------------------- | ------------------------------------------------------------------------------------------------- |
| `checkPermissions()`               | `{ display }`: `granted`, `denied`, or `prompt` until the user was asked.                         |
| `requestPermissions()`             | Asks the user, once, and resolves with the same answer. It does not reject when the user refuses. |
| `schedule({ notifications })`      | Shows notifications now or later and resolves with their `ids`.                                   |
| `cancel({ ids })`                  | Removes pending notifications and ones on screen. Unknown ids are ignored.                        |
| `getPending()`                     | `{ notifications }`: the ones still to show and the ones that repeat, earliest first.             |
| `registerForPush({ categories? })` | `{ token, platform, environment }`, for the server that sends pushes ([Push](#push)).             |

A notification has an `id`, a `title`, and optionally a `body`, a time `at` in epoch milliseconds or a `repeat`, a `priority` (`low`, `default` or `high`), up to three `actions`, a screen to `open`, and `data` that comes back with the chosen action.

## Events

| Event    | What it carries                                                                                                            |
| -------- | -------------------------------------------------------------------------------------------------------------------------- |
| `action` | `{ id, actionId, data }`: the notification, the button the user chose (`tap` for the notification itself), and its `data`. |

`addListener(event, callback)` resolves with a handle; its `remove()` stops the events.

## Schedule a notification

```ts
import { Notifications } from '@wearjs/plugin-notifications'

await Notifications.addListener('action', ({ id, actionId, data }) => {
  // actionId is 'tap' for a tap on the notification itself.
  console.log(id, actionId, data)
})

if ((await Notifications.requestPermissions()).display === 'granted') {
  await Notifications.schedule({
    notifications: [
      {
        id: 'stretch',
        title: 'Time to stretch',
        at: Date.now() + 30 * 60 * 1000,
        actions: [{ id: 'snooze', title: 'Snooze' }],
        data: { minutes: 10 },
      },
    ],
  })
}
```

`repeat` names a time of the day in the watch's own time zone, every day or on some weekdays. It shows until it is cancelled, and `getPending()` reports its next time:

```ts
await Notifications.schedule({
  notifications: [
    { id: 'plan', title: 'Plan the day', repeat: { hour: 8 } },
    { id: 'run', title: 'Run', repeat: { hour: 18, minute: 30, weekdays: ['mon', 'thu'] } },
  ],
})
```

## Things to know

- The system shows the notification, also while the app is closed. A tap or an action opens the app, and the script receives it through `action`; a tap that launched the app waits until the first `action` listener is added, so add the listener at start.
- `open: { route, params? }` on a notification, or on one of its buttons, opens the app at that screen ([Opening the app at a screen](../guide/app-model.md#opening-the-app-at-a-screen)): the screen must declare `open`, and a tap that launched the app shows that screen first. The `action` event still fires. When a notification or a button has `open`, the app opens at that screen; do not also navigate in the `action` listener for it. A navigation there that comes before the request is opened leaves the request nothing to change, and one that comes after opens the screen a second time. An app that chose the screen in its `action` listener can move that choice into `onOpen` and return the place: then a launch shows it first, without the restored screen before it.
- A scheduled notification never shows early. On Wear OS it uses an inexact alarm, the kind the platform recommends for a time the user picked, and may show later than `at`.
- At most 64 notifications can be pending, and a notification is checked before it leaves the script, with the same error on every platform. One that repeats on some weekdays counts once for each of them.
- A repeat that was due while a Wear OS watch was off shows once after the start, and follows the time zone of the watch. Apple does not document what a change of the time zone does to one on watchOS.
- `high` is time sensitive on watchOS: it breaks through Focus unless the user turned that off for the app.
- A notification posted on the watch shows on that watch only.
- The development fallback records what was shown, keeps scheduled notifications pending until a test calls `deliver()`, and `choose(id, actionId)` stands in for the user: it hands the app the open request of the choice, as a shell does (in the preview and in tests on Node too), then emits `action`.

## Push

With `capabilities.push` set to `true` (it turns notifications on too), the watchOS app can receive push notifications straight from Apple's push service, which shows them at once, also while the app is closed. `Notifications.registerForPush()` resolves with `{ token, platform, environment }`: the device token to send to, `apns` on watchOS, and `development` or `production` after the signing. Register at each start and hand the token to whatever sends the pushes; the first registration after an install can take a few minutes. Ask for permission first: without it, pushes arrive silently. A tap on a pushed notification reaches the same `action` listener as a local one. On Wear OS the token comes from Firebase Cloud Messaging (`platform: 'fcm'`): set `wearos.googleServicesFile` to the `google-services.json` of the Firebase Android app with the Wear OS application id, and `wear sync` adds it, the Google services Gradle plugin and Firebase Messaging to the project. The shell turns each pushed message into a notification on its own channels, so taps and priorities work as for local ones.

A pushed notification shows buttons from a category the app registered: `registerForPush({ categories: { run: [{ id: 'share', title: 'Share' }] } })` registers one, and a push that names `run` shows its buttons ([the plugin's reference](../../packages/plugins/notifications/REFERENCE.md#buttons-on-a-pushed-notification) has the payload fields).

### Send one with `wear push`

`wear push` sends one from the development machine, for example when a long command finishes:

```sh
npm run build && npx wear push --title "Build finished" --body "All tests passed"
```

It signs with an APNs authentication key (a `.p8` file from the Apple Developer account, under Keys) that stays outside the project: set `push.apnsKeyId` in `wear.config.json`, and keep the file at `~/.wearjs/AuthKey_<Key ID>.p8` or name it with `push.apnsKeyPath` or `WEAR_APNS_KEY_PATH`. The topic is the watch app's bundle id and the team is `watchos.teamId`. The first send reads the device token from the connected watch (open the app once with push on, and keep the watch awake) and keeps it in `~/.wearjs/push-tokens.json`; `--token` passes one directly. From another folder, `--project <dir>` or `WEAR_PROJECT` names the project. Builds from `wear run` use the sandbox; `--production` sends to TestFlight and App Store builds.

For Wear OS, `wear push --platform wearos` (the default when the project has only `platforms/wearos`) sends a data message through the Firebase Cloud Messaging HTTP v1 API, signed with a Firebase service account key that stays outside the project: set `push.fcmServiceAccountPath` or `WEAR_FCM_SERVICE_ACCOUNT`. The first send reads the token from a connected debug build over adb and caches it in `~/.wearjs/push-tokens.json`; `--token` passes one directly.

## Reference

- [What the package exports](../api/plugin-notifications.md), with every type
- [Methods, results and failures of the native handler](../../packages/plugins/notifications/REFERENCE.md)
