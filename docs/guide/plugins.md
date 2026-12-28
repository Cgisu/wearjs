# Plugins

A plugin is a JavaScript API for something the watch provides: vibration, storage, heart rate, the paired phone. Each plugin has one API, an implementation per platform that talks to the shell through the bridge, and a development fallback that runs anywhere JavaScript runs. `wear dev` and tests use the fallback; a release bundle leaves it out.

Each built-in plugin has a page with its installation, an example and what the app should know: [Haptics](../plugins/haptics.md), [Storage](../plugins/storage.md), [Health](../plugins/health.md), [Motion](../plugins/motion.md), [Location](../plugins/location.md), [Notifications](../plugins/notifications.md), [Sessions](../plugins/sessions.md), [Speech](../plugins/speech.md), [Buttons](../plugins/buttons.md), [Phone link](../plugins/phone-link.md), [Secure storage](../plugins/secure-storage.md), [Sign-in](../plugins/sign-in.md) and [Attestation](../plugins/attestation.md).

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
