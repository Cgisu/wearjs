# Plugins

A plugin is a JavaScript API for something the watch provides: vibration, storage, heart rate, the paired phone. Each plugin has one API for every platform, an implementation per platform that talks to the shell through the bridge, and a development fallback that runs anywhere JavaScript runs. `wear dev` and tests use the fallback.

## The bridge

The shell exposes `WearWatchosBridge.postMessage` (watchOS) or `WearAndroidBridge.postMessage` (Wear OS) to the script. A plugin call posts a JSON message with `callbackId`, `plugin`, `method`, and `args`. The native handler for that plugin answers by calling the global `__wearNativeResponse(callbackId, dataJson, errorMessage)`, which settles the promise, and it can push events with `__wearNativeEvent(plugin, event, dataJson)`. The UI works the same way: renders go out as calls to the `Ui` plugin and actions come back as `Ui` events. `registerPlugin` in `@wearjs/core` ties the JavaScript side together: it picks the implementation for the detected platform (`watchos`, `wearos`, or `dev`) and falls back to `dev`.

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

Keep the `watchos` and `wearos` factories synchronous. The Wear OS engine has no `Proxy`, so there the implementation is resolved when the plugin is registered; a factory that returns a promise is rejected with `Plugin "<name>" needs a synchronous implementation on wearos (no Proxy)`. Where `Proxy` exists (watchOS, node, browsers), the implementation is resolved on the first call and a factory may be asynchronous, so asynchronous factories belong on `dev`. With no implementation for the platform and no `dev` entry, a call rejects with `"<name>" has no implementation for platform "<platform>"`.

A call on the bridge can be given a timeout (`getBridge(platform).call(plugin, method, args, { timeoutMs })`); it then rejects with a `WearError` whose code is `TIMEOUT` when the host never answers. Without one, a handler that never completes leaves the promise pending.

## Haptics

`@wearjs/plugin-haptics`: `Haptics.play({ type })` with `success`, `warning`, `failure`, `click`, `start`, or `stop`. Natively these map to `WKHapticType` on watchOS and predefined `VibrationEffect`s on Wear OS. The handler is in both shells when `capabilities.haptics` is on (the default), and on Wear OS that capability adds the `VIBRATE` permission. The development fallback records the types it was asked to play.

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

`@wearjs/plugin-storage` keeps string values under string keys: UserDefaults on watchOS, SharedPreferences on Wear OS, and memory in development. The handler is in both shells when `capabilities.storage` is on (the default); with it on, the generated watchOS project also carries the privacy manifest entry that declares the UserDefaults use.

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

On watchOS the values are generic-password Keychain items that are readable after the first unlock, are not synchronized and are not restored to another device; no entitlement is added. On Wear OS each value is sealed with AES-256-GCM under a key that cannot leave the keystore, bound to its key name, and the preferences file is excluded from cloud backup and device transfer by generated backup rules. A value that no longer decrypts, for example after the key is lost, rejects `get` with the key's name instead of returning `null`. The [package README](../../packages/plugins/secure-storage/README.md) lists the storage formats and what the plugin does not protect against. The development fallback keeps values in memory only.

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

`@wearjs/plugin-health` is one API for heart rate, steps, and active energy, with workouts: `requestPermissions({ read })` (resolves with the subset that was `granted`, and does not reject on denial), `startUpdates` and `stopUpdates` for a metric, `startWorkout({ activity })` and `endWorkout({ save })`, and `addListener('sample' | 'workout', callback)`. Samples carry `{ metric, value, timestamp }` in beats per minute, a cumulative step count, or cumulative kilocalories.

Status: with `capabilities.health` set to `true`, both shells read the platform's health sources. On watchOS a workout is an `HKWorkoutSession` with an `HKLiveWorkoutBuilder`, and readings outside a workout come from an anchored HealthKit query. On Wear OS a workout is an `ExerciseClient` exercise owned by a foreground service, and readings outside a workout come from `MeasureClient` while the app is in front. The sources, units, and the places where the two platforms differ are in the [package README](../../packages/plugins/health/README.md). The development fallback grants every permission requested, records what is streaming, emits `workout` on start and end, and accepts simulated samples in tests.

With the capability on, `wear.config.json` has to hold the two texts the watchOS permission prompt shows: `watchos.healthShareUsageDescription` (what the app reads) and `watchos.healthUpdateUsageDescription` (what it saves to Health). A configuration without them is rejected.

Things the app should know:

- On watchOS, heart rate is sampled at workout frequency only during a workout. Outside one, the system's own rate applies.
- On watchOS, `granted` lists the requested metrics once the prompt was answered, because HealthKit does not report refused read access; a refused metric delivers no samples.
- `endWorkout()` saves the finished workout to Apple Health unless `save` is `false`. On Wear OS the option has no effect.
- On Wear OS, steps and energy are available during a workout only, and energy is the platform's total calories, which include the basal rate.
- On a physical watch, heart rate needs the watch to be worn.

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
        const { granted } = await Health.requestPermissions({ read: ['heartRate'] })
        set({ granted: granted.includes('heartRate') ? 'granted' : 'denied' })
        if (granted.includes('heartRate')) {
          await Health.addListener('sample', sample => set({ hr: sample.value }))
          await Health.startUpdates({ metric: 'heartRate' })
        }
      },
    },
  },
}).start()
// expect: Heart rate
```

In development this program grants the permission and starts a stream that emits nothing, because the fallback produces samples only when a test calls its `emit`. On a watch with `capabilities.health` on, the platform's sensor source emits the samples.

## Phone link

`@wearjs/plugin-phone-link` is the JavaScript API for messaging the paired phone: `send({ message })` (interactive, rejects when no phone is reachable), `updateContext({ context })` (coalesced latest state), `isReachable()`, and the events `message`, `context`, and `reachabilityChange`. Its development fallback records calls and reports the phone as unreachable.

Status: the JavaScript API and the development fallback exist. Neither shell registers a `PhoneLink` handler, and no capability flag enables one. On a watch, a call fails with `PhoneLink.<method> is not implemented on watchos` (or `wearos`). A native handler needs a companion phone app and can be registered from the app-owned native files described below; the contract is in the [package README](../../packages/plugins/phone-link/README.md), and the native side is planned work in [ROADMAP.md](../../ROADMAP.md).

## Capabilities

Each built-in plugin that needs a native handler is gated by a flag in `wear.config.json`. A handler, and any permission it needs, is generated only for an enabled capability.

| Key                          | Default | Effect when on                                                                                                                                                                                |
| ---------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `capabilities.haptics`       | `true`  | The haptics handler; on Wear OS also the `VIBRATE` permission.                                                                                                                                |
| `capabilities.storage`       | `true`  | The storage handler; on watchOS the UserDefaults entry in the privacy manifest.                                                                                                               |
| `capabilities.health`        | `false` | The health handler with HealthKit (entitlement, usage descriptions, background mode) on watchOS and Health Services (dependency, workout service, permissions for the target API) on Wear OS. |
| `capabilities.secureStorage` | `false` | The secure-storage handler; on Wear OS also the backup rules that exclude its values file.                                                                                                    |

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

A key that is not one of the four is rejected by the configuration check (`capabilities.<key> is not a known capability`).

## Writing a native plugin

A plugin that reaches native code has three parts: a JavaScript API, a handler registered in the shell, and a development fallback so the app still runs in the preview.

**JavaScript.** Call the bridge from the watch implementations and keep a fallback for `dev`:

```ts
import { getBridge, getPlatform, registerPlugin } from '@wearjs/core'

interface GreeterPlugin {
  greet(options: { name: string }): Promise<{ greeting: string }>
}

class BridgeGreeter implements GreeterPlugin {
  greet(options: { name: string }): Promise<{ greeting: string }> {
    return getBridge(getPlatform()).call('Greeter', 'greet', options)
  }
}

export const Greeter = registerPlugin<GreeterPlugin>('Greeter', {
  watchos: () => new BridgeGreeter(),
  wearos: () => new BridgeGreeter(),
  dev: () => ({ greet: async ({ name }) => ({ greeting: `Hello, ${name}` }) }),
})
```

**Native.** `wear add` creates two files for your own native code, and `wear sync` creates them when they are missing and never overwrites them. The runtime calls `registerAppPlugins` once, after the built-in plugins are registered, so a handler registered there under a built-in plugin's name replaces the generated one.

| Platform | File                                                          |
| -------- | ------------------------------------------------------------- |
| watchOS  | `platforms/watchos/Native/AppPlugins.swift`                   |
| Wear OS  | `platforms/wearos/app/src/main/java/wearjs/app/AppPlugins.kt` |

A handler receives the method name, the arguments as a JSON string, and a completion function. It completes with a JSON result and no error, or with no result and an error message, which rejects the promise in JavaScript.

```swift
func registerAppPlugins(_ runtime: WearRuntime) {
  runtime.registerPlugin("Greeter") { method, argsJson, complete in
    complete("{\"greeting\":\"hello\"}", nil) // or complete(nil, "error message")
  }
}
```

```kotlin
fun registerAppPlugins(runtime: WearRuntime) {
  runtime.registerPlugin("Greeter") { method, argsJson, complete ->
    complete("{\"greeting\":\"hello\"}", null) // or complete(null, "error message")
  }
}
```

A call to a plugin name that has no handler fails with `<plugin>.<method> is not implemented on watchos` (or `wearos`). Native code sends an event to a plugin's JavaScript listeners with `runtime.emitPluginEvent`, which takes the plugin name, the event name, and the data as a JSON object in text, and may be called from any thread: `runtime.emitPluginEvent("Greeter", "greeted", dataJson: "{}")` in Swift, `runtime.emitPluginEvent("Greeter", "greeted", "{}")` in Kotlin. It calls the script's `__wearNativeEvent(plugin, event, dataJson)`.

## Native contracts of the built-in plugins

Each plugin README lists the methods, arguments, and results its native handler implements: [haptics](../../packages/plugins/haptics/README.md), [storage](../../packages/plugins/storage/README.md), [secure storage](../../packages/plugins/secure-storage/README.md), [health](../../packages/plugins/health/README.md), and [phone-link](../../packages/plugins/phone-link/README.md).
