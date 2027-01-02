# Writing a native plugin

A plugin that reaches native code has three parts: a JavaScript API, a handler registered in the shell, and a development fallback so the app still runs in the preview.

## The JavaScript side

Call the bridge from the `watchos` and `wearos` implementations and keep a `dev` implementation for development and tests; a watch never runs the `dev` one, and a release bundle does not contain it:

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

## The native side

`wear add` creates two files for your own native code, and `wear sync` creates them when they are missing and never overwrites them. The runtime calls `registerAppPlugins` once, after the built-in plugins are registered, so a handler registered there under a built-in plugin's name replaces the generated one. On Wear OS the runtime holds the application context, not the activity, and lives as long as the activity: the activity handles configuration changes (rotation, font size, night mode, locale) itself instead of being recreated, so a script and its plugins keep running through them. When the activity ends, the runtime clears every process-wide hook it set; a plugin of your own that keeps a callback in a process-wide object should clear it then too.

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

The runtime offers the rest of what the built-in plugins use. `runtime.onScriptReset` runs a hook when `wear dev` replaces the script, so a plugin drops what belonged to the old one, and `runtime.onPhase` runs one with the app's phase (`active`, `inactive`, `background`). `runtime.networkViolation` tells a plugin that opens a connection of its own whether `network.allow` permits its host. On Wear OS, `runtime.context` is the application context and `runtime.activity` the activity while it exists; `runtime.requestPermissions(names, done)` asks for runtime permissions through the activity's launcher and returns false when there is no activity to ask on; `WearPermissions.askForNotifications(runtime)` asks for the notification permission once per install, for a plugin that started a foreground service and declares `POST_NOTIFICATIONS`; `runtime.onShutdown`, `runtime.onKeyDown` and `runtime.onIntent` run a hook when the activity is destroyed, for each key press before the shell's own handling, and for each intent the activity receives; `runtime.log` writes a warning to logcat. On watchOS, what the system hands the app outside the views (the end of the launch, a background task, a workout to recover, a remote-notification token, a URL) reaches hooks added to `WearAppEvents`, because it can arrive before a runtime exists.

Native code asks the app to open at a screen ([Opening the app at a screen](app-model.md#opening-the-app-at-a-screen)) through the shell's holder, which takes requests before a runtime exists as well: `WearOpen.shared.submit(source: "plugin", route: "run", params: ["id": "r7"], plugin: "Greeter")` in Swift, `WearOpen.submit("plugin", "run", JSONObject().put("id", "r7"), plugin = "Greeter")` in Kotlin. A plugin that is not built in uses the source `plugin` and its plugin name, which the request carries in `detail.plugin`; `detail` takes any other facts as a JSON object. The holder keeps the newest request; the app checks each one against the screens that declare `open`, whoever submitted it.

## Native project settings

A native plugin may need a permission, an entitlement, an `Info.plist` key, a dependency or a build setting. They go in files that `wear sync` never writes, next to the generated ones, so the generated files stay unedited:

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

## The bridge

The shell exposes `WearWatchosBridge.postMessage` (watchOS) or `WearAndroidBridge.postMessage` (Wear OS) to the script. A plugin call posts four strings, `postMessage(callbackId, plugin, method, argsJson)`, where `argsJson` is the arguments as `JSON.stringify` writes them; the shell hands that text to the plugin's handler as it received it. The shell answers by calling the global `__wearNativeResponse(callbackId, dataJson, errorCode, errorMessage)` with the values as arguments, which settles the promise: a success has no `errorCode` and `dataJson` as JSON text, or none for no result; a failure has no `dataJson`, a code and a message. It can push events with `__wearNativeEvent(plugin, event, dataJson)`. The UI works the same way: renders go out as calls to the `Ui` plugin and actions come back as `Ui` events. `registerPlugin` in `@wearjs/core` ties the JavaScript side together: it picks the implementation for the detected platform (`watchos`, `wearos`, or `dev`). A watch uses its own entry or the `fallback` option and never the `dev` entry.

```js
// run
import { registerPlugin } from '@wearjs/core'
import { defineApp, WScreen, WText } from '@wearjs/ui'

// A custom plugin: the watch implementations call native code through the
// bridge (see "The JavaScript side"); the dev implementation runs anywhere.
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

When a plugin from a package outside the built-in table is on, `wear sync` writes `wear-plugins.lock.json` into the project and prints each line it adds or removes, such as `+ android.permission.WAKE_LOCK (wear-plugin-echo 1.0.0)`. The file lists, for each such plugin, its version and everything its descriptor can add, whatever the conditions: permissions, features, queries, services and receivers with `exported`, Gradle dependencies and repositories, `Info.plist` keys, background modes, entitlements, privacy reasons, the path and SHA-256 of each source, test and resource, and the SHA-256 of the descriptor, which covers its remaining fields such as intent filters. Commit it: an update of a plugin that adds a permission or changes a file then shows in review. `wear sync --check` reports a lock file that would change, `wear build --release` stops on one or on a lock file git does not track, and `wear doctor` reports both. A project with built-in plugins only has no lock file.

## Native contracts of the built-in plugins

The reference of each plugin lists the methods, arguments, and results its native handler implements: [haptics](../../packages/plugins/haptics/REFERENCE.md), [storage](../../packages/plugins/storage/REFERENCE.md), [secure storage](../../packages/plugins/secure-storage/REFERENCE.md), [health](../../packages/plugins/health/REFERENCE.md), [phone-link](../../packages/plugins/phone-link/REFERENCE.md), [notifications](../../packages/plugins/notifications/REFERENCE.md), [sessions](../../packages/plugins/sessions/REFERENCE.md), [motion](../../packages/plugins/motion/REFERENCE.md), [location](../../packages/plugins/location/REFERENCE.md), [buttons](../../packages/plugins/buttons/REFERENCE.md), [speech](../../packages/plugins/speech/REFERENCE.md), [sign-in](../../packages/plugins/sign-in/REFERENCE.md), and [attestation](../../packages/plugins/attestation/REFERENCE.md).
