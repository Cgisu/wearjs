# Security

This page is for the author of a watch app. It lists what the runtime enforces, what it does not, and what stays with the author. The control list and the way to report a vulnerability are in [SECURITY.md](../../SECURITY.md). Nothing here is a guarantee about a device that is compromised.

## What runs where

- The app is one script, bundled by `wear sync` from `<appDir>/app.js` or `<appDir>/app.ts` and everything it imports, and copied into each platform project as a file (`platforms/watchos/app/app.js`, `platforms/wearos/app/src/main/assets/app/app.js`). A release build of each shell loads only that script; a debug build launched with its development channel can also load one from the development machine ([The development channel](#the-development-channel)). No function of the shells downloads code, but both engines have `eval` and `Function`: text that the script hands to them runs as script, so text from the network must never reach them ([Engines](engines.md#execution-limits)).
- Release bundles define `__WEAR_DEV__` as `false`, so the developer-tools hook and the code that only development builds take are removed, from the script QuickJS loads and from the one lowered to ES5 for Rhino ([Engines](engines.md#the-bundle-pipeline)).
- The script is the author's own code. It handles untrusted data (network responses, phone messages), and nothing in the runtime inspects that data for it.

## What the engines prevent

- **No host-language APIs.** The script scope of a Wear OS shell that runs Rhino is its safe standard scope (`initSafeStandardObjects`), which leaves out `java`, `Packages` and `getClass`, and every engine context has a class shutter that hides all Java classes from scripts. Without the shutter, Rhino hands a caught error the Java exception behind it (`e.javaException`, `e.rhinoException`), a Java object a script could call methods on. QuickJS, on watchOS and by default on Wear OS, is built without its own library of system functions (`quickjs-libc`, the `std` and `os` modules), so its script has the standard globals and the globals the shells define ([Engines](engines.md#globals-the-shells-define)). Device functions go through the plugin bridge.
- **Execution time.** An entry into the script (its startup, and each call the shell makes into it) that runs longer than 10 seconds is aborted in both engines, and the runtime stays usable.
- **Memory.** QuickJS, on watchOS and in a Wear OS shell that runs it, has a heap of its own capped at 64 MB. Rhino keeps the script's objects in the app's Java heap and stops an entry that takes that heap above three quarters of what the device allows.
- **Recursion.** Deep recursion of script functions fails as an error the script can catch in both engines instead of ending the process. QuickJS runs on a thread with a 4 MiB stack and stops at 3 MiB, on watchOS and on Wear OS; Rhino allows 10,000 nested calls.
- **Nested data.** `JSON.parse` of deeply nested data from the network does not end the process in either engine. In QuickJS it throws a `SyntaxError` the script can catch. In Rhino it runs out of the thread's stack inside the engine's parser, as other recursion inside the engine's own code can: the shell ends that call before the script's `catch` is reached, logs the failure in debug builds, and the app keeps working.

The limits are listed with their messages in [Engines](engines.md#execution-limits).

## Network policy

`fetch` is checked by the shell before a request is sent. Release builds reach HTTPS URLs only, and the check is applied to every redirect hop. A URL, or a redirect's `Location`, with a backslash before its path or with a user name or password is refused, because URL parsers disagree on the host of such a URL. A request follows at most five redirects, stops sending the `Authorization`, `Cookie` and `Proxy-Authorization` headers the script set once a redirect leaves the origin (scheme, host or port) of the hop before it, and fails after 30 seconds without data. `fetch` keeps no cookies and no response cache between requests or launches. Debug builds also allow plain HTTP to `localhost`, `127.0.0.1` and `::1`, and on Wear OS to `10.0.2.2`, the address at which an emulator reaches the development machine, which on a physical watch can be an address of the local network. A debug build is the Debug configuration on watchOS, and on Wear OS an installed app whose debuggable flag is set, read when the app runs. The policy covers `fetch` and the authorization URL of a web sign-in; the pages that a web sign-in shows after that URL, on the watch or on Wear OS on the phone, are not checked. With `network.allow` set, only the listed hosts can be reached; without it, any HTTPS host can be.

```json wear.config.json fragment
{ "network": { "allow": ["api.example.com", "*.example.org"] } }
```

A wildcard `*.example.org` matches subdomains and not `example.org` itself. List the hosts the app uses and no more, including the sign-in page of an OAuth provider: with the list set, `SignIn.signInWithWeb` refuses an authorization URL whose host it does not allow. A response body over 8 MB rejects the `fetch`, so a large or endless answer cannot exhaust the watch's memory. `wear doctor` warns when the list is missing, and when a wildcard covers a whole top-level domain such as `*.com`. It cannot tell that `*.co.uk` is broad, because that needs a public-suffix list. A blocked request rejects the `fetch` promise ([Configuration](configuration.md#network-policy)).

## Capabilities

A native handler, and the permission or manifest entry it needs, is generated only for an enabled capability whose plugin package is a dependency of the project. A call to a plugin whose capability is off fails; it does not fall back to anything. The defaults of `haptics` and `storage` hold only when their packages are dependencies. The app's own native code (`Native/AppPlugins.swift` on watchOS, `AppPlugins.kt` in the `wearjs.app` package on Wear OS) registers its handlers after the built-in ones, and a handler it registers under the name of a built-in plugin replaces that plugin's handler; that code, like the native code of a plugin package, runs with all the rights of the app.

| Capability                   | Default | What it adds to the generated projects                                                                                                                                                                                                                                                    |
| ---------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `capabilities.haptics`       | `true`  | The haptics handler; on Wear OS also the `VIBRATE` permission.                                                                                                                                                                                                                            |
| `capabilities.storage`       | `true`  | The storage handler; on watchOS the UserDefaults entry in the privacy manifest.                                                                                                                                                                                                           |
| `capabilities.health`        | `false` | The health handler with HealthKit (entitlement, usage descriptions, the workout-processing background mode, and the audio one when haptics or speech is on) on watchOS and Health Services (dependency, workout service, permissions for the target API) on Wear OS.                      |
| `capabilities.secureStorage` | `false` | The secure-storage handler; on Wear OS also the backup rules that exclude its values file.                                                                                                                                                                                                |
| `capabilities.phoneLink`     | `false` | The phone-link handler. On watchOS the iOS container becomes a companion iPhone app with a privacy manifest of its own; on Wear OS a `phone` module with the same application id, the Data Layer library, and an exported listener service that the system binds for Data Layer messages. |
| `capabilities.notifications` | `false` | The notifications handler. On watchOS the time-sensitive notifications entitlement and the UserDefaults entry in the privacy manifest; on Wear OS the `POST_NOTIFICATIONS` and `RECEIVE_BOOT_COMPLETED` permissions, two receivers that are not exported, and a notification icon.        |
| `capabilities.push`          | `false` | Turns on `notifications`. On watchOS the `aps-environment` entitlement; on Wear OS the Firebase Messaging library, a push service that is not exported, the Google services Gradle plugin and the copy of `google-services.json`.                                                         |
| `capabilities.sessions`      | `false` | The sessions handler. On watchOS the background mode of `watchos.sessionType`; on Wear OS a foreground service of the `specialUse` type and an alarm receiver, neither exported, the notification and foreground-service permissions, and the ongoing-activity library.                   |
| `capabilities.motion`        | `false` | The motion handler. On watchOS `NSMotionUsageDescription` and the system boot time entry in the privacy manifest; on Wear OS the `ACTIVITY_RECOGNITION` permission.                                                                                                                       |
| `capabilities.location`      | `false` | The location handler. On watchOS `NSLocationWhenInUseUsageDescription`; on Wear OS the fine and coarse location permissions, the location hardware features as not required, and the fused location provider library.                                                                     |
| `capabilities.buttons`       | `false` | The buttons handler, and nothing else: the Wear OS shell declares the input library itself, and watchOS gives apps no hardware buttons.                                                                                                                                                   |
| `capabilities.speech`        | `false` | The speech handler; on Wear OS also the query for the text-to-speech service in the manifest.                                                                                                                                                                                             |
| `capabilities.signIn`        | `false` | The sign-in handler. On watchOS the Sign in with Apple entitlement when `watchos.signInWithApple` is `true`; on Wear OS the Credential Manager, Google ID and phone interaction libraries.                                                                                                |
| `capabilities.attestation`   | `false` | The attestation handler; on Wear OS also the Play Integrity library.                                                                                                                                                                                                                      |

Turn off what the app does not use. The plugins are covered in [Plugins](plugins.md#capabilities).

A plugin package outside the built-in table follows a rule of its own ([Plugin packages](plugins.md#plugin-packages)):

1. Only the project's own `dependencies` are read; `devDependencies` and the dependencies of a dependency are not.
2. A package adds nothing until `wear.config.json` turns it on by its exact name, `"plugins": { "<package>": { "enabled": true } }`; installing it is not enough.
3. The CLI reads the package's `wear-plugin.json` as data and copies the files it names, which must lie inside the package. It runs no code of the package. The native sources and the Gradle libraries are code that runs when the app is built and when it runs: that is what a native plugin is, and turning it on is the decision to accept it.
4. The descriptor has no field that reaches the engine, the network policy, the development channel or the release checks, and none for Gradle, XcodeGen or manifest text. What it can add is a list of entries: on watchOS Info.plist keys, background modes, entitlements and entries of the privacy manifest; on Wear OS permissions, hardware features, package queries, components (an exported one needs an intent filter), resources, Gradle libraries at exact versions and Maven repositories over HTTPS. Its handler is reached only through the bridge, like a built-in one.
5. What an enabled package adds is recorded in `wear-plugins.lock.json`, a file to commit, with the SHA-256 of each of its files. `wear sync` prints each change of the record, `wear sync --check` reports one, and `wear build --release` stops while the record is out of date or, in a git repository, git does not track it ([The lock file](plugins.md#the-lock-file)).

## Health data on the stores

Reading heart rate, steps, or energy makes the app a health and fitness app in App Store Connect and in Play Console, whatever it does with the numbers. What to declare, in plain words:

- **App Store Connect.** Apple counts data as collected when it is sent off the device; data that is processed only on the watch is not collected and needs no disclosure. If the app sends health and fitness data to a server, say so in the privacy answers, with what it is used for. Both usage descriptions in `wear.config.json` have to say, in the user's terms, what is read and what is saved, because the permission prompt shows them and App Review compares them with what the app does. Apple's rules for apps that use HealthKit apply: do not use the data for advertising, and do not store it in iCloud. Archive and upload with a team set in `watchos.teamId`, because the HealthKit entitlement needs a provisioning profile that includes the HealthKit capability.
- **Google Play.** Complete the health apps declaration in Play Console, and the Data safety form for the heart rate and fitness data that leaves the watch. An app that targets API 36 or higher, the default, asks for `READ_HEART_RATE` on watches with API 36 or higher and for `BODY_SENSORS` on earlier ones; an app that targets a lower level asks for `BODY_SENSORS`. The foreground service type `health` is declared in the manifest, and Play Console asks what the foreground service is for: it keeps a workout running with the screen off.
- **Both.** Say in the privacy policy what is read and where it goes. `wear doctor` reports `health-store-declarations` as a reminder while the capability is on. The declarations of every capability are listed in [Store declarations](shipping.md#store-declarations).

## Storage and secure storage

`@wearjs/plugin-storage` keeps strings in UserDefaults (watchOS) and SharedPreferences (Wear OS). The values are not encrypted, so it is not a place for credentials.

`@wearjs/plugin-secure-storage` keeps values in Keychain Services on watchOS and under a non-exportable Android Keystore key on Wear OS, and excludes the values file from backup and device transfer ([Plugins](plugins.md#secure-storage)). Its limits:

- It does not protect against a compromised device or a debugger attached to the app.
- In a debug build with the developer tools attached, the inspector shows bridge arguments and results. Calls made with the bridge's `redact` option show `[redacted]` in their place: `get` and `set` of `@wearjs/plugin-secure-storage`, the credential-carrying calls of `@wearjs/plugin-sign-in` and the token-carrying calls of `@wearjs/plugin-attestation`. Values kept with `@wearjs/plugin-storage` stay readable. Release builds do not attach the tools.
- In development outside a watch, the fallback keeps values in memory only.

## The development channel

`wear dev` and device sessions exist for development builds.

- The dev server listens on `127.0.0.1` only, accepts loopback `Host` headers, and refuses requests a browser marks as cross-site.
- Its guarded routes need a per-start page token. The page that the server serves at `/` holds that token, and so does the page of the `--embed` URL; the page itself, its scripts and the app's script need no token. A browser does not let another web page read the page, so the token keeps out other web pages. It does not keep out a program that requests the page with a loopback `Host` header: another program of the same user, a program of another account on the machine, which can reach the loopback port, or an app on an attached device. A physical Wear OS watch reaches the port through the `adb reverse` rule of `wear dev --target wearos --device`, which forwards the whole port while the command runs, and an emulator reaches every loopback port of the development machine at `10.0.2.2`.
- With the page token a program can read the event stream of the page and of every device session (the app's state, screens, logs, plugin calls and requests), send any developer-tools command to the apps of those sessions, open a source file of the project in the editor, start and stop a recording, and start a replay with the debugger. That replay's process opens Node's inspector on a loopback port and waits for a debugger: a program on the machine that connects to the port first, or while the process runs, can run code in it with the developer's rights.
- Device sessions use a separate per-start device token that is not part of the page; the bundle route of a reload needs it. `--embed` prints a third token that only lets an editor frame the page ([Developer tools](developer-tools.md)). With `--embed` the server also prints the page's own token on a `tools:` line to the process that started it, for an editor's Preview lens and watch logs. A physical Apple Watch has no token on its side of the channel: the CLI reads the app's console output and copies command files and scripts into the app's data container with `devicectl`.
- The shells' side of the channel is compiled into debug builds only: `#if DEBUG` on watchOS and the debug source set on Wear OS. It does nothing in an app launched without its configuration, and it stops for the rest of the process after eight failed requests in a row or when the server no longer knows its session, so an app does not keep calling an address where its dev server has gone. On watchOS that configuration is the launch environment, which only the development tools set. On Wear OS it is a file in the app's private storage, which the CLI writes with `adb shell run-as` (debuggable builds only) and the app deletes when it reads it; another app on the watch can start the app but cannot give it a channel. The CLI passes the file's settings on that command's standard input, so the device token is not part of a command line.
- The watchOS Debug configuration's `Info.plist` allows local networking (App Transport Security), which the channel's HTTP to the Mac needs; the Release `Info.plist` has no exception.
- A debug build launched with that configuration can replace its script with a newer one from the development machine ([Reload without a rebuild](developer-tools.md#reload-without-a-rebuild)): from the dev server's bundle route, which needs the device token, or, on a physical Apple Watch, from a file `devicectl` copies into the app's data container. It loads at most 8 MB, and a tool connected to the dev server cannot send the instruction. Release builds contain no code that loads a script from outside the app bundle.
- The manifest of a Wear OS debug build allows cleartext HTTP (`usesCleartextTraffic`), which the channel to the development machine needs; the release manifest does not.
- Script `console` output and the text of script errors reach the system log (logcat on Wear OS, standard output on watchOS) in debug builds only: on Wear OS that is an app whose debuggable flag is set, read when it runs. A release build logs that an evaluation failed and in which file, without the message.

- `wear dev --record` writes what the watch sent into the script (plugin answers and events, request results, tool commands, and with `--include-app-data` the session's events) to `.wear/recordings/` in the project, and nowhere else: no command uploads a recording, and `wear replay` opens no connection except to a running `wear dev` it is told to join (`--to`). A recording is off until it is started, and the terminal and the page say what it writes and leaves out. The answers of calls made with `redact`, and whatever `--redact` names, are withheld on the watch before the recorder posts them. The inspector's event stream of a development session still carries the bridge events of a named plugin; with `--include-app-data` they are written to `events.jsonl` without their arguments and data. `events.jsonl` holds the app's state and screens whole, so a value that the app copies there is in the file. Replay with the debugger opens Node's inspector on the loopback address and waits until a debugger attaches; the inspector stays open until the replay's process ends, which a debugger that stays attached delays. The recorder is text of a development bundle that the server delivers by the reload path, and it posts through the developer-tools transport; a release build has neither. The recordings folder and each recording's folder are created for their owner only (mode 0700), and their files with mode 0600. The folder holds a `.gitignore` that ignores it, and a project made by `create-wear` ignores `/.wear/`; a copy of the folder holds personal data that was in the session ([Debugging](debugging.md#privacy)).

Do not hand a `wear dev --devices` line or a development bundle to anyone outside the project; the token in it is valid until the server stops.

## Notifications on Wear OS

A tap or a button on a notification opens the app's launcher activity, which other apps on the watch can also start, with extras of their choosing. The shell puts a random secret, created once per install and kept in the app's private preferences, into the intents of its own notifications, and passes a choice to the script only when the secret matches (compared in constant time). Notifications posted by a build without the secret, before an update, open the app without reporting a choice.

## Open requests

A request to open the app at a screen ([Opening the app at a screen](app-model.md#opening-the-app-at-a-screen)) can come from outside the app's code, and its parameters are untrusted. The runtime checks the request's form and its route before any app code sees it, and a screen is closed to requests unless it declares `open`. The screen's `open` function is the place to check each parameter against what the app expects (a known id, a length, a range) and to refuse anything else; the `canEnter` guard still runs with the current state, and `onOpen` can refuse a request by its `source`. A request that fails a check changes nothing and leaves one warning line. Do not let a request delete data or show what needs sign-in without a guard that checks it.

On Wear OS a link of one of the app's schemes (`links.schemes`, [Links](configuration.md#links)) is such a request, with the source `url`. Any app on the watch can send one, and another app can declare the same scheme, so a link proves nothing about who sent it. The shell checks the scheme and the form of the link again after the intent filter, reads only the link from the intent, never its extras, and hands the route and the parameters, as strings, to the same checks as every request; no part of a link becomes script text.

## What is not covered

- A compromised device, a debugger attached to the app, or a rooted watch.
- The dev server's page token against programs on the development machine, of the same user or of another account, and against apps on an attached watch or emulator ([The development channel](#the-development-channel)).
- Dependency audit of generated projects: the repository's CI workflow audits its npm dependencies (`pnpm audit --prod`), not the Gradle and Maven libraries a generated project declares.
- Gradle dependency verification metadata: the generated project pins versions and the Gradle distribution's checksum, but does not verify the checksums of the libraries it downloads.
- On Windows, the VS Code extension starts the CLI through `cmd.exe` and refuses device names and settings with characters that shell interprets; tasks run through the shell VS Code chooses, with VS Code's own quoting.

## What stays with the author

- **Validate input.** Treat every network response and phone message as untrusted: check its shape before it reaches state or the screen.
- **Keep secrets out of the bundle.** The bundle is a file in the app package. It is minified, not encrypted, so a key or token written in the source can be read by anyone who has the app. Fetch a user's credential at sign-in and keep it in secure storage.
- **Keep signing material out of source control.** The Wear OS upload key (`*.jks`, `*.keystore`) and `platforms/wearos/keystore.properties` are excluded by the generated `.gitignore`, and so is `platforms/wearos/app/google-services.json`, the copy `wear sync` makes of `wearos.googleServicesFile`. A file that was added to git before, or by force, stays tracked, and `wear doctor` reports it. An App Store Connect or APNs key (`.p8`) and a certificate file (`.p12`) belong outside the project; `wear doctor` reports one that git tracks. See [Shipping](shipping.md#wear-os).
- **Review `wear doctor` before a release.** It prints the review below.

## The configuration review in wear doctor

After the toolchain checks, `wear doctor` prints a `Configuration` section: findings about `wear.config.json`, `package.json`, the platform projects, and (when the project is in a git repository) the files git tracks. Each finding has an id, a level, what was found, and what to do.

```text message
network.allow is not set, so release builds can reach any HTTPS host.
```

| Level     | Meaning                               | Exit code                   |
| --------- | ------------------------------------- | --------------------------- |
| `problem` | Something that will fail or leak.     | `wear doctor` exits with 1. |
| `warning` | Something to decide before a release. | Unchanged.                  |
| `note`    | Information, for example a default.   | Unchanged.                  |

| Id                                            | Level   | Raised when                                                                                                                                                                                                         |
| --------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `network-allow-missing`                       | warning | `network.allow` is absent or empty.                                                                                                                                                                                 |
| `network-allow-broad`                         | warning | An entry is a wildcard whose suffix has fewer than two labels (`*.com`).                                                                                                                                            |
| `capability-without-plugin-<name>`            | problem | A capability is explicitly `true` and its plugin package is not in `dependencies` (one listed only in `devDependencies` counts as missing); `wear sync` stops on it.                                                |
| `plugin-in-dev-dependencies-<name>`           | warning | A built-in plugin package is listed only in `devDependencies`, where `wear sync` does not read plugins, and no capability of it is set to `true`.                                                                   |
| `plugin-not-enabled-<package>`                | note    | A plugin package outside the built-in table is a dependency and `plugins` does not turn it on; it adds no native code.                                                                                              |
| `plugins-invalid`                             | problem | A plugin package of the dependencies cannot be read or breaks a rule of its descriptor; `wear sync` stops on it.                                                                                                    |
| `plugins-lock-stale`                          | problem | `wear-plugins.lock.json` does not record what the enabled plugins from other packages add; `wear build --release` stops on it.                                                                                      |
| `plugins-lock-untracked`                      | warning | `wear-plugins.lock.json` exists and git does not track it.                                                                                                                                                          |
| `<package>:<id>`                              | as set  | A finding a plugin from another package declares in its descriptor, while its condition holds.                                                                                                                      |
| `plugin-without-capability-<name>`            | problem | The plugin package is a dependency and its capability is off (an explicit `false`, or the default for `health`, `secureStorage`, `phoneLink` and `notifications`).                                                  |
| `health-store-declarations`                   | note    | `capabilities.health` is on.                                                                                                                                                                                        |
| `location-store-declarations`                 | note    | `capabilities.location` is on.                                                                                                                                                                                      |
| `store-usage-strings`                         | note    | `capabilities.health`, `capabilities.location` or `capabilities.motion` is on: the watchOS purpose strings the permission prompts show.                                                                             |
| `store-background-modes`                      | note    | `capabilities.health` or `capabilities.sessions` is on: the watchOS background modes.                                                                                                                               |
| `store-foreground-services`                   | note    | `capabilities.health` or `capabilities.sessions` is on: the Wear OS foreground service types.                                                                                                                       |
| `store-data-declarations`                     | note    | `capabilities.health`, `motion`, `location`, `push`, `signIn` or `attestation` is on: the App Privacy and Data safety answers.                                                                                      |
| `health-needs-team`                           | warning | `capabilities.health` is on, `platforms/watchos` exists and `watchos.teamId` is not set.                                                                                                                            |
| `phone-link-companion`                        | note    | `capabilities.phoneLink` is on and `platforms/watchos` exists.                                                                                                                                                      |
| `storage-not-encrypted`                       | note    | `@wearjs/plugin-storage` is a dependency and `capabilities.secureStorage` is off.                                                                                                                                   |
| `store-version-default`, `store-icon-default` | note    | `version` or `build`, or `icon`, is not set.                                                                                                                                                                        |
| `signing-material-tracked`                    | problem | git tracks `platforms/wearos/keystore.properties`, a `.jks` or `.keystore` file, or an Apple key or certificate file (`.p8`, `.p12`).                                                                               |
| `google-services-tracked`                     | warning | git tracks `platforms/wearos/app/google-services.json`.                                                                                                                                                             |
| `watchos-team-missing`                        | note    | `platforms/watchos` exists and `watchos.teamId` is not set.                                                                                                                                                         |
| `watchos-encryption-declared`                 | note    | `watchos.usesNonExemptEncryption` is `true`.                                                                                                                                                                        |
| `sign-in-with-apple`                          | note    | `platforms/watchos` exists, `watchos.signInWithApple` is `true` and `capabilities.signIn` is on: the watch app carries the Sign in with Apple entitlement, which the App ID of a build for a real watch must allow. |
| `sign-in-with-apple-unused`                   | warning | `watchos.signInWithApple` is `true` and `capabilities.signIn` is off, so the entitlement is not added.                                                                                                              |
| `links-scheme-shared`                         | note    | `links.schemes` lists a scheme and `platforms/wearos` exists: another app can declare the same scheme.                                                                                                              |
| `links-wear-os-only`                          | note    | `links.schemes` lists a scheme and `platforms/wearos` does not exist: only the Wear OS shell reads links.                                                                                                           |
| `watchos-usage-description-missing`           | problem | `platforms/watchos` exists, `capabilities.motion` or `capabilities.location` is on, and `watchos.motionUsageDescription` or `watchos.locationUsageDescription` is not set.                                          |
| `unknown-config-key`                          | warning | The file has a key the CLI does not know.                                                                                                                                                                           |
| `config-invalid`                              | problem | `wear.config.json` fails validation.                                                                                                                                                                                |
| `versions-mixed`                              | problem | An installed `@wearjs` package has another version than the running CLI: before 1.0 any difference, the pre-release tag included; from 1.0 on a different major or minor.                                           |
| `versions-patch`                              | note    | From 1.0 on, an installed `@wearjs` package differs from the CLI in patch version only.                                                                                                                             |
| `versions-unreadable`                         | warning | There is no `node_modules` to read (a Plug'n'Play install), or `@wearjs/core` is not installed.                                                                                                                     |

The notes about store declarations (`health-store-declarations`, `location-store-declarations`, and the ones that start with `store-`) read the capabilities in `wear.config.json`. In a project with one platform they cover that platform's store only, so `store-usage-strings` and `store-background-modes` do not appear without watchOS, nor `store-foreground-services` without Wear OS; before the first `wear add` they cover each store. Each names the capabilities that call for it and what the generated project declares, and points to [Store declarations](shipping.md#store-declarations). They do not mean the project is incomplete: a missing usage string or session text is reported by `watchos-usage-description-missing` and `config-invalid`.

The version rules compare the CLI's own version with the `package.json` of each installed `@wearjs` package: those the project's `package.json` lists, and `@wearjs/core`, `@wearjs/ui` and `@wearjs/wearx` when they are installed. Each is looked up from the project directory upwards, in the first `node_modules` that has it; no project code runs. The CLI generates the native shell, so its release decides the protocols the native side speaks, and a script bundled from packages of another release would speak different ones. `wear sync`, `wear build` and `wear run` check the same rule before they bundle and stop on `versions-mixed` with its message and fix; `wear dev` prints it as a warning and goes on.

```text message
@wearjs packages of different versions are installed: <name>@<version> with @wearjs/cli@<version>. The script and the native shell would speak different protocols.
```

The review cannot find a secret that the app stores in plain storage or in its source. The signing and `google-services.json` rules are skipped when the project is not in a git repository. `wear doctor --json` prints `{ "tools": [...], "config": [...] }` and nothing else, for editors and CI. Each configuration finding is `{ "id", "level", "message", "fix" }`, plus `"path"` when the finding is about a key: the keys from the top of `wear.config.json`, and an index for an array element, for example `["capabilities", "sessions"]` or `["network", "allow", 1]`. The key may be absent from the file (`network-allow-missing`). `config-invalid` has a path when the rule that failed is about one key. The VS Code extension uses the path to place the finding ([Diagnostics in the editor](developer-tools.md#diagnostics-in-the-editor)).

A finding whose fix is mechanical and has one outcome also has `"edits"`: the changes to `wear.config.json` that carry out the fix, in order. Each is `{ "path", "value" }`, which sets the key at `path` to the JSON `value` (adding it, and the objects on the way, when it is missing), or `{ "path", "remove": true }`, which deletes the key. A path in an edit holds keys only. A finding whose fix is mechanical but has alternatives has `"fixes"` instead: a list of `{ "title", "edits" }`, one per alternative, of which the developer applies one. An edit with `"file": "package.json"` changes the `package.json` next to `wear.config.json`; an edit without `file` changes `wear.config.json`.

| Finding                                                            | `edits`                                                                                                                     |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `plugin-without-capability-<name>`                                 | `[{ "path": ["capabilities", "<name>"], "value": true }]`                                                                   |
| `watchos-usage-description-missing`                                | `[{ "path": ["watchos", "<key>"], "value": "TODO: …" }]`                                                                    |
| `config-invalid`: `capabilities.health` without usage descriptions | one set per missing `watchos.healthShareUsageDescription` and `watchos.healthUpdateUsageDescription`, with placeholder text |
| `config-invalid`: `capabilities.push` with `notifications: false`  | `[{ "path": ["capabilities", "notifications"], "remove": true }]`                                                           |

| Finding                            | `fixes`                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `capability-without-plugin-<name>` | `Turn off capabilities.<name>`: `[{ "path": ["capabilities", "<name>"], "value": false }]`; `Add <package> to package.json`: `[{ "file": "package.json", "path": ["dependencies", "<package>"], "value": "^<CLI version>" }]`, the range `wear init` writes                                                                                                                                                                            |
| `versions-mixed`                   | one alternative, `Set every @wearjs package to <CLI version> in package.json`: one `{ "file": "package.json", "path": ["dependencies" or "devDependencies", "<package>"], "value": "<CLI version>" }` per package that differs, in the section that lists it (`dependencies` for a package the project does not list). The version is exact, because before 1.0 the rule asks for equal versions; install the dependencies afterwards. |

Placeholder text starts with `TODO:`. The CLI refuses a usage description that starts with it (`config-invalid`, at that key, with the fix to replace the text), so a placeholder never reaches a build. Findings whose fix needs the developer's words or a command have neither `edits` nor `fixes`. Those two `config-invalid` cases also carry a `fix` that names the keys instead of the general "Correct wear.config.json".

A configuration that passes the review:

```json wear.config.json
{
  "$schema": "./node_modules/@wearjs/cli/schema/wear.config.schema.json",
  "appId": "com.example.workouts",
  "appName": "Workouts",
  "appDir": "app",
  "version": "1.2.0",
  "build": 7,
  "icon": "assets/icon.png",
  "watchos": { "teamId": "ABCDE12345" },
  "capabilities": { "haptics": true, "storage": false, "secureStorage": true },
  "network": { "allow": ["api.example.com"] }
}
```

This one needs `@wearjs/plugin-haptics` and `@wearjs/plugin-secure-storage` in `package.json`; it leaves the storage handler out.

## How the bundled engines are kept current

The CLI vendors the QuickJS release named in `packages/cli/assets/quickjs/VERSION`, with its archive checksum in `PROVENANCE.md` beside it, and the Wear OS library built from it records the same release, checksum and source files in `assets/wearos-engine/provenance.json` ([Engines](engines.md)). In the wear.js repository, `packages/cli/scripts/engine-currency.mjs` compares the vendored release with the releases on bellard.org, the upstream archive with the recorded checksum, and the Rhino version of the Wear OS fallback with Maven Central. A scheduled workflow runs it weekly and fails when a newer QuickJS release exists or a record disagrees; a newer Rhino release is reported as a warning, since Rhino is an interim fallback. The CI workflow checks the records against each other, without the network. The release workflow runs the comparison with the upstream releases on the tagged commit before it publishes: a newer QuickJS release, a record that disagrees, or an upstream source it cannot read stops the release. A security fix in QuickJS reaches apps through a CLI release that vendors the fixed release and a `wear sync`.

## How the packages are released

The release workflow publishes the packages from the tagged commit, after every CI job has passed on it. It turns npm's provenance statement on when the repository is public, since npm records one for a public source repository only, and its last step checks that every published package carries it. The repository is private, so no release carries one yet.

## Reporting a vulnerability

Do not open a public issue. Use GitHub's private vulnerability reporting on the repository, as [SECURITY.md](../../SECURITY.md#reporting-a-vulnerability) describes.
