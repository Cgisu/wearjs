# Roadmap

wear.js is a JavaScript runtime for smartwatch apps: app logic plus a
declarative Glance UI, drawn with SwiftUI on Apple watchOS and Compose on
Google Wear OS. The state and reactivity model is explicit by
design, so it runs on the most constrained engine we target.

## v0.1 — foundation (tagged `0.1.0-alpha.1`)

- Core runtime, Glance DSL + render-tree schema v1, CLI with both shells
  (watchOS/QuickJS + SwiftUI, Wear OS/Rhino + Compose), haptics and storage
  plugins, dev fallbacks.
- Both shells verified live: watchOS 26.2 simulator and a Wear OS emulator
  run the same demo app end to end, including the full interaction
  round-trip (tap → handler → state → navigate → back).

The tag exists, but its npm publish did not complete, so nothing of it
reached the registry. The first published version is `0.2.0-alpha.1`
(2026-12-13), under the npm tag `next`.

## v0.2 — maturing the authoring surface (current)

The foundation (native rendering, engines, bridge, CLI loop, plugins)
is done. v0.2 grows the surface developers write against, and lands
before going public.

A component is a **Glance** — a reusable unit, not a stateful instance. Its
API is **props** (typed inputs), **events** (`onX` callback props that
round-trip through the bridge), and **slots** (child-node arrays via `body`
on container components). There are no per-component methods or lifecycle —
imperative needs are declarative props or plugin calls, and lifecycle lives
at app and screen level (below).

### In place

- **Theming + wearx** ✅ — `defineTheme` flows the semantic palette (accent,
  positive, warning, critical, muted) to the renderers; wearx is the
  explicit, selector-based global store with computed values and
  `whenever(selector, cb)` for side effects on state change. A type scale is
  not part of the theme yet.
- **Glance components** ✅ — `defineGlance({ props, render })` plus the
  built-in **`W*`** layer (`WScreen`, `WMetric`, `WList`, `WCard` with
  recursive children, …) as the authoring surface. Components are
  stateless (props in, tree out); views are plain builder calls, not markup.
- **wear-router** ✅ — stack params (`navigate(id, params)` → `ctx.params`,
  restored per frame on back), screen lifecycle
  (`{ render, onEnter, onLeave }`), typed routes (`defineApp<State, Routes>`
  compile-checks navigation; omit the map to stay untyped), and guards
  (`canEnter` allows, blocks, or redirects with a type-checked target).
- **Schema v2, first wave** ✅ — `toggle`, `sectionHeader`, `divider`, `card`
  landed schema → DSL → renderers, joining the v1 seven.
- **Layout nodes** — in place: `row` and `stack`, with alignment, spacing
  and arrangement given as named tokens and no pixel values; a row whose
  nodes do not fit its width is drawn top to bottom, by one rule each
  renderer applies at layout time. What a row and a stack hold is checked
  by the validator, the serializer and the renderers. On a round Wear OS
  screen a line near the top or the bottom is moved inward, and drawn
  smaller when it has to be, so that its ends stay inside the circle. A tap
  on each glyph button of a row is a step of the emulator check, with the row
  low on a small round screen, and of the simulator check. Rows and stacks
  have been drawn on an Apple Watch, and the row's taps have run on a Wear OS
  watch.
- **`picker` node** — in place: one value chosen from a list of options or
  from a range on a grid of steps, one action per choice. A field in the
  screen opens the picker: on watchOS the system wheel in a sheet, on Wear
  OS the Wear Material 3 picker on a surface of the renderer's own, closed by
  back and the swipe. The surface's back, swipe and rotary input are
  checked on a Wear OS emulator, and the wheels of the sheet, tapped and
  turned with the Digital Crown, on a watchOS simulator and on an Apple Watch.
  A picker group places up to three pickers side by side for a value in parts,
  such as hours, minutes and seconds, and opens them together.
- **`wear run`** ✅ — syncs, builds, and launches: on watchOS it boots a
  simulator when needed, installs, and launches; on Wear OS it installs and
  launches on a connected device or emulator. With `--device` it builds
  signed and deploys to a paired physical watch; `wear devices` lists
  targets.
- **Shell regeneration** ✅ — `wear sync` brings an added platform in line
  with the CLI and `wear.config.json`, rewriting only what changed. A
  generated file edited by hand is kept aside with a warning before it is
  replaced.
- **Engine sandbox and network policy** ✅ — scripts have no access to
  host-language APIs, evaluations are time-limited, the watchOS engine heap
  is capped, and `fetch` is HTTPS-only in release builds with an optional
  host allow list (`network.allow`) that also covers redirects. Native
  plugin handlers exist only for declared capabilities.
- **App-owned native code** ✅ — `registerAppPlugins` entry points that
  `wear sync` never overwrites, for custom native plugin handlers, and
  app-owned files for the native projects' settings (a Gradle script and a
  manifest on Wear OS, an XcodeGen spec on watchOS).
- **Machine-readable schema** ✅ — one descriptor per node drives a
  payload validator, golden fixtures for every node, a parity test over the
  renderers, and the generated node reference in the `@wearjs/ui` README.
- **Native back** ✅ — the shells mirror the JS stack: the system
  back button and edge swipe on watchOS, system back and swipe-to-dismiss on
  Wear OS, with scroll position kept for covered screens. Covered by an
  on-device UI test on watchOS, and by the Wear OS emulator check, where
  Back and the swipe return to the list at the row it was left at.
- **Safe dispatch and visible errors** ✅ — actions are tied to the render
  and screen they came from, writes in one handler render once, and errors
  in handlers, listeners, and renders are reported.
- **Plugin APIs: phone-link and health** ✅ — one JS API each, with dev
  fallbacks and live event streams. The opt-in `capabilities.health` flag
  wires the permission and usage-description plumbing plus a _synthetic_
  heart-rate source into the shells; real sensors replaced it (item 6
  below).
- **One brand design system** ✅ shared by the renderers.
- **Always-on display states** — in place: when the screen dims with the
  app still in front, the script hears `onDim` with how often the dimmed
  screen is drawn, then the phase, and `onWake` when it is on again. The
  renderers draw the latest render in a dimmed form (outlines on black,
  toned-down colours, the current time on Wear OS), and a node's `dimmed`
  hint hides it or draws `--` in place of its value in the same frame.
  `display.alwaysOn` turns it on for Wear OS, where it is off by default,
  and off for watchOS. The dev page's Dim, the inspector's Dim for a watch
  session, and `t.dim()` in a scenario dim the screen without a watch.
  Checked by the runtime, testing-kit and renderer tests and the shells'
  unit tests, and by a step of the emulator and the simulator check that
  dims the screen and wakes it, which has also run on a Wear OS watch.
  On an Apple Watch the screen has dimmed with the wrist down and under a
  palm, `onDim` and `onWake` arrived, and the dimmed screen drew the latest
  render.

### Remaining — the path to going public

What remains before going
public is the correctness of what exists, then the developer experience
around it. In order:

0. **Release hardening** — what must be true before the repository goes public.
   - _A green baseline._ Lint, formatting, type-tests, and unit tests pass
     on `main`, and every CI lane passes on hosted runners, the two
     on-device interaction lanes included.
   - _Store-ready generated projects._ In place: Wear OS projects target
     API 36, above the API 35 that Google Play has required for Wear OS
     apps since 2026-08-31
     ([target API requirements](https://developer.android.com/google/play/requirements/target-sdk)),
     with an adaptive launcher icon, a
     [splash screen](https://developer.android.com/training/wearables/apps/splash-screen),
     and a pinned Gradle version, whose wrapper scripts the first build
     creates at that version and checksum; watchOS projects carry an
     [app icon](https://developer.apple.com/documentation/xcode/configuring-your-app-icon)
     and a
     [privacy manifest](https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api);
     both take `version`, `build`, and `icon` from `wear.config.json`.
     CI archives the starter and a project with every capability as a
     release build does, unsigned, and checks the watch app in the archive:
     it is built with the watchOS 26 SDK or later, which App Store uploads
     have required since 2026-04-28
     ([upcoming requirements](https://developer.apple.com/news/upcoming-requirements/)),
     and it holds 64-bit code, required since April 2026
     ([64-bit requirement](https://developer.apple.com/news/?id=zt8rydnt)).
     The next minimum: watchOS apps must be built with the
     watchOS 27 SDK or later starting April 2027
     ([announcement](https://developer.apple.com/news/?id=k1mtkt1k)).
     Uploads built with Xcode 27 and the watchOS 27 SDK are already
     accepted.
   - _Store artifacts._ In place: `wear build watchos --release` archives
     an iOS container that embeds the watch app and exports it for App
     Store Connect (`xcodebuild` offers that method only for this shape),
     and `wear build wearos --release` builds an Android App Bundle signed
     with the developer's
     [upload key](https://developer.android.com/studio/publish/app-signing),
     with the code and resources shrunk
     ([R8](https://developer.android.com/build/shrink-code)) under keep
     rules for the script engine that the emulator check runs against.
     Each store has taken a release build of the example app: Google Play on
     its internal testing track, and App Store Connect as an upload that
     finished processing without an error.
   - _Verified on real hardware._ Each shell runs on physical watches, not
     only simulators and emulators: taps and navigation, Digital Crown
     scrolling, haptics, storage across a relaunch, `fetch` over the
     watch's own network, timers with the wrist down, and a long-running
     session. `wear run watchos --device` deploys to a paired Apple Watch
     (Apple:
     [running on a device](https://developer.apple.com/documentation/Xcode/running-your-app-on-simulated-or-physical-devices),
     [Developer Mode](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device));
     On an Apple Watch and on a Wear OS watch, taps and navigation, scrolling
     with the crown, haptics, storage across a relaunch, `fetch`, timers
     with the wrist down and a session of five minutes have run. On the
     Wear OS watch the timers ran while its always-on display showed the
     app, and the session with the screen off.
   - _Docs that get a newcomer to a working app._ In place: a guide in
     [`docs/`](docs/README.md) — getting started, the app model, screens,
     state, plugins, configuration, developer tools, engine limits,
     shipping, troubleshooting, and a tutorial whose finished app is
     [`examples/workouts`](examples/workouts). A test executes its
     examples, runs the example through the bundle pipeline, and checks
     its links, commands, flags, configuration keys, and quoted messages
     against the code. `pnpm docs:build` makes a website of the guide and
     the generated reference from `docs/`. Remaining: a public address for
     it.
   - _A publish pipeline that works._ In place: the release workflow runs
     every CI job on the tagged commit and publishes only when all of them
     pass, and it checks that the tag names every package's version. A
     prerelease publishes under `next` and is tagged with its label
     (`alpha`, `beta` or `rc`); while no version without a prerelease part
     exists, npm's `latest` follows the newest prerelease. `0.2.0-alpha.1`
     was published this way, and a project made from the published packages
     has run on a Wear OS emulator and on a watchOS simulator. Every package
     ships a README and a license file. The publish turns
     [provenance](https://docs.npmjs.com/generating-provenance-statements)
     on when the repository is public, through `NPM_CONFIG_PROVENANCE`,
     since `pnpm -r publish` does not pass `--provenance` on to npm, and the
     last step checks that every published package carries it. The
     release's page on GitHub is made after the publish, with the version's
     section of the changelog and the packaged VS Code extension. Remaining:
     a public source repository, which provenance needs, and
     [trusted publishing](https://docs.npmjs.com/trusted-publishers) in
     place of the access token: a trusted publisher for each package on
     npmjs.com, with dist-tag changes allowed. npm drops a trusted publisher
     that has published nothing within two days, so they are created right
     before a release.
1. **Dev loop** — in place: the developer-tools protocol and the runtime
   hook that emits it (`@wearjs/core/devtools`, development bundles via
   `--dev`), the browser preview renderer (`@wearjs/preview`), and
   `wear dev`, which runs the app in a browser preview with rebuild, reload,
   a build-error overlay, and logs in the page and the terminal.
   The same loop runs on a device: with `wear dev --target`, saving a
   source file rebuilds the device bundle and the running debug app
   restarts its script with it, without a native rebuild or reinstall, and
   an app that connects or is relaunched after an edit is brought up to
   date. Errors are mapped to source lines and open in the editor, in the
   browser preview and for an app running on a device. Loading a
   bundle from the development machine is a debug-build-only path —
   release builds keep running the bundled script only (see Non-goals).
2. **Docs generated from source** — the node reference is generated from
   the schema descriptors, the CLI's command and `wear.config.json`
   references from the registered commands and the configuration spec, and
   the JavaScript API reference (one page per public package) from the
   TypeScript sources. The website that `pnpm docs:build` makes from
   `docs/` lists the generated pages beside the guide.
3. **Schema v2, second wave** — `icon` is in place: 51 glyphs drawn with
   SF Symbols on watchOS and, on Wear OS, the Material icons that ship with
   Compose or vectors drawn for wear.js, as a node and as an optional leading
   glyph on buttons and list rows. `image` is in
   place for pictures bundled with the app (PNG and JPEG under the app's
   `assets/` folder, copied by `wear sync` with size limits); loading
   from the network is not. `slider`, `stepper`, and `chip` are in place
   with the platforms' own controls; numbers travel as decimal text on a
   step grid, so a handler never sees floating-point drift. Each node
   landed schema → DSL → renderers → docs in one commit. `input` is in
   place as well: one line of text entered with the system's own input
   (dictation, Scribble or a keyboard on watchOS, the remote input on Wear
   OS), with no password form.
4. **App lifecycle** — in place: `onPause` / `onResume` on `defineApp` for
   leaving the front and returning to it, alongside the existing `start` /
   `stop`, and opt-in `restore`: when the system ends the process of an app
   that is not in front and the user returns within a window, the app comes
   back on the screen the user left, with the navigation stack, its
   parameters, the app state, and each screen scrolled to the row it was
   left at. Both have run on a Wear OS emulator (leaving the front and
   returning, a process ended in the background and restored two screens
   deep, a font scale change without a restart), and all but the font scale on
   a Wear OS watch.
5. **Digital Crown haptics** — scrolling is in place: a watchOS screen
   scrolls in a system list, which plays a detent per row
   ([Human Interface Guidelines](https://developer.apple.com/design/human-interface-guidelines/digital-crown)),
   and the Wear OS list handles rotary input with haptics by default
   ([Wear Compose 1.4](https://developer.android.com/jetpack/androidx/releases/wear-compose)).
   A tapped slider takes the crown on watchOS, which is the system's
   behaviour for that control. On a Wear OS watch the crown has scrolled a
   list with its haptics, and on a screen with a slider it scrolls the screen.
6. **Device capabilities** — the native side of the two opt-in plugins.
   - **health** — in place: `HKWorkoutSession` with `HKLiveWorkoutBuilder`
     on watchOS (HealthKit entitlement, share and update usage descriptions
     from the configuration, the workout-processing background mode,
     recovery of a workout after a crash) and Health Services on Wear OS
     (`ExerciseClient` in a foreground service of the health type,
     `MeasureClient` for heart rate, `BODY_SENSORS` up to API 35 and
     `READ_HEART_RATE` from API 36). The synthetic source is gone. A workout
     with heart-rate and step samples has run on a Wear OS emulator with the
     Health Services synthetic providers. On a Wear OS watch a workout has
     started, paused, resumed and ended, and was found again after its process
     was ended. On an Apple Watch a workout has delivered heart rate, active
     energy and steps. A real walk on a Wear OS watch has delivered heart rate
     and steps, and another walk heart rate and no steps. Remaining: why the
     steps of that walk did not arrive. Pause, resume and the current workout are in
     place: `pauseWorkout()` and `resumeWorkout()` resolve once the platform
     reports the new state, `getWorkout()` answers the workout a relaunched
     app finds, and the `workout` event carries `paused`, also for the
     system's pause control on watchOS. A synthetic workout has paused and
     resumed on a Wear OS emulator. Remaining, on a watch: the samples and
     the elapsed time while paused, what the motion pause events of Autopause
     change, a paused workout after a relaunch, when the system hands a
     workout back against the first `getWorkout()`, and the system's pause
     control while the app is suspended.
   - **phone-link** — in place behind `capabilities.phoneLink`: on watchOS
     the iOS container becomes a companion iPhone app (WatchConnectivity on
     both sides, the watch app still runs without it); on Wear OS a `phone`
     module with the same application id and signing (Data Layer on both
     sides, a listener service on the phone). Both carry the same JSON
     payloads, and `wear run` installs the phone app. `transfer` queues a
     message that reaches the other side when it is not running: the
     system wakes the app, the native side keeps the message in an inbox,
     and the script receives it on its next start. From an iPhone to its
     Apple Watch, live, queued and context messages have arrived. Remaining:
     a run on a Wear OS watch and an Android phone, an App Store export with
     the companion, and a run of the Capacitor plugin over the same native
     modules on a paired iPhone and Android phone (it builds, and
     `phoneLink.phoneApp: "external"` leaves the phone app to it); adapters
     for other phone toolkits after 1.0. A handler that runs without the UI
     when a queued message wakes the app waits for the background tasks after
     1.0: the system decides when it delivers and how long the app runs, and
     an alert that must arrive at once goes through push.
7. **create-wear → publish** — in place: a TypeScript app entry
   (`app/app.ts`, with typed routes), `wear init --typescript`, and the
   `create-wear` package, which makes a complete project (a `package.json`
   with scripts, `tsconfig.json`, the starter app). It is on npm, and
   `npm create wear@next` runs it. Remaining: go public.

## Later in 0.x — remaining framework surface

- **One engine** — in place: the Wear OS shell runs QuickJS, the engine of
  the watchOS shell, through JNI, from native libraries that the CLI ships
  with a record of how they were built, so an app build needs no NDK. The
  32-bit library has passed on a watch, and Rhino, which was the
  alternative until then, is removed with the ES5 lowering it needed. Each
  shell loads the same script. CI holds the engine's heap to a limit for the
  starter and each example app, and to no growth over 400 renders.
  Remaining: the engine check of `wear sync` without the TypeScript
  compiler's programmatic API, which TypeScript 7 does not have, so that
  the CLI's range for TypeScript can open.
- **Wear OS renderer on Material 3** — in place: the shell builds with
  Android Gradle Plugin 9.5, which compiles Kotlin itself, Kotlin 2.5 and
  Gradle 9.8, and renders with
  [`compose-material3`](https://developer.android.com/jetpack/androidx/releases/wear-compose)
  1.7.2 in place of Compose for Wear OS Material (2.5): the app and screen
  scaffolds, Material 3 buttons, switch buttons, slider, pickers, progress
  indicator, scroll indicator, colour scheme and type scale. The time, its
  scroll-away and the start of each list clear of it stay the renderer's
  own.
- **`input` node** — in place: one line of text entered with the system's
  own input, `TextFieldLink` on watchOS and the remote input on Wear OS. The
  node is not for credentials: no password is typed on the watch.
  On an Apple Watch, text has come in from the keyboard and by dictation, and
  on a Wear OS watch from the system's input. Remaining: Scribble.
- **JSX as a second syntax** — a screen written in JSX produces the same
  tree as the `W*` builders, with the same types and the same explicit
  state. Nothing else changes: there is no second component model.
- **App testing kit** — in place: `@wearjs/testing` and `wear test`, with
  scenarios that start an app, tap, answer plugin calls with data or with
  one of the plugin's failures, advance time and relaunch, and assert on
  what is rendered. They run on Node without a watch, and the same file runs
  in a watch engine (`--engine quickjs`) and inside the app on a
  simulator or an emulator (`--target watchos|wearos`), where a scenario
  passes when its transcript equals the one on Node. A scenario that
  relaunches the app is listed as not run on a device.
- **Per-node animation hints** — in place: `animate: 'value'` on a keyed
  text or metric draws a change of its value with the platform's motion,
  never while dimmed, under reduced motion, on navigation or after a
  control's change; the progress ring moves to a new value under the same
  rules. The motion has run on an Apple Watch. Remaining: motion for a node
  that appears or leaves, and a run on a Wear OS watch.
- **Submission guides** — in place: the Shipping page of the guide lists,
  for each platform, what to fill in in App Store Connect and in Play
  Console, what the generated project declares for each capability and what
  to declare or justify in the store (purpose strings, background modes,
  foreground service types, the health and location declarations, App
  Privacy and Data safety), and the review points that commonly apply to
  watch apps. `wear doctor` notes the kinds of declaration a project's
  configuration calls for. Remaining: guidance for watch faces and
  complications, which applies once the runtime ships either; a finished
  review in each store, to confirm the answers.

### Capability plugins

A capability is a plugin, `@wearjs/plugin-<name>`: one JS API, a development
fallback, and a native handler on each platform. Each one is opt-in through
`capabilities.<name>` in `wear.config.json`, and the CLI adds the
entitlement, usage strings, permissions and service declarations only to an
app that asks for them. A script runs only while the app's process runs, so
an entry says what works with the app in front and what a native session
keeps alive. In this order:

1. **sessions** — in place behind `capabilities.sessions`: a long-running
   task of the user (a timer, a breathing exercise) stays alive with the
   wrist down: an extended runtime session on watchOS, whose type
   (self care, mindfulness, physical therapy) must fit the app's purpose
   and limits it to 10 minutes or an hour, and a foreground service on Wear OS, where the system shows the elapsed
   time or the countdown without the script: a Live Update on Wear OS 7 and
   higher, an Ongoing Activity below that. Workouts stay in the health plugin,
   which shows them the same way.
   The Wear OS side has run on an emulator: the foreground service with its
   Ongoing Activity, the end of a countdown and `end`; on a Wear OS 7.1
   emulator the session's notification was promoted (`PROMOTED_ONGOING`), and
   the same has run on a Wear OS watch. On an Apple Watch, a breathing
   exercise has gone on with the wrist down, and on a Wear OS watch a
   session's timer has gone on for five minutes with the screen off, and a
   countdown has ended in time.
2. **notifications** — in place behind `capabilities.notifications`:
   permission, immediate, scheduled and repeating delivery (a time of the
   day, every day or on some weekdays), up to three actions, and priority
   (UserNotifications on watchOS; `NotificationManager` with inexact alarms
   on Wear OS, re-armed after a restart and a change of the time zone). The system draws the
   notification; the script supplies its content and receives the chosen
   action when the app is running or opens for it, also when the action
   launched the app. On a Wear OS emulator, a scheduled notification's
   action has reached the script from the notification stream, and choices
   forged without the install's secret were ignored. On a Wear OS watch, a
   notification was shown, forged choices were ignored, and a repeat was shown
   with the app ended and set again for the next day. On an Apple Watch and on
   a Wear OS watch, a chosen action and a tap on the notification have reached
   the script, and on the Apple Watch a daily repeat has kept its local time
   after a change of the time zone. Remaining: handling an action without
   opening the app.
3. **push notifications** — in place behind `capabilities.push`: token
   registration and delivery straight to the watch app through APNs on
   watchOS and Firebase Cloud Messaging on Wear OS, into the notifications
   plugin; the system shows a pushed notification at
   once, also while the app is closed, and a tap or one of its buttons, from
   a category the app registered, reaches the same `action` listener. `wear
push` sends one from the developer's machine, with the signing key kept
   outside the project, so a script or a build can notify the watch when it
   finishes. Remaining: a run on a Wear OS watch, the buttons of a pushed
   notification on a Wear OS watch, and a production send from a TestFlight
   build.
4. **health, beyond workouts** — in place behind `capabilities.health`: a
   heart-rate reading (the newest stored sample on watchOS, where the watch
   measures on its own schedule; a sensor reading with the app in front on
   Wear OS) and today's steps, distance and energy (HealthKit statistics on
   watchOS; daily totals the platform delivers in batches on Wear OS). The
   reading and the totals have run on a Wear OS emulator with the Health
   Services synthetic providers, and a reading has come in on a Wear OS watch.
   Remaining: the totals on a Wear OS watch, and daily totals delivered while
   the app is closed.
5. **motion** — in place behind `capabilities.motion`: accelerometer and
   gyroscope readings in batches (m/s², rad/s), steps since the start of
   the updates, and relative altitude with air pressure, while the app is in
   front, at up to 50 Hz (Core Motion on watchOS, SensorManager on Wear OS).
   Accelerometer batches have run on a Wear OS emulator, which has no step
   counter, and on a Wear OS watch, where steps, the gyroscope and altitude
   have arrived as well. On an Apple Watch, steps have arrived.
6. **location** — in place behind `capabilities.location`: one position, or
   a stream while the app is in front, with when-in-use permission
   (approximate or precise) and events when the fix is lost or regained
   (Core Location on watchOS, the fused location provider on Wear OS).
   Location in the background belongs to a workout session only.
   Updates and the refusal after the permission was revoked have run on a Wear
   OS emulator, from emulated positions, and on a Wear OS watch.
7. **gesture and button input** — a button marked as the screen's primary
   action answers the system's one-handed gesture (Double Tap from
   watchOS 11, the one-handed gesture of Wear OS 7), and presses of a
   watch's extra hardware buttons reach the script on Wear OS. In place:
   `primaryAction` on the button node, run by Double Tap on watchOS and by
   the first multifunction button on Wear OS, and `@wearjs/plugin-buttons`
   behind `capabilities.buttons`, which hands the multifunction buttons to
   the script while it listens. The Wear OS one-handed gesture is wired to the
   primary action through Compose for Wear OS, and JVM tests run what the
   library would. On a Wear OS 7.1 emulator, the double pinch that the
   system's gesture service injects ran the primary action of a button on
   the screen, and that button showed the gesture's hint. On an Apple Watch,
   Double Tap has run the primary action and no other button. On a Wear OS 7
   watch, the double pinch has run the primary action, and the button showed
   the hint. Remaining: a press of a watch's own button. A first multifunction button press, injected on a Wear OS emulator
   and on a Wear OS watch, reached a listener and otherwise ran the primary
   action; the emulator lists no buttons, so `getButtons` is unchecked.
8. **speech and cues** — in place behind `capabilities.speech`: spoken
   text with a rate and a language, interrupted by the next speech or by
   `stop`, and five short cue sounds synthesized as tones; while they
   play, the shell asks the system to lower other audio
   (AVSpeechSynthesizer and AVAudioEngine on watchOS, TextToSpeech and
   AudioTrack on Wear OS). Speech, a cue and `stop` have run on a Wear OS
   emulator with its text-to-speech engine and on a Wear OS watch.
9. **sign-in** — in place behind `capabilities.signIn`: Sign in with
   Apple on watchOS (its entitlement with `watchos.signInWithApple`),
   Google accounts and saved passwords through Credential Manager on
   Wear OS, and OAuth with PKCE whose code the app's server exchanges, in a
   web session on the watch on watchOS and with the browser step on the
   phone on Wear OS. The app keeps its session in secure storage; no
   password is typed on the watch, and saved passwords are left out on
   watchOS, where the password request never completes. The guide shows
   what the server verifies and how it revokes Apple tokens when the user
   deletes the account. On a Wear OS emulator without a phone or an
   account, availability and the refusal of the web flow have run. On an
   Apple Watch, Sign in with Apple has given its token and the state
   `authorized`, and a closed sheet has failed with `CANCELLED`. Remaining:
   the `revoked` event on a watch and a run on a Wear OS watch with a Google
   account and a paired phone.
10. **app attestation** — in place behind `capabilities.attestation`:
    evidence for the app's own server that a request comes from the genuine
    app on a genuine device. App Attest keys, attestations and assertions
    and DeviceCheck tokens on watchOS, Play Integrity standard requests on
    Wear OS, both bound to a SHA-256 hash of the same client data. The
    script receives the platform's token or assertion; checking it is the
    server's job, and the guide lists the checks. An Apple Watch has given a
    key, an attestation, an assertion and a device token. On a Wear OS
    emulator and on a Wear OS watch, the refusals before `prepare` and for an
    unknown Cloud project have run. Remaining: a token from a real Cloud
    project on a Wear OS watch.

A capability that only one platform offers, or that needs an entitlement
granted on request (home automation, water depth, fall detection, nearby
ranging, on-device language models), is not a plugin in the box: app-owned
native code covers it.

## Toward 1.0

Versions before 1.0 ship as 0.x releases. `v1.0.0` is tagged only when all
of the following hold.

- **Framework** — core, ui, wearx, the CLI, and the plugins cover the
  documented surface: the planned schema nodes on every renderer, app
  lifecycle with state restoration, always-on display states, real health
  sensors, phone-link with a companion contract, and the capabilities
  listed for 0.x (sessions, notifications, push notifications, health
  beyond workouts, motion, location, gesture and button input, speech and
  cues, sign-in, app attestation).
- **Platforms** — watchOS and Wear OS pass on physical watches and meet
  the store requirements current at release time. A release build of the
  example app has been accepted by each store's own validation: an upload
  to App Store Connect and to an internal testing track on Google Play.
  In place: every step of the Wear OS emulator check passes on a Wear OS
  5.1 (API 35), a Wear OS 6.0 (API 36) and a Wear OS 7.1 (API 37)
  emulator.
- **Developer tools** — one inspector, built once and embedded in three
  hosts:
  - **Web** — served by `wear dev` next to a browser preview of the app
    (a DOM renderer for the render tree with a watchOS and a Wear OS skin).
  - **Chrome extension** — the same inspector as a DevTools panel.
  - **VS Code extension** — run and device commands, a device picker, the
    preview and inspector beside the editor, a schema for
    `wear.config.json`, snippets, and diagnostics.

  The inspector shows the render tree with node props, app and store state
  with a change timeline, the navigation stack, plugin bridge traffic with
  event simulation, logs and errors mapped to source, and render
  performance. It attaches to the browser preview or, through the dev
  server, to an app running on a simulator, emulator, or watch.

  In place: the session model, the host adapter, the panels
  (`@wearjs/devtools`), the web host (`wear dev` serves the inspector
  beside the preview), and the Chrome extension, checked in Chrome's own
  DevTools, which still needs a store listing, and the VS Code
  extension (commands, devices view, preview panel, configuration schema,
  snippets, diagnostics from `wear doctor` and `wear sync --check`, a
  project view with capability toggles, welcome text, and a walkthrough),
  which is packaged into an extension file
  (`pnpm --filter wearjs-vscode package`) that the editor check installs
  and runs (`test:editor --packaged`), and which still needs a publisher
  and a Marketplace listing. A tracked check runs the extension in Visual Studio
  Code on macOS (`pnpm --filter wearjs-vscode test:editor`) on a project
  made by `wear init`: the recording commands, the debugger, a session
  file, the preview panel and its lens, the diagnostics, and the platform
  and device pickers of the commands that need a watch. The dev server
  relays a device's events and commands, and the page mirrors a device and
  points the inspector at it. The watchOS shell connects in development builds
  (`wear dev --target watchos`, with `--device` for a paired watch through
  the `devicectl` tunnel, since a physical Apple Watch cannot be assumed to
  reach the development machine over the network), and so does the Wear OS
  shell in debug builds (`wear dev --target wearos`). A changed bundle
  reloads on the device without a rebuild, and errors are mapped to source
  with open-in-editor, in the browser preview and on a device. The loop has
  run on a paired Apple Watch, where a saved edit reaches the watch within a
  few seconds, on a Wear OS watch, on a watchOS simulator and on a Wear OS
  emulator. Tracked checks run the loop on a watchOS simulator
  (`e2e/simulator`) and on a Wear OS emulator (`e2e/emulator`): a saved edit
  reloads without a rebuild, an error is mapped to the app's source, and the
  app's place is kept across a reload and a relaunch.

  Also in place: in the browser preview the script runs in the page with
  its source map, so the browser's debugger stops at a line of the app's
  own source, steps and reads its variables; the guide says how, and a
  browser check sets a breakpoint through the map. A bridge trace carries
  the failure code. The preview lists every plugin call, answered by the
  development fallbacks, with the calls that carry credentials redacted as
  on a watch. The Simulate panel answers a plugin call as a shell would: with
  a failure of the plugin's table, with the shell's `DISABLED` or
  `NOT_IMPLEMENTED`, or, for a permission request, with every permission
  denied, which resolves with the data the shells send for a denial. The
  answers run in the preview and, through the bridge, in a development
  build on a watch; the core specs, a development bundle run on a Wear OS
  host, a browser check and a step of the emulator and of the simulator check
  cover them. Answers have run in a device session with an Apple Watch and
  with a Wear OS watch. The answer form in the Chrome extension's panel is
  checked inside Chrome's own DevTools, and the one in the page that Visual
  Studio Code frames in the editor itself: the editor check sets an answer for
  a plugin of the app there, and the app's next call takes it.

  The inspector observes an app, sends it commands and answers its plugin
  calls; it does not stop the script on a watch. Before 1.0:
  - **Debugging a fault that shows only on a watch.** A session is recorded
    on the device (its inputs, the plugin answers and the timers) and
    replayed on the development machine under the standard JavaScript
    debugger. A debugger attached to the engine on the watch is not
    planned. In place: `wear dev --record` (with `--include-app-data` and
    `--redact`), `wear replay` with its report and `--inspect`/`--break`,
    and Record, Stop and Replay in the page; `--until` ends a replay after
    an entry, and the VS Code extension records, lists and replays
    recordings and replays one under the editor's debugger. The conformance lanes and
    the browser checks cover the command line and the page, and the
    extension's tests cover its commands; one step of the Wear OS emulator
    check and one of the watchOS simulator check replay a recording made
    there, and write it as a scenario that passes `wear test`. `wear replay --to-scenario` writes a recording as a scenario
    file for `wear test`, with its actions resolved to nodes, its plugin
    answers and request results as tables and its time as `t.advance`.
    In Visual Studio Code itself, a check lists a recording, replays it,
    writes it as a scenario, and replays it under the editor's debugger,
    which stops in the replay; ending the debug session ends the replay.
    With a Wear OS emulator running, the same check opens the preview on
    it, starts a recording from the editor, taps once in the mirror of the
    device, stops the recording, and finds it in List Recordings.
  - **A reload that keeps the app's place.** A development reload restores
    the navigation stack and the state through the snapshot the runtime
    already takes for a relaunch, instead of starting at the first screen.
    In place for an app with `restore`, with the limits of a relaunch: the
    browser preview has the app leave the front before it reloads, keeps
    the snapshot the runtime saves, and offers it to the new bundle; the
    shells pause the old script when the app is in front and offer its
    snapshot to the new one. A browser check, the generated watchOS runtime
    on the Mac, the Wear OS emulator check and the watchOS simulator check
    cover it.
  - **Requests.** A view of `fetch` calls with status, timing and refusals
    by the network policy; the preview applies `network.allow` as a shell
    does. In place: the Activity panel lists each call from the script's
    side, in the preview and in a development build on a watch, with no
    change to the shells, and the preview applies `network.allow` and a
    debug build's rules with the shells' messages; the core specs, a
    development bundle run on a Wear OS host, a browser check and a step of
    the emulator and of the simulator check cover them. A browser follows
    redirects without showing them to the page, so the preview checks where
    they ended, not each hop. The panel has listed the calls of a device
    session with an Apple Watch and with a Wear OS watch.
  - **Sessions as files.** A session can be saved and opened again, with
    app data left out unless the developer includes it. In place: Save and
    Open in the `wear dev` page and the Chrome panel, checked in a browser
    and, for the panel, in Chrome's own DevTools, and a command that opens a
    file in Visual Studio Code, checked in the editor (the inspector reads
    the file; a file of another version is refused). Save in the page that
    the editor frames goes through the editor's save dialog; a browser check
    covers it with a simulated parent, and the editor check drives the
    framed page: the file written where the dialog says, the line that names
    it, `Not saved.` for a cancelled dialog, no download begun, and only the
    base name of a name with a directory part offered.
  - **The same inspector in every host.** The Chrome panel maps stack
    frames, opens the editor and attaches to a device session, as the dev
    page does. In place, checked in a browser with a simulated DevTools
    channel and in Chrome's own DevTools, with the extension loaded unpacked
    (`pnpm test:e2e:chrome-devtools`).

- **Security** — a documented threat model and seven controls
  ([SECURITY.md](SECURITY.md)):
  1. an engine sandbox — no host-language APIs from scripts, memory and
     execution limits;
  2. a network policy — HTTPS only in release builds, a declared host allow
     list, applied to redirects as well;
  3. a capability-gated bridge — a built-in plugin's native handler exists
     only when the app enables its capability, a plugin package adds native
     code only when the app enables it, and the app's own native handlers
     can replace built-in ones;
  4. a secure-storage plugin backed by the platform keystore, and a
     generated privacy manifest;
  5. development channels compiled out of release builds, the Wear OS and
     simulator channels with a per-start device token;
  6. bundled engines on patched upstream releases, with a dependency audit
     in CI;
  7. releases published with provenance, a security guide for app authors,
     and a configuration check in `wear doctor`.
- **Docs** — a generated reference, guides, one complete example app, and
  `create-wear`. In place: the showcase app,
  [`examples/tempo`](examples/tempo/README.md), which uses typed routes,
  guards, stores, a theme changed at run time, and seven plugins with a
  fallback for each, and is bundled for each shell and driven by a test.

Order of work: release hardening; a machine-readable schema (the reference,
the parity check, the preview renderer, and the inspector all read it);
`wear dev` with the browser preview; the inspector; device sessions; the
VS Code and Chrome hosts; then the remaining framework items above.
Security controls land with the component they protect, starting with the
engine sandbox in release hardening.

## After 1.0

- **Surfaces outside the app** — the first item after 1.0: complications
  and Smart Stack widgets on watchOS; complications, tiles and, from Wear OS
  7, widgets on Wear OS. An opt-in plugin: the app declares its surfaces as
  data and publishes values to them, and the system draws each one from the
  stored values with one of a few templates (a value, progress, a
  countdown). A tap opens the app at the route declared for the surface.
- **Background tasks** — a handler the runtime runs without UI for a few
  seconds: background refresh on watchOS, WorkManager on Wear OS. It
  follows the surfaces outside the app, which are its main use and, on
  watchOS, a condition for the system to grant the time.
- **Huawei Lite Wearable target** — compile the render tree to the JS+HML+CSS
  stack (the DSL was designed as a transpile source).
- **Bluetooth LE** — the central role: scan, connect, read, write and
  subscribe with the app in front, then reconnection and alerts in the
  background within each platform's limits.
- **Audio** — long-form playback and recording with the background modes
  and foreground-service types they need, and media controls.
- **Music and song recognition** — Apple Music access through MusicKit
  and song recognition through ShazamKit on watchOS; on Wear OS the same
  requests go through the app's server or the phone.
- **Maps** — a map node in the render tree, built on the location plugin:
  MapKit's `Map` on watchOS and the Maps SDK on Wear OS. The `wear dev`
  preview draws it with MapKit JS.
- **Weather** — current conditions and forecasts: WeatherKit on watchOS,
  and the WeatherKit REST API through the app's server on Wear OS, so no
  service key ships inside an app.
- **Phone-side services** — guides for services that exist only on the
  phone or the web, reached from the watch over phone-link: activities for
  schoolwork through ClassKit, document export through the Creator Studio
  document API, and organizational account data through Account &
  Organizational Data Sharing.
- **Passive health data** — background delivery of health samples and
  events to a native listener that hands them to the script when it next
  runs.
- **Calendar and reminders, payments, and voice and system actions** — as
  each has a counterpart on every supported platform.

## Known architectural debts

- **Render diffing**: writes in one turn are drawn by one render, and a
  payload identical to the one on screen is not sent again. A changed screen
  still crosses the bridge as a whole tree. What remains is keyed diffing on
  the native side, so that a renderer updates only the nodes that changed;
  fine at glance scale, needed before the DSL grows list-heavy nodes.
- **Store-level subscriptions** (paid): a screen's render records each
  `select` and `computed` value it reads, and a write to the store runs the
  screen function only when one of them returns another value. `select` and
  `whenever` take an `equal` function, and `shallowEqual` from
  `@wearjs/wearx` compares a derived array or object entry by entry, so a
  selector that builds a new list can stay quiet after an unrelated write.
  The app's own state (`ctx.state`) runs the screen function after every
  `set`, and stays that way for 1.0: a tree that did not change is not sent,
  and a value that is written often belongs in a store. The guide does not
  fix how often a screen function runs, so recording the reads of the app's
  state as well stays possible in a later version.
- **Native-side testing** (largely paid down): the shells ship on-device
  interaction tests that drive a real tap through the bridge to JS and back —
  a Compose test on Wear OS (`connectedDebugAndroidTest`) and an XCUITest on
  watchOS (`xcodebuild test`), plus decoder unit tests on both: JVM parser
  tests on Wear OS and XCTest decoder tests on watchOS, written against the
  same payloads (the Swift ones also run on macOS without a simulator). CI
  lanes run all of them on hosted runners (the watchOS interaction lane also
  runs the decoder tests).
- **Renderer visual parity**: mostly paid — the renderers now share one
  brand design system (green accent, metric stat tile with large value +
  unit, progress ring with a centered label, consistent spacing and type).
  Every prop of the schema has an effect in each renderer, or names the
  platforms that honour it, and the node reference lists the known
  differences in how they draw a node. Remaining: closer-to-mockup polish
  without flattening each platform's native feel (Wear chips, watchOS crown
  scrolling).
- **Wear OS target API**: the shell targets API 36 (Wear OS 6), above the
  floor of 35 for Wear OS apps on Google Play, and compiles against API 37.
  At 36 the heart-rate permission is `READ_HEART_RATE` (with `BODY_SENSORS`
  kept for watches up to API 35), and on a Wear OS 6 watch the activity
  observes ambient mode, because the system keeps the app resumed while
  dimmed. The JVM tests cover the permission and ambient decisions, and on a
  Wear OS 6.0 emulator image the emulator check passes: a workout and the
  heart-rate readings with the permission granted, the heart-rate prompt
  refused and allowed, the dimmed screen with the always-on display on and
  off, a target-35 app's `BODY_SENSORS` request, which the system grants
  together with `READ_HEART_RATE`, and Back and the swipe. What remains is
  the same on a physical Wear OS 6 watch. Target 37 adds a local-network
  permission and stricter rules for audio in the background.
- **Engine currency**: the vendored QuickJS is the 2026-06-04 release, in
  the watchOS shell and in the Wear OS shell's library; re-check it against
  upstream before each release, and rebuild the Wear OS libraries with it.

Paid since first written: watchOS JS now runs on a dedicated serial queue
(main thread only for UI/haptics) and tolerates that queue changing threads,
bridge calls support an opt-in timeout with a typed error, and a release
bundle holds neither the developer-tools code (the hook, the protocol, the
development event routes) nor the plugins' development fallbacks
(`DevHealth`, `DevStorage`, …), which each plugin writes under a
`__WEAR_DEV__` condition.

## Non-goals

- Tizen Galaxy Watch (EOL platform).
- Owning pixels via canvas — native renderers keep platform semantics
  (crown/bezel scrolling, back gestures, type scales, battery behavior).
- Running the app's script inside a widget extension, a tile or a
  complication service: the system draws those surfaces from values the app
  stored.
- Executing downloaded code on watchOS in shipped apps (bundled scripts
  only, per the
  [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/),
  2.5.2). The dev loop's reload path exists only in debug builds.
- What the platforms do not give a watch app: a web view on either
  platform, speech recognition as an API and NFC tag reading on watchOS,
  starting a Live Activity from the watch, starting an ECG measurement
  (recorded ones can be read), and the Wear OS Data Layer with an iPhone.
