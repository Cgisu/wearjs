# @wearjs/plugin-sessions

Long-running tasks for [wear.js](https://github.com/Cgisu/wearjs) that continue with the wrist
down, such as a breathing exercise: an extended runtime session on watchOS and, on Wear OS, a Live Update
(Wear OS 7 and higher) or an ongoing activity.

## Install

```sh
npm install @wearjs/plugin-sessions@next
```

Turn the capability on in `wear.config.json`, then run `npx wear sync`:

```json
{
  "capabilities": { "sessions": true },
  "watchos": { "sessionType": "mindfulness" },
  "wearos": { "sessionDescription": "Keeps a breathing exercise running with the wrist down." }
}
```

## Usage

```ts
import { Sessions } from '@wearjs/plugin-sessions'

await Sessions.addListener('ended', ({ reason }) => console.log(reason))
await Sessions.start({ title: 'Breathe', endsAt: Date.now() + 5 * 60 * 1000 })
```

## API

| Method        | Description                                |
| ------------- | ------------------------------------------ |
| `start`       | Start a session, with an optional end time |
| `update`      | Change the title or the end time           |
| `end`         | End the session                            |
| `getState`    | The running session, if any                |
| `addListener` | `expiring`, `ended`                        |

## Platform notes

- `start` needs the app in front with the screen on; it rejects while the screen is dimmed. Workouts use [`@wearjs/plugin-health`](../health/README.md).
- On watchOS, `sessionType` is `self-care` (10 minutes), `mindfulness` or `physical-therapy` (1
  hour each). App Review checks that it fits the app.
- On Wear OS, a session has no time limit. The script's timers go on with the screen off for the
  first hour. Google Play reviews `sessionDescription`.

[REFERENCE.md](REFERENCE.md) covers session types, end reasons and the native behavior on each
platform.

## Documentation

- [Sessions in the plugin guide](../../../docs/guide/plugins.md#sessions)
- [API](../../../docs/api/plugin-sessions.md)

## License

MIT
