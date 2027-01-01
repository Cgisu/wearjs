# Roadmap

wear.js is a JavaScript runtime for smartwatch apps: app logic and a
declarative UI, drawn with SwiftUI on watchOS and Compose on Wear OS.

The published version is `0.2.0-alpha.1`, under the npm tag `next`. The next
releases are `1.0.0-rc.1` and `1.0.0`. What they contain is on `main`,
described in the [guide](docs/README.md) and listed in the
[changelog](CHANGELOG.md).

## Toward 1.0

`v1.0.0` is tagged when all of this is done:

- Every CI job passes on the release commit.
- The emulator, simulator, browser and editor checks pass on the release
  commit, and so do the watch checks that run without a person.
- Both platforms meet the store requirements in force at the release.
- The repository is public and accepts private vulnerability reports.
- The guide is online.
- The packages are published from CI with provenance and without an access token.
- `1.0.0-rc.1` is on npm, and a project made from the published packages runs
  on each platform.

A release build of the example app has been accepted as an upload by App Store
Connect and by Google Play. No store review of an app has finished yet, so the
answers on the [Shipping](docs/guide/shipping.md) page are not confirmed by one.

## What 1.0 contains

- **UI** — components for text, metrics, progress, lists, cards, rows and
  stacks, icons, images, toggles, sliders, steppers, chips, pickers and text
  input; themes; value animations; always-on display states
  ([screens](docs/guide/screens.md)).
- **App model** — typed routes with parameters and guards, screen and app
  lifecycle, a store, and restoring the screen the user left.
- **Plugins** — haptics, storage, secure storage, health, motion, location,
  sessions, notifications with push, speech, sign-in, attestation, buttons and
  phone messages ([plugins](docs/guide/plugins.md)).
- **Tools** — the `wear` command, a browser preview with reload, an inspector
  that also attaches to a watch, recordings that replay under a debugger, and
  extensions for Chrome and Visual Studio Code.
- **Tests** — `wear test` runs scenarios on Node, in the watch engine, and on a
  simulator or an emulator.
- **Security** — the seven controls described in [SECURITY.md](SECURITY.md).

## Checked on watches

The scripted checks pass on Wear OS 3, 5.1 and 7.1 emulators and on watchOS 10
and 27 simulators, and an earlier set of them on a Wear OS 6.0 emulator. On
physical watches, this has run:

| Area                             | Apple Watch                  | Wear OS 7 watch                           |
| -------------------------------- | ---------------------------- | ----------------------------------------- |
| Taps, navigation, crown, haptics | Yes                          | Yes                                       |
| Storage, secure storage, `fetch` | Yes                          | Yes                                       |
| Restore after a relaunch         | Yes                          | Yes                                       |
| Always-on display                | Yes                          | Yes                                       |
| Pickers                          | Yes                          | Emulator only                             |
| Text input                       | Keyboard, dictation          | The system's input                        |
| Workouts                         | Heart rate, energy, steps    | Heart rate, steps, pause, resume          |
| Heart-rate reading, daily totals | Yes                          | Yes                                       |
| Motion                           | Accelerometer, steps         | Accelerometer, gyroscope, altitude, steps |
| Location                         | Yes                          | Yes                                       |
| Sessions                         | With the wrist down          | With the screen off                       |
| Notifications                    | Yes                          | Yes                                       |
| Push                             | Development sends            | Not yet                                   |
| Speech and cues                  | Yes                          | Yes                                       |
| One-handed gesture               | Yes                          | Yes                                       |
| Hardware buttons                 | Not available                | Simulated press only                      |
| Sign-in                          | Sign in with Apple           | Refusals only                             |
| Attestation                      | Yes                          | Refusals only                             |
| Phone messages                   | From the iPhone to the watch | Not yet                                   |
| Development session              | Yes                          | Yes                                       |

These have not run on a watch yet and stay open after 1.0:

- a push to a Wear OS watch, and a production push from a TestFlight build;
- sign-in with a Google account and a paired phone, and the `revoked` event of
  Sign in with Apple;
- a Play Integrity token from a real Cloud project;
- messages between a Wear OS watch and an Android phone, the arrival of a
  message from an Apple Watch on the iPhone, the phone API in a phone app of
  your own, and an App Store export with the companion app;
- while a workout is paused: its samples and elapsed time, Autopause, the
  system's pause control with the app suspended, and a relaunch;
- a picker on a Wear OS watch, text input with Scribble, a press of a watch's
  own hardware button, and gyroscope and altitude readings on an Apple Watch;
- the heart-rate permission and the dimmed screen on a Wear OS 6 watch.

## Known limits

- An action of a notification opens the app; it cannot be handled in the
  background.
- Daily health totals arrive while the app runs.
- On a Wear OS watch, one workout delivered heart rate and no steps. The cause is
  not known.
- A changed screen crosses the bridge as a whole tree.
- `wear sync` checks the bundle with the TypeScript compiler's programmatic API,
  so the CLI does not accept TypeScript 7 yet.

## After 1.0

- **Surfaces outside the app** — the first item: complications and Smart Stack
  widgets on watchOS; complications, tiles and, from Wear OS 7, widgets on Wear
  OS. The app declares its surfaces as data and publishes values to them, and
  the system draws each one from a template.
- **Background tasks** — a handler that runs without UI for a few seconds:
  background refresh on watchOS, WorkManager on Wear OS.
- **Huawei Lite Wearable** — compile the render tree to its JS, HML and CSS
  stack.
- **JSX** — a second syntax for the same tree, with the same types and state.
- **Animations for nodes that appear or leave.**
- **Extension stores** — store listings for the
  [Chrome](docs/guide/chrome-extension.md) and
  [Visual Studio Code](docs/guide/vscode-extension.md) extensions. Until then
  they are installed by hand.
- **Bluetooth LE** — scan, connect, read, write and subscribe with the app in
  front, then reconnection in the background.
- **Audio** — long playback and recording, with media controls.
- **Music and song recognition** — MusicKit and ShazamKit on watchOS; through
  the app's server or the phone on Wear OS.
- **Maps** — a map node built on the location plugin.
- **Weather** — WeatherKit on watchOS, and its REST API through the app's server
  on Wear OS.
- **Passive health data** — samples and events delivered while the app is
  closed.
- **Phone-side services** — guides for services that exist only on the phone or
  the web, and adapters for other phone toolkits.
- **Calendar, reminders, payments and voice actions** — as each has a
  counterpart on every supported platform.

A new capability that one platform alone offers, or that needs an entitlement
granted on request, does not become a built-in plugin. The app's own native code
covers it ([native plugins](docs/guide/native-plugins.md)).

## Non-goals

- Tizen watches, which are at their end of life.
- Drawing with a canvas: native renderers keep each platform's scrolling, back
  gestures, type scales and battery behaviour.
- Running the app's script inside a widget, a tile or a complication.
- Downloaded code in shipped apps. The reload of the development tools exists
  only in debug builds.
- What the platforms do not give a watch app: a web view on either platform,
  a speech recognition API and NFC tag reading on watchOS, starting a Live
  Activity or an ECG measurement from the watch, and the Wear OS Data Layer with
  an iPhone.
