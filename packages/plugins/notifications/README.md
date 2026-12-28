# @wearjs/plugin-notifications

Local and push notifications for [wear.js](https://github.com/Cgisu/wearjs), from
UserNotifications on watchOS and `NotificationManager` on Wear OS.

## Install

```sh
npm install @wearjs/plugin-notifications@next
```

Turn the capability on in `wear.config.json`, then run `npx wear sync`:

```json
{
  "capabilities": { "notifications": true }
}
```

## Usage

```ts
import { Notifications } from '@wearjs/plugin-notifications'

const { display } = await Notifications.requestPermissions()

if (display === 'granted') {
  await Notifications.addListener('action', ({ id, actionId }) => console.log(id, actionId))
  await Notifications.schedule({
    notifications: [
      {
        id: 'stretch',
        title: 'Time to stretch',
        at: Date.now() + 30 * 60 * 1000,
        actions: [{ id: 'snooze', title: 'Snooze' }],
      },
    ],
  })
}
```

## API

| Method                                  | Description                                       |
| --------------------------------------- | ------------------------------------------------- |
| `checkPermissions` `requestPermissions` | Permission to show notifications                  |
| `schedule`                              | Show notifications now, at a time, or repeating   |
| `cancel`                                | Cancel notifications by id                        |
| `getPending`                            | Scheduled and repeating notifications             |
| `registerForPush`                       | Device token for APNs or Firebase Cloud Messaging |
| `addListener`                           | `action`: a tap or a button                       |

## Platform notes

- `repeat: { hour, minute, weekdays }` shows a notification every day or on some weekdays.
- At most 64 notifications can be pending. A repeat counts once for each of its weekdays.
- On Wear OS, a scheduled notification can appear later than `at`: the system may delay it to save
  battery.
- Push needs `capabilities.push`, and on Wear OS also `wearos.googleServicesFile`. A pushed
  notification shows the buttons of a category registered with `registerForPush({ categories })`.

[REFERENCE.md](REFERENCE.md) covers every field, opening the app at a screen, push payloads and
the native behavior on each platform.

## Documentation

- [Notifications in the plugin guide](../../../docs/plugins/notifications.md)
- [Push](../../../docs/plugins/notifications.md#push)
- [API](../../../docs/api/plugin-notifications.md)

## License

MIT
