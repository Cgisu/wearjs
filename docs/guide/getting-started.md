# Getting started

wear.js is a JavaScript runtime for smartwatch apps. An app's logic and a declarative screen description (the Glance UI) are written in JavaScript; a shell for each platform runs that code in an embedded engine and draws the screens with the platform's native toolkit, SwiftUI on Apple watchOS and Compose on Google Wear OS. These platforms provide no web view or general-purpose JavaScript engine to apps, so the shells bundle QuickJS.

The packages are on npm as an alpha, under the tag `next`, and the commands below install them with `@next`. Inside this repository, build the workspace (`pnpm install`, then `pnpm build`) and run the CLI from `packages/cli/bin/wear.js`. See [ROADMAP.md](../../ROADMAP.md) for what has to be true before 1.0.

## Requirements

`wear doctor` checks the tools in the first rows of this table and prints how to get a missing one. It does not check for simulators, emulators, or paired watches; `wear devices` lists those.

| For                | Needs                                                                                                          | Where it comes from                                                                              |
| ------------------ | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| The CLI            | Node.js 22 or later                                                                                            | [nodejs.org](https://nodejs.org)                                                                 |
| watchOS builds     | `xcodebuild`                                                                                                   | Xcode, [developer.apple.com/xcode](https://developer.apple.com/xcode/)                           |
| watchOS builds     | `xcodegen`, which turns the generated `project.yml` into an Xcode project                                      | `brew install xcodegen`                                                                          |
| Wear OS builds     | `gradle` 9.6 or later, unless the project has a Gradle wrapper                                                 | [gradle.org/install](https://gradle.org/install) or Android Studio                               |
| Wear OS installs   | `adb`                                                                                                          | Android SDK platform-tools, [developer.android.com/studio](https://developer.android.com/studio) |
| Running            | A watchOS simulator runtime, or a Wear OS emulator or watch that `adb devices` lists                           | Xcode: Settings > Components. Android Studio: Device Manager                                     |
| Running on a watch | Xcode 15 or later for `devicectl`, a paired Apple Watch with Developer Mode on, and an Apple Developer team id | See [Running on an Apple Watch](#running-on-an-apple-watch)                                      |

The generated projects target watchOS 9 or later and Wear OS 3 or later (API level 30). Native builds stop before they start when less than 4 GB of disk is free, and on a Mac with 8 GB of memory or less the Xcode build uses two parallel jobs. The vendor documentation for watchOS and Wear OS is at [developer.apple.com/documentation/watchos-apps](https://developer.apple.com/documentation/watchos-apps) and [developer.android.com/training/wearables](https://developer.android.com/training/wearables/get-started/creating).

## Create a project

```sh
npm create wear@next my-app
cd my-app
npm run dev
```

`create-wear` makes the directory `my-app` (a new one, or an empty one that exists). In a terminal it asks, in this order, for the folder, the app name, the app id, the language, the watches, the plugins, and whether to install the dependencies; Enter takes the answer it shows. It then writes the project files, installs the dependencies, generates the project of each chosen watch under `platforms/`, checks the toolchains those watches need, and prints the commands to run next. Ctrl+C stops it; it says which files it had already written.

Every question has a flag, and a question its flag answers is not asked. npm passes flags to the initializer after `--`:

```sh
npm create wear@next my-app -- --name "My Watch App" --id com.example.mywatchapp
npm create wear@next my-app -- --javascript --platforms wearos --plugins haptics,health
npm create wear@next my-app -- --yes --no-install
```

| Flag                 | Answers                                                                                                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `--name <name>`      | The app name. Default: the directory name, as words. `--app-name` is the same flag.                                             |
| `--id <id>`          | A reverse-DNS id. Default: `com.example.` and the directory name. `--app-id` is the same flag.                                  |
| `--javascript`       | Write `app/app.js` and leave out TypeScript. Default: TypeScript.                                                               |
| `--platforms <list>` | `watchos`, `wearos`, or `none`, separated by commas. Default: `watchos,wearos`.                                                 |
| `--plugins <list>`   | Plugin names, such as `haptics`, `health`, or `sign-in`, or `none`. Default: `haptics,storage`.                                 |
| `--install`          | Install the dependencies with the package manager that runs the initializer. This is the default; `--no-install` leaves it out. |
| `--yes`              | Take the default answer of every question that no flag answers.                                                                 |

When the output is not a terminal, or `CI` is set, `create-wear` asks nothing and takes the default of every answer a flag does not give: it installs the dependencies and generates the projects of `watchos` and `wearos`. The directory argument is then required. `--no-install` leaves the install out, and `--platforms` names the watches, or `none`:

```sh
npm create wear@next my-app -- --no-install --platforms none
```

The project of a watch needs the installed plugin packages: the CLI reads their native code from `node_modules`. Without the install and with at least one plugin, as with `--yes --no-install`, `create-wear` generates no watch project, and its closing lines name `npm install` and then `npx wear add watchos` and `npx wear add wearos` for the chosen watches.

A chosen plugin becomes a dependency in `package.json` and its capability is turned on in `wear.config.json`. The health, motion, location, and sessions plugins need texts that only you can write (the permission prompts of watchOS, the session texts): `create-wear` adds the package, leaves the capability off, and its closing lines name the keys of `wear.config.json` to set before you set the capability to `true`. Until then `wear doctor` reports the plugin (see [Plugins](plugins.md)). A key under `watchos` is not asked for when the watches you chose do not include watchOS: with `--platforms wearos` the health, motion, and location plugins are turned on, and sessions stays off only for its Wear OS text (`wearos.sessionDescription`). `wear add watchos` asks for those keys later. `create-wear` stops with a message when the directory is not empty or the id is not reverse-DNS, and it creates nothing in those cases.

| File                  | Content                                                                                                                                                                                                                           |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json`        | The `@wearjs/core`, `@wearjs/ui`, and `@wearjs/wearx` dependencies and the chosen plugins, `@wearjs/cli`, `@wearjs/testing` and `typescript` as development dependencies, and the scripts `dev`, `sync`, `test`, and `typecheck`. |
| `wear.config.json`    | The app name and id, and the app directory (see [Configuration](configuration.md)).                                                                                                                                               |
| `app/app.ts`          | The starter app with [typed routes](app-model.md#typed-routes).                                                                                                                                                                   |
| `app/app.scenario.ts` | A scenario of the starter app, which `npm test` runs with `wear test` ([Testing](testing.md)).                                                                                                                                    |
| `tsconfig.json`       | The configuration `npm run typecheck` uses.                                                                                                                                                                                       |
| `.gitignore`          | `node_modules/`, `/.wear/` (the recordings of `wear dev --record`), `.DS_Store`, and `*.log`.                                                                                                                                     |
| `README.md`           | The commands of the project.                                                                                                                                                                                                      |

A project made with `--javascript` has `app/app.js` and `app/app.scenario.js`, and no `tsconfig.json`, no `typecheck` script, and no `typescript` dependency. The next steps are the ones in the sections below: `npm run dev` for the browser preview, `npm run sync` to bundle the app into the watch projects, `npm test` to run the scenarios of the app on Node, and `npx wear add watchos` or `npx wear add wearos` for a watch that was not chosen.

## Install

To add wear.js to a folder that already exists, install the CLI as a development dependency, and the runtime packages as dependencies. `@wearjs/wearx`, the state management, is a package of its own that `@wearjs/ui` does not need; install it for the stores of [State with wearx](state.md), as a new project does. Install the CLI before running `npx wear`: the bare name `wear` on npm belongs to an unrelated package.

```sh
npm install --save-dev @wearjs/cli@next
npm install @wearjs/core@next @wearjs/ui@next @wearjs/wearx@next
```

Each plugin is a separate package, `@wearjs/plugin-<name>`, installed when the app uses it, for example `npm install @wearjs/plugin-haptics@next`. [Plugins](plugins.md) describes them.

## Initialize a project in the current folder

```sh
npx wear init "My Watch App" com.example.mywatchapp
```

`wear init <appName> <appId>` writes three files in the current folder and nothing else. It stops if `wear.config.json` already exists.

| File                  | Content                                                                                                                                          |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `wear.config.json`    | The app name and id, the app directory, and a `$schema` key that points editors at the JSON Schema (see [Configuration](configuration.md)).      |
| `app/app.js`          | A starter app: a home screen with a metric, a progress ring, and a list, and a detail screen that receives the chosen item as a route parameter. |
| `app/app.scenario.js` | A scenario of the starter app for `wear test`, which needs `@wearjs/testing` installed ([Testing](testing.md)).                                  |

`--app-dir <dir>` puts the source somewhere other than `app`. The entry is `<appDir>/app.js` or `<appDir>/app.ts`; `wear sync` and `wear dev` stop with a message when neither exists, and when both do ([A TypeScript app](#a-typescript-app)).

## A TypeScript app

```sh
npx wear init "My Watch App" com.example.mywatchapp --typescript
```

`--typescript` writes the starter as `app/app.ts`, with typed routes, and a `tsconfig.json`. When the folder has no `package.json` it also writes one, with the dependencies, the scripts `dev`, `sync`, `test`, and `typecheck`, and `typescript` and `@wearjs/testing` as development dependencies; an existing `package.json` is left as it is, and the command prints what to add. The scenario beside it is `app/app.scenario.ts`. Files that exist are never overwritten, and an app that already has `app.js` is given neither an `app.ts` nor a scenario.

An app may have `<appDir>/app.ts` instead of `<appDir>/app.js`, whichever way the project was made. `wear dev`, `wear sync`, `wear build`, and `wear run` treat the two the same. The CLI does not check types: the bundler removes them, and type errors do not stop a build or a reload. Run your own `tsc` for that, which is what `npm run typecheck` does (`tsc --noEmit` with the project's `tsconfig.json`). Other files of the app may be `.ts` too; only the entry's name is fixed. Source positions in errors, and the editor a click opens, name the `.ts` file and its line.

The `tsconfig.json` that `wear init --typescript` writes uses `moduleResolution` `Bundler`, strict checking, and the `DOM` library for the `console`, timer, and `fetch` declarations that the watch engines also provide. It does not describe the engines' limits ([What the watch engines support](engines.md)).

```json wear.config.json
{
  "$schema": "./node_modules/@wearjs/cli/schema/wear.config.schema.json",
  "appId": "com.example.mywatchapp",
  "appName": "My Watch App",
  "appDir": "app"
}
```

## See it in a browser

```sh
npx wear dev
```

`wear dev` bundles the app and serves a page on `http://127.0.0.1:5180/` (`--port` changes the port, `--open` opens the page). The page draws the app inside a watchOS or Wear OS frame, rebuilds and reloads when a source file changes, shows build errors over the preview while the last working build keeps running, and has an inspector next to the preview with the render tree, state, navigation, bridge calls, console, and performance figures. Taps in the preview run the app's handlers. [Developer tools](developer-tools.md) describes the page.

The preview runs in the browser's JavaScript engine. Plugins use their development fallbacks, and the layout, the limits of the watch engines, and device APIs are only exercised on a simulator, an emulator, or a watch.

## Add the native projects

```sh
npx wear add watchos
npx wear add wearos
```

`wear add <platform>` writes `platforms/watchos` or `platforms/wearos`. It stops when the folder exists. The projects are managed by the CLI: `wear sync` regenerates them when the CLI or `wear.config.json` changes what they contain, and lists the files it manages, with a SHA-256 hash of each, in `platforms/<name>/.wear/generated.json`. It never overwrites the files that belong to the app: the two for your own native code, the sample screen of the phone app that the phone link adds, the files that add settings to the native projects (see [Plugins](plugins.md#writing-a-native-plugin)), and the interaction tests of the starter app (`UITests/RenderInteractionUITests.swift`, `app/src/androidTest/java/wearjs/shell/RenderInteractionTest.kt`), which drive its screens and are yours to change or remove. The renderers' own tests (`UITests/RenderShellUITests.swift`, `app/src/androidTest/java/wearjs/shell/RenderShellTest.kt`) and the other tests of the shells are generated files like the shells' sources. Change the configuration and run `wear sync`; do not edit generated files. A generated file whose content no longer matches its recorded hash was edited by hand: `wear sync` keeps that version in `platforms/<name>/.wear/orig/<path>`, which the generated `.gitignore` excludes, names it in a warning, and writes the generated file. A project last synced by a newer CLI than the one running is synced with a warning.

On Wear OS the project pins Gradle 9.8.1 and the SHA-256 checksum of its distribution in `gradle/wrapper/gradle-wrapper.properties`; the wrapper scripts are not generated. The first `wear build wearos` or `wear run wearos` creates them with the system Gradle (`gradle wrapper`), at the pinned version and checksum, and every build runs the wrapper. Commit `gradlew`, `gradlew.bat` and `gradle/wrapper/gradle-wrapper.jar`.

## Sync, build, run

```sh
npx wear sync
npx wear run watchos
npx wear run wearos
```

- `wear sync [platform]` bundles the app and copies it into the added platforms, refreshing the generated shell first. [What the watch engines support](engines.md) describes the bundle.
- `wear build <platform>` syncs and then builds with the vendor tool (`xcodebuild`, or the Gradle wrapper: `./gradlew`, and `gradlew.bat` on Windows, which the CLI starts through `cmd.exe` with each argument checked and quoted; a Wear OS project without the wrapper first gets it from the system `gradle`). watchOS builds need macOS with Xcode: `wear build`, `wear run` and `wear open` for watchOS stop at once on another system, and `wear sync watchos` works everywhere.
- `wear run <platform>` syncs, builds, and launches. On watchOS it boots a watch simulator when none is booted, installs the app, and launches it. On Wear OS it needs a device or emulator that `adb devices` lists, and fails with "No Wear OS device or emulator connected" otherwise; with more than one attached it uses an emulator, or the first device, and names it with `adb -s <serial>` in every step.
- `wear open <platform>` generates the Xcode project and opens it, or opens the Wear OS project in Android Studio (on macOS; elsewhere it opens the folder).
- `wear devices` lists watches, simulators, and emulators with their readiness; `wear devices --json` prints the same list as a JSON array.

`--dev` on `sync`, `build`, and `run` produces a development bundle with the developer-tools hook enabled, which is not minified. Release bundles are minified.

## What the commands print

`npm create wear@next` and `wear init` start with a banner: the logo, the name, the version, and the one-line description. The other commands start with one line that names the command and the version. In a terminal each result line starts with a symbol: ✔ for done, ▲ for something that needs attention, ✖ for a failure. A command that stops says which command stopped, the message, and the fix when there is one.

When the output is not a terminal, or the `CI` environment variable is set, nothing is coloured, the banner is one line, `npm create wear@next` asks nothing, and each result line starts with a word instead: `ok`, `warn`, `error`, or `step`. `--no-banner`, or `WEAR_NO_BANNER=1`, prints the name as text instead of the banner and the name line, which a screen reader reads as words. `--no-color`, or `NO_COLOR` set to any value, turns colour off. A terminal whose locale is not UTF-8 gets ASCII symbols. `wear --version` prints the version alone, and the `--json` options print JSON alone.

## Running on an Apple Watch

A real watch needs a one-time setup that the CLI cannot do for you.

1. Pair the watch with the Mac for development. In Xcode choose Product > Destination > Manage Devices, then `+` > Pair Nearby Device.
2. Turn Developer Mode on, in Settings > Privacy & Security on both the iPhone and the watch ([Apple: enabling Developer Mode](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device)). It takes effect after the restart and the confirmation on the device.
3. Put your Apple Developer team id in `wear.config.json`. The CLI never picks a team on its own. The id is shown in Xcode > Settings > Accounts and at developer.apple.com under Account > Membership.

```json wear.config.json fragment
{ "watchos": { "teamId": "ABCDE12345" } }
```

```sh
npx wear devices
npx wear run watchos --device
```

`--device` builds the app signed with that team, registers the watch with the team when needed, installs it with `devicectl`, and launches it. `--device <name>` picks a watch by part of its name, and `--device <identifier>` the watch with exactly that identifier: the one `wear devices` prints in parentheses, or the hardware UDID. `wear sync` writes the team into the generated Xcode project, so building from Xcode signs with it too. Each missing prerequisite fails with the step to take; [Troubleshooting](troubleshooting.md) lists the messages.

`wear run wearos --device` does the same on a physical Wear OS watch that `adb` lists, after the watch is paired with `adb pair` over wireless debugging ([Android: debugging a Wear OS app](https://developer.android.com/training/wearables/get-started/debugging)). It never picks an emulator.

What has and has not been verified on physical hardware is tracked in [ROADMAP.md](../../ROADMAP.md): taps, scrolling with the crown, haptics, storage, `fetch` over the watch's own network, timers with the wrist down and a session of five minutes have run on an Apple Watch and on a Wear OS watch. With the wrist down, timers go on while the app is on the always-on display, and during the first hour of a [session](../plugins/sessions.md). The checks that remain are listed there.

## Update to a new release

Read the [changelog](../../CHANGELOG.md) first: before 1.0 a release can contain breaking changes, listed under "Breaking" with what to change in an app. Then update the packages and the native projects:

```sh
npm update
npx wear sync
```

`npm update` moves each dependency of the project to a newer version that its range in `package.json` allows. A new project has ranges such as `^0.2.0-alpha.1`, which allow the later versions of 0.2, pre-releases of `0.2.0` included, and not 0.3. A package whose version is written without a range stays where it is. For a version outside the range, install each `@wearjs` package of the project again with `@next`, as in [Install](#install).

`wear sync` then generates the files of the native projects that the new version changes, and bundles the app. Every `@wearjs` package of a project has to be the same version; when they differ, `wear sync` stops and prints the install command that makes them equal ([Troubleshooting](troubleshooting.md#the-wearjs-packages-have-different-versions)).

## What the version numbers cover

From 1.0 the packages follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html), and all `@wearjs` packages and `create-wear` are released with one number: a patch release fixes, a minor release adds, and a major release may break what this section lists as covered. Before 1.0 any release can break it.

Covered:

- **The JavaScript API of the packages:** what the entry points named in a package's `exports` export and their types, as the [API reference](../README.md#references), the package references and this guide describe them, the plugins' methods, events and permissions included. The codes of errors are covered; the wording of a message is not.
- **The CLI:** the commands, their arguments and options, whether a command succeeds or fails, and the output of `--json`. A minor release can add fields to that output.
- **`wear.config.json`:** its keys, their meaning and their defaults, except the defaults for SDK and system versions (last point below).
- **Native code of your own:** the handler API that [Writing a native plugin](plugins.md#writing-a-native-plugin) describes, and the format of `wear-plugin.json`. `wear sync` never writes the app-owned files again.

Not covered:

- **Generated files.** `wear sync` may rewrite, add or remove every file listed in `platforms/<name>/.wear/generated.json` in any release, a patch included. That holds for their names and contents, the versions of Gradle, Kotlin and the libraries they use, and the Swift and Kotlin declarations the guide does not describe.
- **How a screen looks:** the exact sizes, colours and positions the renderers, the preview and the inspector draw, and which version of the bundled engine runs the app.
- **Text for people:** log lines, messages, and command output without `--json`.
- **Internals:** a file of a package that `exports` does not name, and globals whose names start with `__`, other than `__WEAR_DEV__`.
- **What vendors and stores require:** a minor release can need a newer Xcode, JDK or Android SDK, target a newer SDK version, or raise the minimum watchOS or Wear OS version, when a vendor or a store asks for it. The changelog names it. Ending support for a Node.js version takes a major release.

The protocols between the parts of an app have version numbers of their own, `WEAR_VERSIONS` in `@wearjs/core`: the bridge between the script and the native shell (`bridge`), the render payload (`schema`), and the developer-tools stream (`devtools`). They count changes and do not follow Semantic Versioning. Two sides work together only when their numbers are equal: a shell of another bridge or schema version shows the [mismatch screen](troubleshooting.md#the-shell-and-the-engine) instead of the app, and the tools do not read a session of another developer-tools version. An addition that the other side can ignore leaves the number as it is.

A patch release never changes one of these numbers, so from 1.0 packages that differ in the patch version work together, and `wear doctor` reports them with a note only. A minor release can change them. It then needs the same steps as every update: one version of every `@wearjs` package, `wear sync`, and a new build of the app. An app that is installed already keeps working, because its script and its shell were built together.

## Next

- [The app model](app-model.md) explains screens, state, and navigation.
- [Tutorial: a workout tracker](tutorial.md) builds a complete app.
- [`examples/tempo`](../../examples/tempo/README.md), the showcase app, uses typed routes, guards, stores, a theme changed at run time, and seven plugins together.
