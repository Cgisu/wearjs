# @wearjs/plugin-phone-link

One message API for the paired phone. Two native transports sit behind it —
[WatchConnectivity](https://developer.apple.com/documentation/watchconnectivity)
(`WCSession`) on watchOS and the
[Wear OS Data Layer](https://developer.android.com/training/wearables/data/messages)
(`MessageClient` / `DataClient` / `NodeClient`) on Wear OS — normalized to
the same JSON message shape so app code never branches per platform.

```ts
import { PhoneLink } from '@wearjs/plugin-phone-link'

// Live request/response while both apps are foregrounded.
if ((await PhoneLink.isReachable()).reachable) {
  await PhoneLink.send({ message: { kind: 'startWorkout', id: 'run' } })
}

// Latest-state sync, delivered even when the phone is asleep.
await PhoneLink.updateContext({ context: { hr: 72, goal: 0.65 } })

// Incoming messages from the phone.
const handle = await PhoneLink.addListener('message', msg => {
  console.log('phone said', msg)
})
// later: handle.remove()
```

## `send` vs `updateContext`

- **`send`** is interactive and immediate: it needs a reachable phone and
  rejects otherwise. Use it for live request/response (`WCSession.sendMessage`,
  `MessageClient.sendMessage`).
- **`updateContext`** is coalesced state: the phone always sees the most
  recent context, never a queue of intermediate updates, and it arrives
  opportunistically (`WCSession.updateApplicationContext`,
  `DataClient` `PutDataMapRequest`).

## Events

Subscribe with `addListener(event, cb)`; `await` the returned handle and call
`handle.remove()` to stop.

| Event                | Fires when                              | Data                     |
| -------------------- | --------------------------------------- | ------------------------ |
| `message`            | the phone sends an interactive message  | the message map          |
| `context`            | the phone publishes new app context     | the context map          |
| `reachabilityChange` | the phone becomes reachable/unreachable | `{ reachable: boolean }` |

The dev fallback records `send`/`updateContext` and lets tests simulate
incoming events via `DevPhoneLink.emit(event, data)`; reachability defaults
to `false` (no phone off-device) and is settable.

## Native handler contract

Both shells must register a `PhoneLink` handler for these methods and send
the events above with `runtime.emitPluginEvent("PhoneLink", <event>, <json>)`,
which calls the script's `__wearNativeEvent`.

| Method          | Args                   | Result                    |
| --------------- | ---------------------- | ------------------------- |
| `send`          | `{ "message": { … } }` | — (reject if unreachable) |
| `updateContext` | `{ "context": { … } }` | —                         |
| `isReachable`   | —                      | `{ "reachable": bool }`   |

### watchOS (`WCSession`)

Activate a `WCSession` in the shell, register `PhoneLink`, and map:
`send` → `sendMessage(_:replyHandler:errorHandler:)` (reject when
`!session.isReachable`); `updateContext` → `updateApplicationContext(_:)`;
`isReachable` → `session.isReachable`. Emit events from
`session(_:didReceiveMessage:)`, `session(_:didReceiveApplicationContext:)`,
and `sessionReachabilityDidChange(_:)`.

### Wear OS (Data Layer)

`send` → `MessageClient.sendMessage(nodeId, "/wearjs/message", bytes)` to a
connected node (reject when `NodeClient.getConnectedNodes()` is empty);
`updateContext` → `DataClient.putDataItem(PutDataMapRequest.create("/wearjs/context"))`;
`isReachable` → connected nodes non-empty. Emit events from a
`MessageClient.OnMessageReceivedListener`, a `DataClient.OnDataChangedListener`,
and `CapabilityClient`/`NodeClient` reachability callbacks.

## Opt-in

Phone-link is **not** registered in the generated shells by default: it
requires a companion phone app and, on watchOS, the WatchConnectivity
capability. Register the native handler above from the app-owned files
`platforms/watchos/Native/AppPlugins.swift` and
`platforms/wearos/app/src/main/java/wearjs/app/AppPlugins.kt` to enable it.
Generated shell sources are overwritten by `wear sync`; those two files are
not. The JS API and dev fallback work everywhere in the meantime.

## License

MIT
