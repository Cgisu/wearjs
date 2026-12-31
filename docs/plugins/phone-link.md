# Phone link

`@wearjs/plugin-phone-link` exchanges messages and shared state with a companion phone app.

## Install

```sh
npm install @wearjs/plugin-phone-link
```

Turn the capability on in `wear.config.json`, then run `npx wear sync`:

```json wear.config.json fragment
{
  "capabilities": { "phoneLink": true }
}
```

## The phone app

With `capabilities.phoneLink` set to `true`, each shell carries the link and the project gains a phone app:

- On watchOS the iOS container becomes a companion iPhone app that embeds the watch app, and the watch app talks to it through WatchConnectivity. The watch app keeps running without the iPhone app installed. `Companion/WearPhoneLink.swift` is the iPhone side of the link for any iPhone app; `Companion/CompanionApp.swift` is a sample screen that you own and replace.
- On Wear OS a `phone` module joins the Gradle project with the same application id and the same signing as the watch app, which the Data Layer requires. Its `WearPhoneLink.kt` is the phone side of the link; `MainActivity.kt` is a sample screen that you own and replace.

`wear run watchos --device` also installs the iPhone app on a connected iPhone paired with the watch, and `wear run wearos` installs the phone app on a connected Android phone; without one, the run prints how to install it.

## Calls

| Call                         | What it does                                                                                                       |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `send({ message })`          | Delivers a message now. Rejects when no phone is reachable.                                                        |
| `transfer({ message })`      | Queues a message. Each one arrives, in order, when the system can deliver it. Resolves once the message is queued. |
| `updateContext({ context })` | Replaces the latest state. The phone gets the newest one when it can take it, not each one in between.             |
| `isReachable()`              | `{ reachable }`: whether `send` can reach the phone right now.                                                     |

A message and a context are JSON objects of at most 65536 bytes as UTF-8 JSON; anything else is rejected before it leaves the watch.

## Events

| Event                | What it carries                           |
| -------------------- | ----------------------------------------- |
| `message`            | A message from the phone, sent or queued. |
| `context`            | The latest state the phone published.     |
| `reachabilityChange` | `{ reachable }`, each time it changes.    |

`addListener(event, callback)` resolves with a handle; its `remove()` stops the events.

## Example

```ts
import { PhoneLink } from '@wearjs/plugin-phone-link'

await PhoneLink.addListener('message', message => console.log('from the phone', message))
await PhoneLink.updateContext({ context: { goal: 8000 } })
const { reachable } = await PhoneLink.isReachable()
if (reachable) await PhoneLink.send({ message: { kind: 'ping' } })
else await PhoneLink.transfer({ message: { kind: 'ping' } })
```

## Things to know

- `send` resolves once the phone has the message. On watchOS a message from the watch starts the iPhone app in the background when it is not running, and on Wear OS the phone app's listener service receives it while the app is closed.
- A `send` from the phone reaches the watch only while the watch app is in front with the screen on, on each platform; when the screen goes dark the watch is not reachable. What must arrive anyway goes through `transfer` or `updateContext`.
- `transfer` messages may be held for minutes to save power, and the system may start a closed app in the background to take them. On the watch they wait in the shell and reach the app's `message` listeners, in order, when the app next runs.
- For something the person must see at once while the watch app is closed, send a notification from the phone; the platform shows the phone's notifications on the watch.
- Messages that wait and the latest context are stored on each side without encryption; do not send a credential in them ([Security](../guide/security.md#storage-and-secure-storage)).
- `updateContext` keeps only the latest state on each side, and a context published while the other app was closed arrives when it opens.
- The development fallback records `send`, `transfer` and `updateContext`, reports the phone as unreachable, and rejects `send` until a test sets it reachable, as a watch does with no phone nearby.

## A phone app built with Capacitor

The phone app can be your own app built with Capacitor 9 (Node 24 for its CLI, iOS 16, Android API 26 and later) instead of the generated one. The same package is the Capacitor plugin `PhoneLink`: install `@wearjs/plugin-phone-link` and `@wearjs/core` in the phone app, run `npx cap sync`, and use the phone API, which has the payloads and the failures of the watch API:

```ts
import { PhoneLink } from '@wearjs/plugin-phone-link/phone'

await PhoneLink.addListener('message', message => console.log('from the watch', message))
const { reachable } = await PhoneLink.isReachable()
if (reachable) await PhoneLink.send({ message: { kind: 'ping' } })
await PhoneLink.updateContext({ context: { phoneTime: Date.now() } })
```

A `message` listener also gets the messages that arrived while it did not exist, in the order they were sent. A script that runs in the page that has the plugin can read the watch's messages and send to the watch, so load no foreign content in that page. In a browser the plugin behaves as the development fallback of the watch: no watch is reachable and `send` rejects with `UNAVAILABLE`.

Set `"phoneLink": { "phoneApp": "external" }` in the watch project's `wear.config.json`: `wear sync` then writes no Companion target and no `phone` module, `wear run` installs no phone app, and the watch app keeps the keys that pair it with your app. The pairing needs:

- On the iPhone, the bundle id `watchos.bundleId` for the Capacitor app, which embeds the watch app (`<bundle id>.watchkitapp`). To publish, add the watch app's target to the Capacitor app's Xcode project and embed it there, then archive the Capacitor app; no `wear` command does this yet. Add `import WearPhoneLinkCapacitor` to `ios/App/App/AppDelegate.swift` and call `WearPhoneLink.shared.activate()` in its `application(_:didFinishLaunchingWithOptions:)`, so the session is activated at launch.
- On Android, the application id `wearos.applicationId` for the Capacitor app and the signing key of the watch app. The plugin brings the listener service that receives while the app is closed and the `wearjs_phone` capability.

`wear doctor` lists these ids. `.github/fixtures/capacitor-app/` is such an app, with a script that builds it for the iPhone and Android.

## Reference

- [What the package exports](../api/plugin-phone-link.md), with every type
- [Methods, results and failures of the native handler](../../packages/plugins/phone-link/REFERENCE.md)
