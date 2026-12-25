# @wearjs/plugin-phone-link

Messages and shared state between a [wear.js](https://github.com/Cgisu/wearjs) app and its phone
app, over WatchConnectivity on watchOS and the Data Layer on Wear OS.

## Install

```sh
npm install @wearjs/plugin-phone-link@next
```

Turn the capability on in `wear.config.json`, then run `npx wear sync`:

```json
{
  "capabilities": { "phoneLink": true }
}
```

## Usage

```ts
import { PhoneLink } from '@wearjs/plugin-phone-link'

await PhoneLink.addListener('message', message => console.log(message))

const { reachable } = await PhoneLink.isReachable()
if (reachable) await PhoneLink.send({ message: { kind: 'startWorkout' } })

await PhoneLink.updateContext({ context: { goal: 0.65 } })
```

## API

| Method          | Description                                                    |
| --------------- | -------------------------------------------------------------- |
| `isReachable`   | Whether the phone app can be reached now                       |
| `send`          | Deliver a message now; rejects when the phone is not reachable |
| `transfer`      | Queue a message; delivered in order when possible              |
| `updateContext` | Publish the latest state; replaces the previous one            |
| `addListener`   | `message`, `context`, `reachabilityChange`                     |

## Platform notes

- The phone can reach the watch with `send` only while the watch app is in front. Use `transfer`
  or `updateContext` otherwise.
- The generated project includes a companion: an iPhone app on watchOS, a `phone` module on Wear
  OS.

[REFERENCE.md](REFERENCE.md) covers the wire format, the phone side and the native handler.

## Documentation

- [Phone link in the plugin guide](../../../docs/guide/plugins.md#phone-link)
- [API](../../../docs/api/plugin-phone-link.md)

## License

MIT
