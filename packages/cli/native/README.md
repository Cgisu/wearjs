# Shell sources

The Swift, Kotlin, C, JavaScript and resource files of the shells, which the
CLI writes into a generated watchOS or Wear OS project. `src/platforms/*.ts`
reads them through `src/platforms/native-files.ts` and decides which ones a
project gets and where they go; the files themselves are the code. A
plugin's native files are in its own package (`packages/plugins/<name>/native/`
in this repository), and the CLI reads them from the package the project has
installed.

## Layout

| Folder | Contents | Generated as |
| ------ | -------- | ------------ |
| `watchos/Sources/` | app entry, runtime, bridge result types, render model and view, policy, snapshot, the interval markers (`WearPerf.swift`), the recorder of the measure build (`WearMeasure.swift`), development channel, the C shim, the file that compiles the vendored engine (`WearQuickJS.c`) and the bridging header | `Sources/` |
| `watchos/Native/` | the app-owned plugin file, written once | `Native/` |
| `watchos/UITests/` | the UI tests: the renderer's own (`RenderShellUITests.swift`), and the starter app's interaction tests (`RenderInteractionUITests.swift`), app-owned and written once | `UITests/` |
| `watchos/UnitTests/` | decoder, policy and interval tests; the unit-test target also compiles `RenderTree.swift`, `WearPolicy.swift`, `WearBridgeTypes.swift`, `WearPerf.swift` and the generated `WearGenerated.swift` | `UnitTests/` |
| `watchos/Companion/` | the sample iPhone app; the iPhone side of the phone link is the plugin's (`native/ios/` of `@wearjs/plugin-phone-link`) | `Companion/` |
| `wearos/quickjs/` | the Kotlin side of the QuickJS engine (`WearEngine.kt`) and its JNI layer (`wear_jni.c`), which `scripts/build-wearos-engine.mjs` compiles into the prebuilt library of `assets/wearos-engine/`; the smoke test of the project's own script (`WearBundleSmokeTest.kt`) and the test of the engine's limits (`WearEngineLimitsTest.kt`), both on a device | `app/src/main/java/wearjs/shell/WearEngine.kt` and `app/src/androidTest/java/wearjs/shell/` (the C file is not written to a project) |
| `wearos/main/` | activity, runtime, bridge result types, render model and screen, icons, policy, snapshot, the request for the notification permission | `app/src/main/java/wearjs/shell/` |
| `wearos/debug/`, `wearos/release/` | the development channel and its release stand-in | `app/src/<variant>/java/wearjs/shell/` |
| `wearos/measure/` | the recorder of the measure build type and its JVM tests; `wearos/release/WearMeasure.kt` is the stand-in of the debug and release builds | `app/src/measure/…`, `app/src/testMeasure/…` |
| `wearos/test/`, `wearos/androidTest/` | JVM tests; the renderer's on-device tests (`RenderShellTest.kt`) and the starter app's interaction test (`RenderInteractionTest.kt`, app-owned and written once) | `app/src/test/…`, `app/src/androidTest/…` |
| `wearos/test/RenderTreeScreenshotTest.kt`, `wearos/screenshots/` | the renderer's screenshot tests and their reference images, a check of this repository (see below) | never written to a project |
| `wearos/app/` | the app-owned plugin file, written once | `app/src/main/java/wearjs/app/` |
| `wearos/res/` | theme, splash screen, launcher icon | `app/src/main/res/` |
| `wearos/phone/` | the manifest, the theme and the sample screen of the phone module of the phone link; its phone side is the plugin's (`native/android/` of `@wearjs/plugin-phone-link`) | `phone/src/main/` |
| `shared/` | `bootstrap.js` and the developer-tools transport      | `Resources/`, `app/src/main/assets/`, or embedded |

## Generated sources

These sources depend on the project and have no file here; the CLI
writes them whole:

- The constants file, `Sources/WearGenerated.swift` and
  `app/src/main/java/wearjs/shell/WearGenerated.kt`
  (`src/platforms/shell-constants.ts`): the bridge error codes
  (`BRIDGE_ERROR_CODES` of `@wearjs/core`) as an enum, the protocol versions
  (`WEAR_VERSIONS`), the normalised `network.allow` list, the plugins the
  project could enable and has not, and values of the enabled plugins. No
  other shell source holds a protocol number or one of these values.
- The plugin registry, `Sources/WearPlugins.swift` and
  `app/src/main/java/wearjs/shell/WearPlugins.kt`
  (`src/platforms/shell-registry.ts`): `registerWearPlugins(runtime)` calls
  `register` of every enabled plugin whose descriptor names its native type
  (`watchos.plugin`, `wearos.plugin`), in the order of the built-in table,
  and on watchOS `launchWearPlugins()` calls `launch()` of those that set
  `watchos.launch`. The runtime calls the registry before the app-owned
  `registerAppPlugins`; the app entry calls `launchWearPlugins()` when the
  process starts.
- The icon tables, `Sources/WearIconTable.swift` and
  `app/src/main/java/wearjs/shell/WearIconTable.kt`
  (`src/platforms/icon-table.ts`), which the renderers draw from, and the
  render-tree test payloads, `UnitTests/RenderTreeCases.swift` and
  `app/src/test/java/wearjs/shell/RenderTreeCases.kt`
  (`src/platforms/render-tree-cases.ts`), which the decoder and parser tests
  read.
- The shell fingerprint, `Sources/WearShellFingerprint.swift` (inside
  `#if DEBUG`) and `app/src/debug/java/wearjs/shell/WearShellFingerprint.kt`
  (debug source set only), written by `src/platforms/shell-fingerprint.ts`:
  a hash of every other managed file of the project. A development build
  sends it in its hello, and `wear dev` does not reload a script into an app
  built from another native project.

## Project files and plugin descriptors

Project files (`project.yml`, the manifests, the Gradle scripts, the
entitlements and privacy manifests, the asset catalogs, the ignore files)
are written by the TypeScript generators (`src/platforms/watchos.ts`,
`src/platforms/wearos.ts`). What a plugin adds to them comes from its
descriptor, `wear-plugin.json` in the plugin package, which the package
names in its package.json (`"wearjs": { "plugin": "./wear-plugin.json" }`).
`wear sync` finds the plugins among the project's `dependencies`
(`src/plugins/discover.ts`) and checks each descriptor
(`src/plugins/validate.ts`):

- `capabilities` and `config`: its keys in `wear.config.json`, which the
  configuration spec and type take, and the message when a key it needs is
  missing (`requiredWhen`, `requiredMessage`);
- `watchos`: `sources` and `tests` (copied to `Sources/` and `UnitTests/`),
  `infoPlist`, `backgroundModes`, `entitlements`, `privacy`;
- `wearos`: `sources`, `tests` and `resources` (copied to
  `app/src/main/java/wearjs/shell/`, `app/src/test/java/wearjs/shell/` and
  `app/src/main/res/`), `permissions`, `features`, `queries`, `components`
  (services and receivers), `dependencies`;
- `hostFeatures`: parts of the shell the CLI implements for one plugin
  (`companionApp`, `phoneModule`, `googleServices`, `backupExclusion`); the
  phone link's two read the phone sides from the plugin's `native/ios/` and
  `native/android/` by name.

A plugin package outside the built-in table is read the same way, turned
on under `plugins` in `wear.config.json`, and held to the rules of
`src/plugins/third-party.ts`; its files are copied as they are, without
directives or tokens, and its Kotlin sources go under the folder of the
package they declare.

A descriptor names its files as `native/<platform>/…` inside its package.
An entry applies when its plugin is on
and its `when` holds: a capability of the plugin, a configuration value, the
Wear OS target API level, or `not`, `all`, `any` of these. The shell's own
entries (`src/plugins/builtin/shell.ts`) come first in each list; the
plugins' follow in the order of `src/plugins/order.ts`, a table per list
that keeps the generated files as they were written by hand. A permission
two plugins declare is written once; a Gradle line two plugins declare is
written by each.

To change what a plugin adds to a project, change its `wear-plugin.json`,
run `pnpm reference` (the CLI embeds the capabilities and configuration keys
of the built-in descriptors in `src/plugins/builtin.generated.ts`, so it can
describe them without the package installed), run the golden spec, and add an
entry to the list's table in `order.ts` when the plugin contributes to a list
for the first time (`src/plugins/builtin.spec.ts` fails until it is there).

## Directives and tokens

A file is copied as it is, except for two kinds of markup, which never reach
a generated project:

- **Line directives** keep or drop lines by capability. A directive is a
  line of its own and is removed with its line:

  ```swift
  //#wear if health || notifications
  import WatchKit
  //#wear else
  // neither capability is on
  //#wear end
  ```

  The condition is one key, `!key`, or keys joined by `||`; blocks nest, so
  a block inside another needs both. XML files use `<!--#wear if key -->`.
  The keys are the capability keys of `wear.config.json` (`push` turns
  `notifications` on). A key the caller does not pass is an error. In a
  built-in plugin's files the keys are the plugin's own capabilities (the
  push parts of the notifications plugin).

- **Named tokens** `__WEAR_TOKEN_<NAME>__` are replaced with text computed in
  TypeScript: values the CLI also uses (routes, limits, environment names,
  the bridge version in `bootstrap.js`) and text generated from tables (the
  vectors of the Wear OS path icons). A token without a value is an error.
  In a built-in plugin's files a token stands for another file of the same
  plugin (the phone link's codec, `src/plugins/resolved.ts`).

A Kotlin file declares `package wearjs.shell` (or `wearjs.app`,
`wearjs.phone`) on its first line; the generators keep it. The watch app's
Android namespace is `wearjs.app`, whatever its application id, so a source
that uses a resource imports `wearjs.app.R`, and one that needs the
application id reads `context.packageName`.

## Plugins and the runtime

A plugin's native half is a file `Wear<Name>Plugin.swift` /
`Wear<Name>Plugin.kt` with `register(runtime)` (and on watchOS, where it
needs what the system hands the app outside the views, `launch()`), listed
in its descriptor's `sources` and named by `plugin`. It uses the runtime's
plugin API, the same one the app-owned `AppPlugins` files use:
`registerPlugin`, `emitPluginEvent`, `onScriptReset`, `onPhase`,
`networkViolation`; on Wear OS also `onShutdown`, `onKeyDown`, `onIntent`,
`requestPermissions`, `context`, `activity` and `log`. A Wear OS plugin whose
foreground service has a notification asks for the permission to show it with
`WearPermissions.askForNotifications(runtime)`, once per install. On watchOS, hooks for
the app delegate go to `WearAppEvents` in `launch()`. `WearRuntime`, the app
entry and the activity hold no plugin code and no capability directive.

## Screenshots of the Wear OS renderer

`wearos/test/RenderTreeScreenshotTest.kt` draws the render-tree screen on
the JVM: Robolectric runs Compose with the platform's native graphics, and
Roborazzi compares each screen with its reference image in
`wearos/screenshots/`, the setup of the screenshot tests in the Wear OS
documentation (developer.android.com/training/wearables/compose/screen-size).
The images check this renderer, which an app cannot change, so a generated
project never has the test, the images or their Gradle setup, and the npm
package leaves them out. `scripts/screenshots-wearos.mjs` runs them in a
scratch project: it makes the starter project with the wearos platform
(or syncs one made by `wear init`), adds the Roborazzi Gradle plugin, the
test dependencies of the debug unit tests, `roborazzi.test.verify=true`,
the test and the images (`src/platforms/wearos-screenshots.ts`) to that
project only, and runs `./gradlew testDebugUnitTest` on the test, which
compares and fails on a difference:

```sh
pnpm build
node packages/cli/scripts/screenshots-wearos.mjs <scratch folder>
```

It needs Gradle and an Android SDK, as `wear build` does; the first run
downloads Robolectric, its native graphics and its Android runtime (about
350 MB).

The screens are small payloads in the test, one to four nodes each so that
every node is on the screen: each node type on a 192 dp round watch, a
192 dp square one and a 226 dp round one, a large screen (480 px at
340 dpi) (`round-<name>.png`, `square-<name>.png`,
`large-round-<name>.png`), and on the 192 dp round one the dimmed screen with and without a low-bit display, a list scrolled
under the time and one restored past its first item, a right-to-left
layout, a paragraph that reads against the layout direction in each
direction and a font scale of 1.24. An image
node draws its placeholder: a unit test has no app assets. A screen drawn
again on the same host is the
same to the byte; the test lets 0.1 % of the pixels differ, for the edges
of glyphs drawn on another host.

After an intended change of `RenderTreeScreen.kt` or of the test, record the
images with `--record`: the script draws every screen and replaces the
images in `wearos/screenshots/` with them (an image the test no longer draws
goes). Look at each one before the change is committed, then rewrite the
golden maps (below). A failed comparison names its image in
`platforms/wearos/app/build/outputs/roborazzi/` of the scratch project
(`<name>_compare.png`: the reference, the new screen and the changed pixels
side by side); the report is `app/build/reports/roborazzi/debug/index.html`
there.

## Changing a file

Edit the file here, then run `npx vitest run --project cli shell-golden`:
the golden spec compares the SHA-256 of every generated file, for a matrix of
configurations, with the maps in `src/__golden__/`. A change to generated
output is rewritten on purpose with `UPDATE_GOLDEN=1` and reviewed in the
diff of the maps. Either way, compile a regenerated project afterwards (step
4 of the workflow in `CONTRIBUTING.md`).

The watchOS sources that need Foundation alone (the decoder, the render
model, the policy, the snapshot) are also built and tested on the Mac with
Swift Package Manager, without a simulator:
`npx vitest run --project cli watchos-host` writes them as a default
project gets them, with the shell's unit tests, into the package of
`../host-tests/watchos/` and runs `swift test`. The spec lists the sources it
leaves out and why.
