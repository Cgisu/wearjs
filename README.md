# wear.js

A JavaScript runtime for smartwatch apps. It runs an app written in JavaScript or TypeScript on Apple watchOS and Google Wear OS and draws its screens with the platform's UI toolkit: SwiftUI on watchOS, Compose for Wear OS on Wear OS.

<p align="center">
  <img src="docs/assets/screenshots/tempo-hero.png" alt="Tempo's Run screen side by side in the Apple Watch skin and the Wear OS skin of the browser preview: pace 5:42 per kilometer, heart rate 148 bpm, and a ring with 4:24 left in the current step." width="100%">
</p>

<p align="center"><em>Tempo, the showcase app in <a href="examples/tempo/README.md"><code>examples/tempo</code></a>, in the browser preview's Apple Watch and Wear OS skins.</em></p>

The Run screen above is this part of [`examples/tempo/app/app.ts`](examples/tempo/app/app.ts):

```ts
const step = run.computed.interval
const pace = formatPace(run.computed.pace)
const bpm = state.heartRate || '--'
const clock = stepClock(step, run.computed.elapsedMs)
return WScreen({
  title: 'Run',
  body: [
    WMetric({ label: 'Pace', value: pace, unit: '/km', color: 'accent' }),
    WMetric({ label: 'Heart rate', value: bpm, unit: 'bpm', color: 'critical' }),
    WProgressRing({ value: step.fraction, label: clock, color: 'accent' }),
    caption(stepCaption(plan, step.index), 'muted', 'step'),
    ...notes(state.notices),
    WButton({ key: 'lap', label: 'Lap', role: 'primary', primaryAction: true, onTap: lap }),
    WButton({ key: 'end', label: 'End run', role: 'destructive', onTap: endRun }),
  ],
})
```

<table>
  <tr>
    <td><img src="docs/assets/screenshots/tempo-today.png" alt="Today: a week-goal ring at 62% with the caption Week goal 3.1 of 5 km, and the heart rate, 64 bpm." width="100%"></td>
    <td><img src="docs/assets/screenshots/tempo-plan.png" alt="Plan: the Easy run, 25 min in 5 steps: Warm-up walk 5:00, Run 8:00, Walk 2:00." width="100%"></td>
  </tr>
  <tr>
    <td><img src="docs/assets/screenshots/tempo-breathe.png" alt="Breathe: a ring filling during the phase In, 6 breaths a minute, and the Minutes stepper at 3 min." width="100%"></td>
    <td><img src="docs/assets/screenshots/tempo-settings.png" alt="Settings with the Coral accent chosen: the accent chips, and the Spoken cues and Haptics toggles drawn in coral." width="100%"></td>
  </tr>
</table>

## Try it

The packages are not on npm yet. From a clone, with Node 20+, pnpm 10+ and Chrome for the screenshots:

```sh
git clone https://github.com/cgisu/wearjs.git
cd wearjs
pnpm install
pnpm build
pnpm tempo:dev            # Tempo in the browser preview; prints the URL
pnpm readme:screenshots   # makes the images above again
```

## Overview

wear.js is an open-source runtime for watch apps. watchOS has no WKWebView
and no JavaScriptCore, and Wear OS has no WebView, so an app's JavaScript
cannot run in a web view on a watch. wear.js provides:

- a bundled JavaScript engine per platform (QuickJS on watchOS, Rhino on
  Wear OS)
- a declarative UI DSL (Glance) whose render tree each platform draws with
  its own toolkit (SwiftUI on watchOS, Compose for Wear OS on Wear OS)
- a plugin bridge for device APIs, with one protocol on every platform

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
npx wear sync                 # bundles your app into the shells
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

`version` and `build` become the marketing version and build number on both
platforms. `icon` is a 1024×1024 PNG without transparency; it becomes the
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

## On the simulators

<p align="center">
  <img src=".github/assets/wearjs-demos.png" alt="The same wear.js app running on the watchOS simulator and a Wear OS emulator side by side — each shows a Workouts screen with a live heart-rate metric and a daily-goal progress ring, rendered with native SwiftUI and Compose." width="100%">
</p>

<p align="center"><em>One <code>app.js</code> on the watchOS simulator (left, drawn with SwiftUI) and a Wear OS emulator (right, drawn with Compose).</em></p>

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

State changes re-render a small JSON tree that each shell paints with real
native widgets — platform back gestures, type scales, and haptics stay
native. Custom native screens and APIs drop down through the plugin bridge.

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

Tizen Galaxy Watches are EOL and intentionally unsupported.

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
