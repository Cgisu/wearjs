# wear.js

A JavaScript runtime for smartwatch apps.

<table>
  <tr>
    <td width="50%"><img src="docs/assets/screenshots/tempo-run-watchos.png" alt="Tempo's Run screen on the Apple Watch Series 12 simulator: pace 5:43 per kilometer and heart rate 148 bpm." width="100%"></td>
    <td width="50%"><img src="docs/assets/screenshots/tempo-run-wearos.png" alt="Tempo's Run screen on the Wear OS emulator: pace 5:42 per kilometer and heart rate 148 bpm." width="100%"></td>
  </tr>
  <tr>
    <td align="center">Apple Watch Series 12 simulator, watchOS 27.2, drawn with SwiftUI</td>
    <td align="center">Wear OS 5.1 emulator, drawn with Compose for Wear OS</td>
  </tr>
</table>

The pictures are screenshots of [Tempo](examples/tempo/README.md), the showcase app, running from one TypeScript source on the Apple Watch simulator and on the Wear OS emulator.

<table>
  <tr>
    <td><img src="docs/assets/screenshots/tempo-today-watchos.png" alt="Today on the Apple Watch simulator: the week-goal ring at 62% with the caption Week goal, 3.1 of 5 km." width="100%"></td>
    <td><img src="docs/assets/screenshots/tempo-today-wearos.png" alt="Today on the Wear OS emulator: the week-goal ring at 62% with the caption Week goal, 3.1 of 5 km." width="100%"></td>
    <td><img src="docs/assets/screenshots/tempo-breathe-watchos.png" alt="Breathe on the Apple Watch simulator: the ring filling during the phase In, 6 breaths a minute." width="100%"></td>
    <td><img src="docs/assets/screenshots/tempo-breathe-wearos.png" alt="Breathe on the Wear OS emulator: the ring filling during the phase In, 6 breaths a minute." width="100%"></td>
    <td><img src="docs/assets/screenshots/tempo-settings-watchos.png" alt="Settings on the Apple Watch simulator with the Coral accent chosen: the accent chips and the Spoken cues and Haptics toggles in coral." width="100%"></td>
    <td><img src="docs/assets/screenshots/tempo-settings-wearos.png" alt="Settings on the Wear OS emulator with the Coral accent chosen: the accent chips Lime, Coral, Sky and Violet." width="100%"></td>
  </tr>
  <tr>
    <td colspan="2" align="center">Today</td>
    <td colspan="2" align="center">Breathe</td>
    <td colspan="2" align="center">Settings</td>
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
npm create wear@latest my-app        # a new project, TypeScript starter; add -- --javascript for JavaScript
```

Or add wear.js to a folder that exists:

```sh
npm install --save-dev @wearjs/cli   # provides the `wear` command
npm install @wearjs/core @wearjs/ui @wearjs/wearx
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
> published version will be the v0.2 alpha (see the [roadmap](ROADMAP.md)).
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

| Package                                                            | Description                                                                                   |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| [`@wearjs/core`](packages/core)                                    | Runtime: platform detection, plugin registry, native bridge                                   |
| [`@wearjs/ui`](packages/ui)                                        | Glance DSL, reactive store, render-tree schema v1                                             |
| [`@wearjs/wearx`](packages/wearx)                                  | Global state: explicit, selector-based, computed values                                       |
| [`@wearjs/cli`](packages/cli)                                      | `wear` command: init, add, sync, dev, build, run, devices, open, doctor                       |
| [`@wearjs/preview`](packages/preview)                              | Browser preview of the render tree for development and docs                                   |
| [`@wearjs/devtools`](packages/devtools)                            | Inspector for a running app: tree, state, navigation, bridge, console, performance            |
| [Chrome extension](packages/chrome-extension)                      | The inspector as a panel in the browser's DevTools                                            |
| [VS Code extension](packages/vscode-extension)                     | CLI commands, devices, preview, and inspector in the editor                                   |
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

| Platform                           | Engine                                   | Renderer            | Status      |
| ---------------------------------- | ---------------------------------------- | ------------------- | ----------- |
| Apple watchOS 9+                   | QuickJS (vendored, bundled scripts only) | SwiftUI             | ✅ v0.1     |
| Wear OS 3+ (incl. Galaxy Watch 4+) | Rhino                                    | Compose for Wear OS | ✅ v0.1     |
| Huawei Lite Wearable               | JS-native (HML)                          | —                   | 🗺 after 1.0 |

Tizen Galaxy Watches are EOL and not supported.

## Development

```sh
pnpm install
pnpm test        # jest across all packages
pnpm build
pnpm lint
```

See [CONTRIBUTING.md](CONTRIBUTING.md) and [ROADMAP.md](ROADMAP.md).

## License

[MIT](LICENSE). Bundled QuickJS is MIT (see
`packages/cli/assets/quickjs/PROVENANCE.md`).

Apple Watch and watchOS are trademarks of Apple Inc., registered in the U.S.
and other countries. Wear OS and Android are trademarks of Google LLC.
