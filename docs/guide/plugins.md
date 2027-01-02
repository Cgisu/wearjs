# Plugins

A plugin is a JavaScript API for something the watch provides: vibration, storage, heart rate, the paired phone. Each plugin has one API, an implementation per platform that talks to the shell through the bridge, and a development fallback that runs anywhere JavaScript runs. `wear dev` and tests use the fallback; a release bundle leaves it out.

Each built-in plugin has a page with its installation, an example and what the app should know: [Haptics](../plugins/haptics.md), [Storage](../plugins/storage.md), [Health](../plugins/health.md), [Motion](../plugins/motion.md), [Location](../plugins/location.md), [Notifications](../plugins/notifications.md), [Sessions](../plugins/sessions.md), [Speech](../plugins/speech.md), [Buttons](../plugins/buttons.md), [Phone link](../plugins/phone-link.md), [Secure storage](../plugins/secure-storage.md), [Sign-in](../plugins/sign-in.md), [Attestation](../plugins/attestation.md) and [Widgets](../plugins/widgets.md). An app can add its own: [Writing a native plugin](native-plugins.md).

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
| `capabilities.widgets`       | `false` | The widgets handler and the widgets of `widgets.ts`: on watchOS a widget extension and an app group, on Wear OS the tile and complication services with their libraries.                                                                |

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
