# CLI reference

The tables of commands and of `wear.config.json` keys are generated from the code; `pnpm reference`
regenerates them.

## Commands

<!-- commands:start -->

Create, build and run wear.js smartwatch apps.

### `wear init <appName> <appId>`

Create wear.config.json and a starter Glance app.

| Argument    | Description                                  |
| ----------- | -------------------------------------------- |
| `<appName>` | human readable app name, e.g. "My Watch App" |
| `<appId>`   | reverse-DNS id, e.g. com.example.mywatchapp  |

| Option            | Default | Description                                                                                           |
| ----------------- | ------- | ----------------------------------------------------------------------------------------------------- |
| `--app-dir <dir>` | `app`   | directory of the app source                                                                           |
| `--typescript`    |         | write the starter as app.ts with typed routes, a tsconfig.json, and a package.json when there is none |

### `wear add <platform>`

Add a watch platform project under platforms/.

| Argument     | Description       |
| ------------ | ----------------- |
| `<platform>` | watchos \| wearos |

### `wear sync [platform]`

Bundle the app and copy it into added platforms.

| Argument     | Description                                  |
| ------------ | -------------------------------------------- |
| `[platform]` | optional: only sync one of watchos \| wearos |

| Option    | Default | Description                                                                               |
| --------- | ------- | ----------------------------------------------------------------------------------------- |
| `--dev`   |         | build with developer-tools hooks enabled                                                  |
| `--check` |         | build the bundle and report its errors and warnings; writes nothing and needs no platform |
| `--json`  |         | with --check: print { errors, warnings } as JSON and nothing else                         |

### `wear dev`

Serve the app in a browser preview that rebuilds and reloads on change.

| Option                | Default | Description                                                                                                                                |
| --------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `--port <n>`          | `5180`  | port on 127.0.0.1                                                                                                                          |
| `--skin <skin>`       |         | watchos \| wearos                                                                                                                          |
| `--size <id>`         |         | device size, e.g. watchos-45 or wearos-large                                                                                               |
| `--open`              |         | open the page in the default browser                                                                                                       |
| `--embed`             |         | also print an embed URL that lets an editor frame the page                                                                                 |
| `--devices`           |         | print the address and token a device-side client uses to connect                                                                           |
| `--editor <command>`  |         | editor a click on a stack frame opens (default: WEAR_EDITOR, VISUAL, EDITOR, then code)                                                    |
| `--target <platform>` |         | also build and launch a development build (watchos \| wearos) that appears as a device session                                             |
| `--device [name]`     |         | with --target: a real watch instead of a simulator or emulator (optionally matched by name, identifier or serial)                          |
| `--record`            |         | with --target or --devices: record each script start of a device session to .wear/recordings/                                              |
| `--include-app-data`  |         | with --record: also write the session's events, with the app's state and screens, and let a reload offer the app's saved snapshot          |
| `--redact <name>`     | ``      | with --record: withhold the answers and events of a plugin, or the response bodies of a host, from the recording; repeat it for more names |

### `wear build <platform>`

Sync, then build with the vendor toolchain (xcodebuild, gradle).

| Argument     | Description       |
| ------------ | ----------------- |
| `<platform>` | watchos \| wearos |

| Option      | Default | Description                                                                                                         |
| ----------- | ------- | ------------------------------------------------------------------------------------------------------------------- |
| `--device`  |         | build a signed app for a real watch instead of a simulator                                                          |
| `--dev`     |         | build with developer-tools hooks enabled                                                                            |
| `--release` |         | build the store artifact: an App Store Connect export (watchOS) or a signed app bundle (Wear OS)                    |
| `--measure` |         | build the measure variant: the production bundle with the recorder of the performance guide, never a store artifact |

### `wear run <platform>`

Sync, build, and launch on a simulator/emulator, or a real watch with --device.

| Argument     | Description       |
| ------------ | ----------------- |
| `<platform>` | watchos \| wearos |

| Option            | Default | Description                                                           |
| ----------------- | ------- | --------------------------------------------------------------------- |
| `--device [name]` |         | run on a paired real watch (optionally matched by name or identifier) |
| `--dev`           |         | build with developer-tools hooks enabled                              |

### `wear devices`

List watches, simulators, and emulators available as run targets.

| Option   | Default | Description                                     |
| -------- | ------- | ----------------------------------------------- |
| `--json` |         | print the list as a JSON array and nothing else |

### `wear open <platform>`

Open the platform project in the vendor IDE.

| Argument     | Description       |
| ------------ | ----------------- |
| `<platform>` | watchos \| wearos |

### `wear push`

Send a push notification to the app on a watch through APNs or Firebase.

| Option                  | Default   | Description                                                                                   |
| ----------------------- | --------- | --------------------------------------------------------------------------------------------- |
| `--title <text>`        |           | notification title                                                                            |
| `--body <text>`         |           | notification text                                                                             |
| `--data <json>`         |           | a JSON object delivered to the app with the notification                                      |
| `--priority <level>`    | `default` | low \| default \| high                                                                        |
| `--id <id>`             |           | notification id (default: push- and the time in milliseconds)                                 |
| `--category <name>`     |           | a push category the app registered with registerForPush, whose buttons the notification shows |
| `--platform <platform>` |           | watchos \| wearos (default: the platform the project has)                                     |
| `--token <token>`       |           | device token (default: the cached one, else read from the watch)                              |
| `--production`          |           | send through api.push.apple.com instead of the sandbox                                        |
| `--project <dir>`       |           | project directory (default: WEAR_PROJECT, else the nearest one above)                         |
| `--dry-run`             |           | print the request without sending it or reading the key                                       |

### `wear test [files...]`

Run the app's scenario files on Node, once for each platform.

| Argument     | Description                                                                                            |
| ------------ | ------------------------------------------------------------------------------------------------------ |
| `[files...]` | scenario files; by default each file of the app folder whose name ends in .scenario.js or .scenario.ts |

| Option                  | Default | Description                                                                                                 |
| ----------------------- | ------- | ----------------------------------------------------------------------------------------------------------- |
| `--platform <platform>` |         | one platform instead of each: watchos or wearos                                                             |
| `--bundle <bundle>`     |         | the bundle every scenario runs: dev (the default) or release                                                |
| `--update`              |         | rewrite the stored snapshots                                                                                |
| `--json`                |         | print one result object per scenario and platform as JSON and nothing else                                  |
| `--engine <engine>`     |         | also run each scenario in a watch engine, against Node's transcript: quickjs                                |
| `--target <platform>`   |         | also run each scenario in the app on a simulator or emulator (watchos \| wearos), against Node's transcript |

### `wear replay [recording]`

Run a recording of wear dev --record again under Node and report where it differs from the watch.

| Argument      | Description                                                                            |
| ------------- | -------------------------------------------------------------------------------------- |
| `[recording]` | a folder name under .wear/recordings/, or the path of a recording; default: the newest |

| Option                 | Default | Description                                                                                                                                                                |
| ---------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--list`               |         | list the recordings of the project, newest first                                                                                                                           |
| `--trust`              |         | replay a recording from outside .wear/recordings/: its scripts run with your rights                                                                                        |
| `--strict`             |         | stop at the first difference of any kind                                                                                                                                   |
| `--until <n>`          |         | end the replay after entry <n> and report what ran up to it                                                                                                                |
| `--inspect [port]`     |         | open Node's inspector on 127.0.0.1 (default port 9229, 0 for a free one) and wait for a debugger; write it as --inspect=<port>                                             |
| `--break <where>`      |         | with --inspect: pause before the app script (start), before the first entry the watch flagged error (error), or before entry <n>                                           |
| `--to <url>`           |         | run the replay as a session of a running wear dev: the address on its "device:" line (wear dev --devices)                                                                  |
| `--token <token>`      |         | with --to: the token on that line (default: WEAR_DEVICE_TOKEN)                                                                                                             |
| `--to-scenario [file]` |         | write the recording as a scenario file for wear test instead of replaying it (default: <name>.scenario.js beside the recording's folder); write it as --to-scenario=<file> |
| `--update`             |         | with --to-scenario: replace the file when it exists                                                                                                                        |

### `wear doctor`

Check platform toolchains and review the project configuration.

| Option   | Default | Description                                      |
| -------- | ------- | ------------------------------------------------ |
| `--json` |         | print { tools, config } as JSON and nothing else |

### Global options

| Option          | Default | Description                                                   |
| --------------- | ------- | ------------------------------------------------------------- |
| `-V, --version` |         | output the version number                                     |
| `--no-banner`   |         | print the name as text instead of the banner or the name tile |
| `--no-color`    |         | print without colour                                          |
| `-h, --help`    |         | display help for command                                      |

<!-- commands:end -->

## wear.config.json

<!-- config:start -->

### Top-level keys

| Key            | Type                                             | Default   | Description                                                                                                                                                                                                                        |
| -------------- | ------------------------------------------------ | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `appId`        | string, required                                 |           | Reverse-DNS application id. It is the default for the watchOS bundle id and the Wear OS application id.                                                                                                                            |
| `appName`      | string, required                                 |           | Human readable app name shown on the watch.                                                                                                                                                                                        |
| `appDir`       | string, required                                 |           | Directory, relative to the project, with the app source; `<appDir>/app.js` or `<appDir>/app.ts` is the entry. `wear init` writes `app`.                                                                                            |
| `version`      | string                                           | `"1.0.0"` | Marketing version, one to three dot-separated integers. It becomes MARKETING_VERSION on watchOS and versionName on Wear OS.                                                                                                        |
| `build`        | integer                                          | `1`       | Build number, a positive integer. It becomes CURRENT_PROJECT_VERSION on watchOS and versionCode on Wear OS, and must increase with each store upload.                                                                              |
| `icon`         | string                                           |           | Path, relative to the project, to a 1024x1024 PNG without an alpha channel, used as the app icon on each platform. Without it a default icon is generated.                                                                         |
| `watchos`      | object, see `watchos` below                      |           | Apple watchOS settings.                                                                                                                                                                                                            |
| `wearos`       | object, see `wearos` below                       |           | Google Wear OS settings.                                                                                                                                                                                                           |
| `capabilities` | object, see `capabilities` below                 |           | Platform capabilities. Each flag gates the native handler in the shell and the permissions or entitlements a real build needs.                                                                                                     |
| `network`      | object, see `network` below                      |           | Network policy for the app's `fetch`. Release builds only reach HTTPS hosts.                                                                                                                                                       |
| `links`        | object, see `links` below                        |           | Links that open the app at a screen: URLs of the form `<scheme>://open/<route>?<key>=<value>…` with a scheme of the app.                                                                                                           |
| `display`      | object, see `display` below                      |           | The always-on display: while the wrist is down and the app stays in front, the screen dims and keeps showing the app.                                                                                                              |
| `plugins`      | object of objects, see `plugins.<package>` below |           | Plugins from packages other than the built-in ones, by package name. A package listed in `dependencies` whose package.json names a `wear-plugin.json` is part of the generated projects only when its entry has `"enabled": true`. |
| `phoneLink`    | object, see `phoneLink` below                    |           | The phone app of `capabilities.phoneLink`.                                                                                                                                                                                         |
| `push`         | object, see `push` below                         |           | The keys that `wear push` uses to send a notification to the watch: APNs for watchOS, Firebase Cloud Messaging for Wear OS. The key files stay outside the project.                                                                |

### `watchos`

| Key                                    | Type    | Default               | Description                                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------------- | ------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `watchos.bundleId`                     | string  | `appId` in lower case | Bundle identifier of the app in App Store Connect. The watch app inside it appends `.watchkitapp` and the UI test target appends `.uitests`.                                                                                                                                                                                                                              |
| `watchos.deploymentTarget`             | string  | `"10.0"`              | Minimum watchOS version, written to the generated Xcode project. The shell needs watchOS 10 or later.                                                                                                                                                                                                                                                                     |
| `watchos.teamId`                       | string  |                       | Apple Developer team that signs builds for a real watch; `--device` requires it and the CLI never picks a team on its own.                                                                                                                                                                                                                                                |
| `watchos.usesNonExemptEncryption`      | boolean | `false`               | Whether the app uses encryption that Apple does not exempt; HTTPS through URLSession is exempt. It is written as `ITSAppUsesNonExemptEncryption`, which spares the export-compliance questions on each upload.                                                                                                                                                            |
| `watchos.healthShareUsageDescription`  | string  |                       | Text of `NSHealthShareUsageDescription`, which the permission prompt shows when the app reads health data. Required when `capabilities.health` is true in a project with watchOS; say what the app reads and why.                                                                                                                                                         |
| `watchos.healthUpdateUsageDescription` | string  |                       | Text of `NSHealthUpdateUsageDescription`, which the permission prompt shows when the app saves a workout to Health. Required when `capabilities.health` is true in a project with watchOS; say what the app saves and why.                                                                                                                                                |
| `watchos.motionUsageDescription`       | string  |                       | Text of `NSMotionUsageDescription`, which the permission prompt shows before the app reads steps or altitude. Required to generate the watchOS project with `capabilities.motion` on; a project without watchOS does not need it.                                                                                                                                         |
| `watchos.locationUsageDescription`     | string  |                       | Text of `NSLocationWhenInUseUsageDescription`, which the permission prompt shows before the app reads its position. Required to generate the watchOS project with `capabilities.location` on; a project without watchOS does not need it.                                                                                                                                 |
| `watchos.signInWithApple`              | boolean | `false`               | With `capabilities.signIn`, adds the Sign in with Apple entitlement (`com.apple.developer.applesignin`) to the watch app. The App ID needs the Sign in with Apple capability in the developer account first, or builds for a real watch fail. Off, `SignIn.signInWithPlatform` rejects on watchOS and web sign-in still works.                                            |
| `watchos.sessionType`                  | string  |                       | The extended runtime session type of `capabilities.sessions`, chosen by what the app is for (App Review checks it): `self-care` (in front, up to 10 minutes), `mindfulness` (in front, up to 1 hour) or `physical-therapy` (also in the background, up to 1 hour). Required to generate the watchOS project with sessions on; a project without watchOS does not need it. |

### `wearos`

| Key                         | Type    | Default                                                      | Description                                                                                                                                                                                                                                                                                   |
| --------------------------- | ------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `wearos.applicationId`      | string  | `appId` in lower case, which must then be a valid Android id | Gradle applicationId and namespace: dot-separated segments of letters, digits and underscores, each starting with a letter.                                                                                                                                                                   |
| `wearos.minSdkVersion`      | integer | `30`                                                         | Minimum Android API level (minSdk). The shell needs API 30 (Wear OS 3) or later.                                                                                                                                                                                                              |
| `wearos.targetSdkVersion`   | integer | `36`                                                         | Android API level the app targets; the project compiles against it or a higher level. Google Play requires API 35 or higher for Wear OS apps. It cannot be lower than `minSdkVersion`. The phone module of phone-link targets at least API 36, the level Google Play requires for phone apps. |
| `wearos.googleServicesFile` | string  |                                                              | The google-services.json of the Firebase Android app for this application id, relative to the project or starting with `~`. Needed with `capabilities.push`; `wear sync` copies it into the Wear OS project.                                                                                  |
| `wearos.sessionDescription` | string  |                                                              | What the foreground service of `capabilities.sessions` does, in a sentence; written as the special-use subtype that Google Play reviews. Required to generate the Wear OS project with sessions on.                                                                                           |

### `capabilities`

| Key                          | Type    | Default | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------- | ------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `capabilities.haptics`       | boolean | `true`  | Vibration through @wearjs/plugin-haptics; on Wear OS it adds the VIBRATE permission.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `capabilities.storage`       | boolean | `true`  | Key-value storage through @wearjs/plugin-storage.                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `capabilities.health`        | boolean | `false` | Heart rate and workout streaming through @wearjs/plugin-health. On watchOS it adds the HealthKit capability, the workout-processing background mode and the two usage descriptions (`watchos.healthShareUsageDescription`, `watchos.healthUpdateUsageDescription`, both required in a project with watchOS). On Wear OS it adds the Health Services dependency, a foreground service for workouts, whose notification is a Live Update or an ongoing activity, and the permissions for the target API. |
| `capabilities.secureStorage` | boolean | `false` | String values kept by the platform keystore through @wearjs/plugin-secure-storage: Keychain Services on watchOS and an Android Keystore key on Wear OS. On Wear OS it also excludes the encrypted values from cloud backup and device transfer.                                                                                                                                                                                                                                                        |
| `capabilities.phoneLink`     | boolean | `false` | Messages and shared state with a companion phone app through @wearjs/plugin-phone-link. On watchOS the iOS container becomes a companion iPhone app (WatchConnectivity) and the watch app keeps running without it. On Wear OS it adds a `phone` module with the same application id and signing (Data Layer).                                                                                                                                                                                         |
| `capabilities.notifications` | boolean | `false` | Local notifications through @wearjs/plugin-notifications: permission, immediate, scheduled and repeating notifications, actions and priority. On watchOS it adds the time-sensitive notifications entitlement; on Wear OS the notification permission, a boot receiver that re-arms scheduled notifications, and a notification icon.                                                                                                                                                                  |
| `capabilities.push`          | boolean | `false` | Push notifications through @wearjs/plugin-notifications: Notifications.registerForPush returns the device token, and a pushed notification reaches the same action listener as a local one. Turns on capabilities.notifications too. On watchOS it adds the aps-environment entitlement (APNs).                                                                                                                                                                                                        |
| `capabilities.sessions`      | boolean | `false` | A long-running task of the user (a timer, a breathing exercise) kept alive with the wrist down through @wearjs/plugin-sessions: an extended runtime session of `watchos.sessionType` on watchOS, a foreground service on Wear OS whose notification is a Live Update on Wear OS 7 and higher and an ongoing activity below that.                                                                                                                                                                       |
| `capabilities.motion`        | boolean | `false` | Accelerometer, gyroscope, step and altitude readings through @wearjs/plugin-motion, while the app is in front. On watchOS it adds NSMotionUsageDescription from `watchos.motionUsageDescription`; on Wear OS the activity-recognition permission for steps.                                                                                                                                                                                                                                            |
| `capabilities.location`      | boolean | `false` | The watch's position through @wearjs/plugin-location, while the app is in front. On watchOS it adds NSLocationWhenInUseUsageDescription from `watchos.locationUsageDescription`; on Wear OS the fine and coarse location permissions and the fused location provider.                                                                                                                                                                                                                                  |
| `capabilities.buttons`       | boolean | `false` | Presses of the watch's multifunction buttons through @wearjs/plugin-buttons, while the script listens. On Wear OS it reads the buttons with androidx.wear:wear-input, which every Wear OS shell declares; watchOS gives apps no hardware buttons.                                                                                                                                                                                                                                                      |
| `capabilities.speech`        | boolean | `false` | Spoken text and short cue sounds through @wearjs/plugin-speech. On watchOS AVSpeechSynthesizer and synthesized tones; on Wear OS TextToSpeech, with the text-to-speech service query in the manifest, and synthesized tones.                                                                                                                                                                                                                                                                           |
| `capabilities.signIn`        | boolean | `false` | Sign-in through @wearjs/plugin-sign-in. On watchOS Sign in with Apple (its entitlement only with `watchos.signInWithApple`) and OAuth in a web session on the watch; on Wear OS Credential Manager with Google accounts and saved passwords, and OAuth with the browser step on the phone (androidx.credentials, googleid and wear-phone-interactions).                                                                                                                                                |
| `capabilities.attestation`   | boolean | `false` | Evidence for the app's own server through @wearjs/plugin-attestation; nothing is verified on the watch. On watchOS App Attest keys, attestations and assertions and DeviceCheck tokens (DeviceCheck framework, no entitlement); on Wear OS Play Integrity standard requests (com.google.android.play:integrity).                                                                                                                                                                                       |
| `capabilities.widgets`       | boolean | `false` | Values of the app on watch faces, in the Smart Stack and as tiles through @wearjs/plugin-widgets. The widgets are declared in `widgets.ts` in the app folder. On watchOS it adds a widget extension and an app group; on Wear OS a complication data source for each widget and a tile for each widget that asks for one.                                                                                                                                                                              |

### `network`

| Key             | Type     | Default | Description                                                                                                                                                             |
| --------------- | -------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `network.allow` | string[] | `[]`    | Host names (`api.example.com`) or subdomain wildcards (`*.example.com`) the app may reach, written without scheme, port or path. When empty, any HTTPS host is allowed. |

### `links`

| Key             | Type     | Default | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------- | -------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `links.schemes` | string[] | `[]`    | Custom URL schemes whose links open the app (`myapp://open/run?id=r7`): lowercase letters, digits, `+`, `-` and `.`, starting with a letter; not `http`, `https`, or a scheme that starts with `wearjs`. On Wear OS each gets an intent filter on the activity, so an app that sends a `VIEW` intent with such a URI reaches the activity; a link reaches only a screen that declares `open`, which receives the query values as strings. The watchOS shell does not read links. Another app can claim the same scheme. Empty turns links off. |

### `display`

| Key                | Type    | Default                         | Description                                                                                                                                                                                                                                                                                                                                                           |
| ------------------ | ------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `display.alwaysOn` | boolean | on for watchOS, off for Wear OS | Whether the app is shown on the dimmed screen: `true` turns it on and `false` turns it off, on watchOS and Wear OS. While dimmed the app runs its `onDim` and `onPause` hooks, and the shell draws its latest render each time the system updates the dimmed screen: on watchOS about once a second during a workout or audio session, otherwise about once a minute. |

### `plugins.<package>`

| Key                         | Type              | Default | Description                                                                                                |
| --------------------------- | ----------------- | ------- | ---------------------------------------------------------------------------------------------------------- |
| `plugins.<package>.enabled` | boolean, required |         | Whether the plugin is part of the generated projects: its native sources, permissions and project entries. |

### `phoneLink`

| Key                  | Type   | Default       | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------- | ------ | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `phoneLink.phoneApp` | string | `"generated"` | Who makes the phone app. `generated`: wear.js writes it, as the iPhone app that carries the watch app (Companion/ of the watchOS project) and the `phone` module of the Wear OS project. `external`: the phone app is your own, such as a Capacitor app with `@wearjs/plugin-phone-link`; wear.js writes no phone app and installs none, and the watch app keeps the keys that pair it with a phone app. On the iPhone that app has the bundle id `watchos.bundleId` and embeds the watch app; on Android it has the application id `wearos.applicationId` and the signing key of the watch app. |

### `push`

| Key                          | Type   | Default                            | Description                                                                                                                                                                                        |
| ---------------------------- | ------ | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `push.apnsKeyId`             | string |                                    | The 10-character Key ID of an APNs authentication key.                                                                                                                                             |
| `push.apnsKeyPath`           | string | `~/.wearjs/AuthKey_<apnsKeyId>.p8` | The .p8 key file, outside the project; `~` is the home folder. The WEAR_APNS_KEY_PATH environment variable takes precedence.                                                                       |
| `push.fcmServiceAccountPath` | string |                                    | The Firebase service account key (JSON) that `wear push` uses to send to Wear OS, outside the project; `~` is the home folder. The WEAR_FCM_SERVICE_ACCOUNT environment variable takes precedence. |

<!-- config:end -->

## JSON Schema in an editor

The package ships a JSON Schema for `wear.config.json` at
`node_modules/@wearjs/cli/schema/wear.config.schema.json`. `wear init` writes a `$schema` key that
points at it, which editors with JSON Schema support (for example Visual Studio Code) use for
completion, descriptions, and warnings about unknown keys. For a project created without it, add
the key as the first line of the file:

```json
{
  "$schema": "./node_modules/@wearjs/cli/schema/wear.config.schema.json"
}
```

The CLI ignores `$schema`. It also accepts keys the schema does not describe, so `wear sync` and
`wear doctor` print a warning for each one, with the closest known key when there is one.

## Generated platform projects

`wear add <platform>` creates `platforms/watchos` or `platforms/wearos`. These projects are
managed by the CLI: `wear sync` regenerates them whenever the CLI or `wear.config.json` changes
what they contain, and lists the files it manages, with a hash of each, in
`platforms/<name>/.wear/generated.json`. Change the configuration and run `wear sync` rather
than editing generated files: a hand-edited generated file is replaced, and the edited copy is
kept in `platforms/<name>/.wear/orig/` with a warning.

Native code of your own lives in files that `wear sync` creates when missing and never
overwrites: `Native/AppPlugins.swift` in the watchOS project and
`app/src/main/java/wearjs/app/AppPlugins.kt` in the Wear OS project, as do the interaction
tests. Settings for the native projects go in files the CLI never writes:
`platforms/wearos/app/app.gradle`, `platforms/wearos/app/app-manifest.xml` and
`platforms/watchos/app.yml`.
