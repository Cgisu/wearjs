# Shell sources

The Swift, Kotlin, C, JavaScript and resource files the CLI writes into a
generated watchOS or Wear OS project. `src/platforms/*.ts` reads them through
`src/platforms/native-files.ts` and decides which ones a project gets and
where they go; the files themselves are the code.

## Layout

| Folder | Contents | Generated as |
| ------ | -------- | ------------ |
| `watchos/Sources/` | app entry, runtime, render model and view, policy, snapshot, development channel, the C shim and bridging header | `Sources/` |
| `watchos/Native/`, `watchos/UITests/` | the app-owned plugin file and interaction test, written once | `Native/`, `UITests/` |
| `watchos/UnitTests/` | decoder and policy tests | `UnitTests/` |
| `watchos/Companion/` | the iPhone side of the phone link and the sample iPhone app | `Companion/` |
| `wearos/main/` | activity, runtime, render model and screen, icons, policy, snapshot | `app/src/main/java/wearjs/shell/` |
| `wearos/debug/`, `wearos/release/` | the development channel and its release stand-in | `app/src/<variant>/java/wearjs/shell/` |
| `wearos/test/`, `wearos/androidTest/` | JVM tests and the on-device interaction test | `app/src/test/…`, `app/src/androidTest/…` |
| `wearos/app/` | the app-owned plugin file, written once | `app/src/main/java/wearjs/app/` |
| `wearos/res/` | theme, splash screen, launcher icon | `app/src/main/res/` |
| `wearos/phone/` | the phone module of the phone link | `phone/src/main/` |
| `shared/` | `bootstrap.js` and the developer-tools transport, both engines | `Resources/`, `app/src/main/assets/`, or embedded |
| `plugins/<name>/watchos/`, `plugins/<name>/wearos/` | each plugin's sources, tests (`tests/`) and resources (`res/`), generated only with its capability | as above |

Project files (`project.yml`, the manifests, the Gradle scripts, the
entitlements and privacy manifests) are written by the TypeScript
generators, from the configuration.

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
  `notifications` on). A key the caller does not pass is an error.

- **Named tokens** `__WEAR_TOKEN_<NAME>__` are replaced with text computed in
  TypeScript: values the CLI also uses (routes, limits, environment names),
  text generated from tables (icons, error codes, render-tree test cases),
  and values of the configuration (the application id, the network allow
  list). A token without a value is an error.

A Kotlin file declares `package wearjs.shell` (or `wearjs.app`,
`wearjs.phone`) on its first line; the generators keep it.

## Changing a file

Edit the file here, then run `npx jest --selectProjects cli -- shell-golden`:
the golden spec compares the SHA-256 of every generated file, for a matrix of
configurations, with the maps in `src/__golden__/`. A change to generated
output is rewritten on purpose with `UPDATE_GOLDEN=1` and reviewed in the
diff of the maps. Either way, compile a regenerated project afterwards (step
4 of the workflow in `CONTRIBUTING.md`).
