<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo/wearjs-logo-dark.svg">
    <img src="docs/assets/logo/wearjs-logo-light.svg" alt="The wear.js logo: a round dial in a rounded-square case between two band ends." width="96" height="96">
  </picture>
</p>

# wear.js

A JavaScript runtime for smartwatch apps.

<p align="center">
  <img src="docs/assets/screenshots/tempo-run.png" alt="Tempo's Run screen on the Apple Watch Series 12 simulator (left) and on the Wear OS emulator (right): pace 5:43 and 5:42 per kilometer, heart rate 148 bpm." width="100%">
</p>

<p align="center"><em><a href="examples/tempo/README.md">Tempo</a>, the showcase app, on the Apple Watch Series 12 simulator (left, drawn with SwiftUI) and on the Wear OS emulator (right, drawn with Compose for Wear OS).</em></p>

<table>
  <tr>
    <td><img src="docs/assets/screenshots/tempo-today.png" alt="Today on the Apple Watch simulator and on the Wear OS emulator: the week-goal ring at 62% with the caption Week goal, 3.1 of 5 km." width="100%"></td>
    <td><img src="docs/assets/screenshots/tempo-breathe.png" alt="Breathe on the Apple Watch simulator and on the Wear OS emulator: the ring filling during the phase In, 6 breaths a minute." width="100%"></td>
    <td><img src="docs/assets/screenshots/tempo-settings.png" alt="Settings on the Apple Watch simulator and on the Wear OS emulator, with the Coral accent chosen among Lime, Coral, Sky and Violet." width="100%"></td>
  </tr>
  <tr>
    <td align="center">Today</td>
    <td align="center">Breathe</td>
    <td align="center">Settings</td>
  </tr>
</table>

An app is written in JavaScript or TypeScript, as logic plus a declarative
UI (Glance). A shell per platform runs it in an embedded JavaScript engine
and draws the UI with the platform's native toolkit. watchOS and Wear OS
provide no web view or system JavaScript engine to apps, so each shell
bundles one. Device APIs are reached through plugins over the native bridge.
[Platform support](#platform-support) lists the engine and the UI toolkit of
each platform.

```sh
npm create wear@next my-app        # a new project, TypeScript starter; add -- --javascript for JavaScript
```

Or add wear.js to a folder that exists:

```sh
npm install --save-dev @wearjs/cli@next   # provides the `wear` command
npm install @wearjs/core@next @wearjs/ui@next @wearjs/wearx@next
npx wear init "My Watch App" com.example.mywatchapp
npx wear add watchos && npx wear add wearos
npx wear dev                  # preview in a browser, reloads on save
npx wear sync                 # bundles your app into the added platforms
npx wear run watchos          # build, boot a simulator, install, launch
npx wear open wearos          # Android Studio
```

`wear dev` draws the app with a watchOS or a Wear OS skin and shows renders,
actions, navigation, logs, and errors as they happen. It is an approximation
that runs in the browser's JavaScript engine: plugins use their development
fallbacks, and the layout, the engines' limits, and device APIs are only
exercised on a simulator, an emulator, or a watch.

To run on a real Apple Watch, pair it in Xcode once (Product › Destination ›
Manage Devices…, then + › Pair Nearby Device…, with Developer Mode on), add
your Apple Developer team id to `wear.config.json`, and deploy:

```json
{ "watchos": { "teamId": "ABCDE12345" } }
```

```sh
npx wear devices              # paired watches, simulators, emulators
npx wear run watchos --device # build signed, install, and launch on the watch
```

`wear sync` writes the team into the generated Xcode project, so a build
from Xcode signs with it too.

The app's store metadata also lives in `wear.config.json`:

```json
{ "version": "1.2.0", "build": 7, "icon": "assets/icon.png" }
```

`version` and `build` become the marketing version and build number on each
platform. `icon` is a 1024×1024 PNG without transparency; it becomes the
watchOS app icon and the Wear OS launcher and splash icon. Without it a
default icon is generated. The generated projects are managed by the CLI —
change the configuration and run `wear sync` rather than editing them.

For the stores:

```sh
npx wear build watchos --release   # archive and export for App Store Connect
npx wear build wearos --release    # signed Android App Bundle for Google Play
```

The watchOS build signs with `watchos.teamId` and leaves the export in
`platforms/watchos/build/release/export`; upload it with Transporter or
Xcode. The Wear OS build reads the upload key from
`platforms/wearos/keystore.properties` and prints how to create one when the
file is missing. Neither command uploads.

> **Status: pre-release.** The packages are not on npm yet — the first
> published version will be `0.2.0-alpha.1`, under the npm tag `alpha` (see
> the [roadmap](ROADMAP.md)). Until that release the manifests carry
> `0.1.0-alpha.1`, the version of the last tag.
> Install the CLI before running `npx wear`: the bare name `wear` on npm
> belongs to an unrelated package.

## The app model

```js
import { defineApp, WScreen, WMetric, WList, WButton } from '@wearjs/ui'

const app = defineApp({
  state: { hr: 72 },
  screens: {
    home: ({ state, set, navigate }) =>
      WScreen({
        title: 'Workouts',
        body: [
          WMetric({ label: 'Heart rate', value: state.hr, unit: 'bpm', color: 'accent' }),
          WList({
            items: [{ id: 'run', label: 'Outdoor Run' }],
            onSelect: id => navigate('detail'),
          }),
        ],
      }),
    detail: ({ state }) => WScreen({ title: 'Workout', body: [/* … */] }),
  },
})

app.start()
```

State changes re-render a small JSON tree that each shell draws with the
platform's own widgets, so back gestures, type scales, and haptics are the
platform's. Custom native screens and APIs go through the plugin bridge.

## Packages

### Libraries

| Package                               | Description                                                                |
| ------------------------------------- | -------------------------------------------------------------------------- |
| [`@wearjs/core`](packages/core)       | Runtime: platform detection, plugin registry, native bridge                |
| [`@wearjs/ui`](packages/ui)           | Glance DSL, app model and navigation, themes, render-tree schema v1        |
| [`@wearjs/wearx`](packages/wearx)     | Global state: explicit, selector-based, computed values                    |
| [`@wearjs/testing`](packages/testing) | Scenarios that drive an app on Node, in a test runner, or with `wear test` |

### Command line

| Package                               | Description                                                             |
| ------------------------------------- | ----------------------------------------------------------------------- |
| [`@wearjs/cli`](packages/cli)         | `wear` command: init, add, sync, dev, build, run, devices, open, doctor |
| [`create-wear`](packages/create-wear) | `npm create wear` makes a new project                                   |

### Developer tools

| Tool                                           | Description                                                                        | Distributed as                       |
| ---------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------ |
| [`@wearjs/devtools`](packages/devtools)        | Inspector for a running app: tree, state, navigation, bridge, console, performance | npm package, used by the hosts below |
| [`@wearjs/preview`](packages/preview)          | Browser preview of the render tree for development and docs                        | npm package                          |
| [Chrome extension](packages/chrome-extension)  | The inspector as a panel in the browser's DevTools                                 | Unpacked extension, not on npm       |
| [VS Code extension](packages/vscode-extension) | CLI commands, devices, preview, and inspector in the editor                        | `.vsix` file, not on npm             |

### Plugins

| Package                                                            | Description                                                                                   |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| [`@wearjs/plugin-haptics`](packages/plugins/haptics)               | Semantic haptics (WKHapticType / VibrationEffect)                                             |
| [`@wearjs/plugin-storage`](packages/plugins/storage)               | Key-value storage (UserDefaults / SharedPreferences)                                          |
| [`@wearjs/plugin-secure-storage`](packages/plugins/secure-storage) | Secrets in the platform keystore (Keychain / Android Keystore)                                |
| [`@wearjs/plugin-phone-link`](packages/plugins/phone-link)         | Paired-phone messaging (WatchConnectivity / Data Layer)                                       |
| [`@wearjs/plugin-notifications`](packages/plugins/notifications)   | Local notifications (UserNotifications / NotificationManager)                                 |
| [`@wearjs/plugin-sessions`](packages/plugins/sessions)             | Long-running user sessions (extended runtime session / foreground service + Ongoing Activity) |
| [`@wearjs/plugin-motion`](packages/plugins/motion)                 | Motion sensors: accelerometer, gyroscope, steps, altitude (Core Motion / SensorManager)       |
| [`@wearjs/plugin-location`](packages/plugins/location)             | The watch's position while the app is in front (Core Location / fused location provider)      |
| [`@wearjs/plugin-buttons`](packages/plugins/buttons)               | Presses of the multifunction buttons (Wear OS stem keys)                                      |
| [`@wearjs/plugin-speech`](packages/plugins/speech)                 | Spoken text and cue sounds (AVSpeechSynthesizer / TextToSpeech, synthesized tones)            |
| [`@wearjs/plugin-sign-in`](packages/plugins/sign-in)               | Sign in with Apple, Credential Manager, OAuth with PKCE (on the watch / on the phone)         |
| [`@wearjs/plugin-attestation`](packages/plugins/attestation)       | Evidence of a genuine app and device for the app's server (App Attest / Play Integrity)       |
| [`@wearjs/plugin-health`](packages/plugins/health)                 | Heart rate & workouts (HealthKit / Health Services)                                           |

## Platform support

| Platform                           | Engine                                  | Renderer            | Status       |
| ---------------------------------- | --------------------------------------- | ------------------- | ------------ |
| Apple watchOS 9+                   | QuickJS (vendored)                      | SwiftUI             | ✅ supported |
| Wear OS 3+ (incl. Galaxy Watch 4+) | QuickJS (vendored; Rhino can be chosen) | Compose for Wear OS | ✅ supported |
| Huawei Lite Wearable               | JS-native (HML)                         | —                   | 🗺 after 1.0  |

Tizen Galaxy Watches are EOL and not supported.

## Development

```sh
pnpm install
pnpm test        # unit tests of all packages
pnpm build
pnpm lint
```

See [CONTRIBUTING.md](CONTRIBUTING.md) and [ROADMAP.md](ROADMAP.md).

## License

[MIT](LICENSE). Bundled QuickJS is MIT (see
`packages/cli/assets/quickjs/PROVENANCE.md`).

Apple Watch and watchOS are trademarks of Apple Inc., registered in the U.S.
and other countries. Wear OS and Android are trademarks of Google LLC.
