# Plugins

A plugin is a JavaScript API for something the watch provides: vibration, storage, heart rate, the paired phone. Each plugin has one API, an implementation per platform that talks to the shell through the bridge, and a development fallback that runs anywhere JavaScript runs. `wear dev` and tests use the fallback; a release bundle leaves it out.

## The bridge

The shell exposes `WearWatchosBridge.postMessage` (watchOS) or `WearAndroidBridge.postMessage` (Wear OS) to the script. A plugin call posts four strings, `postMessage(callbackId, plugin, method, argsJson)`, where `argsJson` is the arguments as `JSON.stringify` writes them; the shell hands that text to the plugin's handler as it received it. The shell answers by calling the global `__wearNativeResponse(callbackId, dataJson, errorCode, errorMessage)` with the values as arguments, which settles the promise: a success has no `errorCode` and `dataJson` as JSON text, or none for no result; a failure has no `dataJson`, a code and a message. It can push events with `__wearNativeEvent(plugin, event, dataJson)`. The UI works the same way: renders go out as calls to the `Ui` plugin and actions come back as `Ui` events. `registerPlugin` in `@wearjs/core` ties the JavaScript side together: it picks the implementation for the detected platform (`watchos`, `wearos`, or `dev`). A watch uses its own entry or the `fallback` option and never the `dev` entry.

```js
// run
import { registerPlugin } from '@wearjs/core'
import { defineApp, WScreen, WText } from '@wearjs/ui'

// A custom plugin: the watch implementations call native code through the
// bridge (see "Writing a native plugin"); the dev implementation runs anywhere.
const devGreeter = {
  async greet({ name }) {
    return { greeting: `Hello, ${name}` }
  },
}

const Greeter = registerPlugin('Greeter', {
  dev: () => devGreeter,
})

defineApp({
  state: { greeting: '...' },
  screens: {
    home: {
      render: ({ state }) => WScreen({ title: 'Greeter', body: [WText(state.greeting)] }),
      onEnter: async ({ set }) => {
        const { greeting } = await Greeter.greet({ name: 'watch' })
        set({ greeting })
      },
    },
  },
}).start()
// expect: Greeter
```

Keep the `watchos` and `wearos` factories synchronous. On a watch the implementation is resolved when the plugin is registered (so that the platforms behave alike); a factory that returns a promise is rejected with `Plugin "<name>" needs a synchronous implementation on <platform>`. In development (`dev`), the implementation is resolved on the first call and a factory may be asynchronous, so asynchronous factories belong on `dev`. Every method of a registered plugin returns a promise, a method that throws synchronously rejects instead, and the plugin object can be awaited or returned from an async function. With no implementation for the platform, registration throws `"<name>" has no implementation for platform "<platform>"` on a watch (code `NOT_IMPLEMENTED`), and in development the first call rejects with it. A watch never runs the `dev` entry, because a simulated sensor or store would answer with invented data: a plugin that has only a `dev` entry stops the app at registration with `"<name>" has no implementation for platform "<platform>"; it only has a development implementation, which does not run on a watch. Add a "<platform>" entry, or pass { fallback } to run JavaScript there on purpose.` The third argument of `registerPlugin`, `{ fallback }`, is the implementation a platform without its own entry uses, on a watch as well; in development the `dev` entry comes first. A method the implementation does not have is `undefined` on a watch, so calling it throws a `TypeError`; in development the call rejects.

A call on the bridge can be given a timeout (`getBridge().call(plugin, method, args, { timeoutMs })`); it then rejects with a `WearError` whose code is `TIMEOUT` when the host never answers. Without one, a handler that never completes leaves the promise pending.

The bridge protocol has a version, `BRIDGE_VERSION` in `@wearjs/core`, which is `WEAR_VERSIONS.bridge`; `WEAR_VERSIONS` holds the versions of the bridge, the render-tree schema and the developer-tools protocol of a release. A shell declares the version it speaks as `version` on its bridge object, and `getBridgeInfo()` returns `{ version, shellVersion }`. The two must be equal: the first use of the bridge (the app's start, or a plugin's first call) throws a `WearError` with the code `INCOMPATIBLE_SHELL` when the shell speaks another version, or declares none, and tells the shell first through `incompatible(protocol, scriptVersion)` on the bridge object, so that it shows its mismatch screen. The message says what to do: `They were built by different wear.js versions: install one version of every @wearjs package, run "wear sync" and build the app again.`

## Handling plugin errors

Every plugin call rejects with a `WearError` from `@wearjs/core`. Its `code` tells the reason, `plugin` and `method` name the call, and the message says it in words for people. Branch on `code`; the message may change.

| `code`               | Reason                                                                                                |
| -------------------- | ----------------------------------------------------------------------------------------------------- |
| `CANCELLED`          | The user dismissed a prompt or a sheet.                                                               |
| `PERMISSION_DENIED`  | A permission the call needs is not granted.                                                           |
| `UNAVAILABLE`        | The watch, the platform or the phone cannot do it now: no sensor, location off, phone not reachable.  |
| `DISABLED`           | The plugin's capability is off in `wear.config.json`, or the feature is not set up for the app.       |
| `NOT_IMPLEMENTED`    | The plugin has no implementation for the platform.                                                    |
| `INVALID_ARGUMENT`   | An argument is outside the documented limits; the plugin checks it before anything reaches the shell. |
| `TIMEOUT`            | No answer within the time the call allows.                                                            |
| `NATIVE_ERROR`       | The shell reported a failure with no more specific code.                                              |
| `INVALID_RESPONSE`   | The shell's answer could not be read, or it named a code that is not one of the above.                |
| `INCOMPATIBLE_SHELL` | The native shell speaks another bridge protocol version than the script.                              |

```js
// run
import { WearError } from '@wearjs/core'
import { defineApp, WScreen, WText } from '@wearjs/ui'
import { PhoneLink } from '@wearjs/plugin-phone-link'

const describe = error => {
  if (!(error instanceof WearError)) return 'failed'
  if (error.code === 'UNAVAILABLE') return 'phone away'
  if (error.code === 'DISABLED') return 'phone link off'
  if (error.code === 'INVALID_ARGUMENT') return 'bad message'
  return 'failed'
}

defineApp({
  state: { status: '...' },
  screens: {
    home: {
      render: ({ state }) => WScreen({ title: 'Sync', body: [WText(state.status)] }),
      onEnter: async ({ set }) => {
        try {
          // In development no phone is reachable, so this rejects with UNAVAILABLE.
          await PhoneLink.send({ message: { kind: 'sync' } })
          set({ status: 'sent' })
        } catch (error) {
          set({ status: describe(error) })
        }
      },
    },
  },
}).start()
// expect: Sync
```

The code of a failure is part of the answer: a shell sends it with every failure, and nothing reads a code from the wording of a message. The codes a shell may send are `BRIDGE_ERROR_CODES` in `@wearjs/core`; `INVALID_RESPONSE`, `BRIDGE_NOT_FOUND`, `ASYNC_IMPL` and `INCOMPATIBLE_SHELL` (`LOCAL_ERROR_CODES`) come from the JavaScript runtime only.

Each plugin exports its failure table: `HEALTH_FAILURES`, `SPEECH_FAILURES`, `SIGN_IN_FAILURES` and so on, one per package. A table lists every failure the plugin's handlers, its development fallback and its JavaScript raise, each with its code, its message (with `{name}` placeholders) and where it is raised. The development fallback builds its failures from the table, and a spec checks the Swift and Kotlin handlers against it, so the development fallbacks reject with the same code and message as a watch. The table tells apart the reasons one code covers, for example which of the speech engine's failures happened: compare `error.message` with `SPEECH_FAILURES.error('noEngine').message`. `defineFailures(plugin, specs)` in `@wearjs/core` makes a table for a plugin of your own, and `describePlugin({ failures: table })`, called inside a `__WEAR_DEV__` check, offers it to the developer tools, which can then answer the plugin's calls with its failures ([Answering plugin calls](developer-tools.md#answering-plugin-calls)).

## Events and permissions

Plugins with events have one `addListener(event, listener)`: the event names and what each delivers are an exported map per plugin (`HealthEvents`, `MotionEvents`, `LocationEvents`, `PhoneLinkEvents`, `SessionsEvents`, `NotificationsEvents`, `ButtonsEvents`, `SignInEvents`), so the listener's argument is typed by the event name. `addListener` resolves a handle; its `remove()` is synchronous on every plugin, and the listener receives nothing after it returns.

Plugins with permissions (Health, Motion, Location, Notifications) have `checkPermissions()` and `requestPermissions()`. Both resolve an object with one entry per permission, each `granted`, `denied`, or `prompt` while the user has not been asked; `requestPermissions` never rejects on denial. `checkPermissions` asks the shell without prompting the user. The one exception is Health on watchOS, where HealthKit does not tell an app whether read access was granted: there `checkPermissions` reports what `requestPermissions` resolved since the app started, and `prompt` until the app has asked. A plugin adds a boolean only where it carries information of its own, such as `precise` of Location.

## Haptics

`@wearjs/plugin-haptics`: `Haptics.play({ type })` with `success`, `warning`, `failure`, `click`, `start`, or `stop`. These map to `WKHapticType` on watchOS and predefined `VibrationEffect`s on Wear OS. The handler is in each shell when the package is a dependency and `capabilities.haptics` is on (the default), and on Wear OS that capability adds the `VIBRATE` permission. The development fallback records the types it was asked to play.

```js
// run
import { defineApp, WScreen, WButton } from '@wearjs/ui'
import { Haptics } from '@wearjs/plugin-haptics'

defineApp({
  state: {},
  screens: {
    home: () =>
      WScreen({
        title: 'Haptics',
        body: [
          WButton({ label: 'Success', onTap: () => Haptics.play({ type: 'success' }) }),
          WButton({ label: 'Click', onTap: () => Haptics.play({ type: 'click' }) }),
        ],
      }),
  },
}).start()
// expect: Haptics
```

`play` returns a promise. It rejects when the handler is missing (for example `capabilities.haptics` is `false`), so a call that must not break the app takes a `.catch`, as in the [tutorial](tutorial.md#step-6-a-haptic).

## Storage

`@wearjs/plugin-storage` keeps string values under string keys: UserDefaults on watchOS, SharedPreferences on Wear OS, and memory in development. The handler is in each shell when the package is a dependency and `capabilities.storage` is on (the default); with it on, the generated watchOS project also carries the privacy manifest entry that declares the UserDefaults use.

| Call                  | Result                                        |
| --------------------- | --------------------------------------------- |
| `get({ key })`        | `{ value }`, where `value` is `null` if unset |
| `set({ key, value })` | nothing                                       |
| `remove({ key })`     | nothing                                       |
| `clear()`             | nothing                                       |

Values are strings, so structured data goes through `JSON.stringify` and `JSON.parse`.

```js
// run
import { defineApp, WScreen, WMetric, WButton } from '@wearjs/ui'
import { Storage } from '@wearjs/plugin-storage'

defineApp({
  state: { launches: 0 },
  screens: {
    home: {
      render: ({ state, set }) =>
        WScreen({
          title: 'Launches',
          body: [
            WMetric({ label: 'Count', value: state.launches }),
            WButton({
              label: 'Reset',
              onTap: async () => {
                await Storage.remove({ key: 'launches' })
                set({ launches: 0 })
              },
            }),
          ],
        }),
      onEnter: async ({ set }) => {
        const { value } = await Storage.get({ key: 'launches' })
        const launches = (value === null ? 0 : Number(value)) + 1
        await Storage.set({ key: 'launches', value: String(launches) })
        set({ launches })
      },
    },
  },
}).start()
// expect: Launches
```

## Secure storage

`@wearjs/plugin-secure-storage` keeps string values in the platform keystore: Keychain Services on watchOS, an Android Keystore key that encrypts the values on Wear OS, and memory only in development. It is off by default. Set `capabilities.secureStorage` to `true` and run `wear sync` to generate the handlers.

| Call                  | Result                                        |
| --------------------- | --------------------------------------------- |
| `get({ key })`        | `{ value }`, where `value` is `null` if unset |
| `set({ key, value })` | nothing                                       |
| `remove({ key })`     | nothing                                       |
| `clear()`             | nothing                                       |
| `keys()`              | `{ keys }`, the stored keys in sorted order   |

A key is 1 to 128 characters and a value 0 to 4096 characters (UTF-16 code units). A call outside those limits rejects before it reaches the watch, with a message that starts with the call:

```text message
SecureStorage.<method>: key must not be empty
```

On watchOS the values are generic-password Keychain items that are readable after the first unlock, are not synchronized and are not restored to another device; no entitlement is added. On Wear OS each value is sealed with AES-256-GCM under a key that cannot leave the keystore, bound to its key name, and the preferences file is excluded from cloud backup and device transfer by generated backup rules. A value that no longer decrypts, for example after the key is lost, rejects `get` with the key's name instead of returning `null`. The [package reference](../../packages/plugins/secure-storage/REFERENCE.md) lists the storage formats and what the plugin does not protect against. The development fallback keeps values in memory only.

```js
// run
import { defineApp, WScreen, WMetric } from '@wearjs/ui'
import { SecureStorage } from '@wearjs/plugin-secure-storage'

defineApp({
  state: { session: 'checking' },
  screens: {
    home: {
      render: ({ state }) =>
        WScreen({
          title: 'Session',
          body: [WMetric({ label: 'Token', value: state.session })],
        }),
      onEnter: async ({ set }) => {
        const { value } = await SecureStorage.get({ key: 'session' })
        if (value === null) {
          await SecureStorage.set({ key: 'session', value: 'token-1' })
          set({ session: 'created' })
        } else {
          set({ session: 'restored' })
        }
      },
    },
  },
}).start()
// expect: Session
```

## Health

`@wearjs/plugin-health` is one API for heart rate, steps, and active energy, with workouts: `checkPermissions()` and `requestPermissions({ read, daily })` (resolve `granted`, `denied` or `prompt` for each metric, `heartRate`, `steps`, `activeEnergy`, and each daily total, `dailySteps`, `dailyDistance`, `dailyEnergy`; a request does not reject on denial), `startUpdates` and `stopUpdates` for a metric, `startWorkout({ activity })` and `endWorkout({ save })`, `pauseWorkout()`, `resumeWorkout()` and `getWorkout()`, and `addListener('sample' | 'workout', callback)`. Samples carry `{ metric, value, timestamp }` in beats per minute, a cumulative step count, or cumulative kilocalories. The `workout` event and `getWorkout()` carry `{ active: false }`, or `{ active: true, activity, paused }` while a workout runs.

Status: with `capabilities.health` set to `true`, each shell reads the platform's health sources. On watchOS a workout is an `HKWorkoutSession` with an `HKLiveWorkoutBuilder`, and readings outside a workout come from an anchored HealthKit query. On Wear OS a workout is an `ExerciseClient` exercise owned by a foreground service, whose notification is a Live Update on Wear OS 7 and later and an ongoing activity on earlier versions, or when the app may not post promoted notifications, and readings outside a workout come from `MeasureClient` while the app is in front. The sources, units, and the places where the platforms differ are in the [package reference](../../packages/plugins/health/REFERENCE.md). The development fallback grants every permission requested, records what is streaming, emits `workout` on start, end, pause and resume, and accepts simulated samples from tests and from the inspector ([Simulating sensors](developer-tools.md#simulating-sensors)).

With the capability on, `wear.config.json` has to hold the two texts the watchOS permission prompt shows: `watchos.healthShareUsageDescription` (what the app reads) and `watchos.healthUpdateUsageDescription` (what it saves to Health). A configuration without them is rejected in a project that has watchOS (`platforms/watchos` exists) and when `wear add watchos` generates it; `wear add watchos` stops before it writes anything. A project with Wear OS only needs no text for Apple's prompt. A text that is present is checked in every project, and the placeholder that `wear doctor` offers is refused until you replace it.

Things the app should know:

- On watchOS, heart rate is sampled at workout frequency only during a workout. Outside one, the system's own rate applies.
- On watchOS, the requested metrics come back `granted` once the prompt was answered, because HealthKit does not report refused read access; a refused metric delivers no samples. `checkPermissions()` reports what `requestPermissions` resolved since the app started, and `prompt` for the rest, because HealthKit does not reveal read access. On Wear OS it checks each permission: `granted` when held, `denied` when asked for before and not held, `prompt` otherwise.
- `endWorkout()` saves the finished workout to Apple Health unless `save` is `false`. On Wear OS the option has no effect.
- `pauseWorkout()` and `resumeWorkout()` resolve once the platform reports the new state: the session's state on watchOS, the state of an exercise update on Wear OS. A call for the state the workout is in resolves at once. Without a workout each rejects with `NATIVE_ERROR` and the message of `HEALTH_FAILURES.error('pauseNoWorkout')` or `HEALTH_FAILURES.error('resumeNoWorkout')`; a call while the workout starts or ends, or while the opposite change is on its way, rejects as well.
- On watchOS the pause control of the system's workout display, and pressing the Digital Crown and the side button together, pause and resume the workout, and the app receives a `workout` event with the new `paused`. On Wear OS only the app pauses an exercise: the plugin leaves the platform's auto-pause off.
- Quitting the app does not end a workout: watchOS keeps the session and starts the app again, which finds the workout, and on Wear OS the exercise stays with its foreground service when the activity ends. Only `endWorkout()` ends it. Call `getWorkout()` when the app starts, and listen for `workout` as well: `getWorkout()` answers once the shell has asked the platform for a workout of this app (on Wear OS, once the exercise has reported whether it is paused). On watchOS the system can hand a workout back to a relaunched app after that answer, so `getWorkout()` may answer `{ active: false }` and a `workout` event with the workout follows.
- On Wear OS the workout's notification carries its active time for the system to show, as an ongoing activity on the watch face and in Recents, and a tap opens the app. The time stands still while the workout is paused. From API 33 the first workout asks for the permission to show notifications, once per install; a refusal hides the entry and does not stop the workout. A session that runs at the same time has a notification of its own, and the system chooses which one the watch face shows.
- On Wear OS, steps and energy are available during a workout only, and energy is the platform's total calories, which include the basal rate.
- On a physical watch, heart rate needs the watch to be worn.
- `getDailyTotals({ metrics })` returns today's `steps`, `distance` (meters) and `energy` (kilocalories in all, resting energy included) after `requestPermissions({ daily: [...] })`. On watchOS a refused metric reads as absent, like a day without data. On Wear OS the platform delivers daily totals in batches once the app has asked, so a first call may come back without values and `dailyTotals` events follow.
- `readHeartRate()` returns the newest stored sample on watchOS (the watch measures on its own schedule) and reads the sensor on Wear OS with the app in front; with a stream or workout running, its live value.

```js
// run
import { defineApp, WScreen, WMetric } from '@wearjs/ui'
import { Health } from '@wearjs/plugin-health'

defineApp({
  state: { hr: 0, granted: 'asking' },
  screens: {
    home: {
      render: ({ state }) =>
        WScreen({
          title: 'Heart rate',
          body: [
            WMetric({ label: 'Heart rate', value: state.hr, unit: 'bpm' }),
            WMetric({ label: 'Permission', value: state.granted }),
          ],
        }),
      onEnter: async ({ set }) => {
        const { heartRate } = await Health.requestPermissions({ read: ['heartRate'] })
        set({ granted: heartRate })
        if (heartRate === 'granted') {
          await Health.addListener('sample', sample => set({ hr: sample.value }))
          await Health.startUpdates({ metric: 'heartRate' })
        }
      },
    },
  },
}).start()
// expect: Heart rate
```

In development this program grants the permission and starts a stream that emits nothing until a test calls the fallback's `emit` or the inspector sends a preset such as the heart rate ramp ([Simulating sensors](developer-tools.md#simulating-sensors)). On a watch with `capabilities.health` on, the platform's sensor source emits the samples.

A screen that follows the workout starts from the one the platform knows, then takes each change from the `workout` event, whether the app or the system made it:

```js
// run
import { defineApp, WScreen, WButton, WText } from '@wearjs/ui'
import { Health } from '@wearjs/plugin-health'

const shown = workout => (!workout.active ? 'No workout' : workout.paused ? 'Paused' : 'Running')

defineApp({
  state: { workout: { active: false } },
  screens: {
    home: {
      render: ({ state }) =>
        WScreen({
          title: 'Workout',
          body: [
            WText(shown(state.workout)),
            ...(state.workout.active
              ? [
                  WButton({
                    label: state.workout.paused ? 'Resume' : 'Pause',
                    onTap: () =>
                      state.workout.paused ? Health.resumeWorkout() : Health.pauseWorkout(),
                  }),
                ]
              : []),
          ],
        }),
      onEnter: async ({ set }) => {
        await Health.addListener('workout', workout => set({ workout }))
        // A workout outlives the app's process: start from the one that runs.
        set({ workout: await Health.getWorkout() })
      },
    },
  },
}).start()
// expect: Workout
```

## Phone link

`@wearjs/plugin-phone-link` exchanges messages and shared state with a companion phone app: `send({ message })` (delivered now, rejects when no phone is reachable), `transfer({ message })` (queued, every message arrives in order when the system can deliver it), `updateContext({ context })` (the latest state, delivered when the phone can take it), `isReachable()`, and the events `message`, `context`, and `reachabilityChange`. A message and a context are JSON objects of at most 65536 bytes as UTF-8 JSON; anything else is rejected before it leaves the watch.

Status: with `capabilities.phoneLink` set to `true`, each shell carries the link and the project gains a phone app:

- On watchOS the iOS container becomes a companion iPhone app that embeds the watch app, and the watch app talks to it through WatchConnectivity. The watch app keeps running without the iPhone app installed. `Companion/WearPhoneLink.swift` is the iPhone side of the link for any iPhone app; `Companion/CompanionApp.swift` is a sample screen that you own and replace.
- On Wear OS a `phone` module joins the Gradle project with the same application id and the same signing as the watch app, which the Data Layer requires. Its `WearPhoneLink.kt` is the phone side of the link; `MainActivity.kt` is a sample screen that you own and replace.

`wear run watchos --device` also installs the iPhone app on a connected iPhone paired with the watch, and `wear run wearos` installs the phone app on a connected Android phone; without one, the run prints how to install it.

Things the app should know:

- `send` resolves once the phone has the message. On watchOS a message from the watch starts the iPhone app in the background when it is not running, and on Wear OS the phone app's listener service receives it while the app is closed.
- A `send` from the phone reaches the watch only while the watch app is in front with the screen on, on each platform; when the screen goes dark the watch is not reachable. What must arrive anyway goes through `transfer` or `updateContext`.
- `transfer` messages may be held for minutes to save power, and the system may start a closed app in the background to take them. On the watch they wait in the shell and reach the app's `message` listeners, in order, when the app next runs.
- For something the person must see at once while the watch app is closed, send a notification from the phone; the platform shows the phone's notifications on the watch.
- `updateContext` keeps only the latest state on each side, and a context published while the other app was closed arrives when it opens.
- The development fallback records `send`, `transfer` and `updateContext`, reports the phone as unreachable, and rejects `send` until a test sets it reachable, as a watch does with no phone nearby.

### A phone app built with Capacitor

The phone app can be your own app built with Capacitor 9 (Node 24 for its CLI, iOS 16, Android API 26 and later) instead of the generated one. The same package is the Capacitor plugin `PhoneLink`: install `@wearjs/plugin-phone-link` and `@wearjs/core` in the phone app, run `npx cap sync`, and use the phone API, which has the payloads and the failures of the watch API:

```ts
import { PhoneLink } from '@wearjs/plugin-phone-link/phone'

await PhoneLink.addListener('message', message => console.log('from the watch', message))
const { reachable } = await PhoneLink.isReachable()
if (reachable) await PhoneLink.send({ message: { kind: 'ping' } })
await PhoneLink.updateContext({ context: { phoneTime: Date.now() } })
```

A `message` listener also gets the messages that arrived while it did not exist, in the order they were sent. In a browser the plugin behaves as the development fallback of the watch: no watch is reachable and `send` rejects with `UNAVAILABLE`.

Set `"phoneLink": { "phoneApp": "external" }` in the watch project's `wear.config.json`: `wear sync` then writes no Companion target and no `phone` module, `wear run` installs no phone app, and the watch app keeps the keys that pair it with your app. The pairing needs:

- On the iPhone, the bundle id `watchos.bundleId` for the Capacitor app, which embeds the watch app (`<bundle id>.watchkitapp`). To publish, add the watch app's target to the Capacitor app's Xcode project and embed it there, then archive the Capacitor app; no `wear` command does this yet. Add `import WearPhoneLinkCapacitor` to `ios/App/App/AppDelegate.swift` and call `WearPhoneLink.shared.activate()` in its `application(_:didFinishLaunchingWithOptions:)`, so the session is activated at launch.
- On Android, the application id `wearos.applicationId` for the Capacitor app and the signing key of the watch app. The plugin brings the listener service that receives while the app is closed and the `wearjs_phone` capability.

`wear doctor` lists these ids. `.github/fixtures/capacitor-app/` is such an app, with a script that builds it for the iPhone and Android.

The wire format and the native contract are in the [package reference](../../packages/plugins/phone-link/REFERENCE.md).

## Notifications

`@wearjs/plugin-notifications` shows local notifications: `checkPermissions()` and `requestPermissions()` (`{ display: 'granted' | 'denied' | 'prompt' }`), `schedule({ notifications })`, `cancel({ ids })`, `getPending()`, and the event `action`. A notification has an `id`, a `title`, and optionally a `body`, a time `at` in epoch milliseconds or a `repeat`, a `priority` (`low`, `default` or `high`), up to three `actions`, and `data` that comes back with the chosen action.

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

Status: with `capabilities.notifications` set to `true`, each shell carries the handler: UserNotifications on watchOS, and `NotificationManager` with alarms on Wear OS.

Things the app should know:

- The system shows the notification, also while the app is closed. A tap or an action opens the app, and the script receives it through `action`; a tap that launched the app waits until the first `action` listener is added, so add the listener at start.
- `open: { route, params? }` on a notification, or on one of its buttons, opens the app at that screen ([Opening the app at a screen](app-model.md#opening-the-app-at-a-screen)): the screen must declare `open`, and a tap that launched the app shows that screen first. The `action` event still fires. When a notification or a button has `open`, the app opens at that screen; do not also navigate in the `action` listener for it. A navigation there that comes before the request is opened leaves the request nothing to change, and one that comes after opens the screen a second time. An app that chose the screen in its `action` listener can move that choice into `onOpen` and return the place: then a launch shows it first, without the restored screen before it.
- A scheduled notification never shows early. On Wear OS it uses an inexact alarm, the kind the platform recommends for a time the user picked, and may show later than `at`.
- At most 64 notifications can be pending, and a notification is checked before it leaves the script, with the same error on every platform. One that repeats on some weekdays counts once for each of them.
- A repeat that was due while a Wear OS watch was off shows once after the start, and follows the time zone of the watch. Apple does not document what a change of the time zone does to one on watchOS.
- `high` is time sensitive on watchOS: it breaks through Focus unless the user turned that off for the app.
- A notification posted on the watch shows on that watch only.
- The development fallback records what was shown, keeps scheduled notifications pending until a test calls `deliver()`, and `choose(id, actionId)` stands in for the user: it hands the app the open request of the choice, as a shell does (in the preview and in tests on Node too), then emits `action`.

### Push

With `capabilities.push` set to `true` (it turns notifications on too), the watchOS app can receive push notifications straight from Apple's push service, which shows them at once, also while the app is closed. `Notifications.registerForPush()` resolves with `{ token, platform, environment }`: the device token to send to, `apns` on watchOS, and `development` or `production` after the signing. Register at each start and hand the token to whatever sends the pushes; the first registration after an install can take a few minutes. Ask for permission first: without it, pushes arrive silently. A tap on a pushed notification reaches the same `action` listener as a local one. On Wear OS the token comes from Firebase Cloud Messaging (`platform: 'fcm'`): set `wearos.googleServicesFile` to the `google-services.json` of the Firebase Android app with the Wear OS application id, and `wear sync` adds it, the Google services Gradle plugin and Firebase Messaging to the project. The shell turns each pushed message into a notification on its own channels, so taps and priorities work as for local ones.

A pushed notification shows buttons from a category the app registered: `registerForPush({ categories: { run: [{ id: 'share', title: 'Share' }] } })` registers one, and a push that names `run` shows its buttons ([the plugin's reference](../../packages/plugins/notifications/REFERENCE.md#buttons-on-a-pushed-notification) has the payload fields).

`wear push` sends one from the development machine, for example when a long command finishes:

```sh
npm run build && npx wear push --title "Build finished" --body "All tests passed"
```

It signs with an APNs authentication key (a `.p8` file from the Apple Developer account, under Keys) that stays outside the project: set `push.apnsKeyId` in `wear.config.json`, and keep the file at `~/.wearjs/AuthKey_<Key ID>.p8` or name it with `push.apnsKeyPath` or `WEAR_APNS_KEY_PATH`. The topic is the watch app's bundle id and the team is `watchos.teamId`. The first send reads the device token from the connected watch (open the app once with push on, and keep the watch awake) and keeps it in `~/.wearjs/push-tokens.json`; `--token` passes one directly. From another folder, `--project <dir>` or `WEAR_PROJECT` names the project. Builds from `wear run` use the sandbox; `--production` sends to TestFlight and App Store builds.

For Wear OS, `wear push --platform wearos` (the default when the project has only `platforms/wearos`) sends a data message through the Firebase Cloud Messaging HTTP v1 API, signed with a Firebase service account key that stays outside the project: set `push.fcmServiceAccountPath` or `WEAR_FCM_SERVICE_ACCOUNT`. The first send reads the token from a connected debug build over adb and caches it in `~/.wearjs/push-tokens.json`; `--token` passes one directly.

The native contract is in the [package reference](../../packages/plugins/notifications/REFERENCE.md).

## Sessions

`@wearjs/plugin-sessions` keeps a long-running task of the user running with the wrist down — a timer, a breathing exercise: `start({ title, endsAt? })`, `update`, `end()`, `getState()`, and the events `expiring` and `ended` (`{ reason }`: `ended`, `expired`, `left`, `system` or `error`). Workouts stay in the health plugin.

```ts
import { Sessions } from '@wearjs/plugin-sessions'

const current = await Sessions.getState() // a session can outlive the script
if (!current.active) {
  await Sessions.start({ title: 'Breathe', endsAt: Date.now() + 5 * 60 * 1000 })
}
```

Status: with `capabilities.sessions` set to `true`, the watchOS shell runs an extended runtime session of the type `watchos.sessionType` names, and the Wear OS shell a foreground service whose notification is a Live Update on Wear OS 7 and later and an ongoing activity on earlier versions.

Things the app should know:

- On watchOS the type must fit what the app is for, and App Review checks it: `self-care` (up to 10 minutes), `mindfulness` (up to 1 hour), both while the app stays in front, also with the wrist down, or `physical-therapy` (up to 1 hour, also in the background). A general-purpose timer has no matching type. `expiring` arrives about 15 seconds before the limit, and leaving the app ends an in-front session with reason `left`.
- watchOS shows no elapsed time of its own; the app draws it. On Wear OS the system shows the stopwatch or the countdown on the watch face and in Recents, from the ongoing activity.
- On Wear OS, `wearos.sessionDescription` is the text Google Play reviews for the foreground service, and from API 33 the ongoing notification shows only with the notification permission. The first session (or workout) that starts asks for it, once per install, unless the app has asked with `Notifications.requestPermissions()`; a refusal does not stop the session.
- On Wear OS the shell keeps the processor awake during a session, because the script's timers stand still while it sleeps: to the end of a countdown, and for at most one hour from the start. After that hour the session and its notification go on, and timers can pause while the screen is off. Android vitals counts more than two hours a day of this as excessive ([Android: excessive wake locks](https://developer.android.com/topic/performance/vitals/excessive-wakelock)), so end a session when its task is done.
- Start a session while the app is in front with the screen on: while the screen is dimmed, `start` rejects with `NATIVE_ERROR` and the message of `SESSIONS_FAILURES.error('notInFront')`. Call `getState()` at start-up.

The native contract is in the [package reference](../../packages/plugins/sessions/REFERENCE.md).

## Motion

`@wearjs/plugin-motion` reads the motion sensors while the app is in front: `getAvailability()`, `checkPermissions()` and `requestPermissions()` (`{ motion }`, for steps and altitude; `checkPermissions` reads the state without asking), `startUpdates({ sensor, hz? })`, `stopUpdates({ sensor })`, and one event per sensor. The accelerometer reads m/s² with gravity included and the gyroscope rad/s, both in batches of `{ x, y, z, t }` samples; `steps` counts from the start of the updates, and `altitude` gives meters relative to the first reading with the air pressure in kPa.

```ts
import { Motion } from '@wearjs/plugin-motion'

await Motion.addListener('steps', ({ steps }) => console.log('steps so far', steps))
if ((await Motion.requestPermissions()).motion === 'granted') {
  await Motion.startUpdates({ sensor: 'steps' })
}
```

Things the app should know:

- Updates run only while the app is in front; the shell pauses them when it leaves and resumes them when it returns. A session from `@wearjs/plugin-sessions` keeps a watchOS app in front with the wrist down.
- `hz` (default 10, at most 50) is a request; each sample carries its own time.
- On watchOS, `watchos.motionUsageDescription` is required with the capability: the motion permission prompt shows it.

The native contract is in the [package reference](../../packages/plugins/motion/REFERENCE.md).

## Location

`@wearjs/plugin-location` gives the watch's position while the app is in front: `checkPermissions()`, `requestPermissions()`, `getCurrentPosition({ accuracy?, timeoutMs?, maxAgeMs? })`, `startUpdates({ accuracy?, distanceFilter? })`, `stopUpdates()`, and the `position` and `availability` events. A position has `latitude`, `longitude`, `accuracy` in meters and `timestamp`, plus `altitude`, `speed` and `heading` when the fix has them.

```ts
import { Location } from '@wearjs/plugin-location'

const { location, precise } = await Location.requestPermissions()
if (location === 'granted') {
  const here = await Location.getCurrentPosition({ accuracy: precise ? 'high' : 'balanced' })
  console.log('within', here.accuracy, 'm')
}
```

Things the app should know:

- `accuracy: 'balanced'` (the default) asks for about 100 m and saves battery; `'high'` asks for the best fix the watch can give.
- The user may allow only an approximate location; `precise` is then false and positions are accurate to a few kilometers.
- Updates run only while the app is in front; the shell pauses them when it leaves and resumes them when it returns, and a `getCurrentPosition` still waiting rejects.
- A watch without GPS on Wear OS takes its position from the phone; with neither, `availability` reports `{ available: false }`.
- On watchOS, `watchos.locationUsageDescription` is required with the capability: the location permission prompt shows it.

The native contract is in the [package reference](../../packages/plugins/location/REFERENCE.md).

## Buttons

`@wearjs/plugin-buttons` hands a watch's multifunction buttons to the script: `getButtons()` lists them (`stem1` to `stem3`, with where each sits when the system says), and `press` events arrive while the script has a listener. Wear OS lets apps use the buttons besides power and launcher; watchOS gives apps no hardware buttons, so the list is empty there and Double Tap reaches a button through `primaryAction` instead.

```ts
import { Buttons } from '@wearjs/plugin-buttons'

const { buttons } = await Buttons.getButtons()
if (buttons.length > 0) {
  await Buttons.addListener('press', ({ button }) => console.log('pressed', button))
}
```

Things the app should know:

- Without a listener, `stem1` runs the screen's primary action (a button with `primaryAction: true`) and the other buttons do what the system does with them.
- Only single presses reach the script; use the buttons for simple, reversible actions that the screen also offers, since many watches have no extra buttons.

The native contract is in the [package reference](../../packages/plugins/buttons/REFERENCE.md).

## Speech

`@wearjs/plugin-speech` speaks text and plays short cue sounds: `getAvailability()`, `speak({ text, rate?, language? })`, `stop()`, and `playCue({ cue })` with `start`, `stop`, `countdown`, `done` or `alert`. Speech uses the watch's text-to-speech engine; cues are tones the shell synthesizes, separate from the vibrations of `@wearjs/plugin-haptics`.

```ts
import { Speech } from '@wearjs/plugin-speech'

await Speech.playCue({ cue: 'countdown' })
const { completed } = await Speech.speak({ text: 'Interval two. Run.', rate: 1.2 })
```

Things the app should know:

- `speak` resolves `{ completed }` when the speech ends. A new `speak` interrupts the current one, whose promise resolves `{ completed: false }`; `stop()` does the same and also stops a cue.
- `text` has 1 to 500 characters, `rate` goes from 0.5 to 2 (1 is normal), and `language` is a BCP 47 tag; without one the watch's language is used. A language the watch has no voice for rejects with `Speech.speak failed: no voice for <language>`.
- While speech or a cue plays, the shell asks the system to lower other audio. On watchOS they play at the media volume and Silent mode does not silence them, so an app that should stay quiet decides that itself, for example with a setting of its own.
- On watchOS, lowering the wrist suspends an app that runs no session, and its speech pauses until the app is back in front. Start a session from `@wearjs/plugin-sessions` (or a workout) to keep speaking with the wrist down.
- On Wear OS the text-to-speech engine starts at the first call, and a call waits up to 15 seconds for it; `getAvailability()` waits as well and answers `speech: false` when the engine has not started by then.

The native contract is in the [package reference](../../packages/plugins/speech/REFERENCE.md).

## Sign-in

`@wearjs/plugin-sign-in` signs the user in on the watch and hands the credential to the script: `getAvailability()`, `signInWithPlatform({ scopes?, nonce?, googleServerClientId? })`, `getCredentialState({ userId })`, `signInWithPassword()`, `signInWithWeb({ authorizationUrl, clientId, scope?, callbackScheme? })`, `signOut()`, and the `revoked` event. It keeps nothing: the app sends the credential to its own server, which verifies it and answers with the app's session, and the app keeps that session in [secure storage](#secure-storage).

|                      | watchOS                                             | Wear OS                                      |
| -------------------- | --------------------------------------------------- | -------------------------------------------- |
| `signInWithPlatform` | Sign in with Apple, with `watchos.signInWithApple`  | Google accounts through Credential Manager   |
| `signInWithPassword` | not available                                       | saved passwords through Credential Manager   |
| `signInWithWeb`      | OAuth with PKCE, the page opens on the watch        | OAuth with PKCE, the page opens on the phone |
| `getCredentialState` | the Apple ID credential state, and `revoked` events | not available                                |

```ts
import { SignIn } from '@wearjs/plugin-sign-in'
import { SecureStorage } from '@wearjs/plugin-secure-storage'

const grant = await SignIn.signInWithWeb({
  authorizationUrl: 'https://auth.example.com/authorize',
  clientId: 'watch-app',
  scope: 'openid profile',
  callbackScheme: 'com.example.app',
})
// The server exchanges grant.code with grant.codeVerifier and grant.redirectUri.
const response = await fetch('https://api.example.com/session', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(grant),
})
const { session } = await response.json()
await SecureStorage.set({ key: 'session', value: session })
```

Things the app should know:

- The id token of `signInWithPlatform` proves nothing until the app's server verifies its signature, issuer, audience, expiry and nonce. `userId` is Apple's user identifier, or the `sub` claim of the Google token read without checking it.
- Apple shares `email` and `name` on the first authorization only, when the scopes ask for them; the server keeps them then. On Wear OS they come with every Google sign-in that has them. A user who stops using Sign in with Apple with the app fires `revoked`, and `getCredentialState` answers `revoked` from then on.
- With `network.allow` set, `signInWithWeb` refuses an `authorizationUrl` whose host the list does not allow, matched as `fetch` matches it ([Network policy](configuration.md#network-policy)); list the provider's sign-in host.
- `signInWithWeb` returns the authorization code, not tokens. The shell creates the PKCE verifier and the `state` with the platform's secure random source and checks the `state` on return; the app's server exchanges the code at the provider's token endpoint. On watchOS the redirect is `<callbackScheme>:/oauth`; on Wear OS the platform fixes it to `https://wear.googleapis.com/3p_auth/<application id>`, and the result's `redirectUri` is the one used.
- Sign in with Apple needs `watchos.signInWithApple`, which adds its entitlement, and the Sign in with Apple capability on the App ID of the watch app in the Apple Developer account. Without them `signInWithPlatform` and `getCredentialState` reject:

```text message
SignIn.<method> failed: Sign in with Apple is not set up for this app (set "watchos.signInWithApple": true in wear.config.json, run wear sync, and give the App ID the Sign in with Apple capability)
```

- The App ID capability can be added in the Apple Developer account; with automatic signing, signing in to Xcode with the team's account and building once lets Xcode add it.
- Sign in with Apple on watchOS needs a passcode on the watch. Without one the system asks the user to create one, and the call ends as `cancelled`.
- Wear OS needs the server's OAuth client id for Google accounts: `SignIn.signInWithPlatform needs googleServerClientId on Wear OS`. Credential Manager needs a recent Wear OS version and Google Play services on the watch; check `getAvailability()` and fall back to web sign-in.
- App Review guideline 4.8 asks an app that offers a third-party or social login to offer another login service as an equivalent option: one that limits data collection to the name and email address, lets users keep the email address private, and does not collect interactions with the app for advertising without consent. Sign in with Apple is one such service. The guideline lists exceptions: accounts of the company itself, education or enterprise accounts, government ID, and clients of a specific third-party service. The Wear OS app quality guidelines ask that the user never types a password on the watch, that the app offers at least two ways to sign in, and that it keeps a guest mode where it can work without an account.
- One sign-in runs at a time; a second call rejects with `SignIn.<method> failed: a sign-in is already in progress`. Closing the sheet or the page rejects with `SignIn.<method> failed: cancelled`.
- In a development build with the developer tools attached, the inspector shows the sign-in calls with `[redacted]` in place of their arguments and results.

The native contract is in the [package reference](../../packages/plugins/sign-in/REFERENCE.md).

### Verifying a sign-in on the server

The server checks every credential before it creates the app's session, and it keeps its own keys and secrets; nothing below runs on the watch.

**A Sign in with Apple identity token** (`idToken` of `signInWithPlatform` on watchOS). It is a JSON Web Token signed by Apple.

- Fetch Apple's public keys from `https://appleid.apple.com/auth/keys` and verify the signature with the key whose `kid` the token's header names.
- `iss` must be `https://appleid.apple.com`, `exp` in the future, and `nonce` the value the app passed, when it passed one.
- `aud` must be the bundle id of the app that asked: for a watch app, its own bundle id, `watchos.bundleId` followed by `.watchkitapp`, not the id of the iPhone container. Accept only the ids the server expects.
- `sub` is the user identifier, the same as `userId`; key the account on it, not on the email.

**The Apple authorization code** (`authorizationCode`). Exchange it right away; it gives the server a refresh token, which it needs to revoke access later.

- `POST https://appleid.apple.com/auth/token`, form-encoded, with `client_id` (the same bundle id as `aud`, the watch app's for a watch app), `client_secret`, `code` and `grant_type=authorization_code`. A native app sends no `redirect_uri`.
- The answer holds `access_token`, `refresh_token` and `id_token`. Validating the refresh token about once a day is allowed; more often can be throttled.
- `client_secret` is a JSON Web Token the server signs with ES256 and the private key from the Apple Developer account, with `kid` (the key id) in the header and the claims `iss` (the team id), `iat`, `exp` (at most six months later), `aud` (`https://appleid.apple.com`) and `sub` (the client id).

**Account deletion.** An app that creates accounts offers their deletion in the app, and an app with Sign in with Apple revokes the user's tokens when the account is deleted: `POST https://appleid.apple.com/auth/revoke` with `client_id`, `client_secret`, `token` and `token_type_hint` (`refresh_token` or `access_token`). It answers 200, also for a token that was already invalid.

**Changes Apple reports.** Apple sends signed server-to-server notifications to one URL registered on the primary App ID (Identifiers, Sign in with Apple, Configure), with the event types `consent-revoked`, `account-deleted`, `email-disabled` and `email-enabled`. On the watch, an account deletion does not fire `revoked`; `getCredentialState` reports it.

**A Google ID token** (`idToken` of `signInWithPlatform` on Wear OS). Verify it with a Google API client library, the way Google recommends, or with the keys at `https://www.googleapis.com/oauth2/v3/certs`.

- `aud` must be the server's web client id, the one passed as `googleServerClientId`; `iss` must be `accounts.google.com` or `https://accounts.google.com`; `exp` in the future; and the nonce the one the app passed, when it passed one.
- `email_verified` must be true before the server trusts `email`; `hd` names the organization of a Workspace account.
- `sub` is the user identifier and is never reused; key the account on it. Credential Manager returns an ID token only: access to Google APIs needs a separate authorization on the phone or the server.

**A web sign-in code** (`signInWithWeb`). The server sends the token request to the provider with `grant_type=authorization_code`, `code`, `redirect_uri` (the one in the result), `client_id` and `code_verifier`, and treats the answer as that provider documents.

## Attestation

`@wearjs/plugin-attestation` gives the app's own server evidence that a request comes from the genuine app on a genuine device: `getAvailability()`, `prepare({ cloudProjectNumber? })`, `createKey()`, `attestKey({ keyId, challenge })`, `assert({ clientData, keyId? })`, and `getDeviceToken()`. It uses App Attest and DeviceCheck on watchOS and the Play Integrity API on Wear OS. The script receives the platform's attestation, assertion or token and sends it to the server; nothing is verified on the watch.

|                  | watchOS                                     | Wear OS                                 |
| ---------------- | ------------------------------------------- | --------------------------------------- |
| `prepare`        | resolves at once                            | prepares the integrity token provider   |
| `createKey`      | a new App Attest key                        | not available                           |
| `attestKey`      | Apple's attestation of the key, as base64   | not available                           |
| `assert`         | an assertion, as base64 (`platform: apple`) | an integrity token (`platform: google`) |
| `getDeviceToken` | a DeviceCheck token, as base64              | not available                           |

The flow:

1. The server issues a one-time random challenge of at least 16 bytes.
2. watchOS, once per install: `createKey()`, then `attestKey` with the key id and the challenge. The app sends the attestation and the key id to the server and stores the key id. The key stays valid through app updates; it does not survive a reinstall of the app or a restore from a backup.
3. Each protected request: `assert` with client data that includes a fresh challenge from the server. The app sends the client data, the token and, on watchOS, the key id.
4. Wear OS: `prepare` when the app starts, then `assert` just before the protected request. There is no key and no attestation step.

```ts
import { getPlatform } from '@wearjs/core'
import { Attestation } from '@wearjs/plugin-attestation'
import { SecureStorage } from '@wearjs/plugin-secure-storage'

const wearos = getPlatform() === 'wearos'
// Wear OS, when the app starts (step 4).
if (wearos) await Attestation.prepare({ cloudProjectNumber: '123456789012' })

// watchOS, once per install (step 2), with a challenge from the server.
const { keyId } = await Attestation.createKey()
const { attestation } = await Attestation.attestKey({ keyId, challenge })
// The server verifies { keyId, attestation }; then the app keeps the key id.
await SecureStorage.set({ key: 'attestKeyId', value: keyId })

// Each protected request (step 3), with a fresh challenge from the server.
const clientData = JSON.stringify({ challenge: nextChallenge, order: 'A-1001' })
const { platform, token } = await Attestation.assert({
  clientData,
  keyId: wearos ? undefined : keyId,
})
await fetch('https://api.example.com/orders', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ clientData, platform, token, keyId }),
})
```

The sample shows the calls in the order of the steps; an app runs step 2 on watchOS only, and the [package reference](../../packages/plugins/attestation/REFERENCE.md) has the flow as functions.

Things the app should know:

- `challenge` has 16 to 512 characters, `clientData` 1 to 4096, `keyId` 1 to 256, and `cloudProjectNumber` is a string of 1 to 20 digits. The challenge and the client data are hashed with SHA-256 over their UTF-8 bytes on each platform, so the server runs the same hash and differs only in the verifier. It hashes the string exactly as it arrived: JSON that is parsed and written again can have other bytes.
- `assert` needs `keyId` on watchOS (`Attestation.assert needs keyId on watchOS`), and `prepare` needs `cloudProjectNumber` on Wear OS. On Wear OS, `assert` without a prepared provider rejects:

```text message
Attestation.assert failed: call prepare first
```

- A token provider on Wear OS can expire. `assert` then prepares a new one with the project number it remembers and asks once more.
- A key the service does not accept rejects with `Attestation.<method> failed: the key is not valid, create a new one`: discard the stored key id and attest a new key. Apple's rule for `attestKey`: when it fails because the service is not reachable, try again later with the same key; when it fails with anything else, discard the key id and create a new key.
- watchOS needs no entitlement for this. Without `com.apple.developer.devicecheck.appattest-environment`, an app uses the App Attest sandbox service during development and the production service after distribution. Keys of one environment do not work in the other, so the server keeps development keys and production keys apart.
- Wear OS needs a Google Cloud project with the Play Integrity API enabled, linked to the app in Play Console; the project's number goes to `prepare`. The default quota is 10,000 requests a day. A build that did not come from Google Play is not licensed, and the verdict in its token says so.
- `getDeviceToken` returns a DeviceCheck token on watchOS, which the server sends to Apple to read or set two bits kept for the device. `getAvailability()` answers `{ supported }`: App Attest's own answer on watchOS, and on Wear OS only that the integrity manager could be created, so a missing Google Play Store still shows up at `prepare`. An app that works without attestation falls back when it is false or when a call rejects, and the server decides what such a client may do.
- In a development build with the developer tools attached, the inspector shows the calls that carry key ids, attestations, assertions and tokens with `[redacted]` in place of their arguments and results. Outside a watch, the development fallback returns fixed strings that prove nothing.

### Verifying on the server

The server decides, and it never trusts a field the watch could have written. It issues each challenge itself, keeps it until it is used or expires, and accepts it once.

**An App Attest attestation** (watchOS, once per key). The attestation is base64 of a CBOR object with the format `apple-appattest`, a certificate chain, a receipt and the authenticator data.

- Decode the base64 and the CBOR, then verify the certificate chain up to Apple's App Attest root certificate.
- Compute the client data hash, SHA-256 of the challenge, and the nonce, SHA-256 of the authenticator data followed by that hash. The nonce must equal the value in the leaf certificate's extension `1.2.840.113635.100.8.2`.
- SHA-256 of the leaf certificate's public key must equal the key id, which the app holds as base64, and so must the credential id in the authenticator data.
- The app id hash in the authenticator data must be SHA-256 of `<team id>.<bundle id>`. The bundle id of the watch app is `watchos.bundleId` followed by `.watchkitapp`.
- The counter must be 0.
- The `aaguid` field is `appattestdevelop` for a development key and `appattest` followed by seven zero bytes for a production key. Refuse development keys on a production server.
- Store the public key and the receipt with the key id, for this user and device, and a counter of 0.

**An App Attest assertion** (watchOS, each request). The token is base64 of a CBOR object with a signature and the authenticator data.

- Compute the client data hash, SHA-256 of the client data as it arrived, and the nonce, SHA-256 of the authenticator data followed by that hash. Verify the signature over the nonce with the public key stored for the key id.
- The app id hash must be the same as at attestation.
- The counter must be greater than the stored one; store the new value.
- The challenge inside the client data must be one the server issued and has not accepted before.

**A Play Integrity token** (Wear OS, each request). The token is encrypted for Google, and the watch never decrypts it.

- The server calls Google's `decodeIntegrityToken` for the application id, authorized as a service account of the Cloud project, and reads the verdict from the answer.
- `requestDetails.requestHash` must equal the server's own digest of the client data as it arrived: SHA-256, base64url without padding. `requestDetails.requestPackageName` must be the application id, and `requestDetails.timestampMillis` recent.
- `appIntegrity.appRecognitionVerdict` must be `PLAY_RECOGNIZED`, `accountDetails.appLicensingVerdict` must be `LICENSED`, and `deviceIntegrity.deviceRecognitionVerdict` must contain `MEETS_DEVICE_INTEGRITY`. A sideloaded build is not `LICENSED`, so a test setup needs its own rule.
- The challenge inside the client data must be one the server issued and has not accepted before.
- The default quota of a Cloud project is 10,000 requests a day, for the preparations on watches and again for the decodes on the server.

The native contract is in the [package reference](../../packages/plugins/attestation/REFERENCE.md).

## Capabilities

Each built-in plugin that needs a native handler is gated by a flag in `wear.config.json`. A handler, and any permission it needs, is generated only for an enabled capability whose package is installed.

A plugin package carries its native half: its Swift and Kotlin sources, their tests and resources under `native/`, and `wear-plugin.json`, the descriptor of what it adds to a project (sources, permissions, manifest entries, Gradle dependencies, `Info.plist` keys, entitlements). `wear sync` finds the plugins among the `dependencies` of the project's `package.json`, as installed in `node_modules`; `devDependencies` and the dependencies of a dependency are not looked at. It reads the descriptor as data and copies the files, and runs no code of the package. A plugin package of another version than the CLI stops the sync, as mixed `@wearjs` versions do.

`haptics` and `storage` are on by default when their packages are dependencies. A project without `@wearjs/plugin-haptics` and `@wearjs/plugin-storage`, such as the one `wear init` writes, has neither handler and no `VIBRATE` permission until the packages are added. A capability set to `true` whose package is not in `dependencies` stops `wear sync`, which names the package to install; `wear doctor` reports it as `capability-without-plugin-<name>`.

| Key                          | Default | Effect when on                                                                                                                                                                                                                          |
| ---------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `capabilities.haptics`       | `true`  | The haptics handler; on Wear OS also the `VIBRATE` permission. The default holds when `@wearjs/plugin-haptics` is a dependency.                                                                                                         |
| `capabilities.storage`       | `true`  | The storage handler; on watchOS the UserDefaults entry in the privacy manifest. The default holds when `@wearjs/plugin-storage` is a dependency.                                                                                        |
| `capabilities.health`        | `false` | The health handler with HealthKit (entitlement, usage descriptions, background mode) on watchOS and Health Services (dependency, workout service with a Live Update or an ongoing activity, permissions for the target API) on Wear OS. |
| `capabilities.secureStorage` | `false` | The secure-storage handler; on Wear OS also the backup rules that exclude its values file.                                                                                                                                              |
| `capabilities.phoneLink`     | `false` | The phone-link handler and a companion phone app: an iPhone app that embeds the watch app on watchOS, and a `phone` module with the same application id and signing on Wear OS.                                                         |
| `capabilities.notifications` | `false` | The notifications handler; on watchOS the time-sensitive notifications entitlement, on Wear OS the notification permission, the alarm and boot receivers, and a notification icon.                                                      |
| `capabilities.push`          | `false` | Push notifications in the notifications handler; turns `capabilities.notifications` on. On watchOS the `aps-environment` entitlement and the token registration at launch.                                                              |
| `capabilities.sessions`      | `false` | The sessions handler: on watchOS the `watchos.sessionType` background mode; on Wear OS a special-use foreground service with an ongoing activity, described by `wearos.sessionDescription`.                                             |
| `capabilities.motion`        | `false` | The motion handler; on watchOS `NSMotionUsageDescription` from `watchos.motionUsageDescription`, on Wear OS the activity-recognition permission for steps.                                                                              |
| `capabilities.buttons`       | `false` | The buttons handler; on Wear OS `androidx.wear:wear-input` for the button list.                                                                                                                                                         |
| `capabilities.location`      | `false` | The location handler; on watchOS `NSLocationWhenInUseUsageDescription` from `watchos.locationUsageDescription`, on Wear OS the fine and coarse location permissions and the fused location provider.                                    |
| `capabilities.speech`        | `false` | The speech handler; on Wear OS a `<queries>` entry for the text-to-speech service in the manifest.                                                                                                                                      |
| `capabilities.signIn`        | `false` | The sign-in handler; on watchOS the Sign in with Apple entitlement when `watchos.signInWithApple` is true, on Wear OS Credential Manager, Sign in with Google and `wear-phone-interactions`.                                            |
| `capabilities.attestation`   | `false` | The attestation handler; on watchOS the DeviceCheck framework and no entitlement, on Wear OS the Play Integrity library.                                                                                                                |

```json wear.config.json fragment
{
  "capabilities": { "haptics": true, "storage": true, "health": true, "secureStorage": true },
  "watchos": {
    "healthShareUsageDescription": "Reads your heart rate and energy burned during a workout.",
    "healthUpdateUsageDescription": "Saves your finished workouts to Health."
  }
}
```

A call to a built-in plugin whose capability is off fails with the setting to change, for example:

```text
Health is disabled: set "capabilities": { "health": true } in wear.config.json and run wear sync
```

A key that is not one of the fourteen is rejected by the configuration check (`capabilities.<key> is not a known capability`).

## Writing a native plugin

A plugin that reaches native code has three parts: a JavaScript API, a handler registered in the shell, and a development fallback so the app still runs in the preview.

**JavaScript.** Call the bridge from the `watchos` and `wearos` implementations and keep a `dev` implementation for development and tests; a watch never runs the `dev` one, and a release bundle does not contain it:

```ts
import { createBridgePlugin, invalidArgument, registerPlugin } from '@wearjs/core'

/** Defined by the CLI: `true` in development bundles, `false` in release bundles. */
declare const __WEAR_DEV__: unknown

interface GreeterPlugin {
  greet(options: { name: string }): Promise<{ greeting: string }>
}

class BridgeGreeter implements GreeterPlugin {
  // The bridge as this plugin sees it: call(method, args, options), on(event, listener).
  private native = createBridgePlugin('Greeter')

  async greet(options: { name: string }): Promise<{ greeting: string }> {
    if (typeof options?.name !== 'string') invalidArgument('Greeter.greet needs a name')
    return this.native.call('greet', options)
  }
}

export const Greeter = registerPlugin<GreeterPlugin>('Greeter', {
  watchos: () => new BridgeGreeter(),
  wearos: () => new BridgeGreeter(),
  // A release bundle defines `__WEAR_DEV__` false and leaves the fallback out.
  dev:
    typeof __WEAR_DEV__ === 'undefined' || __WEAR_DEV__ !== false
      ? () => ({ greet: async ({ name }) => ({ greeting: `Hello, ${name}` }) })
      : undefined,
})
```

`wear sync` and `wear build` bundle the app with `__WEAR_DEV__` defined: `true` in a development bundle (`wear dev`, `wear sync --dev`) and `false` in a release bundle. Under Node, in tests and in the samples of this guide, it is not defined. The condition of the `dev` entry above keeps the fallback wherever `__WEAR_DEV__` is not `false`; in a release bundle the bundler folds it to `false`, drops the fallback, and drops the code that only the fallback uses, such as a class of its own or a failure table only it raises. The built-in plugins write their `dev` entry this way, and two things make it work:

- Write the condition out where the `dev` entry is, in the plugin's own module. The bundler replaces `__WEAR_DEV__` where the name is written; a constant imported from another module is not folded, and the fallback stays.
- A fallback declared as a class beside the plugin is dropped when the package offers an ES module build (the `module` field, or the `module` export condition) and declares `"sideEffects": false`, as the built-in plugins do. A CommonJS package is bundled whole: write its fallback inside the condition, as the factory above is.

**Native.** `wear add` creates two files for your own native code, and `wear sync` creates them when they are missing and never overwrites them. The runtime calls `registerAppPlugins` once, after the built-in plugins are registered, so a handler registered there under a built-in plugin's name replaces the generated one. On Wear OS the runtime holds the application context, not the activity, and lives as long as the activity: the activity handles configuration changes (rotation, font size, night mode, locale) itself instead of being recreated, so a script and its plugins keep running through them. When the activity ends, the runtime clears every process-wide hook it set; a plugin of your own that keeps a callback in a process-wide object should clear it then too.

| Platform | File                                                          |
| -------- | ------------------------------------------------------------- |
| watchOS  | `platforms/watchos/Native/AppPlugins.swift`                   |
| Wear OS  | `platforms/wearos/app/src/main/java/wearjs/app/AppPlugins.kt` |

A handler receives the method name, the arguments as a JSON string, and a completion function, which it calls once, from any thread, with a `WearResult`: a success with a JSON result or none, or a failure with a code and a message, which rejects the promise in JavaScript with a `WearError` of that code that names the plugin and the method. `createBridgePlugin(name)` gives the JavaScript side `call`, `on`, and `pullQueue` for a queue the shell holds until the script takes it; `invalidArgument(message)` rejects an argument with the code `INVALID_ARGUMENT`.

```swift
func registerAppPlugins(_ runtime: WearRuntime) {
  runtime.registerPlugin("Greeter") { method, argsJson, complete in
    complete(.json("{\"greeting\":\"hello\"}"))
    // no result:  complete(.ok)
    // a failure:  complete(.fail(.invalidArgument, "Greeter.greet needs a name"))
  }
}
```

```kotlin
fun registerAppPlugins(runtime: WearRuntime) {
  runtime.registerPlugin("Greeter") { method, argsJson, complete ->
    complete(WearResult.json("{\"greeting\":\"hello\"}"))
    // no result:  complete(WearResult.ok)
    // a failure:  complete(WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "Greeter.greet needs a name"))
  }
}
```

A failure always has a code; a handler without a more specific one completes with `NATIVE_ERROR`. The codes are `CANCELLED`, `PERMISSION_DENIED`, `UNAVAILABLE`, `DISABLED`, `NOT_IMPLEMENTED`, `INVALID_ARGUMENT`, `TIMEOUT` and `NATIVE_ERROR` (`.cancelled`, `.permissionDenied`, and so on in Swift), generated into each shell from `BRIDGE_ERROR_CODES`. `WearErrorCode.of(error)` in Swift and `wearErrorCodeOf(error)` in Kotlin give the code of a system error: a cancelled or timed-out request, or a missing permission (`SecurityException`). The script receives the code and the message as `__wearNativeResponse(callbackId, undefined, code, message)`; a code the script does not know rejects with `INVALID_RESPONSE`.

A call to a plugin name that has no handler fails with `<plugin>.<method> is not implemented on watchos` (or `wearos`) and the code `NOT_IMPLEMENTED`; a call to a built-in plugin whose capability is off fails with `DISABLED`. Native code sends an event to a plugin's JavaScript listeners with `runtime.emitPluginEvent`, which takes the plugin name, the event name, and the data as a JSON object in text, and may be called from any thread: `runtime.emitPluginEvent("Greeter", "greeted", dataJson: "{}")` in Swift, `runtime.emitPluginEvent("Greeter", "greeted", "{}")` in Kotlin. It calls the script's `__wearNativeEvent(plugin, event, dataJson)`.

The runtime offers the rest of what the built-in plugins use. `runtime.onScriptReset` runs a hook when `wear dev` replaces the script, so a plugin drops what belonged to the old one, and `runtime.onPhase` runs one with the app's phase (`active`, `inactive`, `background`). `runtime.networkViolation` tells a plugin that opens a connection of its own whether `network.allow` permits its host. On Wear OS, `runtime.context` is the application context and `runtime.activity` the activity while it exists; `runtime.requestPermissions(names, done)` asks for runtime permissions through the activity's launcher and returns false when there is no activity to ask on; `WearPermissions.askForNotifications(runtime)` asks for the notification permission once per install, for a plugin that started a foreground service and declares `POST_NOTIFICATIONS`; `runtime.onShutdown`, `runtime.onKeyDown` and `runtime.onIntent` run a hook when the activity is destroyed, for each key press before the shell's own handling, and for each intent the activity receives; `runtime.log` writes a warning to logcat. On watchOS, what the system hands the app outside the views (the end of the launch, a background task, a workout to recover, a remote-notification token) reaches hooks added to `WearAppEvents`, because it can arrive before a runtime exists.

Native code asks the app to open at a screen ([Opening the app at a screen](app-model.md#opening-the-app-at-a-screen)) through the shell's holder, which takes requests before a runtime exists as well: `WearOpen.shared.submit(source: "plugin", route: "run", params: ["id": "r7"], plugin: "Greeter")` in Swift, `WearOpen.submit("plugin", "run", JSONObject().put("id", "r7"), plugin = "Greeter")` in Kotlin. A plugin that is not built in uses the source `plugin` and its plugin name, which the request carries in `detail.plugin`; `detail` takes any other facts as a JSON object. The holder keeps the newest request; the app checks each one against the screens that declare `open`, whoever submitted it.

**Native project settings.** A native plugin may need a permission, an entitlement, an `Info.plist` key, a dependency or a build setting. They go in files that `wear sync` never writes, next to the generated ones, so the generated files stay unedited:

| Platform | File                                    | What it is                                                                                                                                                                                                                                                                                                                  |
| -------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Wear OS  | `platforms/wearos/app/app.gradle`       | A Gradle script that `app/build.gradle` applies when it exists (`apply from`), for dependencies and settings.                                                                                                                                                                                                               |
| Wear OS  | `platforms/wearos/app/app-manifest.xml` | A manifest added to every variant with the Android Gradle Plugin's `addStaticManifestFile`. The manifest merger gives it the highest priority: its elements are added to the generated manifest, and on a conflict its values win, so add permissions, features, services and metadata rather than changing generated ones. |
| watchOS  | `platforms/watchos/app.yml`             | An XcodeGen spec that `project.yml` includes once the file exists (run `wear sync` after creating it). XcodeGen merges it into the generated spec, so it can add targets, build settings, `info.properties` (keys of `Info.plist`) and `entitlements.properties` of the watch app.                                          |

```yaml
# platforms/watchos/app.yml; the target is the appName without spaces or punctuation
targets:
  MyWatchApp:
    info:
      properties:
        NSMicrophoneUsageDescription: Records a voice memo.
    entitlements:
      # Needed when no capability of the app has entitlements of its own.
      path: Watch.entitlements
      properties:
        com.apple.developer.healthkit: true
```

```xml
<!-- platforms/wearos/app/app-manifest.xml -->
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <uses-permission android:name="android.permission.WAKE_LOCK" />
</manifest>
```

## Plugin packages

A plugin with a native half can be a package of its own, in the form the built-in plugins have: the JavaScript API, the Swift and Kotlin sources under `native/`, and `wear-plugin.json`, the descriptor of what the plugin adds to a project. The package names the descriptor in its `package.json`:

```json file=package.json
{
  "name": "wear-plugin-echo",
  "main": "index.js",
  "files": ["index.js", "native", "wear-plugin.json"],
  "wearjs": { "plugin": "./wear-plugin.json" }
}
```

The CLI reads the descriptor as data and copies the files it names; it runs no code of the package. The JSON Schema of the descriptor is `node_modules/@wearjs/cli/schema/wear-plugin.schema.json`. A key the CLI does not know is an error, so a descriptor written for a newer CLI is refused instead of half applied. Any object of the descriptor other than a condition may carry `$comment`, a note for the reader.

```json file=wear-plugin.json
{
  "descriptor": 1,
  "name": "Echo",
  "capabilities": [{ "key": "wear-plugin-echo", "description": "Answers with its text." }],
  "js": { "api": "Echo" },
  "watchos": {
    "plugin": "EchoPlugin",
    "sources": [{ "from": "native/watchos/EchoPlugin.swift" }]
  },
  "wearos": {
    "plugin": "com.example.wearecho.EchoPlugin",
    "sources": [{ "from": "native/wearos/EchoPlugin.kt" }],
    "permissions": [{ "name": "android.permission.WAKE_LOCK" }],
    "dependencies": [{ "notation": "androidx.collection:collection:1.4.4" }]
  }
}
```

In the descriptor, the `plugin` of the `watchos` section names a Swift type with `static func register(_ runtime: WearRuntime)`, and the `plugin` of the `wearos` section a Kotlin object with `fun register(runtime: WearRuntime)`; the plugin registry each shell generates calls them after the built-in plugins, and the handlers use the runtime API above. The descriptor's other fields list what the plugin adds to the projects: sources and tests, resources (`res/`), permissions, features, `<queries>`, services and receivers, Gradle dependencies and Maven repositories, `Info.plist` keys, background modes, entitlements and privacy reasons. An entry with `when` applies only while its condition holds: a capability of the plugin, a setting of the plugin (`{ "config": "mode", "equals": "fast" }`), the Wear OS target API level, or `not`, `all` and `any` of these. `constants` lists settings the native sources read as `WearGenerated.<Name>.<constant>`.

`wear sync` reads the plugin packages among the `dependencies` of the project's `package.json`. A project turns a package outside the built-in table on by its package name, and the entry's other keys are the plugin's settings, which its descriptor declares under `config`:

```json wear.config.json fragment
{ "plugins": { "wear-plugin-echo": { "enabled": true } } }
```

Until then, the package adds nothing to the projects; a call to the plugin fails with `DISABLED` and names that setting. A package outside the built-in table also follows these rules, and `wear sync` stops on one that does not:

- Its one capability key is its package name. `default`, `hostFeatures` and conditions on another plugin (`platformCapability`) are the built-in plugins' only.
- Its watchOS files are Swift sources, copied to `Sources/`; its Wear OS files are Kotlin sources in a package of its own (not `wearjs.…`, not inside another plugin's), copied under the folder of that package. The Kotlin object its `wearos` section names, and its services and receivers, are in one of those packages.
- No file, type or other declaration of it starts with `Wear`, which the shell reserves, and no source holds the line directives or tokens of the shell's sources.
- Its resource names start with its `resourcePrefix`.
- A Gradle dependency has an exact version and is none the shell or a built-in plugin of the project declares; a Maven repository is `https://`. Two plugin packages cannot declare one library at two versions.
- `android.permission.INTERNET` is the shell's. An exported service or receiver has an intent filter.

The descriptor has no field for Gradle, XcodeGen or manifest text, for the engine, the network policy, the development channel or the release checks. A plugin that opens a connection of its own checks its host with `runtime.networkViolation`; the shell cannot hold native code in its own process to `network.allow`.

### The lock file

When a plugin from a package outside the built-in table is on, `wear sync` writes `wear-plugins.lock.json` into the project and prints each line it adds or removes, such as `+ android.permission.WAKE_LOCK (wear-plugin-echo 1.0.0)`. The file lists, for each such plugin, its version and everything its descriptor can add, whatever the conditions: permissions, features, queries, services and receivers with `exported`, Gradle dependencies and repositories, `Info.plist` keys, background modes, entitlements, privacy reasons, and the path and SHA-256 of each source, test and resource. Commit it: an update of a plugin that adds a permission or changes a file then shows in review. `wear sync --check` reports a lock file that would change, `wear build --release` stops on one or on a lock file git does not track, and `wear doctor` reports both. A project with built-in plugins only has no lock file.

## Native contracts of the built-in plugins

The reference of each plugin lists the methods, arguments, and results its native handler implements: [haptics](../../packages/plugins/haptics/REFERENCE.md), [storage](../../packages/plugins/storage/REFERENCE.md), [secure storage](../../packages/plugins/secure-storage/REFERENCE.md), [health](../../packages/plugins/health/REFERENCE.md), [phone-link](../../packages/plugins/phone-link/REFERENCE.md), [notifications](../../packages/plugins/notifications/REFERENCE.md), [sessions](../../packages/plugins/sessions/REFERENCE.md), [motion](../../packages/plugins/motion/REFERENCE.md), [location](../../packages/plugins/location/REFERENCE.md), [buttons](../../packages/plugins/buttons/REFERENCE.md), [speech](../../packages/plugins/speech/REFERENCE.md), [sign-in](../../packages/plugins/sign-in/REFERENCE.md), and [attestation](../../packages/plugins/attestation/REFERENCE.md).
