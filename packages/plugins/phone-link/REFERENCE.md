# Phone link reference

The details of `@wearjs/plugin-phone-link`. The signatures are in the
[API reference](../../../docs/api/plugin-phone-link.md).

Messages to and from the companion phone app, over WatchConnectivity
(`WCSession`) on watchOS and the Wear OS Data Layer (`MessageClient`,
`DataClient`, `CapabilityClient`) on Wear OS, with the same JSON payloads on
each, so app code does not branch per platform.
Turn it on with `"capabilities": { "phoneLink": true }` in `wear.config.json`.

## `send`, `transfer` and `updateContext`

- **`send`** is immediate: it needs a reachable phone and rejects with
  `PhoneLink.send failed: the phone is not reachable` otherwise. It resolves
  once the phone has the message. On watchOS a message from the watch starts
  the iPhone app in the background when it is not running, and on Wear OS
  the phone app's listener service receives it while the app is closed. The
  other way round, a message from the phone reaches the watch only while the
  watch app is in front with the screen on: when the screen goes dark the
  system moves the app to the background and the watch is not reachable.
- **`transfer`** is queued: it resolves once the message is queued, works
  while the other side is unreachable, and every message arrives, in order.
  The system decides when: it may hold queued messages for minutes to save
  power, and it may start a closed app in the background to take them. On
  the watch they wait in the shell and reach the app's `message` listeners
  when the app next runs.
- **`updateContext`** is the latest state: each side keeps only the most
  recent context, never a queue of intermediate updates, and a context
  published while the other app was closed arrives when it opens.

For something the person must see at once while the watch app is closed, a
notification from the phone is the faster path: the phone's notifications
appear on the watch through the platform's own forwarding.

A message and a context are JSON objects of at most 65536 bytes as UTF-8
JSON (`MAX_PAYLOAD_BYTES`). Anything else is rejected before it reaches the
shell, and the shells check again.

## Events

Subscribe with `addListener(event, cb)`; `await` the returned handle and call
`handle.remove()` to stop. `remove()` is synchronous: the listener gets
nothing after it returns. `PhoneLinkEvents` maps each event to its data. A
`send` while no phone is reachable rejects with `code` `UNAVAILABLE`, and a
payload the transports cannot carry with `INVALID_ARGUMENT`.

| Event                | Fires when                              | Data                     |
| -------------------- | --------------------------------------- | ------------------------ |
| `message`            | the phone sends a message               | the message object       |
| `context`            | the phone publishes new context         | the context object       |
| `reachabilityChange` | the phone becomes reachable/unreachable | `{ reachable: boolean }` |

The development fallback records `send` and `updateContext`, lets tests
simulate incoming events with `DevPhoneLink.emit(event, data)`, and reports
the phone as unreachable until `reachable` is set: `send` rejects meanwhile,
as on a watch with no phone nearby.

## Wire format

Each platform carries a payload as the UTF-8 bytes of its JSON, so nulls and
nesting survive unchanged.

| Payload                    | watchOS (`WCSession`)                                   | Wear OS (Data Layer)                                                                            |
| -------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| queued message, either way | `transferUserInfo(["id": <id>, "json": <JSON string>])` | data item `/wearjs/queue/<phone or watch>/<id>`, string `json`, urgent; the receiver deletes it |
| message, either way        | `sendMessageData`; the receiver replies with empty data | `MessageClient.sendMessage` at `/wearjs/message`                                                |
| context from watch         | `updateApplicationContext(["json": <JSON string>])`     | data item `/wearjs/context/watch`, string `json`                                                |
| context from phone         | `updateApplicationContext(["json": <JSON string>])`     | data item `/wearjs/context/phone`, string `json`                                                |
| reachability               | `isReachable`, `sessionReachabilityDidChange`           | reachable nodes with capability `wearjs_phone` (watch) / `wearjs_watch` (phone)                 |

## Native handler contract

With the capability on, each shell registers a `PhoneLink` handler and sends
the events above with `emitPluginEvent("PhoneLink", <event>, <json>)`.

| Method          | Args                   | Result                                                   |
| --------------- | ---------------------- | -------------------------------------------------------- |
| `send`          | `{ "message": { … } }` | — once delivered; rejects when unreachable               |
| `updateContext` | `{ "context": { … } }` | —                                                        |
| `transfer`      | `{ "message": { … } }` | — once queued                                            |
| `takeQueued`    | —                      | `{ "messages": [{ "id", "message" }, …] }`, oldest first |
| `ackQueued`     | `{ "ids": [ … ] }`     | — (removes those messages)                               |
| `isReachable`   | —                      | `{ "reachable": bool }`                                  |

A `takeQueued` or `ackQueued` that fails while the plugin hands queued
messages to the `message` listeners is reported as
`[wear] PhoneLink queued messages: ...`.

## The phone app

- **watchOS:** the iOS container of the generated project becomes an iPhone
  app that embeds the watch app. `Companion/WearPhoneLink.swift` is the
  iPhone side of the link (`WearPhoneLink.shared`: `activate()`, `send`,
  `updateContext`, `isReachable`, `onMessage`, `onContext`,
  `onReachabilityChange`, `latestMessage`, the last message since the app
  started, and `latestContext`) and can be added to any iPhone app with the
  container's bundle id. `Companion/CompanionApp.swift` is a sample screen
  that the app owns. The watch app keeps running without the iPhone app.
- **Wear OS:** a `phone` module with the watch app's application id and
  signing, which the Data Layer requires. Its `WearPhoneLink.kt` is the
  phone side of the link, with a listener service so a message reaches a
  closed phone app; `MainActivity.kt` is a sample screen that the app owns.

On the iPhone and on Android, a message that arrives while `onMessage` is not set waits
in a stored inbox (100 messages at most, the oldest dropped first): setting
`onMessage` hands them over in the order they were sent. Without
`onMessage`, `onQueued` tells that a message is waiting, `takeQueued` gives
the waiting messages with their ids, oldest first, and `ackQueued` removes
those that were handled. The inbox is not encrypted, and a message is not
stored after it was handed over or acknowledged. A failure has a code and a message of
`PHONE_LINK_FAILURES` (its `ios` and `android` sites): a
`WearPhoneLinkError` on the iPhone; on Android `sendMessage`,
`transferMessage` and `publishContext` give a `WearPhoneLinkError`, and
`send`, `transfer` and `updateContext` give its message.

### A phone app built with Capacitor

The package is also the Capacitor plugin `PhoneLink` (Capacitor 9; optional
peer `@capacitor/core` `>=9.0.0`), and `@wearjs/plugin-phone-link/phone` is
its API for the phone app: `send`, `transfer`, `updateContext`,
`isReachable` and `addListener` (`message`, `context`,
`reachabilityChange`), with the payloads and the 65536-byte check of the
watch API. The plugin compiles the same phone sources as the generated apps:

| Platform | Built from                                                                                                                                                |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| iPhone   | `Package.swift` (Swift Package Manager, package `WearjsPluginPhoneLink`): `native/ios/`, the codec of `native/watchos/`, `capacitor/ios/`                 |
| Android  | `capacitor/android/build.gradle`, a library with the source folders `native/android/` and `native/wearos/codec/`, the listener service and `wearjs_phone` |

The plugin leaves `onMessage` unset: the watch's messages wait in the
inbox, and the API takes them with `takeQueued` when the plugin sends
`queued`, hands them to the `message` listeners in order, and acknowledges
them with `ackQueued`. A rejection is a `WearError` of
`PHONE_LINK_FAILURES`: a failure of the phone side keeps its code and
message, Capacitor's `UNIMPLEMENTED` (no implementation on the platform)
is `phoneNotImplemented` with `NOT_IMPLEMENTED`, and any other rejection
`phoneFailed`. `remove()` of a handle returns at once. In a browser,
`WebPhoneLink` behaves as `DevPhoneLink`: it records the calls, reports
the watch as unreachable until `reachable` is set, rejects `send` with
`watchUnreachable` meanwhile, and `emit(event, data)` simulates the watch.

With `"phoneLink": { "phoneApp": "external" }` in `wear.config.json` the
CLI writes no Companion target and no `phone` module and installs no phone
app; the watch app keeps `WKCompanionAppBundleIdentifier`. The Capacitor
app takes the bundle id `watchos.bundleId` and embeds the watch app on the
iPhone, and the application id `wearos.applicationId` and the watch app's
signing key on Android. Embedding the watch app in the Capacitor app's
Xcode project for the App Store is a manual step.

A watch app already published without a companion is a different case: on
watchOS, adding an iPhone app to a watch-only app in the store is not a
plain update. `wear doctor` reports it.

## Failure table

`PHONE_LINK_FAILURES` holds every failure of the plugin, with its code and where it is raised. The
package exports it, and so does `@wearjs/plugin-phone-link/failures`, which holds the table and
nothing that registers the plugin. A scenario of `@wearjs/testing` answers a call with one of
its entries: `fail(PHONE_LINK_FAILURES, id)`.
