# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.1.0-beta.1] - 2027-01-02

A test version with widgets. To try them, install every `@wearjs` package of the
project with `@next`. Without a tag, the packages of 1.0.0 stay at that version.

### Added

- Widgets: `@wearjs/plugin-widgets` shows values of the app on the watch face,
  in the Smart Stack of Apple Watch and as tiles on Wear OS, also after the app
  has closed. The app declares them in `widgets.ts` with the templates
  `progress`, `value` and `countdown`, publishes values with
  `widgets.<id>.publish(values)`, and a tap opens a screen. Opt-in with
  `capabilities.widgets` ([Widgets](docs/plugins/widgets.md)); a project made with
  `npm create wear` and the plugin starts with an example.
- Native code of a watchOS app can take a URL that the system opens the app
  with: `WearAppEvents.onOpenURL`.

## [1.0.0] - 2027-01-02

The first release without a pre-release tag. The code of the packages is that of
`1.0.0-rc.1`, whose [section](CHANGELOG.md#100-rc1---2027-01-01) lists what was added, changed and
fixed since `0.2.0-alpha.1`. The [guide](https://wearjs.dev) describes what wear.js
contains, and the [roadmap](ROADMAP.md) names its known limits and what follows.

### Changed

- The packages name `https://wearjs.dev` as their home page on npm.

## [1.0.0-rc.1] - 2027-01-01

### Added

- A phone app built with Capacitor 9 can talk to the watch app:
  `@wearjs/plugin-phone-link` is also the Capacitor plugin `PhoneLink`
  (Swift Package Manager on the iPhone, an Android library), compiled from
  the same phone sources as the generated phone apps, and
  `@wearjs/plugin-phone-link/phone` is its API, with the payloads and the
  failures of the watch API and a browser fallback. `phoneLink.phoneApp:
"external"` in `wear.config.json` stops the CLI from writing and
  installing a phone app, and `wear doctor` names the ids the phone app
  needs. `answeredError` in `@wearjs/core` turns a rejection of another
  bridge into a `WearError`.

- The phone side of phone-link, in the generated iPhone companion app and
  Android `phone` module, keeps the watch's messages that the phone app has
  not taken in an inbox until they are acknowledged: without `onMessage`,
  `onQueued` says that a message waits, `takeQueued` gives the waiting
  messages oldest first, and `ackQueued` removes those handled. Setting
  `onMessage` hands them over as before. Every failure of the phone side
  carries a code of `PHONE_LINK_FAILURES`: a `WearPhoneLinkError` on the
  iPhone, and `sendMessage`, `transferMessage` and `publishContext` on
  Android, where `send`, `transfer` and `updateContext` give the message as
  before.

- On Wear OS 7 and later, the notification of a session is a Live Update
  instead of an Ongoing Activity: it requests promotion and counts with the
  chronometer (up from the start, or down to `endsAt`). A project with `capabilities.sessions` declares
  `POST_PROMOTED_NOTIFICATIONS` and uses `androidx.core` 1.19.1. Below API 37,
  or when the app may not post promoted notifications, the Ongoing Activity
  stays.
- `Notifications.registerForPush({ categories })` registers sets of buttons by
  name, and a push that names one in `wearjs.category` (and `aps.category` on
  APNs) shows its buttons; a chosen button reaches the `action` listener and
  opens its screen as on a local notification. `wear push --category <name>`
  names one.
- `Notifications.schedule` takes `repeat: { hour, minute?, weekdays? }`: the
  notification shows at that time of the day in the watch's time zone, every
  day or on the given weekdays, until it is cancelled. `getPending` reports the
  next time as `at`. A repeat on some weekdays counts once for each of them
  toward the 64 that can be pending.
- On Wear OS, the pending notifications are armed again when the app starts, and
  the ones whose time has passed are shown. A forced stop clears their alarms,
  and before only a restart of the watch set them again.
- On Wear OS 7 and later, the one-handed gesture of a watch that has one (a
  double pinch on Pixel Watch 3 and later) presses the button marked with
  `primaryAction`, as Double Tap does on watchOS. While that button is off the
  screen, and on a screen without one, the gesture scrolls a list that is
  longer than the screen. A dimmed
  screen, an open picker and the screen below a back swipe do not answer it.
  Other watches are unchanged.
- On Wear OS 7 and later, the button marked with `primaryAction` shows the
  one-handed gesture's hint when the system offers it: Compose for Wear OS
  draws an animation of the gesture in place of the button's label for a
  moment (`OneHandedGestureClickIndicator`); the system decides how often,
  from the user's settings.
- The guide says [what the version numbers cover](docs/guide/getting-started.md#what-the-version-numbers-cover)
  from 1.0: what a patch, a minor and a major release may change, and how the
  bridge, render-payload and developer-tools versions relate to them.
- On Wear OS, the notification of a running workout is a Live Update on Wear OS
  7 and later, and an Ongoing Activity on earlier versions or when the app may
  not post promoted notifications. It has an icon of its own, opens the app on
  a tap, and shows the active time, which stands still while the workout is
  paused. A project with `capabilities.health` declares `POST_NOTIFICATIONS`
  and `POST_PROMOTED_NOTIFICATIONS` and uses `androidx.wear:wear-ongoing` 1.1.0
  and `androidx.core` 1.19.1. When the app starts again and finds its workout,
  the plugin starts the workout's service again.
- On Wear OS from API 33, the first session or workout that starts asks for the
  permission to show notifications, once per install, unless the app has asked
  with `Notifications.requestPermissions()`. The call resolves before the user
  answers, and a refusal does not stop the session or the workout.

- `select` and `whenever` of a `@wearjs/wearx` store take an optional last
  argument, `equal(next, prev)`, which decides whether the new value is the
  same as the one read before. Without it the comparison is
  `Object.is`, as before. `shallowEqual` is exported for derived arrays and
  objects: a screen that selects `runs.filter(...)` with it renders again
  only when an entry differs, not after every write to the store.

### Changed

- **Breaking:** the watchOS shell needs watchOS 10 or later.
  `watchos.deploymentTarget` is `10.0` when it is not set, and a 9.x version
  in `wear.config.json` stops the command with a message that names the
  setting: remove the entry, or set `10.0` or later. watchOS 10 runs on the
  same watches as watchOS 9 (Apple Watch Series 4 and later) and needs an
  iPhone with iOS 17 (iPhone XS and later).

- The guide has a page for each built-in plugin in `docs/plugins/`, and one
  about writing a native plugin, `docs/guide/native-plugins.md`, which the
  message about a generated file that was edited by hand names.
  `docs/guide/plugins.md` keeps what holds for every plugin. Device sessions,
  the Chrome extension and the Visual Studio Code extension have pages of
  their own as well.

- The inspector is laid out anew. One Activity panel lists what the app did,
  newest first, in place of the Bridge, Requests and Console panels: taps,
  plugin calls, requests, plugin events, `console` output and errors, with
  filters, a search box and a badge that counts what failed. A tap is named by
  its button and stands before what its handler did (the `action` event of a
  development build carries `startedAt`). The Simulate panel makes a plugin
  call fail and sends sensor data; "Make this call fail" in the details of a
  call opens it with that call filled in, and the method is chosen from a
  list. The Tree panel is called Screen, and Inspect opens it.
- The text of the inspector can be selected, and Copy buttons take a line's
  details, the lines shown, the outline, a node's props or a state. The
  divider between two parts of a panel moves with the mouse and the keyboard,
  its place is remembered, and in a narrow panel the parts stand one above the
  other. Rows were buttons before, whose text a browser does not select.
- The dev page has one bar, with the app's name, what is on show and the
  controls that act on the app; the inspector no longer repeats the status and
  Dim. The devices and the copy of the app in the page are buttons with the
  device's name, and a device that connects is shown by itself, where the page
  stayed with the copy until the device was chosen from a list. The watch has a
  divider beside it, can be hidden, and stands above the inspector in a narrow
  window. Skin, size, Compare and Inspect are under the watch, and build errors
  and uncaught errors stand under the bar and no longer cover the watch.
- With `wear dev --target`, the page shows how far the app is on its way to the
  device (build, copy, start) and shows the device once the app on it has
  started. When the connection drops during the copy, a row under the bar says
  so and Try again copies the app that is already built. When the app on a
  physical Apple Watch ends or the watch is gone, the page says so, where it
  showed the last screen as if it were live, and starts the app again on
  request. Reload app starts the app on the device on show; it loaded the page
  again before.
- A `wear` command stops with an error when it is given more arguments than it
  takes, where it ignored them before: `wear doctor extra` reports
  `error: too many arguments for 'doctor'. Expected 0 arguments but got 1.`
  The CLI parses its command line with commander 14 (was 12).
- The release workflow publishes with npm's provenance statement when the
  repository is public, and its last step checks that every published package
  carries one (`scripts/provenance.mjs`). From a private repository it
  publishes without one, as before, since npm records provenance for a public
  source repository only.
- `examples/tempo` no longer keeps the average heart rate of a run, neither in
  the history on the watch nor in what it sends to an account. Runs that an
  earlier version saved are read field by field and saved again without it.
- `examples/tempo` reads from `wear.config.json` whether it has accounts: with
  `capabilities.signIn` off, with or without the sign-in package, there is no
  Account section, no route to a sign-in, and no request to a server. Settings
  opens a Privacy screen, and the last line of Settings is the app's name and
  version.
- `wear replay` takes a recording from outside `.wear/recordings/` only with
  `--trust`: a replay runs the scripts in the recording with your rights.
- `wear-plugins.lock.json` records the SHA-256 of the descriptor of each plugin
  it lists. A lock file from an earlier version is out of date until
  `wear sync` runs.
- The release workflow packs the npm packages in a job that can only read; the
  job that publishes them installs and builds nothing. CI also audits the
  packages whose code is bundled into the inspector.
- The install commands name no npm tag: `npm create wear my-app`,
  `npm install @wearjs/core`, and Create App in the Visual Studio Code
  extension. A release without a prerelease part moves the npm tag `next` as
  well, unless `next` names a newer prerelease.

- A key under `watchos` that a capability makes required (the two health
  texts, `watchos.motionUsageDescription`, `watchos.locationUsageDescription`,
  `watchos.sessionType`) is required when the project has watchOS, that is
  when `platforms/watchos` exists or the command adds or generates watchOS.
  A project with Wear OS only, or with no platform yet, loads, syncs and
  passes `wear doctor` with `capabilities.health` on and no text for Apple's
  permission prompt; `wear add watchos` in it stops with the same message
  as before, and writes nothing. A text that is present is checked in every
  project. `create-wear` turns on a plugin whose missing keys are all under
  `watchos` when the chosen watches do not include watchOS.
- The notes of `wear doctor` about store declarations cover the platforms the
  project has. A project with Wear OS only gets no note about HealthKit, App
  Privacy or watchOS background modes, and one with watchOS only gets none
  about Play Console. Before the first `wear add` they cover each store, as
  before.
- The release workflow moves npm's `latest` to each new prerelease while no
  version without a prerelease part exists (`scripts/latest-tag.mjs`). npm
  pointed `latest` at `0.2.0-alpha.1`, the first version of each package, and
  an install without a tag would have kept that version.
- Tempo (`examples/tempo`) has Lap and End run side by side on the Run screen,
  and distance beside time on the summary.

### Removed

- Rhino as an engine of the Wear OS shell, and the setting `wearos.engine`
  with it: the shell runs QuickJS, on 32-bit watches (`armeabi-v7a`) as well. A `wear.config.json` that names another engine stops
  every command that reads it, with the change to make; one that still says
  `"quickjs"` loads and gets the warning for an unknown key. The next
  `wear sync` removes the Rhino files of the shell. Migration: remove
  `engine` under `wearos` in `wear.config.json` and run `wear sync`.
- The ES5 lowering of the bundle, which served Rhino alone: each platform
  gets the script as esbuild wrote it. The options that belonged to it are
  removed: `wear test --engine` takes `quickjs` only, and `wear replay` has no
  `--unlowered`. A recording has no `app.stage1.js`; one made by an earlier
  version still replays from its `app.js`.
- The findings of `wear sync` about statics, prototype methods and regular
  expressions, all of which QuickJS has. The check reports the globals it
  lacks, as warnings, so it no longer stops a sync.

### Fixed

- A message of the watch does not stay in the phone app's storage after it was
  handed over or acknowledged. `latestMessage` on the iPhone and `lastMessage`
  on Android hold the last message since the app started; a message that no one
  has taken waits in the inbox, as before. On Android, a queued message is
  deleted from the Data Layer only once it is written to the inbox.
- The Capacitor plugin of `@wearjs/plugin-phone-link` brings a privacy manifest
  for the iPhone that declares its use of user defaults.
- On Wear OS, `fetch` refuses a URL with a user name or password behind a
  leading `url:`, and on watchOS one whose `@` or backslash carries a combining
  mark.
- On Wear OS, the notifications plugin does not read the extras of a link's
  intent.
- The VS Code extension can be packaged from a beta or a release candidate. The
  package script refused such a version, so its tag would have stopped the
  release workflow before the publish. An alpha, beta or release candidate of a
  version that ends in `.0` is now written into the minor before its release and
  is older than it: `1.0.0-rc.1` is `0.99.3001`.
- Wear OS: a progress ring moves to a new value while the screen is on. It kept
  the value it was first drawn with until the screen dimmed or opened again.
- Wear OS: a screen whose content is all narrower than the display, such as a
  progress ring under a short title, is centred. It was drawn at the left edge.
- Wear OS: the script's timers go on during a session with the screen off. They
  stood still for seconds at a time, because a foreground service does not keep
  the processor awake. The session now holds a wake lock to the end of a
  countdown and for at most one hour, and the manifest of an app with
  `capabilities.sessions` declares `WAKE_LOCK`.
- Wear OS: a screen that opens while the wearer scrolls, as one who turns the
  crown while the watch wakes, is drawn. It could stay black until the app left
  it, because the scrolling ended the step that shows a screen once its first
  line is clear of the time.
- The message that stops a native build on a nearly full disk rounds the free
  space down.
- The charts of the inspector's Performance panel name the highest value as the
  peak. They named the top of the scale, which is the limit when every render is
  below it.
- A connection to a real watch that drops while the app is copied to it no
  longer ends `wear run` or `wear dev` at once: the copy is tried two more
  times, without a new build. If those fail too, `wear dev` keeps its server
  running and `r` then Enter installs the app; `wear run` fails as before.
- `wear dev --target` keeps its server running when the app was built and could
  not be installed, whatever the reason: the page gives the reason and Try again
  installs the app. It ended with exit code 1.
- A command from the developer tools is sent to a real Apple Watch again when the
  watch could not be reached. It was lost, with a line in the terminal.
- `wear run` and `wear dev` say that the app is being copied to a real watch
  before the install, which printed nothing for about half a minute.
- `--device` of `wear run` and `wear dev` also takes the identifier of a watch,
  as `wear devices` prints it, or its hardware UDID. It matched names only.
- App Store Connect accepts a watch app with `capabilities.health` and haptics
  or speech: the project declares the mode `audio` under `UIBackgroundModes`.
  It was under `WKBackgroundModes`, and an upload was refused with "The value
  for the key 'WKBackgroundModes' … is invalid". The descriptor of a plugin
  takes only modes that a watch app has.
- The measure build of a watchOS app also prints `mem.dirty`, the written pages
  of the process, and `mem.reusable`, its freed pages, and
  `measure-watchos.mjs` computes `mem.growth` from `mem.dirty`. The footprint
  that the system reports leaves out memory that was freed and used again until
  the system counts it, and then rises in one step that is not growth.
- The measure build of a watchOS app pairs its marks by its own numbers. With
  signposts turned off, as on a watch without a profiling session, every
  signpost id is null, so `start.bundle` read 0 ms and `action.roundTrip` left
  out part of the time.
- `wear sync`, `wear build` and `wear dev` refuse a bundled script that does
  not parse, and `wear sync --check` reports it as an error with its module or
  its source line. The bundler rewrites a logical assignment to a `super`
  property (`super.x ||= y`) into such a script, which failed on the watch.
- The on-device Compose tests of a generated Wear OS project
  (`gradle connectedDebugAndroidTest`) run on Android 17 (API 37): the app
  module pins `androidx.test.espresso:espresso-core` 3.7.0, `androidx.test:runner`
  1.7.0 and `androidx.test.ext:junit` 1.3.0. The Espresso that
  `ui-test-junit4` brought before failed there with `NoSuchMethodException`
  for `InputManager.getInstance`.
- Every package names its repository with the account's own spelling,
  `Cgisu/wearjs`: npm compares the address case-sensitively when a package is
  published with provenance.
- `@wearjs/devtools`, the Chrome extension and the Visual Studio Code
  extension ship `THIRD_PARTY_NOTICES.txt`, with the licenses of the packages
  bundled into the inspector script (Vue's runtime packages and a helper of
  `@vitejs/plugin-vue`). A build that bundles a package without a notice
  fails.
- On Wear OS, a permission request made while another one is on the screen
  waits for it. Before, the system answered the second at once without asking,
  and both calls resolved before the user had chosen.

## [0.2.0-alpha.1] - 2026-12-13

### Breaking

- The Wear OS project builds with Android Gradle Plugin 9.5.3, Kotlin 2.5.0
  (the Compose compiler Gradle plugin) and Gradle 9.8.1, where it used AGP
  8.6.0, Kotlin 2.1.21 and Gradle 8.7. AGP compiles the Kotlin sources
  itself, so the modules no longer apply `org.jetbrains.kotlin.android` and
  have no `kotlinOptions` (Kotlin compiles for the JVM version of
  `targetCompatibility`, 17), and the scripts set properties with `=`, the
  form Gradle 10 requires. compileSdk and targetSdk stay at 35 and the
  renderer still uses Compose for Wear OS Material, so the screens are
  unchanged. The first build of a project without the wrapper scripts runs
  `gradle wrapper` with the system Gradle, which now has to be 9.6 or later.
  Migration: run `wear sync wearos`; an existing wrapper downloads the new
  Gradle at the next build. An `app.gradle` that applies the Kotlin Android
  plugin, sets `kotlinOptions` or reads `applicationVariants` moves to what
  AGP 9 offers instead
  ([built-in Kotlin](https://developer.android.com/build/migrate-to-built-in-kotlin),
  `androidComponents.onVariants`).
- The Wear OS renderer uses Compose for Wear OS Material 3
  (`androidx.wear.compose:compose-material3` 1.7.2, with
  `compose-foundation` 1.7.2), where it used Compose for Wear OS Material
  1.4.0, which the project no longer declares. Screens open in the app and
  screen scaffolds of Material 3; buttons are Material 3 buttons, compact
  buttons and icon buttons, a toggle is a switch button, and the slider,
  pickers, progress ring, colours and type scale are those of Material 3,
  with the accent of `defineTheme` as the primary colour. A list shows the
  Material 3 scroll indicator while it is on. The time, its scroll-away
  with the list, the dimmed time, the start of each list clear of the time,
  the round-edge fit, rotary scrolling, right-to-left layout and large font
  sizes behave as before. These libraries need compileSdk 37, so the watch
  module and the phone module compile against API 37 (or the target, when
  `wearos.targetSdkVersion` is higher); the target stays 35. `material-icons-core`
  moves to 1.7.8 and the Compose UI test libraries to 1.10.0. Migration:
  run `wear sync wearos`; the build needs the Android SDK platform 37. An
  `app.gradle` that adds Compose for Wear OS Material (2.5) components
  moves to their Material 3 counterparts
  ([migration guide](https://developer.android.com/training/wearables/compose/migrate-to-material3)).
- Wear OS projects target API 36 (Android 16, Wear OS 6): `wearos.targetSdkVersion`
  defaults to 36, where it was 35. The permission set changes:
  - With `capabilities.health`, the manifest declares
    `android.permission.health.READ_HEART_RATE` and keeps `BODY_SENSORS` with
    `android:maxSdkVersion="35"`, as the Health Services migration shows
    ([permissions](https://developer.android.com/health-and-fitness/guides/health-services/permissions)).
    On a watch with API 36 or higher the plugin asks for and checks
    `READ_HEART_RATE`, on an earlier one `BODY_SENSORS`. No background health
    permission is declared.
  - Every app declares `WAKE_LOCK`. Wear OS 6 keeps an app that targets 36
    visible and resumed while the screen is dimmed
    ([always-on apps](https://developer.android.com/training/wearables/always-on)),
    so on such a watch the activity observes ambient mode even with
    `display.alwaysOn` off: the script gets `onDim`, the phase `inactive`
    and `onWake`, renders are held until the system's update, and nodes
    follow their `dimmed` hint, as with the always-on display on. On an
    earlier watch nothing changes.
  - The phone module of `capabilities.phoneLink` targets at least 36, the
    level Google Play requires for phone apps, also when the watch app
    targets a lower level.

  Migration: run `wear sync wearos`; the script calls `requestPermissions`
  and `checkPermissions` as before, and the plugin uses the permission of the
  watch's API level. An app that keeps `"targetSdkVersion": 35` keeps
  `BODY_SENSORS`, no `WAKE_LOCK` without the always-on display, and the
  earlier dimmed-screen behaviour; Google Play accepts 35 for Wear OS apps.

- Five implementation details of the plugin packages are no longer exported:
  `BridgeHaptics` (`@wearjs/plugin-haptics`), `BridgeStorage`
  (`@wearjs/plugin-storage`), `checkDailyMetrics` (`@wearjs/plugin-health`),
  `normalizeSchedule` (`@wearjs/plugin-notifications`) and `checkPayload`
  (`@wearjs/plugin-phone-link`). The plugin objects (`Haptics`, `Storage`, …)
  are unchanged. Migration: an app that called the validators to match a
  refusal catches the plugin's error and compares `error.code` with the
  failure codes the plugin documents.
- `@wearjs/devtools` lists `vue` as an optional peer dependency (`^3.5.0`)
  instead of a dependency. A project that installs `@wearjs/cli` no longer
  installs Vue: the CLI loads `@wearjs/devtools/devtools.js`, which bundles
  it. Migration: a project that imports the main entry, `@wearjs/devtools`,
  adds `vue` to its own dependencies; `/model`, `/host` and `devtools.js`
  need no Vue.
- Node.js 22 is the minimum: every package declares `engines.node` as `>=22`
  (it was `>=20`; Node 20 reached end of life on 2026-04-30), `wear doctor`
  marks an older Node.js as missing, and CI runs on Node 22 and 24.
  Migration: update Node.js to 22 or later.
- The Wear OS shell runs QuickJS by default: `wearos.engine` defaults to
  `"quickjs"`, where it was `"rhino"`. A project without the key gets the
  QuickJS shell at its next `wear sync`, which writes the engine's libraries,
  removes the Rhino files of the shell, and from then on writes the script
  without the ES5 lowering for Wear OS; the watchOS script is no longer
  lowered either, since the watchOS shell runs QuickJS. The app build needs no NDK. What the script can use is what
  QuickJS has: `Proxy` and `Reflect` work, `wear sync` checks the bundle
  against QuickJS alone, a stack names `app/app.js` with a line and a
  column, `Error.captureStackTrace` is undefined, and the script's heap is
  capped at 64 MB instead of three quarters of the Java heap maximum.
  `wear test --engine rhino` refuses a project that runs QuickJS. Migration:
  to keep Rhino for now, set `"wearos": { "engine": "rhino" }` in
  `wear.config.json` and run `wear sync`. Rhino is planned for removal before
  1.0, together with the ES5 lowering and the limit of the `typescript`
  dependency to version 5 or 6.
- The bridge protocol is version 2 (`WEAR_VERSIONS.bridge`). A request is
  four strings, `postMessage(callbackId, plugin, method, argsJson)`, instead
  of one JSON envelope; `BridgeRequest` is removed and
  `BridgeTransport.post` takes the four strings. The shell answers with
  `__wearNativeResponse(callbackId, dataJson, errorCode, errorMessage)`: the
  code comes before the message, and an answer is a failure when its
  `errorCode` is a string. A code outside `BRIDGE_ERROR_CODES` rejects with
  `INVALID_RESPONSE` instead of `NATIVE_ERROR`. Migration: a custom host
  reads `postMessage(callbackId, plugin, method, argsJson)` and answers a
  failure with `__wearNativeResponse(id, undefined, code, message)`; a
  success with `__wearNativeResponse(id, dataJson)`.
- A failure without a code no longer gets one from its wording:
  `codeOfMessage` and `pluginError` are removed from `@wearjs/core`, and
  every shell sends the code with the failure. Migration: build a plugin's
  failures with `defineFailures(plugin, specs)` and `table.error(id, params)`,
  or `new WearError(message, code, { plugin, method })`.
- The script and the shell must speak the same bridge protocol version. The
  shell declares it as `version` on its bridge object, and the first use of
  the bridge throws a `WearError` with the new code `INCOMPATIBLE_SHELL` when
  the versions differ or the shell declares none, after telling the shell
  through `incompatible(protocol, scriptVersion)`. `globalThis.__wearBridgeVersion`
  is removed, and `getBridgeInfo()` returns `{ version, shellVersion }`
  without `compatible`. Migration: install one version of every `@wearjs`
  package, run `wear sync` and build the app again; read
  `getBridgeInfo().shellVersion === getBridgeInfo().version` instead of
  `compatible`.
- The plugins export failure tables instead of message constants:
  `SIGN_IN_MESSAGES` → `SIGN_IN_FAILURES`, `SPEECH_MESSAGES` →
  `SPEECH_FAILURES`, `ATTESTATION_MESSAGES` → `ATTESTATION_FAILURES`,
  `UNREACHABLE_MESSAGE` → `PHONE_LINK_FAILURES`, and `PENDING_LIMIT_MESSAGE`
  → `NOTIFICATIONS_FAILURES`; each other plugin exports its own table
  (`HEALTH_FAILURES`, `MOTION_FAILURES`, …). Migration:
  `SPEECH_MESSAGES.noEngine` → `SPEECH_FAILURES.error('noEngine').message`,
  `SIGN_IN_MESSAGES.cancelled(method)` →
  `SIGN_IN_FAILURES.error('cancelled', { method }).message`,
  `UNREACHABLE_MESSAGE` → `PHONE_LINK_FAILURES.error('unreachable').message`.
- `DevSpeech.playCue` rejects without audio output with `method` set to
  `playTones`, the bridge method a watch calls for a cue, as a watch does.
  Migration: none for code that reads `code` or `message`.
- An action that a renderer sends without a `renderId` is dropped as stale
  instead of acting on the latest render. Migration: none for the shells, which
  echo the `renderId`; a custom host passes the `renderId` of the render the
  action came from.
- `SUPPORTED_SCHEMA_VERSION` is removed from `@wearjs/preview`; the preview
  draws a payload only when its `version` equals `SCHEMA_VERSION`, and shows
  a mismatch message for an older version as well as a newer one.
  Migration: compare with `SCHEMA_VERSION` of `@wearjs/ui`.
- A snapshot's text keeps U+2028 and U+2029 as `JSON.stringify` writes them;
  the shell hands it to the script as a string value through
  `__wearRestore(text)`, which `bootstrap.js` defines. Migration: none.
- watchOS: a plugin handler completes with one `WearResult`: `.ok`,
  `.json(text)` or `.fail(code, message)`, where the code is required.
  `WearPluginHandler`, `WearCompletion`, `WearResult` and `WearFailure` are
  in `Sources/WearBridgeTypes.swift`; `WearErrorCode` is generated into
  `Sources/WearGenerated.swift`. `WearError.message`, `WearError.resolve`,
  `WearError.classify` and the wording rules are removed, and
  `WearError.code(for:)` is `WearErrorCode.of(_:)`. Migration: in
  `Native/AppPlugins.swift`, `complete(json, nil)` becomes
  `complete(.json(json))`, `complete(nil, nil)` becomes `complete(.ok)`, and
  `complete(nil, "text")` becomes `complete(.fail(.nativeError, "text"))`, or
  the code that fits the failure.
- watchOS: `WearRuntime.callGlobal(name, args)` takes `[WearArg]`
  (`.string`, `.number`, `.bool`, `.undefined`) and calls the global
  function with those values; `WearRuntime.evaluate(_:filename:generation:)`
  is removed. Migration: pass each argument as a `WearArg`, and structured
  data as JSON text the script parses.
- watchOS: the renderer requires `renderId` and `depth` in every render
  payload; the render call fails with `invalid render payload` without
  them. The single-screen view with its own back chevron, drawn for a
  payload without a depth, is removed: every screen is drawn in the
  `NavigationStack` that mirrors the JS stack. `RenderPayload.renderId` and
  `RenderPayload.depth` are `Int`, and `supportedSchemaVersion` is removed.
  Migration: send payloads made by `defineApp`, which carry both; compare
  with `WearGenerated.schemaVersion`.
- watchOS: the renderer draws a payload only when its `version` equals the
  shell's schema version; an older version is a mismatch as well as a newer
  one. On a schema mismatch, and after the script reports a bridge
  mismatch, the app shows one screen instead of its screens. A debug build
  shows the line that it logs:
  `wear.js version mismatch: <protocol> protocol, script <a>, shell <b>.`
  followed by the steps to fix it. A release build shows
  `This app cannot start. Update or reinstall it.` This screen replaces the
  message that asked to update the shell. A schema mismatch is logged as a
  bridge mismatch is, and no later payload is drawn. Migration: install one
  version of every `@wearjs` package, run `wear sync` and build the app
  again.
- Wear OS: a plugin handler completes with one `WearResult`:
  `WearResult.ok`, `WearResult.json(text)` or
  `WearResult.fail(WearErrorCode.X, message)`, where the code is required.
  `WearPluginHandler`, `WearCompletion`, `WearResult`, `WearFailure` and
  `wearErrorCodeOf(error)` are in `wearjs/shell/WearBridgeTypes.kt`;
  `WearErrorCode` is generated into `wearjs/shell/WearGenerated.kt`.
  `WearError.message`, `WearError.resolve`, `WearError.classify` and the
  wording rules are removed, and `WearError.code(error)` is
  `wearErrorCodeOf(error)`. Migration: in
  `app/src/main/java/wearjs/app/AppPlugins.kt`, `complete(json, null)`
  becomes `complete(WearResult.json(json))`, `complete(null, null)` becomes
  `complete(WearResult.ok)`, and `complete(null, "text")` becomes
  `complete(WearResult.fail(WearErrorCode.NATIVE_ERROR, "text"))`, or the
  code that fits the failure.
- Wear OS: the Rhino context factory, `wearEvaluate`, `WearScriptTimeout`
  and `STACK_OVERFLOW_MESSAGE` move from `WearRuntime.kt` to
  `wearjs/shell/WearEngine.kt`, with `wearCall` and `WearArg` (`Str`, `Num`,
  `Bool`, `Undefined`); `WEAR_NETWORK_ALLOW` is
  `WearGenerated.NETWORK_ALLOW`. Migration: none for code that does not
  name them; app-owned code reads `WearGenerated.NETWORK_ALLOW`.
- Wear OS: the shell draws a render only when its schema `version` equals
  `WearGenerated.SCHEMA_VERSION`; an older version is refused as a newer one
  is. Instead of "This app was built for a newer wear.js than this shell
  supports", the shell shows one mismatch screen, for a schema mismatch and
  for a bridge mismatch the script reported (test tag `wear-mismatch`). A
  debuggable build shows the sentence that starts with "wear.js version
  mismatch:" and names the protocol and both versions; a release build
  shows "This app cannot start. Update or reinstall it." The first mismatch
  is kept, later renders are not drawn, and a reload of the script clears
  it. A schema mismatch is logged once (tag `wear`), without versions in a
  release build. `RenderPayload.SUPPORTED_VERSION` is removed. Migration:
  install one version of every `@wearjs` package, run `wear sync` and build
  the app again; code that read `SUPPORTED_VERSION` reads
  `WearGenerated.SCHEMA_VERSION`.
- Wear OS: a render payload must carry `renderId` and `depth`; one without
  either is not parsed and the render call fails with "invalid render
  payload". A negative `depth` counts as the root. The single-screen layout
  with a Back button at the end of the list, used for a payload without
  `depth`, is removed. `RenderPayload.renderId` and `RenderPayload.depth`
  are `Int`, and `RenderPayload.body` and `BodyNode.Card.body` are lists of
  `KeyedNode(key, node)`. Migration: none for apps built with `@wearjs/ui`,
  which sends both with every render; app-owned Kotlin that reads a body
  reads `.node` of each element.
- `@wearjs/ui`: `renderId` and `depth` of `RenderPayload` are required, in
  the type and in `PAYLOAD_SPEC`; `validatePayload` reports
  `renderId: required` and `depth: required` for a payload without them.
  Payloads made by `defineApp` carry both, as before. Migration: a custom
  host or test that builds a payload by hand adds `renderId` and `depth`.

- `WearError` has a documented set of codes: `CANCELLED`, `PERMISSION_DENIED`,
  `UNAVAILABLE`, `DISABLED`, `NOT_IMPLEMENTED`, `INVALID_ARGUMENT`,
  `TIMEOUT`, `NATIVE_ERROR`, and the kept `INVALID_RESPONSE`,
  `BRIDGE_NOT_FOUND` and `ASYNC_IMPL`; it also carries `plugin` and `method`.
  A shell's failure message now rejects with `NATIVE_ERROR` (or the code the
  message tells) instead of `INVALID_RESPONSE`, and `UnimplementedError` has
  the code `NOT_IMPLEMENTED` instead of `UNIMPLEMENTED`. Migration: branch on
  `error.code` with the new names; `INVALID_RESPONSE` now means only an
  answer that could not be read.
- Every plugin rejects a bad argument with a `WearError` whose code is
  `INVALID_ARGUMENT` instead of a plain `Error`, and the development
  fallbacks reject with the code a watch would. `SecureStorageError` extends
  `WearError`. Migration: none for code that reads `message`; check
  `error.code === 'INVALID_ARGUMENT'` instead of `instanceof Error` alone.
- `__wearNativeResponse(callbackId, dataJson?, errorMessage?, errorCode?)`
  takes an optional fourth argument: a known code is kept, anything else
  becomes `NATIVE_ERROR`. Migration: none for shells; a custom host that
  answers calls may pass a code.
- `getBridge()` takes no argument; it uses the detected platform.
  Migration: `getBridge(getPlatform())` → `getBridge()`.
- `addListener` of Health, Motion, Location, PhoneLink, Sessions,
  Notifications, Buttons and SignIn is typed by an exported events map
  (`HealthEvents`, `MotionEvents`, `LocationEvents`, `PhoneLinkEvents`,
  `SessionsEvents`, `NotificationsEvents`, `ButtonsEvents`, `SignInEvents`):
  the listener receives the data of its event instead of an intersection of
  all of them, and SignIn's `revoked` listener receives `{}`. Migration:
  remove casts of the listener argument; type a listener as
  `(data: HealthEvents['sample']) => void`.
- `PluginListenerHandle.remove()` is synchronous on every plugin, PhoneLink
  and Notifications included. Migration: `await handle.remove()` →
  `handle.remove()`.
- Plugins with permissions resolve one shape from `checkPermissions()` and
  `requestPermissions()`, `{ [permission]: 'granted' | 'denied' | 'prompt' }`.
  Health resolves `heartRate`, `steps`, `activeEnergy`, `dailySteps`,
  `dailyDistance` and `dailyEnergy` instead of `{ granted, daily }` lists, and
  gains `checkPermissions()`; Motion resolves `{ motion }` instead of
  `{ display }` and gains `checkPermissions()`. Location (`{ location,
precise }`) and Notifications (`{ display }`) are unchanged. Migration:
  `(await Health.requestPermissions({ read: ['heartRate'] })).granted.includes('heartRate')`
  → `(await Health.requestPermissions({ read: ['heartRate'] })).heartRate === 'granted'`;
  `.display` of Motion → `.motion`.
- `DevHealth` keeps one state per permission in `permissions` instead of
  the `granted` and `grantedDaily` sets. Migration:
  `dev.granted.add('heartRate')` → `dev.permissions.heartRate = 'granted'`;
  `dev.grantedDaily.add('steps')` → `dev.permissions.dailySteps = 'granted'`.
- `@wearjs/ui` exports the `W*` components as its builders; the lowercase
  builders (`screen`, `text`, `metric`, …), `HandlerRegistry`,
  `serializeScreen`, `renderPayload` and the `Store` class are no longer
  exported. Migration: `screen(…)` → `WScreen(…)`, `text(…)` → `WText(…)`,
  and so on for every node.
- `GlanceOptions.props` of `defineGlance` is removed; it had no effect.
  Migration: delete the `props` option.
- `WearApp.navigate` is typed against the routes map like the `navigate` of
  a screen's context. Migration: pass the params a route declares.
- `WearConfig`, `WearCapabilities`, `WatchosConfig`, `WearosConfig` and
  `WearNetworkConfig` move from `@wearjs/core` to `@wearjs/cli`, which reads
  the file. Migration: `import type { WearConfig } from '@wearjs/cli'`.
- The render-tree reference has no Builder column, and the inspector's node
  reference has no `builder` field. Migration: use the component name.
- `@wearjs/core`: `registerPlugin` never runs a plugin's `dev` entry on a
  watch. A plugin with no entry for `watchos` or `wearos` uses the `fallback`
  option there, and without one throws `UnimplementedError`
  (`NOT_IMPLEMENTED`) at registration; when it has a `dev` entry, the message
  says that the development implementation does not run on a watch.
  Migration: add `watchos` and `wearos` entries, or pass `{ fallback }` to
  run a JavaScript implementation on a watch on purpose.
- `@wearjs/cli`: `wear sync`, `wear build` and `wear run` stop before they
  bundle when the installed `@wearjs` packages and the CLI have different
  versions (before 1.0 any difference; from 1.0 on a different major or
  minor). `wear dev` prints the same finding as a warning. Migration:
  install one version of every `@wearjs` package.
- `@wearjs/cli`: `wear sync` stops when the bundle has a regular-expression
  literal that a watch engine of the added platforms cannot parse (on Wear
  OS, a literal with the `u` flag that the bundler keeps as a literal), and
  writes nothing. Migration: write the expression without the flag.
- `@wearjs/cli`: `ReviewInput` has the required fields `installed` and
  `cliVersion`. Migration: pass the installed `@wearjs` versions and the
  CLI version to `reviewConfig`.
- Wear OS: the watch app's Android namespace is `wearjs.app` instead of its
  application id; the application id is unchanged. The generated `R` class
  is `wearjs.app.R`.
  Migration: in app-owned Kotlin (`AppPlugins.kt` and sources added through
  `app.gradle`), import `wearjs.app.R` instead of `<application id>.R`, and
  read the application id from `context.packageName`.
- Wear OS: `WearRuntime` no longer has `signInActivity` or `buttonKey`.
  Migration: app-owned code reads `runtime.activity` and adds a key hook with
  `runtime.onKeyDown`.
- `@wearjs/cli`: a built-in plugin's native code, and what it adds to the
  manifest, the Gradle scripts and `project.yml`, come from its installed
  package. The commands that generate a shell read the plugins from the
  project's `dependencies` in `package.json` (not `devDependencies`, not
  the dependencies of a dependency), through `node_modules`. A plugin is
  generated when its package is installed and its capability is on.
  `capabilities.haptics` and `capabilities.storage` default to on only when
  `@wearjs/plugin-haptics` and `@wearjs/plugin-storage` are dependencies, so
  a project made by `wear init` no longer gets the Haptics and Storage
  handlers or the `VIBRATE` permission. A plugin package that `package.json`
  lists but that is not installed, or that is of another release than the
  CLI, stops the command with what to install. Migration: add the plugin
  packages the app uses to `dependencies` at the version of the CLI
  (`npm install @wearjs/plugin-haptics@<version>`), install, and run
  `wear sync`.
- `@wearjs/cli`: a capability that `wear.config.json` sets to `true` needs
  its plugin package in the project's `dependencies`; without it the commands
  that generate a shell stop with a message that names the key and the
  package to install (`npm install <package>@<version>`). `wear doctor`
  reports `capability-without-plugin-<name>` as a problem instead of a
  warning, names the key that is set (`capabilities.push` for the
  notifications package), and counts a package listed only in
  `devDependencies` as missing. Migration: add the package to `dependencies`,
  or set the capability to `false`.
- `@wearjs/wearx`: `endCollect()` returns one `StoreReads` per store read
  (`{ store, changed() }`) in place of the stores. Two kinds of screen
  render less than before, since a write renders a screen only when a value
  it read changed: a screen function that reads a value through `getState()`
  beside a `select` of the same store does not render when a write changes
  only that value, and a write that changes an array or object in place
  leaves a selector that returns it unchanged. Migration: read such values
  with `select` or `computed`, and write new arrays and objects
  (`set(state => ({ laps: state.laps.concat(lap) }))`).
- `@wearjs/ui` reaches state through the read contract of `@wearjs/core`
  and no longer imports `@wearjs/wearx`, which leaves its
  `peerDependencies`. wearx loses `beginCollect`, `endCollect` and
  `StoreReads`: a store registers its reads in the state slot of the
  contract, and the developer tools find named stores there.
  `createStore`, `select`, `computed`, `whenever`, `observeStores` and
  `getNamedStores` are unchanged, and so is when a screen renders.
  Migration: an app that creates stores keeps `@wearjs/wearx` in its own
  `dependencies`, as a project from `wear init` has it. Code that called
  `beginCollect()`/`endCollect()` calls `beginReads()`/`endReads()` of
  `@wearjs/core`, which return `RenderRead`s
  (`{ subscribe(listener), changed() }`) in place of `StoreReads`
  (`{ store, changed() }`): subscribe through the read instead of
  `read.store.subscribe`.
- An app that depends on cookies kept between requests no longer gets them
  on watchOS: `fetch` there keeps no cookies and no cache. Its sessions have
  no cookie store, no URL cache and no credential store, where they used the
  shared cookie store and the disk cache of the default configuration, so a
  `Set-Cookie` answer is no longer stored and a later request no longer
  sends it back. Such an app sets the `Cookie` header itself, as on Wear OS,
  which never kept cookies.

### Changed

- The release workflow calls the CI workflow for the tagged commit and
  publishes only when every CI job passes, where it ran lint, formatting,
  unit tests, build and type-tests on Node 22 only. Before publishing,
  `scripts/release-tag.mjs` fails unless every publishable package's
  version is the tag without its `v`, and derives the dist-tags: `latest`
  for a version without a prerelease part, `next` for a prerelease, with its
  label (`alpha`, `beta`, `rc`) added as a second tag (`v0.2.0-alpha.1`
  publishes under `next` and is tagged `alpha`), so `@next` is the newest
  version before a release. The install commands of the guide and the
  READMEs, and the VS Code extension's Create App, use `@next`; `wear init`
  names the packages at its own version. A tag with
  any other prerelease part fails, where a shell expression took the first
  part of any prerelease, a number included. The publishing job runs on
  Node 24 and is the only job granted `id-token: write`. Trusted publishing
  needs npm 11.5.1 or later.
- Wear OS: the activity is `singleTop`. A start while the app runs (the
  launcher, a tile, whose intent carries no flags, or another app) reaches
  the running activity through `onNewIntent` instead of making a second
  activity with a second script engine. Migration: run `wear sync wearos`.
- A screen renders again after a write to a wearx store only when a value
  its last render read from that store changed. The render records each
  `select` selector and each `computed` value with the value it returned;
  after a write the runtime runs them again on the new state and compares
  by `Object.is`, and runs the screen function only at a difference. In a
  spec where a screen shows the UI state of a store beside a sensor stream
  (60 samples and 6 lap changes, each on its own turn), the screen function
  ran 61 times before and runs 7 times. A selector that returns the whole
  state or builds a new object renders after every write, as before.
- A release bundle leaves out the development fallbacks of the plugins
  (`DevHealth`, `DevStorage`, …) and the code only they use, such as the
  Health fallback's failure table. Each built-in plugin writes its `dev`
  entry under the condition
  `typeof __WEAR_DEV__ === 'undefined' || __WEAR_DEV__ !== false`, which the
  bundler folds to `false` in a release bundle. Development bundles, the
  `wear dev` page and the packages under Node keep the fallbacks. A plugin
  package outside the built-in table can write its `dev` entry the same way
  (the fixture of such a package does); the plugins guide describes it. The
  stage 1 release bundle of `examples/tempo` goes from 78,355 to 70,983 bytes
  and that of `examples/workouts` from 30,252 to 29,917 bytes; an app that
  uses every built-in plugin goes from 71,612 to 54,551 bytes (102,717 to
  76,335 bytes in the ES5 form).
- The value lists and limits that the plugin packages export (`HARDWARE_BUTTONS`,
  `DAILY_METRICS`, `HEALTH_PERMISSIONS`, `DAILY_PERMISSIONS`,
  `LOCATION_ACCURACIES`, `MAX_AGE_MS`, `MOTION_SENSORS`, `DEFAULT_RATE_HZ`,
  `MAX_ACTIONS`, `SIGN_IN_SCOPES`, `MAX_NONCE_LENGTH`, `MAX_SCOPE_LENGTH`,
  `MAX_SCHEME_LENGTH`, `MIN_RATE`, `MAX_RATE`) and the motion readings
  `StepsReading` and `AltitudeReading` have doc comments, and the READMEs of
  the buttons, health, location, motion and sign-in plugins state the limits
  an app is likely to reach. The API reference shows them.
- The unit tests run with Vitest 5 instead of Jest. The projects keep their
  names: `npx vitest run --project <name>` runs one project (it replaces
  `npx jest --selectProjects <name>`), a part of a file path after it runs
  only the files whose path contains it
  (`npx vitest run --project cli shell-golden`), and `-t <pattern>` runs the
  tests whose name matches the regular expression, which now tells upper
  from lower case.
  `pnpm test` runs every project once and `pnpm test:watch` keeps watching.
  The configuration is `vitest.config.mts`; each spec file runs in a child
  process of its own. Working in the repository needs Node 22.12 or later
  (the root `engines`); the published packages still state Node 22.
- `pnpm knip` reports unused dependencies, unlisted dependencies and unused
  files, and CI runs it. `@wearjs/testing` lists the plugin packages its
  tests import as development dependencies, and `create-wear` lists
  `esbuild`, which its tests import.
- `pnpm check:packages` packs every published package and checks each tarball
  with publint and are-the-types-wrong; CI runs it after the build. Packages
  with a subpath entry (`@wearjs/core/devtools`, `@wearjs/ui/schema`, the
  `/failures` entry of each plugin, `@wearjs/testing/node`,
  `@wearjs/devtools/model` and `/host`) now declare `typesVersions`, so
  TypeScript with `moduleResolution` `node10` finds their types. The ES module
  entries of `@wearjs/devtools` have declaration files of their own
  (`.d.mts`) under the `import` condition.
- Wear OS: the release and measure builds shrink the code and the resources
  with R8 (`minifyEnabled` and `shrinkResources`, the optimize defaults, and
  `app/proguard-rules.pro`, which `wear sync` writes). The rules keep what
  Rhino loads by name: the interpreter and the name of its loop (which
  `error.stack` is read by), the regular expression engine, the
  thread bridge, the standard objects it defines on first use (RegExp,
  Continuation, the typed arrays) and the names of four classes it compares
  with. The debug build and the phone module are not shrunk.
- The Wear OS emulator check takes `--variant measure`: it builds and installs
  the shrunk measure variant, skips the steps that need a debug build, and
  reads the lines a release build logs. A new step reads the engine's standard
  library (the facts of the conformance set, regular expressions, typed
  arrays) on the app, and another runs `examples/tempo`. The check turns the
  emulator's charger off; Wear OS shows a charging screen over the app while a
  charger is reported.
- Wear OS: the shell completes `Ui.render` after the payload has been
  applied on the main thread, as the watchOS shell does, and also when the
  render belongs to a script that a reload replaced. The call used to
  return as soon as the apply was posted.
- `@wearjs/cli` ships a `testing/` folder: the scripted shell of the
  conformance runs (`driver.js`) and the harnesses that run it in QuickJS
  (`quickjs/harness.c`) and in Rhino (`rhino/WearConformanceTest.kt`) move
  there from `conformance/`, and the Node loop from the conformance spec to
  `src/testing/node-harness.ts`. The conformance set keeps its scenarios,
  apps, probes and stored transcripts, which the move leaves unchanged.
- The result lines of the commands start with a symbol in a terminal (✔,
  ▲, ✖, ›) and with a status word (`ok`, `warn`, `error`, `step`) in a CI
  log or a pipe, where nothing is coloured. A command that stops says which
  command stopped, the message, and the fix when the error carries one.
  `wear doctor` marks a missing tool with ✖ and a warning with ▲. The
  `--json` outputs and `wear --version` print nothing else. The CLI no
  longer depends on `picocolors`.
- `@wearjs/devtools`: `createReplayAdapter` is renamed
  `createPlaybackAdapter`, with its types `PlaybackAdapter` and
  `PlaybackOptions` (also on the self-contained script as
  `WearDevtools.createPlaybackAdapter`). The package has not been
  published, so the old name is not kept.
- `ENGINE_FACTS` lists `queueMicrotask`, `structuredClone`, `Intl`,
  `TextEncoder` and `URL` as missing in QuickJS as well, as the probes of
  the conformance set measured; `wear sync` now reports them for a
  watchOS-only project too.
- watchOS: the shell enters the script only by evaluating a whole script
  file (`bootstrap.js`, the developer-tools transport, the app bundle) or by
  calling a global function with argument values: plugin answers, events,
  timers, fetch results, the snapshot restore and developer-tools commands.
  No script text is built from data, and a fetch body or a plugin result is
  passed once, as a string value.
- watchOS: `__wearHost(op, ...payloads)` passes up to six payloads, each
  with its length, so text that holds NUL arrives whole; a plugin request is
  four of them and reaches its handler without being parsed and written again.
- watchOS: one time limit per entry into the engine covers the promise jobs
  the entry queues. The drain stops at the limit, the entry reports
  `script exceeded the 10 second execution limit` whatever text the engine
  produced, and the promise jobs still queued are dropped, as on Wear OS:
  the promises they would have settled stay pending and the globals stay. A
  chain of jobs that queue one another without end therefore ends with the
  entry that started it, instead of running for the whole limit again in
  every later entry and holding back each tap behind it. The project
  compiles the vendored `quickjs.c` through the shell's `WearQuickJS.c`,
  which includes it and adds the function that empties the job queue; the
  vendored files stay as released.
- watchOS: a call into the script that is asked for while another one runs
  waits and runs after it, as an entry of its own.
- watchOS: a promise rejection that no handler took is reported after each
  entry, as `Unhandled promise rejection: <message>`: printed in debug
  builds and sent as a developer-tools `error` event; release builds print
  no script text.
- watchOS: after the script reports that it speaks another protocol version
  (`incompatible`), the shell logs it and drops every later bridge request
  of that script.
- watchOS: the network allow list, the plugins a project has not enabled, the
  protocol versions and the bridge error codes come from the generated
  `Sources/WearGenerated.swift`, which the unit-test target compiles too.
- watchOS Notifications: the move of category definitions from the key
  `wear.notifications.categories`, which no released shell wrote, is removed.
- Wear OS: the shell enters the script only by evaluating a whole script
  file (`bootstrap.js`, the developer-tools transport, the app bundle) or by
  calling a global function by reference with argument values: plugin
  answers, events, timers, fetch results, the snapshot restore and
  developer-tools commands. No script text is built from data, and a fetch
  body or a plugin result is passed once, as a string value.
- Wear OS: a plugin request is four payloads of `__wearHost` and reaches its
  handler without being parsed and written again.
- Wear OS: promise jobs run after every entry into the engine, also after a
  function call and after an entry that threw, under the time limit of that
  entry; each job's start checks the limit, so a chain of jobs that queue
  one another ends at the limit instead of running without end.
- Wear OS: a call into the script that is asked for while another one runs
  waits and runs after it, as an entry of its own.
- Wear OS: a promise rejection that no handler took is reported after each
  entry, as `Unhandled promise rejection: <reason>`, at most 32 per entry:
  logged with its reason and sent as a developer-tools `error` event in
  debuggable builds; release builds log no script text.
- Wear OS: after the script reports that it speaks another protocol version
  (`incompatible`), the shell logs it and drops every later bridge request
  of that script.
- watchOS and Wear OS: a render whose schema version differs from the
  shell's is handled as a protocol mismatch the script reports: the
  mismatch screen, one log line, the `error` event in a development build,
  and no later bridge request of that script is served. The render call
  itself is answered.
- Wear OS: the debug build's "Reload failed" screen carries `renderId` and
  `depth`, which the parser requires; without them it was not drawn.
- Wear OS: the renderer uses node keys. Each item of a screen's list is
  keyed by the identity of its node (`k:<key>` for the first node with that
  key among its siblings, `i:<index>` otherwise), each entry of a list by its
  `id` the same way, and the title by `wear:title`; children of a card, the
  entries of a list in a card and the chips of a row are composed under
  their identities. A keyed row that moves keeps its state. A repeated,
  empty, overlong or non-string key is treated as no key, and an item whose
  identity would repeat another one in the list gets a positional identity,
  so a payload cannot make the list throw. The saved scroll position stays
  an item index.
- Wear OS: the network allow list, the plugins a project has not enabled, the
  protocol versions and the bridge error codes come from the generated
  `wearjs/shell/WearGenerated.kt`.
- `wear dev` reloads a new script only into an app built from the project's
  native side as it is now. A development build carries a shell fingerprint,
  a hash of every managed file of the generated project
  (`Sources/WearShellFingerprint.swift` inside `#if DEBUG`, and
  `app/src/debug/java/wearjs/shell/WearShellFingerprint.kt`), and sends it in
  its device hello and, on a physical Apple Watch, as the second field of the
  console ready line. When it differs from the value the dev server computes
  from the project, or is missing, the app keeps its running script, the
  terminal says that the app was built from an older native project and how
  to rebuild it, and the session's tools get the same text as an `error`
  event. Migration: rebuild and install the app with `wear run <platform>`
  after a change to `wear.config.json`, a plugin package, an image or the
  CLI; an app built by an earlier CLI sends no fingerprint and is rebuilt
  once.
- The dev server delivers no command to a device session that speaks another
  developer-tools protocol (`WEAR_VERSIONS.devtools`); such a session is
  still listed, and a command for it is answered with HTTP 409, error
  `incompatible-session`, and the message the inspector shows.
- `wear dev --target watchos --device` registers the watch's session with
  `WEAR_VERSIONS.devtools` instead of a fixed number.

- `@wearjs/cli` (internal): the Swift, Kotlin, C, JavaScript and resource
  sources of the generated shells are real files under
  `packages/cli/native/`, read when a project is generated, instead of
  strings in the CLI's TypeScript. Capability-dependent lines are marked with
  line directives and computed values with named tokens
  (`packages/cli/native/README.md`). The generated projects are unchanged:
  a spec compares the SHA-256 of every generated file, for a matrix of
  configurations, with stored maps.
- `@wearjs/cli` (internal): each built-in plugin is described by a
  descriptor, data in the CLI (`packages/cli/src/plugins/`): its capability
  keys, the configuration keys it reads, its native sources, tests and
  resources, and what it adds to the project files. The Wear OS manifest, the
  app's Gradle script, `settings.gradle` and the root Gradle script,
  `project.yml` (Info.plist keys, background modes, entitlements), the watch
  app's privacy manifest and the list of plugin files of both shells are
  rendered from the descriptors; the capability type, the defaults, the
  configuration spec's capability flags and plugin keys, the disabled-plugin
  map and the doctor's package checks are derived from them. The generated
  projects and `wear.config.schema.json` are unchanged.
- `@wearjs/ui`: changes made outside a native action are drawn by one render
  in a promise job, after the code that made them returns, instead of one
  render each: the writes, store writes, theme changes and the app's own
  `navigate` and `back` of a timer callback, a sensor event or a `fetch`
  callback send one payload. A native action still renders once, when its
  handler returns, and `start()` still sends the first render before it
  returns. What `onEnter` sets before it returns is drawn with the push.
  Migration: code that reads the payload right after `setState` outside a
  handler, a test for example, waits for the job first
  (`await new Promise(resolve => setTimeout(resolve, 0))`).
- `@wearjs/ui`: a render whose payload equals the last one sent is not sent.
  It keeps that payload's `renderId` and files its handlers under it, and the
  inspector shows and counts only the payloads sent. A screen function that
  the engine stopped at its execution limit is reported the next time the
  app renders (`a render did not return; ...`).
- `@wearjs/wearx`: `beginCollect` keeps the collection that was active, and
  `endCollect` makes it active again, so collections nest.
- `wear sync` records a SHA-256 hash of each generated file in
  `.wear/generated.json`. A generated file edited by hand is kept in
  `platforms/<name>/.wear/orig/<path>` (excluded by the generated
  `.gitignore`) and named in a warning before it is replaced, and a project
  last synced by a newer CLI is synced with a warning.
- The interaction tests (`UITests/RenderInteractionUITests.swift`,
  `RenderInteractionTest.kt`) drive the starter screen, so they are app-owned
  files now: created once, never overwritten. A copy that still carries the
  generated first line is replaced once by the new one; an edited copy stays.
- watchOS `build`, `run` and `open` stop at once on a system other than macOS.
  On Windows the Gradle wrapper is `gradlew.bat`, started through `cmd.exe`
  with each argument checked and quoted. Simulator builds of watchOS pass the
  same `-jobs` limit as device builds on Macs with 8 GB of memory or less.
- The Wear OS activity handles configuration changes (size, density, font
  scale, night mode, locale, keyboard) itself: Compose recomposes, and the
  script engine is not restarted.
- Bundled JPEG images are held to the same 1024-pixel limit as PNG images,
  read from their start-of-frame segment; a JPEG whose size cannot be read is
  left out. watchOS decodes images downsampled to the screen width with
  ImageIO, and both renderers keep the 16 most recently drawn images.

- `@wearjs/core`, `@wearjs/wearx`, `@wearjs/ui` and the plugins also ship
  an ES module build, offered under the `module` export condition beside
  the CommonJS build, and declare `sideEffects`. `wear sync` bundles that
  build, so a release bundle no longer contains the developer-tools hook,
  the protocol or the routes of development events, and leaves out the code
  an app does not use. The release bundle of `examples/workouts` goes from
  60,863 to 39,041 bytes, that of `examples/run-coach` from 108,347 to
  83,282 bytes. Imports do not change; Node.js and `require` keep loading
  the CommonJS build.
- `wear sync` resolves the `module` export condition of every package the
  app imports, as webpack, Rollup and esbuild's browser builds do.

- The Chrome and Visual Studio Code extensions draw a new icon: a "w." in the
  wear.js green on a dark rounded tile, the same mark in both. The Chrome
  store icon (128 px) has 96 px of artwork inside 16 px of transparent
  padding, as the Chrome Web Store asks.
- The Chrome extension's manifest `description` is the store summary:
  "Inspect wear.js smartwatch apps in DevTools: screen tree, state,
  navigation, plugin calls, logs and performance."
- The VS Code extension's manifest has the Marketplace fields: a description,
  18 keywords, the categories and a gallery banner. Its `publisher` is
  `publisher-id-not-chosen`, an obvious placeholder until the id is chosen.
- The inspector marks the connected state, the selected node and primary
  actions with the wear.js green; tree rows are 22 px high.
- The Visual Studio Code preview panel runs one script, allowed by a nonce
  in its content security policy, that relays the editor's theme to the
  framed page.
- `@wearjs/plugin-secure-storage`: `get` and `set` are redacted in
  developer-tools events, so a stored value no longer shows in the
  inspector of a development build.
- The Wear OS project builds with Kotlin 2.1.21 and the Compose compiler
  Gradle plugin (AGP 8.6.0 and Gradle 8.7 stay), so it can use libraries
  built with Kotlin 2, and `capabilities.health` moves to Health Services
  1.1.0. Run `wear sync` to regenerate an existing project. With phone-link
  on, both modules depend on a current Fragment release, which release lint
  requires next to the Activity library.
- The development fallback of `@wearjs/plugin-phone-link` rejects `send` while
  the phone is unreachable, as a watch does, and both `send` and
  `updateContext` reject a payload that is not a JSON object or is larger
  than 65536 bytes as JSON. A call with the capability off fails with
  `PhoneLink is disabled: set "capabilities": { "phoneLink": true } …`
  instead of `is not implemented`.
- `capabilities.health` now reads real sensors. The synthetic source is gone
  from release and debug builds on both platforms (the development fallback of
  `@wearjs/plugin-health`, used off a watch, stays). With the capability on,
  `watchos.healthShareUsageDescription` and `watchos.healthUpdateUsageDescription`
  are required: a configuration without them is rejected, and they were
  generated from the app name before. `endWorkout` takes `{ save }`; the
  workout is saved to Apple Health unless `save` is `false`.
- On watchOS, `requestPermissions` resolves with the requested metrics once the
  prompt has been answered, because HealthKit does not report refused read
  access. On Wear OS, `activeEnergy` is the platform's total calories, which
  include the basal rate, and `steps` and `activeEnergy` exist during a
  workout only.
- Package descriptions, the CLI description and the documentation no longer
  state the number of supported platforms; rules that hold for every shell
  are written per shell.

### Added

- `@wearjs/core`: the read contract between state sources and the UI
  runtime (`trackRead`, `RenderRead`, `beginReads`, `endReads`,
  `untracked`, `stateSlot`, `WearStateSlot`), with its six rules. Another
  state source makes a screen follow what it read as a wearx store does
  ([Other state sources](docs/guide/state.md#other-state-sources)). The
  collection lives in a slot on the global object, so two copies of a
  source package in one bundle share it.
- Save in the inspector of the VS Code extension's preview panel writes the
  session through the editor's save dialog, starting in the project folder,
  and the bar says where it went, `Not saved.` for a cancelled dialog, or the
  reason of a refusal. The panel offers saving to the framed page
  (`wear-host-files`); the page hands the file to its parent at that origin
  instead of downloading it, and the panel relays only requests of its frame.
  `wear dev --embed` marks the page it serves to the frame as embedded. A page
  without the offer downloads the file as before.
- The VS Code extension's editor check sets an answer with the Bridge panel's
  form in the page the preview panel frames, and checks that the app's next
  call of its plugin takes it.
- The VS Code extension's editor check records a device session of a
  running Wear OS emulator: Open Preview on Target, Start Recording, one tap
  in the mirror of the device in the framed page, Stop Recording, and the
  recording in List Recordings. Without a ready emulator the step is
  reported as skipped. The check uses the Gradle wrapper scripts in
  `WEAR_EDITOR_GRADLE_WRAPPER` for that project when it is set, and the run
  is limited to thirty minutes.
- The VS Code extension has a `package` script
  (`pnpm --filter wearjs-vscode package`): it builds the extension and
  packages it with `@vscode/vsce` 4.1.1 into
  `dist/wearjs-vscode-<version>.vsix`, without dependencies (the extension is
  bundled). The packaged manifest carries the Marketplace version:
  `0.1.0-alpha.N` is written as `0.1.N` and packaged as a pre-release; the
  tracked `package.json` is not changed. The file holds the manifest, the
  README, the LICENSE, the build output and the walkthrough images, which a
  spec pins, and must stay under 512 KB. While the publisher is the placeholder
  `publisher-id-not-chosen`, the script says that the file cannot be
  published. CI runs the script after the build.
- The VS Code extension's editor check runs against the packaged file with
  `--packaged` (`pnpm --filter wearjs-vscode test:editor --packaged`): it
  checks the entries of `dist/wearjs-vscode-<version>.vsix`, installs it with
  the editor's command line into the check's own extensions folder, and runs
  the suite from a stand-in development extension against the installed
  extension, whose folder the first step checks. The default mode still
  runs the package folder as a development extension.
- The guide states two rules for screen functions
  ([What a render is](docs/guide/app-model.md#what-a-render-is)): an app
  does not depend on how often a screen function runs, and a tree that a
  screen function returned is not changed afterwards.
- Open requests: a request to open the app at a screen, with the same path
  for every source ([Opening the app at a screen](docs/guide/app-model.md#opening-the-app-at-a-screen)).
  The shells hand requests in, and a notification opens the screen it
  names.
  - A screen declares `open` (`true`, or a function that checks the raw
    params and returns the route's params) and is closed to requests
    without it; `onOpen(request, ctx)` on the app may ignore a request or
    choose another place; the target's guard runs. `OpenRequest`,
    `OpenPlace`, `OpenVerdict` and `OpenContext` are typed against the
    routes map.
  - A request that fails its checks (form, sizes, route, the screen's
    `open`) changes nothing and prints one warning line:
    `[wear] open request dropped: <reason> (<source>, <route>)`.
  - A request that opens the app wins over a restored stack: the stack
    becomes `home` and the target, with the restored state and dimmed flag
    kept; a refused guard leaves `home`. While the app runs, the target is
    pushed, kept when it is on top with equal params and replaced with
    other params.
  - `app.open({ route, params?, detail? })` returns the outcome. The
    developer tools' `navigate` command takes an optional `open` field, and
    the `navigation` event an optional `open` field with the outcome; the
    protocol versions are unchanged.
  - The script reads a request a shell offers before it runs
    (`__WEAR_OPEN__`), listens for the `Ui` event `open` and asks the shell
    with `Ui.takeOpen` after its first render and on that event; a shell
    without them answers `NOT_IMPLEMENTED`, read as no request.
  - Each shell holds the newest request for the process (`WearOpen` in
    `WearOpen.swift` and `WearOpen.kt`, whose `submit` is the one call of
    the shell and of every plugin). A request held when the app is about
    to run is offered through `__wearOpen` in `bootstrap.js`, after the
    snapshot and before the app script; one that comes later is told with
    the `Ui` event `open` and handed over once by `Ui.takeOpen`. The shells
    enter the script with values only, as before, and the bridge version
    stays 2. `Ui.seedLevels` takes `scroll: "drop"`, which drops the
    restored scroll positions above the root, may carry no levels and may
    come after the first render.
  - Wear OS: an intent for the activity carries a request in the extra
    `wearjs.open.request` with the install's secret in
    `wearjs.open.secret`; the shell reads it once, from a new intent only,
    and ignores it without the secret (the activity is exported, so any app
    can start it). The secret is the one the notifications plugin keeps,
    under the same preference key.
  - Notifications: `open: { route, params? }` on a notification and on each
    of its buttons, checked with the other fields (a route of 1 to 64
    characters, params a JSON object of at most 4096 bytes), kept with the
    scheduled notification and read from a push payload's `wearjs` JSON.
    Each tap and button hands the shell a request with the source
    `notification`, the place of the chosen button, else of the
    notification, and `detail` `{ id, actionId, data }`: on watchOS from
    `didReceive`, on Wear OS from the intent of the choice. The `action`
    event fires as before. Migration: when a notification or a button has
    `open`, do not also navigate in the `action` listener for it: a
    navigation that comes after the request opened the screen opens it a
    second time; a choice made in that listener can move into
    `onOpen`. On Wear OS the install's secret moves from the plugin into the
    shell under the same preference key, so notifications posted before
    the update keep matching. The development fallback's `choose` (the
    preview page, tests on Node) hands the app the request of the choice
    through `submitDevOpen`, as a shell does, then emits `action`.
  - Testing kit: `t.open(request)`, `t.relaunch({ open, late })` and the
    scenario field `open`; recordings keep an offered request in their
    header and replay offers it, and `wear replay --to-scenario` writes it
    and each request handed over later. On a device session (`wear test
--target`) `t.open` hands the request to the shell's holder, and the
    shell's event and its answer to `Ui.takeOpen` reach the app. A scenario
    that relaunches runs there too: the script is loaded again in a new
    engine with the scenario's state and snapshot, and the shell offers the
    request of `relaunch({ open })` (with `late: true`, hands it over after
    the first render). The shells offer a held request on every reload.
  - `@wearjs/core`: `submitDevOpen`, the development stand-in for a shell's
    holder. An app whose host has no open requests of its own (the preview
    page, a test's host on Node) takes them from there; release bundles
    leave it out.
  - Inspector: the Navigation panel has an Open request form beside
    Navigate (route, params JSON, detail JSON). It sends `navigate` with
    `open`, so the app runs the request as one from the developer tools
    while it runs (the screen's `open`, `onOpen` and the guard). The
    browser checks cover the form in the dev page and in the Chrome panel,
    and the command reaching a device session; the editor's preview frames
    the same page. A history line whose event carries `open` shows the outcome
    (Opened, Replaced, Unchanged, Ignored, Refused or Dropped) and names
    the request's source and route; a refused or dropped request is marked
    as a blocked navigation is, and an outcome the inspector does not know
    is shown as it came. The session keeps the field on its navigation
    entries. The model exports `openRequestCommand` and
    `describeOpenOutcome`. A cold start from the inspector is not offered;
    `t.relaunch({ open })` covers it.
  - Links, Wear OS: `links.schemes` in wear.config.json lists custom URL
    schemes, and a link `<scheme>://open/<route>?<key>=<value>…` makes a
    request with the source `url`, the query values as strings and
    `detail.url` ([Links](docs/guide/configuration.md#links)). The
    activity gets one `VIEW`/`DEFAULT`/`BROWSABLE` intent filter per
    scheme for the host `open`; `WearLinks.kt` checks the scheme and the
    form again, reads only the link from a `VIEW` intent, never its
    extras, and refuses anything else with a log line without the link.
    A scheme is lower case and is not `http`, `https` or one that starts
    with `wearjs`. With the Wear OS platform, `wear doctor` notes
    `links-scheme-shared`: another app can declare the same scheme; without
    it, `links-wear-os-only`. Without the key, or with an empty list, the
    generated projects are unchanged. The watchOS shell does not read
    links.
  - The release bundle of the starter grows by about 2.9 kB (1.1 kB gzip)
    in stage 1; its stage 1 size limit is set again from the new size
    (34,400 bytes). A release bundle prints the number of the reason a
    request was dropped; other bundles print its text.
- The motion hint `animate: 'value'` on a text and a metric, through every
  layer: the schema and its specs, the builders and their types, the
  serializer, the validator, the watchOS and Wear OS renderers, the preview
  and the guide ([Motion](docs/guide/screens.md#motion)). The schema version
  is unchanged: the prop is optional, and a renderer without it draws the
  value at once.
  - The hint needs a `key` on the node and on every container above it; the
    builders' types ask for the key beside it. Without them the serializer
    reports it once per screen, `validatePayload` reports it, and each
    renderer drops it when it decodes the payload, so the node is drawn
    without motion.
  - watchOS: a metric's value changes with
    `contentTransition(.numericText())` and a text with an opacity
    transition, inside an animation scoped to the node's view and its value.
    The progress ring's `Gauge` animates a new value under the same rules.
  - Wear OS: the value crossfades in `AnimatedContent` with the fast effects
    of the Material 3 motion scheme
    ([MotionScheme](https://developer.android.com/reference/kotlin/androidx/wear/compose/material3/MotionScheme)).
  - Preview: the new value fades in, with no motion under
    `prefers-reduced-motion` or on the dimmed screen.
  - One gate on each platform decides when a change moves: never while the
    screen is dimmed or in the frame the dimmed state changes, under reduced
    motion (watchOS Reduce Motion; Wear OS `LocalReduceMotion` or animators
    off), on the first render of a screen, when the depth differs from the
    render drawn before, or in the render that follows an action carrying a
    control's value or a chip's tap. The Swift and Kotlin decoder tests run
    one table of the gate, the render models' tests run the depth and the
    control's change, and a JVM test with the test clock held checks the
    crossfade on Wear OS and that each closed gate draws at once.
- `WInput`: one line of text entered with the system's own text input,
  through every layer: the schema and its specs, the builder and the
  component, the serializer, the validator, the watchOS and Wear OS
  renderers, the preview, the inspector, the editor snippets and the guide.
  - Props: `value`, `placeholder`, `label`, `maxLength` (1 to 1000 UTF-16
    code units) and `onChange`, which receives the text once the user
    confirms it, never per keystroke. An empty confirm sends the empty
    string; a cancelled input sends nothing.
  - The text arrives as one line, cut to `maxLength`: each renderer and the
    serializer turn a line break into a space and cut the text without
    splitting a character of two units, following one table that the Swift
    and Kotlin decoder tests and a spec of `inputText` run.
  - There is no secure or password form: the node is not for credentials.
  - watchOS: SwiftUI's `TextFieldLink` (watchOS 9), which opens the system's
    text input (dictation, Scribble, or a keyboard where the watch has one)
    with the placeholder as its prompt.
  - Wear OS: a Material 3 button that opens the system's remote input through
    `RemoteInputIntentHelper`. The Wear OS project now declares
    `androidx.wear:wear-input` 1.2.0 itself, and the buttons plugin no longer
    adds it. A JVM test runs the result path of the model, and an on-device
    test answers the input with a result of its own.
  - Preview: a text field; Enter sends the text, and Escape or leaving the
    field sends nothing. Inspector: the Change control of an input takes
    typed text.
  - A row cannot hold an input. Additive: the schema version stays 1.
- The inspector's bar shows the app's phase from the last `Ui` events, and
  `dimmed` while the screen is dimmed, for example `inactive · dimmed`. It
  also counts the renders sent while dimmed.
  - For a watch session, the bar has a Dim button. It sends the development
    channel's `display` instruction to a debug build.
  - The dev server accepts that one instruction from the tools
    (`{ "channel": "display", "state": "dimmed" | "on" }`). A reload
    instruction still comes only from the server.
- The `wear dev` page has a Dim toggle beside Inspect, which dims the
  screen of the page's app:
  - The app hears the display event, then `inactive`, so `onDim` and
    `onPause` run. A second press sends `on`, then the page's own phase.
  - The watchOS and Wear OS skins draw the dimmed screen with the nodes' hints, also in
    Compare. The watchOS skin lowers the brightness. The Wear OS skin draws
    a black screen with outlined controls.
  - A hidden page stays `inactive`.
- Body nodes take an optional `dimmed` hint, which the renderers apply in
  the same frame as the dimming:
  - `hide` keeps the node's space and draws nothing there.
  - `placeholder`, on text and metric only, draws `--` in place of the
    value.

  `validatePayload` reports a placeholder on any other node. The schema
  version stays 1, and an older shell draws the node as before.

  While the screen is dimmed, the renderers draw:
  - filled list rows, cards, chips, buttons and toggles as outlines on black;
  - accent colours toned down;
  - images at half opacity.

  On Wear OS the dimmed screen also has a black background and shows the
  current time at the top. A low-bit display gets white in place of colours.
  The renderers do not shift the content.

- `display.alwaysOn` in `wear.config.json` sets whether the app stays on the
  dimmed always-on screen while the wrist is down. When the key is unset,
  it is on for watchOS and off for Wear OS. `true` turns it on and `false`
  turns it off, on watchOS and Wear OS.
  - watchOS: `false` writes `WKSupportsAlwaysOnDisplay: false` into the
    Info.plist.
  - Wear OS: the activity observes ambient mode with
    `AmbientLifecycleObserver` (`androidx.wear:wear` 1.4.0) and the manifest
    declares `WAKE_LOCK`.

  While the screen is dimmed:
  - The shell sends the script the `Ui` `display` event, then the phase. The
    phase is `inactive`, or `background` for a watchOS app with a workout or
    audio session, never `active`. When the phase change reaches the shell
    before the reduced luminance, the script hears the phase first. A watchOS move
    between `inactive` and `background` while dimmed sends a new display
    event with the new `updates`.
  - The shell draws the latest render each time the system updates the
    dimmed screen. On watchOS, during a workout or audio session, the system
    updates it about once a second; otherwise about once a minute. On watchOS
    this goes through a timeline view on that schedule. On Wear OS a render
    is held until the next ambient update, except the first render and the
    renders of `onDim` and `onPause`, and a reload or the end of the activity
    drops a held render.
  - Wear OS: when the activity is resumed while the screen counts as dimmed
    and the observer no longer reports ambient mode, the script hears the
    display event `on` and `active`.
  - A development reload tells the new script the dimmed screen before its
    phase.
  - The development channel's `display` instruction dims the screen of a
    debug build, or turns it on again. Tools and tests that cannot lower a
    wrist use it.

- Tempo draws the heart-rate reading on Today as `--` while the screen is
  dimmed, and its scenario dims and wakes the app.
- The guide's Shipping page has a section, Store declarations: what to fill
  in in App Store Connect and in Play Console, a table for each platform of
  what the generated project declares for each capability and what to
  declare or justify in the store (purpose strings, background modes,
  foreground service types, health, location, privacy answers and Data
  safety), and the review points that commonly apply to watch apps.
- `wear doctor` notes the store declarations a configuration calls for, one
  finding for each kind: `store-usage-strings`, `store-background-modes`,
  `store-foreground-services`, `health-store-declarations`,
  `location-store-declarations` and `store-data-declarations`. They read the
  capabilities in `wear.config.json`, and each message points to the guide
  section. `health-store-declarations` now names what the project declares
  for health; the privacy answers moved to `store-data-declarations`.
- The VS Code extension has the command `wear.js: Write as Scenario…`, which
  asks for a recording and runs `wear replay <name> --to-scenario` in a
  terminal.
- `wear replay [recording] --to-scenario[=<file>]` writes a recording as a
  scenario file for `wear test`, to the file given (a name ending in
  `.scenario.js` or `.scenario.ts`) or to `<recording>.scenario.js` beside the
  recording's folder, and prints the line that runs it. Each action is
  resolved to `t.tap`, `t.select`, `t.change` or `t.back` on `t.get(type,
match)` through the render it was sent for, taken from `events.jsonl` when
  the recording has it and from the replay otherwise; plugin answers become
  the `plugins` table, with a failure as an entry of the plugin's failure
  table where one gives its code and message; request results become the
  `fetch` table; time becomes `t.advance`. An input that cannot be tied to
  one node is a comment that says why. The script's state and the snapshot it
  was offered are not copied, and a withheld value stays withheld, with a
  comment that marks it. A file that exists is replaced only with `--update`,
  and `--until <n>` writes the entries up to `n`.
- `wearos.engine` chooses the engine of the Wear OS shell: `quickjs` (the
  default) or `rhino`. QuickJS is the engine of the watchOS shell, with the
  same shim, reached through JNI. The CLI ships its library, `libwearjs.so`, prebuilt
  for `arm64-v8a`, `armeabi-v7a` and `x86_64` in `assets/wearos-engine/`
  with `provenance.json` (SHA-256 checksum, NDK 30.0.16248370, flags,
  script version and a hash of the sources for each build).
  `scripts/build-wearos-engine.mjs` builds them without build paths, stripped,
  with 16 KB aligned segments and a build id that is the SHA-1 of the
  stripped file; a rebuild with the same NDK gives the same bytes on a Linux
  and a macOS host, and a CI job compares a rebuild on each with the checksums. A QuickJS project gets
  the libraries as `app/src/main/jniLibs/<abi>/libwearjs.so`, has no CMake
  and no `externalNativeBuild`, and builds without the NDK; `wear build` and
  `wear run` stop when a library is not the recorded one. One library
  serves every variant, the measure variant's memory reading included. A
  QuickJS shell has no Rhino dependency and no Rhino tests; `wear sync`
  checks the bundle against QuickJS for it.
  The script's heap follows one rule per engine: QuickJS has its own, capped
  at 64 MB; Rhino is stopped above three quarters of the Java heap maximum.
  `scripts/conformance-project.mjs --engine quickjs` prepares the
  conformance runs as an instrumented test for a device or an emulator.
- A QuickJS Wear OS project has `WearBundleSmokeTest.kt` in
  `app/src/androidTest`, which `connectedDebugAndroidTest` runs on a device
  or an emulator: the project's `bootstrap.js` and `app/app.js` in the
  engine of the shell, with a host that answers every `Ui` call and fails
  every other plugin call, and the timers it sets fired in turn. A Rhino
  project keeps its JVM test of the same name in `app/src/test`.
- The device bundle has two forms. The watchOS shell and the Wear OS shell
  of a QuickJS project load esbuild's output as it is (stage 1, ES2017),
  without the lowering to ES5, the helpers of the class transform and the
  class warnings, and their release bundle is minified as ES2017; only the
  shell of a Rhino project loads the lowered script, so the release bundle
  of a watchOS app is smaller (`bundle-size.spec.ts` has a limit for each
  form). `wear sync` builds the form of each
  platform and checks the engines of all added platforms on one of them,
  `wear sync --check` reads the same one, and `wear dev` builds each form
  its added platforms need and gives a device session the script of its
  platform under one build id. A development build of the stage 1 form has
  the one source map of esbuild, so device errors and engine findings map to
  `app/app.js` through it. The recorder names the engine in the header of a
  recording (`engine` `quickjs`, `form` `stage1` for the script that is not
  lowered); such a recording has no `app.stage1.js`, since its `app.js` is
  that script, and `wear replay` reports `unlowered script` for it.
- The VS Code extension has the commands `wear.js: Start Recording`,
  `Stop Recording`, `List Recordings`, `Replay Recording` and
  `Replay with Debugger…`. The last starts
  `wear replay <name> --inspect=0 --break <error|start>` and attaches the
  editor's JavaScript debugger to the printed address.
- `wear replay --unlowered` runs `app.stage1.js`, the bundle before the ES5
  lowering, in place of the script the watch ran, so a debugger steps the
  code as written. The report says `unlowered script`; the guide lists what
  differs from the watch's script. A recording without `app.stage1.js` is
  refused.
- `wear replay --until <n>` ends the replay after entry `n` and reports
  what ran up to it: the entries replayed and the differences found so far.
  The status is 0 or 1 as for a full replay, and an entry the recording does
  not have is refused.
- `wear replay --inspect=<port> --break start|error|<n>` runs a replay under
  Node's inspector, on 127.0.0.1 only. The process prints the address, waits
  for a debugger, and evaluates a `debugger` statement before the app
  script (`start`), before the first entry the watch flagged `error`
  (`error`) or before entry `<n>`; breakpoints of the debugger stop it
  without `--break`. The replayed script carries the recording's map inline,
  with the project's files as their file URLs where their content is the
  stored content, so a breakpoint set in the editor binds, and the stored
  content under `recording/` where a file has changed since. The check
  `e2e/replay-debugger.e2e.mjs` attaches a DevTools-protocol client to a
  stored recording and maps the paused frame to the app's file and line.
- `wear dev --record --redact <name>` withholds from the recording the
  answers and events of a plugin, or the response bodies of a host, as the
  answer of a call made with `redact` is withheld: on the watch, before they
  are posted, replaced by a value of the same shape. The option can be
  repeated; a name is a plugin as it is on the bridge (`Health`) or a host
  (`api.example.com`), and `Ui` is refused. The names are part of the
  recording form, so its id differs from that of a recording without them,
  and are written to `header.json`. With `--include-app-data`, the bridge
  events of a named plugin are written to `events.jsonl` without their
  arguments and data, marked `redacted`; the hook withholds those of a call
  made with `redact` only.
- The `wear dev` page has Record, Stop and Replay for device sessions.
  Record builds the recording form of the device bundle and reloads the
  sessions to it, and shows the statement of what a recording writes and
  leaves out; Stop reloads them to the plain bundle, and a recording ends
  when its session says hello for another script. The project's recordings
  are listed, and Replay and Replay with debugger run one as a process that
  says hello to the server as a device named after the recording: the target
  selector lists it, the stage mirrors it and the inspector reads it, and the
  page shows the address of the inspector it waits on. The server's state
  arrives as a `recordings` message on the page's event stream, and the
  page's actions go to the token-guarded route `/__wear/recording`. A
  session that says `replay: true` in its hello takes no reload.
- `wear replay --to <url> --token <token>` runs a replay as a session of a
  running `wear dev`: the address and the token are those of its `device:`
  line (`WEAR_DEVICE_TOKEN` stands for `--token`). The events the replayed
  script posts go to the server from a worker thread, so a debugger's pause
  does not hold them back.
- The recorder of a development script posts the records that wait when the
  app is told it is `inactive`, as it did for `background`. A development
  reload tells the script it replaces that the app leaves the front, so the
  entries before the reload reach the recording instead of the ones that
  waited for the next post. The entry that carries that event is the last of
  its script and is not part of the recording.
- A project made by `create-wear` ignores `/.wear/`, where `wear dev --record`
  writes its recordings, in its `.gitignore`. The line is anchored, so the
  `.wear/generated.json` of each generated shell is still tracked.
- The watchOS and Wear OS shells mark the start and the round trips in every
  build. The watchOS shell begins and ends signposts of the subsystem
  `wearjs.shell`, category `perf`, named `start.cold`, `start.engine`,
  `start.bundle`, `start.firstRender`, `render.apply` and `action.roundTrip`,
  which Instruments shows. The Wear OS activity reports itself fully drawn
  when the first render has been applied, and the system logs that as
  `Fully drawn`. The markers carry names and times only, never script text
  or payload content.
- `wear build <platform> --measure` builds the measure variant: the
  production bundle with a recorder that prints the start, the render and
  action round trips, the engine's memory and the processor time as
  `[wear perf]` lines (standard output on watchOS, logcat tag `wear.perf`
  on Wear OS). On watchOS it is the `Measure` configuration of the project
  (Release settings and the compilation condition `WEAR_MEASURE`); on Wear OS
  it is the `measure` build type, signed with the debug key, built with
  `assembleMeasure`. Debug and release builds carry none of the recorder, and
  `--measure` cannot be combined with `--release` or `--dev`.
- `packages/cli/scripts/measure-wearos.mjs` measures the measure variant on
  a Wear OS emulator or watch over adb: ten cold starts (the system's
  `Fully drawn` time, `am start -W` and the recorder's lines), a scripted
  sequence of taps for the round trips, memory, processor time over the
  sequence and over an idle window, and the download size with `bundletool`.
  `measure-watchos.mjs` does the starts, the summaries of a sequence the
  tester taps, and the size from the archive on a paired Apple Watch. Each
  script writes one JSON file per run to `.measurements/`, which git ignores.
  `bundle-size.spec.ts` holds the size of the release bundle of the starter,
  `examples/workouts` and `examples/tempo` to a limit each.
- The guide has a Performance page: what the shells measure, the measure
  build and its scripts, the budgets for 1.0, and reference numbers.
- `wear replay [recording]` runs a recording of `wear dev --record` again
  under Node: the stored `bootstrap.js` and the lowered `app.js` that the
  watch ran, each entry with the arguments, clock values and random draws it
  had on the watch, in the watch's time zone when a zone of whole hours
  matches it. The report names each entry where the replay differs. A gap,
  or a call other than the watch's, stops the replay at that entry and says
  what the watch and the replay did next. A different digest of a render, a
  call, a request or a console line is listed, with the first line that
  differs when the recording has the session's events; so is a different
  number of clock reads or random draws, an error or a thrown call.
  `--strict` stops at the first difference of any kind and `--list` lists
  the recordings. The exit status is 0 without a difference, 1 with listed
  differences and 3 when the replay stopped.
- `wear dev --record`, with `--target` or `--devices`, records each script
  start of a device session to `.wear/recordings/<date>-<time>-<device>/`:
  `header.json`, `records.jsonl`, the shell's `bootstrap.js`, and the script
  that the watch ran (`app.js`, its map `app.js.map` to the sources, and
  `app.stage1.js`). The reload sends the development bundle with the
  recorder in front of it. The app's state and screens are left out unless
  `--include-app-data` is given, which also writes the session's events to
  `events.jsonl` and lets the reload offer the app's saved snapshot.
  `.wear/recordings/.gitignore` keeps the recordings out of version control.
  Records arrive whole or in parts, over the HTTP channel or as lines of the
  console transport; a record that did not arrive is marked as a gap, and
  `record` events stay out of the session's buffer and the inspector. A
  recording ends at 64 MB.
- `@wearjs/cli` ships `testing/recorder.js`, the recorder of a development
  script. In front of a development bundle that has the developer-tools
  transport, it records each entry that the shell makes (the call and its
  arguments), the clock values it read, the number of random numbers it
  drew, and digests of what it sent out (plugin calls, timers, requests,
  console lines), and posts the records as `record` events. The answer to a
  call with `redact` is recorded as a stand-in of the same shape. While it
  records, `Date` and `Math.random` are replaced; the `Date` behaves as the
  engine's in every other way (`instanceof`, parsing, the prototype).
  `testing/trace.js` holds the digest and the encoding of arguments that the
  recorder and the scripted shell share.
- `@wearjs/core/devtools` declares the `record` event (`RecordEvent`:
  `{ type, at, seq, part?, of?, text }`), a record of a recording of a
  development script, whole or in parts, and `isRecordEvent` checks one. The
  inspector's session model knows the type and keeps it in its log without a
  panel, and a session file without app data leaves it out.
- `@wearjs/core/devtools` declares the `test` event (`TestEvent`:
  `{ type, at, run, part, of, text }`), a part of the result of a scenario
  that `wear test --target` ran in the app, and `isTestEvent` checks one. The
  inspector's session model knows the type and keeps it in its log without a
  panel, and a session file without app data leaves it out.
- `wear test --target watchos|wearos` runs each scenario on Node and then
  inside the app on a simulator or an emulator, through the reload of a
  development build that `wear dev --target` starts. The scenario, the
  scripted shell and a harness for the inside of a real shell
  (`testing/harness.js`) travel in front of the app in one script; the
  scenario's answers and clock stay in place, the native renderer draws and
  answers each render, and what the shell sends on its own (a tap, a phase,
  the place the app saved before the reload) does not reach the app during
  the run. A scenario passes on the device when its transcript
  equals the one on Node; one that relaunches the app is listed as not run.
  The result arrives as `test` events of the device session, and the app
  loads its development build again at the end. The reload instruction of a
  scenario carries `keepSnapshot: true`, and the shells then leave the
  snapshot the app saved for a relaunch where it is and offer none to the
  scenario's script; the reload at the end offers it. `deviceBundles.push(code, { keepSnapshot })` of the dev
  server sends a script to the device sessions as a build; its other reloads
  are unchanged.
- `wear test --engine quickjs|rhino` runs each scenario on Node and then in
  a watch engine: QuickJS, compiled from the watchOS shell's
  engine code with Xcode's clang, or Rhino, in a JVM test that Gradle runs in
  a copy of `platforms/wearos`. A scenario passes in the engine when its
  transcript there equals the one on Node; a difference prints as the
  entries that differ. When the engine cannot run, the command says why and
  exits with 2.
- `examples/workouts` and `examples/tempo` have scenario files and a `test`
  script; the `examples` tests run them, and the guide's tests drive Tempo
  through `launch()` of `@wearjs/testing/node` on each platform.
- `wear init` writes a scenario beside the starter app,
  `<appDir>/app.scenario.js` or `.ts`, and the `package.json` it writes has
  the script `"test": "wear test"` and `@wearjs/testing` among the
  development dependencies; for a `package.json` that exists, it says what to
  add. A project made by `npm create wear@next` gets the same, and its
  README names `npm test`. The guide gains a page on testing.
- `wear test [files…]` runs the app's scenario files
  (`<appDir>/**/*.scenario.js` and `.ts`) on Node, once for each platform the
  project has added, in UTC unless a scenario names a time zone. It prints a
  line per scenario and platform, and for a failure the message, the screen
  as text and the last plugin calls, and exits with 1 when one fails.
  `--platform` runs one platform, `--bundle` the development or the release
  bundle, `--update` rewrites the stored snapshots, and `--json` prints the
  results as JSON. With `CI` set, a missing snapshot fails.
- `@wearjs/testing`, a new package: `scenario` defines the scenario of a
  scenario file, which runs inside the watch engine beside the app, and `ok`,
  `fail`, `hold` and `raw` build the answers of plugin calls. `fail(TABLE, id,
params?)` answers with an entry of a plugin's failure table, checked with
  `failureAnswer` for the call's plugin, method and platform. Its Node entry,
  `@wearjs/testing/node`, has `launch()`, which runs the app in a test
  runner's process and drives it with the same step object, and
  `runScenarioFile` and `scenarioFiles`. It needs `@wearjs/cli` and
  `@wearjs/core` of its version. The API reference (`docs/api/`) has a page
  for it.
- Each plugin package exports its failure table as `<package>/failures`
  (`@wearjs/plugin-health/failures`): the table and nothing that registers
  the plugin, so a scenario that runs beside the app can import it. A spec
  bundles every table for a watch engine and checks that the bundle defines
  no global beyond the lowering helpers every device bundle declares.
- `@wearjs/cli`: the scripted shell of the conformance runs
  (`testing/driver.js`) runs the scenarios of an app. A step may be `async`
  and await its actions, each of which settles when the app is idle: nothing
  queued and no timer due. `Date` reads a virtual clock in each form that
  reads the current time, and `Math.random` is a seeded generator
  (`testing/trace.js`), each with a fixed default. The step object reads the
  app's state from the developer-tools hook (`state`, `store`), finds nodes
  (`get`, `find`, `all`, `text`), prints the screen as text, one node per line
  (`tree`, `snapshot`), compares values and names the first difference
  (`equal`), keeps data across a relaunch (`keep`, `kept`), answers a call
  that a `hold` answer keeps waiting (`answer`), and sends commands of the
  developer tools (`navigate`, `command`). Answers are strict: a plugin call
  or a request without an answer fails the run, naming its key; a plugin
  whose capability is off is answered with the shell's `DISABLED`; a failure
  written by hand is refused for a plugin of a package; and a run lists the
  answers no call used. On Node the context lacks what the engine of the
  platform lacks (`ENGINE_FACTS`). `runScenarioFiles` runs a project's
  scenario files and stores their snapshots, and `launchApp` runs the app for
  a test runner to drive.
- `@wearjs/core`: `failureAnswer(table, id, { plugin, method, platform, params })`
  gives the error a call rejects with when a shell answers it with an entry of
  a plugin's failure table, or the reason no shell answers that call so: an
  entry of another plugin or another method, one the platform's shell does
  not raise, one only the plugin's JavaScript raises, or a placeholder
  without a value. The developer tools' plugin answers check with it.
- `@wearjs/cli`: `composeMaps` makes one source map of the two a development
  device bundle has, the lowering's and esbuild's, with the sources' content,
  so a script run on the development machine can carry one map inline;
  `encodeVlq` and `inlineSourceMapComment` write it. A spec checks every
  segment of the composed map of a bundle against the answers of the device
  frame resolver.
- `@wearjs/core`: the bridge events of a call made with `redact`, on a watch
  and in the browser preview, carry `redacted: true` on the request and on the
  response, so a tool tells an argument or a result that was withheld from one
  whose value is the text `[redacted]`. The field is optional; the
  developer-tools protocol stays at version 1.
- `Health.pauseWorkout()` and `Health.resumeWorkout()` pause and resume the
  running workout. Each resolves once the platform reports the new state
  (the session's state on watchOS, the state of an exercise update on Wear
  OS), and at once when the workout is in that state already; without a
  workout it rejects with `NATIVE_ERROR` (`pauseNoWorkout` and
  `resumeNoWorkout` of `HEALTH_FAILURES`), and while the workout starts or
  ends, or the opposite change is on its way, with the reason
  (`pauseWorkoutFailed`, `resumeWorkoutFailed`). `Health.getWorkout()`
  answers `{ active: false }` or `{ active: true, activity, paused }`; after
  a relaunch it answers once the shell has asked the platform for a workout
  of the app (on watchOS the recovery requests in flight, on Wear OS the
  current exercise and its first update). The `workout` event and
  `WorkoutState` carry `paused` while a workout is active, also when the
  system's pause control on watchOS, or pressing the Digital Crown and the
  side button together, pauses or resumes the workout. On Wear
  OS the `workout` event of a recovered exercise comes with its first
  update, which says whether it is paused. `DevHealth` pauses and resumes at
  once, and a simulated `workout` event becomes the state `getWorkout()`
  answers. The Wear OS emulator check has a step that pauses and resumes a
  synthetic workout and reads `getWorkout()` before, during and after it.
- `@wearjs/ui`: the `pickerGroup` node (`WPickerGroup`) places up to three
  pickers side by side that choose the parts of one value, such as hours,
  minutes and seconds, with a `separator` between them; `label` names the
  value. Each picker keeps its own value, handler and label. One field
  shows the values, and a tap opens the pickers together, whose confirm
  button sends one action for each picker whose value changed: on watchOS
  the wheels side by side in a sheet, on Wear OS the Wear Material
  `PickerGroup` on a surface, with the row of pickers centred. A group holds pickers only: another node, and
  the pickers after the third, are reported and drawn as `unsupported`
  (`containmentProblems`, `PICKER_GROUP_HOLDS`, `PICKER_GROUP_MAX_NODES`). A
  keyed group extends the key path of its pickers' handler ids. The preview
  draws one field and one surface in each skin. The schema version stays 1.
- `@wearjs/ui`: the `picker` node (`WPicker`) chooses one value with the
  platform's picker: one of `options` (`{ id, label }`, 1 to
  100), whose `onChange` receives the option id, or a number from `min` to
  `max` on a grid of `step` (1 when omitted, at most 1000 values), whose
  `onChange` receives a number. `value` travels as the option id or as plain
  decimal text; `minDigits` pads the whole part when it is shown and `unit`
  follows it, and neither changes the value. `label` is required. One action
  is sent per choice: a field in the screen opens the picker, whose confirm
  button sends the action. On watchOS it opens SwiftUI's wheel picker in a
  sheet, with no focus handling and no crown handler of the shell's own, and
  the sheet's close button closes it without an action; on Wear OS it opens
  the Wear Material picker on a surface of the renderer's own, and back and
  the swipe close it without one. No action is sent for the value the
  payload already holds. `wrap` sets the
  Wear OS picker's `repeatItems`; the watchOS shell does not read it, and
  the schema records the prop as Wear OS only. The registry drops an id that is not an
  option and snaps a number to the grid; `validatePayload` checks the form,
  the options, the range and the value. A row cannot hold a picker. In the
  preview each skin draws a field that opens a surface with a wheel, turned
  by the arrow keys, the mouse wheel and a click on a neighbouring value;
  Escape closes the surface first, and the watchOS skin has the sheet's
  close button. The inspector lists the
  options as rows that send their id, gives the range form a number input,
  and warns about a value that is not an option. A session file saved
  without app data keeps a picker's value valid. The schema version stays 1.
- `@wearjs/ui/schema`: a prop spec can name the platforms whose renderers
  honour it (`platforms`, by `Platform`). The generated reference adds the
  platforms after the prop's description, the inspector shows them beside
  the prop in a node's details and warns when a node sets the prop, and the
  renderer parity spec expects the prop in the decoders of those platforms
  only.
- `wear-plugins.lock.json`: `wear sync` records in the project what the
  enabled plugins from packages outside the built-in table can add (the
  version, permissions, features, queries, services and receivers,
  dependencies, repositories, `Info.plist` keys, background modes,
  entitlements, privacy reasons and the SHA-256 of each file) and prints each
  line it adds or removes. `wear sync --check` reports a record that would
  change, `wear build --release` stops on one and on a record git does not
  track, and `wear doctor` reports `plugins-lock-stale` and
  `plugins-lock-untracked`. `wear doctor` also notes a plugin package that is
  installed and not turned on (`plugin-not-enabled-<package>`), warns about a
  built-in plugin package listed only in `devDependencies`
  (`plugin-in-dev-dependencies-<name>`), reports a
  plugin package that cannot be read (`plugins-invalid`), and reports the
  findings a plugin's descriptor declares, with the package in their id. A
  project with built-in plugins only has no lock file. Migration for an app
  that enables such a plugin: commit the file after `wear sync`.
- Plugin packages outside the built-in table. A package in the project's
  `dependencies` whose `package.json` names a `wear-plugin.json` is a plugin
  the project can turn on with `"plugins": { "<package>": { "enabled": true } }`
  in `wear.config.json`; the entry's other keys are the plugin's settings,
  which its descriptor declares. Its Swift sources go to `Sources/`, its
  Kotlin sources under the folder of the package they declare, and its
  permissions, dependencies, repositories and other entries into the project
  files; the generated registry calls its `register` after the built-in
  plugins'. Such a package has one capability named after it, uses no name
  that starts with `Wear`, keeps its Kotlin in a package of its own, pins its
  Gradle libraries and declares none of the shell's or a built-in plugin's,
  and cannot add `android.permission.INTERNET`; `wear sync` stops on one that
  breaks a rule. The JSON Schema of the descriptor is published as
  `schema/wear-plugin.schema.json` in `@wearjs/cli`. A built-in plugin's
  descriptor may declare `constants`, values of its settings in the
  generated constants file (`WearGenerated.SignIn.appleEnabled` comes from
  the sign-in descriptor). Migration for a plugin author: publish the native
  half in the package with a descriptor, instead of asking apps to copy it
  into `AppPlugins` and `app.gradle`.
- Each built-in plugin package carries its native half: `native/watchos/`
  and `native/wearos/` (sources, tests and resources) and `wear-plugin.json`,
  the descriptor of what the plugin adds to a project, which its
  `package.json` names under `"wearjs": { "plugin": "./wear-plugin.json" }`.
  The CLI reads the descriptor as data and copies the files; it runs no code
  of a package. The descriptor format is closed: a key the CLI does not know,
  a missing field or a file outside the package stops the command and names
  the package. The CLI still describes and checks the built-in capabilities
  and their configuration keys when a package is not installed.
- The inspector has a Requests panel: the app's `fetch` calls with method,
  URL, status, response size and duration, and a failure with its message
  and a kind read from it (`BLOCKED`, `TOO_MANY_REDIRECTS`, `TOO_LARGE`,
  `INVALID_URL`, `NETWORK_ERROR`); a refusal of the network policy is marked
  with the policy's reason. The selected call shows its request headers,
  with `Authorization`, `Cookie` and `Proxy-Authorization` as `[redacted]`,
  and its body up to 2000 characters; the response body is not carried. In a
  development build the runtime hook wraps the global `fetch` and publishes
  the new `request` event of the developer-tools protocol (a `request` and a
  `response` phase, paired by `id`); the protocol number stays 1. The shells
  are not changed: a spec runs a development bundle after the shells'
  `bootstrap.js` on a Wear OS host, and a release bundle holds none of it.
  `@wearjs/core/devtools` exports `FETCH_FAILURE_CODES`, `fetchFailure`,
  `NETWORK_POLICY_PREFIX` and
  `MAX_REQUEST_BODY_TEXT`. A session file without app data keeps a
  request's method, host, path, status, sizes, failure and reason, and
  replaces its headers, body and the values of its URL's query by their
  shape (`urlWithoutAppData`).
- The browser preview applies `network.allow` of `wear.config.json` to the
  app's `fetch` as a debug build of a shell does, with the shells' messages:
  HTTPS only, plain HTTP to `localhost`, `127.0.0.1` and `::1`, a host the
  list names, a URL with a host, the URL a redirect ended at, and a response
  body of at most 8 MB. `wear dev` puts the normalized list in the page,
  read at each load. The page, the inspector's relay routes and the Chrome
  panel's device commands use the browser's own `fetch`
  (`PreviewPage.fetch`), so they are neither refused nor listed as the
  app's. `@wearjs/preview` exports `createPolicyFetch`, `networkViolation`,
  `hostAllowed`, `fetchLimitMessage` and their constants.
- In the browser preview a reload after a source edit keeps the app's place
  when the app has `restore`. Before every reload for a new build the page
  tells the app that it leaves the front, so the app's `onPause` runs, with
  or without `restore`, and with `restore` the runtime saves its snapshot;
  the page keeps the snapshot in the tab's `sessionStorage` and offers it to
  the new bundle before it runs, which applies it as at a launch: the
  screens of the stack with their parameters and the state, with the guards
  and `onEnter` run again. A snapshot whose stack names a screen the new
  bundle does not have, of another layout, or older than its window is
  dropped. The toolbar's Reload and a reload by the browser start at the
  first screen. The page tells the app its phase when it starts, as a shell
  does, so the first time the page is hidden runs `onPause`.
- A development reload on a device (`wear dev --target`, `--devices`) keeps
  the app's place when the app has `restore`, as the browser preview does.
  When the app is in front, each shell first tells the old script that the
  app leaves the front, so its `onPause` runs and its snapshot is saved; an
  app away from the front saved it when it left. The shell then offers the
  snapshot to the new script after `bootstrap.js` and before the bundle, as
  at a launch, with the scroll positions saved beside it, and tells the new
  script the phase once it has loaded. The limits are those of a relaunch: a
  snapshot whose stack names a screen the new bundle does not have, of
  another layout, or older than its window is dropped. Before, the reloaded
  script discarded the snapshot and started at its first screen.
- In the browser preview the Bridge panel lists every call of a plugin's
  API, as on a watch: its arguments, its result or its failure and code,
  and its duration, marked "fallback" because the development fallback
  answers it; the `bridge` events carry `fallback: true`. The calls that
  carry credentials show `[redacted]` in place of their arguments and
  results, as on a watch: `registerPlugin` takes a `redact` list of
  methods, which SecureStorage, SignIn and Attestation set. The "Not used
  yet" mark of the sensor presets now applies in the preview as well. A
  session file keeps the `fallback` mark, as it keeps `simulated`.
- The Chrome panel does what the dev page's inspector does: it maps stack
  frames to source files and opens the editor through the dev server behind
  the page, and follows a device session the page lists, chosen in a Target
  selector, with the session's events, commands and mapped frames. The
  extension still requests no permissions: the page makes the requests, and
  the page's answers come back with the panel's next poll. After a change of
  target the panel asks for a snapshot when no `hello` arrives.
- The `wear dev` page lists its device sessions and their relay routes for
  the browser's DevTools panel (`globalThis.__WEAR_DEV_SESSIONS__`); the
  routes and their token stay in the page.
- The Chrome panel saves and opens session files through the browser's
  download and file chooser; Open a session file is also on the panel's
  page while the tab has no app.
- `wear.js: Open Session File` in the Visual Studio Code extension shows a
  saved session file in the inspector, read-only, in a panel of its own
  beside the editor, without a running preview. The panel's page checks the
  file with the inspector and closes with the reason when it refuses it; a
  mapped frame opens its project file at its line and column, and a path
  outside the project is not opened. The extension ships the inspector's
  script and stylesheet (`dist/inspector/`).
- Sessions are saved to a file and opened again. Save in the inspector's
  bar writes the events the inspector holds, with the source positions found
  for the frames of their errors, to a JSON file (format `wearjs-session`,
  version 1). App data is replaced by its shape unless Include app data is
  checked: state and store values, the text and control values of screens
  (node keys and list row ids get stand-ins), navigation params, action
  values, and the arguments and data of plugin calls and events; the answers
  the tools give to plugin calls (`pluginAnswers`) are left out. Hello, log,
  error and `failureTables` events stay as they are, and so do the failure
  message, code and `simulated` mark of a bridge response. Every field of
  every protocol event has a rule (`EVENT_FIELD_RULES`); a field without one
  is left out, and a spec fails while a field of the protocol has none. Open shows a file
  read-only through the playback adapter, with its name and the time it was
  saved, until Close file, and its errors keep their mapped frames; a file
  of another version is refused with the reason. The `wear dev` page offers
  both through the browser's download and file chooser. `@wearjs/devtools`
  adds `Session.events()`, `createSessionFile`, `parseSessionFile`,
  `readSessionFile`, `withoutAppData`, `shapeOf`, `createBrowserFiles`, the
  optional adapter features `saveFile` and `openFile`, the `frames` and
  `openInEditor` options of `createPlaybackAdapter`, and
  `mountDevtools(root, adapter, { file })`; an answer of `resolveFrames` may
  leave a position as printed with `undefined`.
- The developer-tools guide says how to debug an app in the browser preview
  with the browser's developer tools: where the project's files appear,
  breakpoints, stepping, the console, and what a fault that shows only on a
  watch needs instead. A browser check (`pnpm test:e2e breakpoints`) sets a
  breakpoint on a line of the app's own source through the preview's inline
  source map and expects the pause at that file and line, the variables of
  the paused function, a step to the next statement, and the app going on
  after resume.
- The developer tools answer a plugin call as a shell would, in the browser
  preview and in a device session. Under "Answer calls" the Bridge panel
  picks a plugin, a method and an answer, for the next call or for every
  call until cleared: every permission denied for a permission request
  (`requestPermissions` of Health, Location, Motion and Notifications),
  which resolves with the data the shells send for a denial; a failure of the
  plugin's failure table, its `PERMISSION_DENIED` failures first; or the
  shell's own `DISABLED`, and `NOT_IMPLEMENTED` for a plugin of the app,
  with the shell's messages.
  A failure rejects with a `WearError` of that code and message. On a watch
  the runtime answers the bridge call before it is sent; in the preview it
  answers the call of the plugin's API before the development fallback
  runs, and a denial is recorded in the fallback. The app checks each
  answer and refuses, with the reason, a plugin it did not register, a
  failure outside the plugin's table, one only the plugin's JavaScript
  raises, one the platform's shell never raises, a failure of another
  method, a placeholder without a value, `DISABLED` for a plugin without a
  capability, `NOT_IMPLEMENTED` for a built-in plugin, and a denial for a
  method that is no permission request. The
  developer-tools protocol stays at version 1: it gains the commands
  `setPluginAnswer`, `clearPluginAnswers` and `requestFailures` and the
  events `pluginAnswers` and `failureTables`. `describePlugin(description)`
  in `@wearjs/core` tells the tools about a plugin (its failure table, its
  capability and the denials of its permission requests);
  each built-in plugin calls it inside a `__WEAR_DEV__` check, so a release
  bundle holds neither the descriptions nor the code that answers calls.
- A `bridge` response event carries the code of a failure (`code`), and
  `simulated: true` for a call the developer tools answered. The Bridge
  panel shows the code beside the status and before the message, marks an
  answered call, and its filter matches codes.
- `npm create wear@next` asks for what its flags do not give, in a
  terminal: the folder, the app name, the app id, the language, the watches,
  the plugins, and whether to install the dependencies. It then writes the
  files, installs with the package manager that runs it, generates the
  project of each chosen watch, checks the toolchains those watches need,
  and prints the commands to run next. Every question has a flag: `--name`,
  `--id`, `--javascript`, `--platforms`, `--plugins`, `--install` and
  `--no-install`, and `--yes` for every default; `--app-name` and `--app-id`
  keep working. In a script, a pipe or a CI job nothing is asked, and the
  defaults install the dependencies and generate the project of every
  watch. Without the install, a project with plugins gets no watch project,
  since the CLI reads the plugins' native code from `node_modules`: the
  closing lines name the install and then `wear add` for each chosen watch.
  Ctrl+C stops it and names the files already written. A chosen
  plugin becomes a dependency and its capability is turned on; health,
  motion, location and sessions stay off, because their texts are the
  developer's to write: the closing lines name the keys of
  `wear.config.json` they need, and `wear doctor` reports the plugin until
  they are set.
- A banner for `npm create wear` and `wear init`: the logo in terminal
  pixels, the name, the version and the one-line description, with the
  name as text in a narrow terminal. The other commands start with a name
  tile and the version. `--no-banner` or `WEAR_NO_BANNER=1` prints the name
  as text; `--no-color` and `NO_COLOR` turn colour off.
- The logo, as SVG files for light and dark backgrounds, in
  `docs/assets/logo/`.
- Inspector: a Layout warning marks a node that its row or stack cannot
  hold, and a row of more than three nodes besides spacers or of three
  buttons when one shows its label, with the rule and what the renderers
  draw instead. The outline's warning filter includes them.
- `@wearjs/ui`: the `row` node (`WRow`) places nodes side by side. `gap`,
  `align` (`top`, `center`, `bottom`) and `arrange` (`equal`, `start`,
  `center`, `end`) are names; a `WSpacer` in a row takes the width its
  neighbours leave. A row whose nodes do not fit its width is drawn top to
  bottom: each renderer decides at layout time with the same rule
  (`rowPlan`), from the width each node takes on one line. A row holds at most three nodes besides
  spacers (text, metric, icon, image with a height, progress ring, button,
  spacer, and a stack of those leaves), and three buttons only when each is
  drawn as its glyph alone. Inside a row a metric's value is smaller (title2
  on watchOS, title1 on Wear OS), a button that shows its label is compact,
  and an image is as wide as its picture at its height. A spacer adds no gap
  of its own. A broken rule is reported as for a stack, and the
  renderers draw the refused node as `unsupported`, and the nodes after the
  third as one `unsupported` placeholder. In a row a button fills its share
  of the width on watchOS and keeps its own width on Wear OS, at the small
  round size in a row of three; the node reference records these
  differences. On watchOS the row is a SwiftUI `Layout`, on Wear OS a
  Compose `Layout` over the children's maximum intrinsic widths, and in the
  preview a measured pass after each draw. A row without a control is one
  element for VoiceOver and TalkBack. The schema version stays 1.
- `@wearjs/ui`: `iconOnly` on the button node draws the glyph of its `icon`
  without the label, which stays the name assistive technology reads; on
  Wear OS it is the round button of Wear Material, at the small size in a
  row of three. It needs `icon` (`validatePayload` reports it otherwise),
  and a renderer that does not know the icon draws the label. A button is
  drawn as its glyph alone only with the prop.
- `@wearjs/ui`: the `stack` node (`WStack`) places nodes top to bottom as
  one group, without the surface of a card. `gap` (`none`, `small`,
  `medium`, `large`) and `align` (`start`, `center`, `end`) are names that
  each renderer maps to its own spacing and alignment; `align` also aligns
  the lines of its texts. A stack at the top of a screen is one row of the
  screen's list. It holds every node except a stack, a card and a list:
  `validatePayload` reports such a node, the serializer reports the first
  one of a screen through the error reporter and sends the payload, and the
  watchOS, Wear OS and preview renderers draw it as an `unsupported`
  placeholder. The rules are `containmentProblems` and `STACK_REFUSES` of
  `@wearjs/ui/schema`. A stack without a control is read by VoiceOver and
  TalkBack as one element. On watchOS consecutive chips in a stack scroll
  sideways from the leading edge whatever its `align`. The schema version
  stays 1.
- `@wearjs/ui/schema`: a node spec can record how one platform draws the
  node differently (`differences`, by `Platform`); the generated node
  reference prints it under the node and the inspector shows it in a node's
  details.
- `@wearjs/ui`: a component made with `defineGlance` takes a `key` and gives
  it to the node it returns, as a `W*` component does. The key of the call
  replaces a key the render gave that node; `render` receives it among the
  props. A render that returns a screen or an array is left as it is.
- The native plugin API of each shell's `WearRuntime`, for the built-in
  plugins and for app-owned code (`AppPlugins.swift`, `AppPlugins.kt`):
  `onScriptReset`, `onPhase` and `networkViolation`, and on Wear OS also
  `onShutdown`, `onKeyDown`, `onIntent`, `requestPermissions`, `context`,
  `activity` and `log`, beside `registerPlugin` and `emitPluginEvent`.
  `runtime.requestPermissions(names, done)` asks through the activity's
  permission launcher, which every Wear OS app now has; before, app-owned
  code could ask only when a built-in plugin with permissions was on.
- watchOS: every app has the app delegate, which passes what the system
  hands the app outside the views to hooks in `WearAppEvents`
  (`onDidFinishLaunching`, `onWorkoutRecovery`, `onBackgroundTask`,
  `onRemoteNotificationToken`, `onRemoteNotificationFailure`). A background
  task no hook takes is completed at once: a snapshot task as an app that
  has not gone back to its first screen and asks for no next snapshot, any
  other task without a new snapshot.
- Each shell has a generated plugin registry (`Sources/WearPlugins.swift`,
  `wearjs/shell/WearPlugins.kt`) that the runtime calls before
  `registerAppPlugins`, generated icon tables (`WearIconTable.swift`,
  `WearIconTable.kt`) and generated render-tree test payloads
  (`RenderTreeCases.swift`, `RenderTreeCases.kt`).
- The native half of the Haptics plugin is its own file in each shell,
  `WearHapticsPlugin.swift` and `WearHapticsPlugin.kt`, which the plugin
  registry calls; `WearRuntime` no longer holds the handler. The handler and
  its answers are unchanged, and app-owned code that registers `Haptics`
  still replaces it.
- The native half of the Motion plugin is its own file in each shell,
  `WearMotionPlugin.swift` and `WearMotionPlugin.kt`. On Wear OS it asks for
  the activity-recognition permission through `runtime.requestPermissions`
  and follows the activity through `runtime.onPhase` and
  `runtime.onShutdown`; the calls, events and failures are unchanged.
- The native half of the Storage plugin is its own file in each shell,
  `WearStoragePlugin.swift` and `WearStoragePlugin.kt`; `WearRuntime` no
  longer holds the handler. The stored values, the calls and the failures
  are unchanged.
- The native half of the SecureStorage plugin is its own file in each
  shell, `WearSecureStoragePlugin.swift` and `WearSecureStoragePlugin.kt`;
  the watchOS runtime no longer imports Security. The Keychain items, the
  sealed values, the backup exclusion and the failures are unchanged.
- The native half of the Buttons plugin is its own file in each shell,
  `WearButtonsPlugin.swift` and `WearButtonsPlugin.kt`. On Wear OS it takes
  key presses through `runtime.onKeyDown`, stops capturing through
  `runtime.onScriptReset` and `runtime.onShutdown`; the calls, events and
  failures are unchanged.
- The native half of the Attestation plugin is its own file in each shell,
  `WearAttestationPlugin.swift` and `WearAttestationPlugin.kt`. It drops the
  calls of a replaced script through `runtime.onScriptReset` and, on Wear
  OS, stops with the activity through `runtime.onShutdown`; the calls and
  failures are unchanged.
- The native half of the Speech plugin is its own file in each shell,
  `WearSpeechPlugin.swift` and `WearSpeechPlugin.kt`. It stops the sound of
  a replaced script through `runtime.onScriptReset` and, on Wear OS, shuts
  the engine down through `runtime.onShutdown`; the calls and failures are
  unchanged.
- The native half of the SignIn plugin is its own file in each shell,
  `WearSignInPlugin.swift` and `WearSignInPlugin.kt`. It sends `revoked`
  through `runtime.emitPluginEvent` on watchOS, drops a sign-in of a
  replaced script through `runtime.onScriptReset` and, on Wear OS, reads
  `runtime.activity` and stops with it through `runtime.onShutdown`; the
  calls, events and failures are unchanged.
- The native half of the Location plugin is its own file in each shell,
  `WearLocationPlugin.swift` and `WearLocationPlugin.kt`. On Wear OS it asks
  for the location permissions through `runtime.requestPermissions` and
  follows the activity through `runtime.onPhase` and `runtime.onShutdown`;
  the calls, events and failures are unchanged.
- The native half of the Health plugin is its own file in each shell,
  `WearHealthPlugin.swift` and `WearHealthPlugin.kt`. On watchOS its
  `launch()` adds the workout-recovery hook to `WearAppEvents`, which
  `WearApp.swift` no longer holds; on Wear OS it asks for the permissions
  through `runtime.requestPermissions` and follows the activity through
  `runtime.onPhase` and `runtime.onShutdown`. The calls, events, failures
  and the recovery of a running workout are unchanged.
- The native half of the Sessions plugin is its own file in each shell,
  `WearSessionsPlugin.swift` and `WearSessionsPlugin.kt`. On Wear OS it
  tells the session host the activity's phase through `runtime.onPhase` and
  takes its `ended` callback back through `runtime.onShutdown`; the session,
  its foreground service, the calls, events and failures are unchanged.
- The native half of the Notifications plugin, push included, is its own
  file in each shell, `WearNotificationsPlugin.swift` and
  `WearNotificationsPlugin.kt`. On watchOS its `launch()` adds the hooks to
  `WearAppEvents` that `WearApp.swift` held: the notification center's
  delegate when the app has finished launching and, with push, the
  registration for remote notifications and its device token or failure. On
  Wear OS it reads the notification intents through `runtime.onIntent`,
  asks for the permission through `runtime.requestPermissions` and clears
  its process-wide hook through `runtime.onShutdown`. The calls, events,
  failures and push token are unchanged.
- The native half of the PhoneLink plugin is its own file in each shell,
  `WearPhoneLinkPlugin.swift` and `WearPhoneLinkPlugin.kt`. On watchOS its
  `launch()` activates the Watch Connectivity session and adds the
  background-task hook to `WearAppEvents`, which keeps the task of a queued
  message until the inbox is written, as before; `WearApp.swift` no longer
  imports WatchConnectivity. On Wear OS it follows the activity through
  `runtime.onPhase` and `runtime.onShutdown`. The calls, events, failures,
  the companion app and the phone module are unchanged.
- `WearApp.swift`, `WearRuntime.swift`, `WearRuntime.kt` and
  `MainActivity.kt` hold no plugin code and no capability directive; every
  built-in plugin registers through the generated registry, and a spec
  checks that these files stay free of directives.
- An engine conformance set in `packages/cli/conformance/`: a scripted
  shell (`driver.js`) and one scenario each for the starter, the workouts
  and Tempo examples and the runtime contract (bridge answers, failures,
  timeouts, timers, fetch, text fidelity, navigation, store updates, a
  relaunch from the snapshot, the developer-tools transport), run on the
  release and the development bundle with each shell's `bootstrap.js`. The
  transcripts are stored from a run in Node and must be reproduced by
  QuickJS (a C harness with the watchOS shim, built and run by
  `conformance-quickjs.spec.ts` on macOS) and, with the Wear OS
  `bootstrap.js`, by Rhino (a JVM test in a Wear OS project that
  `packages/cli/scripts/conformance-project.mjs` prepares). Probes of the standard library and of regular expressions,
  and a fixture of language behaviour after the ES5 lowering, are stored
  per engine (`expected/facts.quickjs.json`, `expected/facts.rhino.json`);
  a spec checks `ENGINE_FACTS` against them and that every standard
  function the runtime packages call has a probe.
- Every generated Wear OS project has `WearBundleSmokeTest`, a JVM test that
  runs the project's own `bootstrap.js` and `app/app.js` in Rhino with the
  shell's engine code and checks that the app renders a payload of the
  shell's schema version without an error.
- `WEAR_VERSIONS` in `@wearjs/core`: the bridge, render-tree schema and
  developer-tools protocol versions of a release, the one source of
  `BRIDGE_VERSION`, `SCHEMA_VERSION` and `DEVTOOLS_PROTOCOL_VERSION`.
- `BRIDGE_ERROR_CODES`, `LOCAL_ERROR_CODES` and `isBridgeErrorCode` in
  `@wearjs/core`: the codes a shell may answer with, in the order of the
  generated native enums, and the codes only the runtime raises.
- `defineFailures(plugin, specs)`, `formatFailure` and `BRIDGE_FAILURES` in
  `@wearjs/core`, and a failure table in every plugin package: each failure
  with its code, its message and where it is raised. The development
  fallbacks build their failures from the tables, and specs check the
  tables against the native sources, the plugins' JavaScript and the
  fallbacks.
- The inspector's session model reports whether an app speaks the same
  developer-tools protocol and schema version (`connection.compatibility`),
  and ignores the events after the hello of an app with another
  developer-tools protocol.
- The inspector shows a banner across its panels when the app speaks
  another developer-tools protocol or render-tree schema, with the reason
  and what to do. For another developer-tools protocol every panel says that
  the tools cannot read the app, Refresh is off and no command is sent; for
  another schema the Tree panel shows the message instead of a tree. The
  same holds in the dev page, the Chrome panel and the editor extension, and
  for a recorded session when it is opened. `@wearjs/devtools/model` exports
  `compatibilityOf`, `commandsAllowed` and `treeShown`.
- The watchOS runtime runs in the test suite without a simulator: a spec in
  the CLI builds the generated runtime, its shim and QuickJS for macOS and
  runs an app through it: bridge calls that succeed, calls that fail with
  their codes, text with separators and an emoji, 300 awaited calls, a timer,
  a tap, an unhandled rejection, and a chain of promise jobs at a lowered
  time limit. CI runs it on macOS.
- The Wear OS emulator check has a step for 2,000 awaited plugin calls, an
  unhandled rejection and a chain of promise jobs that the time limit stops.
- The Wear OS emulator check has a step for keyed rows (the scroll position
  after the process ends and starts again, a row inserted above keyed rows)
  and a step for the mismatch screen of a script that renders with another
  schema version. Its reader of the screen also reads a text that holds a
  double quote, which the dump writes between single quotes.
- `pnpm test:emulator:wearos` (`e2e/emulator/wearos.mjs`): a check that
  builds the Wear OS shell from `wear init` projects, installs it on a running
  Wear OS emulator with `wear run`, and drives it with adb. A probe app
  (`e2e/emulator/probe-app`) exercises renders from timers, the engine
  limits, error codes, `wear dev --target wearos`, storage, `fetch` under
  `network.allow`, buttons, location, health, motion, notifications,
  sessions, speech, sign-in, attestation and the lifecycle, and the check
  prints start time, memory and size measurements. It refuses a physical
  device and is not part of `pnpm test:e2e`.
- Wear OS debug builds log `first render after <n> ms` (tag `wear`) once
  per process, counted from the process start, for startup measurements.
  Release builds log nothing.
- `@wearjs/ui`: every body node takes an optional `key`, a string of 1 to 64
  characters unique among its siblings (`NodeBase`, `COMMON_NODE_PROPS`,
  `NODE_KEY_MAX_LENGTH`). A keyed handler node whose enclosing cards are all
  keyed gets a handler id from its key path (`k:add#onTap`,
  `k:settings/volume#onChange`) instead of a positional `h<n>`, so a node
  inserted above it no longer changes its props; positional ids count only
  the unkeyed handlers. A repeated, empty or overlong key is left out of the
  payload and the first one of a render is reported. `WSpacer`, `WDivider`
  and `WSectionHeader` take an optional `{ key }`. `validatePayload` checks
  the key and reports repeated keys in a body and repeated row ids in a list.
  The schema version stays 1.
- `@wearjs/preview` and the inspector address a keyed node by its key
  (`body.k:settings.body.k:volume`) instead of its index, so a selection
  survives an insertion above it; the preview writes `data-wear-key`.
- watchOS: the renderer identifies rows by the node `key` and the list item
  `id` instead of their position: a keyed row that is inserted, removed or
  moved is an insertion, removal or move to SwiftUI, and the other rows keep
  their transient state (a slider being dragged). This holds for the rows of
  a screen, the chips of a run and the children of a card; a node without a
  key, a repeated key and a repeated item id fall back to the position, so
  a list inside a card draws every item also when ids repeat. The saved
  scroll position stays a row index, restored by scrolling to the identity
  of that row. `KeyedNode` wraps each body node with its key;
  `ScreenNode.body` and the body of `BodyNode.card` are `[KeyedNode]`.
- `@wearjs/cli`: `wear doctor` compares the installed `@wearjs` packages with
  the CLI: `versions-mixed` (problem), `versions-patch` (note, from 1.0 on)
  and `versions-unreadable` (warning). The packages are found from the
  project directory upwards in `node_modules`, reading `package.json` files
  only; `versions-mixed` carries a fix that sets each package to the CLI's
  version in `package.json`.
- `@wearjs/cli`: `wear sync` checks the lowered bundle against a table of
  what the watch engines lack (`engine-facts.ts`; Rhino's column measured,
  QuickJS's not yet): a missing global, static or prototype method, or a
  `new RegExp` with unsupported syntax, is a warning that `wear sync`,
  `wear build` and `wear run` print; `wear sync --check` reports the same
  findings, with positions in the developer's source for `--dev`.
- The runtime packages are linted against the same table, so the code
  bundled into every app keeps off what the engines lack.
- `ctx.set` and `WearApp.setState` take a function of the current state,
  `set(state => ({ n: state.n + 1 }))`; `ctx.getState()` and
  `WearApp.getState()` return the current state, which `ctx.state` (taken
  when the context was made) does not after an `await`.
- `BRIDGE_VERSION` and `getBridgeInfo()` in `@wearjs/core`: a shell declares
  its protocol version in `globalThis.__wearBridgeVersion`; a development
  build warns once when it is older than the runtime's. A shell without one
  is accepted.
- `invalidArgument`, `pluginError`, `sourceOfMessage`, `isWearErrorCode`,
  `WEAR_ERROR_CODES`, `WearErrorSource`, `PermissionState`, `utf8Length`
  and `createBridgePlugin(name)` (`call`, `on`, `pullQueue`) in
  `@wearjs/core` for plugin authors; the built-in plugins use them.
- Each plugin with events exports its events map and the union of its event
  names (`HealthEvent`, `ButtonsEvent`, `SignInEvent`, `MotionEvent`, …);
  Health exports `HealthPermission`, `HEALTH_PERMISSIONS`,
  `DAILY_PERMISSIONS`, `HealthPermissionStatus` and
  `HealthPermissionRequest`, Motion `MotionPermissionStatus`, and
  `@wearjs/ui` `StateUpdate`.
- The guide has a "Handling plugin errors" section.
- Rejected bridge calls carry an error code from the shells, the fourth
  argument of `__wearNativeResponse`: `CANCELLED`, `PERMISSION_DENIED`,
  `UNAVAILABLE`, `DISABLED`, `NOT_IMPLEMENTED`, `INVALID_ARGUMENT`, `TIMEOUT`
  or `NATIVE_ERROR`. The messages are unchanged. Errors of the system are
  mapped from their type (HealthKit, UserNotifications, WatchConnectivity,
  Foundation, `SecurityException`), the shells' own messages by their wording,
  and an app plugin marks its message with `WearError.message(code, text)`.
  Both shells set `globalThis.__wearBridgeVersion` to `1`.
- Native `checkPermissions` for Motion on both shells and for Health on Wear OS,
  answering without asking. `checkPermissions()` of both plugins uses it;
  Health on watchOS keeps reporting what `requestPermissions` resolved in
  this run, because HealthKit does not tell an app whether read access was
  granted. `DevMotion` and `DevHealth` take a settable `answer` for the
  prompt and keep a decided permission as a watch does.
- App-owned files for native settings, which `wear sync` never writes:
  `platforms/wearos/app/app.gradle` (applied by the app's `build.gradle`),
  `platforms/wearos/app/app-manifest.xml` (merged into every variant) and
  `platforms/watchos/app.yml` (included by `project.yml`, for targets,
  settings, `Info.plist` keys and entitlements).
- `wear doctor --json`: a finding whose fix has alternatives carries `fixes`
  (`[{ title, edits }]`); an edit may name another file (`"file":
"package.json"`). `capability-without-plugin-<name>` offers turning the
  capability off or adding the plugin to `package.json`, and the VS Code
  extension offers both as quick fixes.
- CI builds and tests both shells a second time with every capability on
  (`.github/fixtures/all-capabilities`), compiles the Wear OS release Kotlin,
  typechecks the watchOS shell as a Debug build too, the companion iPhone app
  against the iOS SDK, and runs the Foundation-only Swift unit tests on macOS.
- The watchOS project has a `<Name>UnitTests` target with render-tree
  decoder tests (`UnitTests/RenderTreeDecodeTests.swift`), one for each Wear
  OS parser test and on the same payloads, which both generators take from
  one table. They run with the UI tests in the scheme's test action. The
  decoder types move from `RenderModel.swift` to `Sources/RenderTree.swift`,
  which needs Foundation only, so the tests also build and run for macOS
  without a simulator; a spec in the CLI does that on a Mac with Xcode and
  skips it elsewhere. Run `wear sync` to regenerate an existing project.
- Store listing kits for both extensions: `packages/chrome-extension/store/`
  (name, summary, description, privacy practices answers, privacy policy
  text, promo tile template) and `packages/vscode-extension/store/`
  (Marketplace fields, pre-release plan, Open VSX steps, the publishing steps
  for GitHub Actions). Specs check them against the manifests and the store
  limits.
- `pnpm store:screenshots` makes the listing images with the browser-check
  harness: 1280 x 800 screenshots of the extension panel and the `wear dev`
  page on `examples/tempo`, light and dark, the 440 x 280 promo tile and
  the icons, in `e2e/.store/`.
- `wear doctor --json`: a finding whose fix is mechanical carries `edits`,
  the changes to `wear.config.json` that make it (`{ path, value }` sets a
  key, `{ path, remove: true }` deletes one): `plugin-without-capability-*`,
  the health usage descriptions and push with `notifications: false` in
  `config-invalid`, and the new `watchos-usage-description-missing` (a
  problem: motion or location on for watchOS without its usage description).
  A usage description added this way holds placeholder text starting with
  `TODO:`, which the configuration refuses until it is replaced.
- `wear dev --embed` prints a `tools: <base url> <token>` line, and the dev
  server has a token-checked `POST /__wear/command` that passes `navigate`
  or `back` to the page, which gives it to the app on show; with no page
  connected the latest command waits 30 seconds for one.
- The VS Code extension offers the `edits` of a finding as a quick fix on
  `wear.config.json`, applied with the same minimal edit as the capability
  checkboxes, then saved. A `Preview` lens above each screen of `defineApp`
  shows that screen in the preview (`Preview (needs params)` asks for the
  route params); `wearjs.codeLens.enabled` turns it off. A `wear.js: Watch`
  output holds the log lines of apps in device sessions of the preview, with
  error frames mapped by the dev server; `wear.js: Open Preview on Target`
  starts the preview with `--target`, and `wearjs.watchLogs.reveal` sets when
  the output shows itself.
- The VS Code extension has a `Wear Project` view under `Wear Devices`: the
  platforms with what the files tell about their sync state (`not added`,
  `not synced`, `needs sync`, `synced`, `added`), with Sync and Add Platform,
  and the capabilities of `wear.config.json` as checkboxes. Names,
  descriptions and defaults come from the bundled CLI schema. A checkbox, or
  `wear.js: Turn Capability On or Off`, changes only that value in the file,
  keeping its formatting and comments, saves it and runs `wear sync` when a
  platform is added. A second status bar item shows a spinner while a
  `wear sync` task runs and the result after it.
- Welcome text in both views of the extension: without a `wear.config.json`,
  links to `wear.js: Create App` (`npm create wear@next <name>` in a folder
  you pick, as a task) and to the guide; when the CLI does not start in the
  project (`wear --version` fails), a link to `wear.js: Install @wearjs/cli`,
  which runs the package manager of the project's lockfile or
  `packageManager` field. A walkthrough, `Get Started with wear.js`, of five
  steps with theme-coloured images.
- The extension declares that it does not support virtual workspaces and
  runs on the workspace side of a remote window (`extensionKind`).
- The inspector follows the host's theme while it is open: Chrome's DevTools
  theme, the Visual Studio Code theme (light, dark, high contrast and high
  contrast light) in the preview panel, and the system's colour and contrast
  settings on the `wear dev` page, which now has a light palette too. A high
  contrast mode uses system colours, thicker focus rings, and a non-colour
  cue for every state.
- Every inspector panel says what will appear there and the next step when
  it is empty. The Chrome panel says "No wear.js app on this page. Open a
  page served by wear dev." with a link to the guide, and shows it again
  after a navigation to a page without an app.
- A filter box above the Tree outline (`/`, Ctrl+F or Cmd+F; Escape clears
  it) that keeps the ancestors of a match, and warning marks on nodes the
  renderers will not draw as written or that VoiceOver and TalkBack cannot
  name, with the reasons in the details pane.
- Compare on the `wear dev` toolbar draws the screen with the watchOS and
  Wear OS skins side by side; a size choice applies to the frame of its own
  skin, and highlight and Inspect work in both frames.
- Sensor presets in the Bridge panel of the inspector, under "Simulate
  sensors": ready-made events and timed sequences for Health (a heart rate
  ramp from 70 to 150 bpm over 30 s, a single sample, steps), Location (a
  short walk from the Royal Observatory, Greenwich, location lost and back),
  Motion (steps, a 10 m climb), Buttons (stem1), Sessions (expiring, ended),
  PhoneLink (a message), Notifications (a tap) and SignIn (revoked). A
  sequence shows "Sample n of m" and stops with Stop; one runs per plugin
  at a time. Plugins whose capability is off, which the app has not called,
  or which the platform lacks are listed last and marked. The payloads are
  typed against the plugins' event types. The free-form form moves under
  "Custom event", and Edit fills it from a preset.
- In the browser preview, `emitPluginEvent` from the inspector reaches the
  plugins' development fallbacks (`onDevPluginEvent` in `@wearjs/core`) and
  shows under Native events; before, it reached only an app on a watch.
- The `hello` event of a development build carries the project's
  capabilities (`wear dev`, `wear sync --dev`).
- `DevNotifications.emit` delivers an `action` event with the given data, and
  `@wearjs/plugin-location` exports `LocationAvailability`, the data of its
  `availability` event.
- Diagnostics in the VS Code extension, in a collection named `wear`: the
  configuration findings of `wear doctor --json` on `wear.config.json` when
  it is opened or saved, placed at the key they are about, and the errors and
  warnings of `wear sync --check --json` at their file, line and column when
  a source file under `appDir` is saved. Runs wait 400 ms, run one at a time
  and drop results a newer run has overtaken; nothing runs in an untrusted
  workspace, and a missing CLI or unexpected output is one line in the
  output channel. `unknown-config-key` is left to the bundled schema.
- `wear sync --check` builds the bundle `wear sync` would write, through the
  same stages, without writing anything or needing a platform, and prints
  esbuild's errors and warnings with their position; it exits with 1 on an
  error. With `--json` it prints `{ errors, warnings }`, each entry a
  `message` with an optional `file` (relative to the project), `line`,
  `column` (1-based, in UTF-16 code units) and `length`.
- `wear doctor --json`: a configuration finding about a key carries its
  `path`, for example `["capabilities", "sessions"]` or
  `["network", "allow", 1]`, including `unknown-config-key` and, when the
  failed rule is about one key, `config-invalid`. `ConfigError` has the same
  optional `path`, and `unknownConfigKeys` returns each path as `keys` as
  well as dotted.
- `examples/tempo`, the showcase app, a complete example in TypeScript
  (it began as `examples/run-coach`): Today with a week goal and the latest
  heart rate; plans with timed and measured steps, a step clock, spoken
  steps and laps, a Lap button, distance and pace from the step count, heart
  rate during a running workout, and a summary; a breathing exercise whose
  ring follows the breath, with a session of the sessions plugin, a
  vibration and an optional spoken word at each phase; settings with an
  accent applied at run time and kept in storage, spoken cues, haptics and
  voice speed; a history kept in storage; and an optional account with a
  guest mode. It uses typed routes, guards, screen lifecycle, `onResume`,
  `defineTheme`, wearx stores with computed values, node keys and
  `error.code`, and the health, speech, haptics, sessions, storage, sign-in
  and secure-storage plugins behind their capabilities; each feature checks
  availability and shows a note when a watch lacks it. A test project
  `examples` runs its unit tests, `pnpm typecheck` checks its types, and the
  `docs` project bundles it for each shell and drives a run, a breathing
  session and an accent change with every plugin answering, and the same
  screens with every plugin turned off.
- The README opens with captures of `examples/tempo` on the Apple Watch
  simulator and on the Wear OS emulator (`docs/assets/screenshots/`), each
  device in the skin its own tool draws.
- `pnpm tempo:dev` (`e2e/tempo-dev.mjs`) runs `wear dev` on a temporary
  copy of `examples/tempo` with the built workspace packages linked, so the
  app can be tried from a clone before the packages are on npm.
- A JavaScript API reference generated from the TypeScript sources: one page
  under `docs/api/` for `@wearjs/core`, `@wearjs/ui`, `@wearjs/wearx`, and
  each plugin, with every export of the package's entry point, its signature
  and its comment. The guide index links the pages; `pnpm reference`
  regenerates them, and a test fails when one is out of date. The plugin
  objects, the watch implementations of the plugins, and the `W*`
  components have comments now.
- `@wearjs/plugin-attestation` behind `capabilities.attestation`: evidence
  for the app's own server that a request comes from the genuine app on a
  genuine device. On watchOS App Attest keys, attestations and assertions
  and DeviceCheck tokens, with no entitlement; on Wear OS Play Integrity
  standard requests, with one new token provider and one retry when the
  provider has expired. The challenge and the client data are hashed with
  SHA-256 over the same UTF-8 bytes on both platforms. Nothing is verified
  on the watch; the guide lists what the server checks. Tokens, key ids
  and attestations are never logged and are redacted in developer-tools
  events, and a development reload drops the token provider and the calls
  that wait.
- `@wearjs/plugin-sign-in` behind `capabilities.signIn`: Sign in with Apple
  on watchOS (its entitlement only with the new `watchos.signInWithApple`),
  Google accounts and saved passwords through Credential Manager on Wear OS,
  and OAuth 2 with PKCE (S256) that returns the authorization code for the
  app's server: in a web session on the watch on watchOS, with the browser
  step on the phone on Wear OS. The shells create the verifier and the
  state and check the state on return; credentials are never logged. Also
  `getCredentialState` and the `revoked` event on watchOS, and `signOut`. A
  development reload drops a sign-in that waits.
- `NativeBridge.call` takes a `redact` option that keeps a call's arguments
  and result out of developer-tools events.
- `@wearjs/plugin-speech` behind `capabilities.speech`: spoken text with a
  rate and a language, interrupted by the next `speak` or by `stop`, and
  five short cue sounds synthesized as tones (AVSpeechSynthesizer and
  AVAudioEngine on watchOS, TextToSpeech and AudioTrack on Wear OS). While
  they play, the shell asks the system to lower other audio. A development
  reload stops what the old script was playing; the watchOS shell now
  resets per-script plugin state on reload, as the Wear OS shell does.
- `@wearjs/plugin-buttons` behind `capabilities.buttons`: the watch's
  multifunction buttons and their presses while the script listens
  (`WearableButtons` and the stem keys on Wear OS; watchOS gives apps no
  hardware buttons).
- `primaryAction` on the button node: the screen's primary action, at most
  one per screen, run by Double Tap on watchOS 11 and later and by the
  first multifunction button on Wear OS.
- `@wearjs/plugin-location` behind `capabilities.location`: one position
  or a stream of positions while the app is in front, with when-in-use
  permission, approximate or precise, and `availability` events (Core
  Location on watchOS with `watchos.locationUsageDescription`, the fused
  location provider on Wear OS).
- `@wearjs/plugin-motion` behind `capabilities.motion`: accelerometer (m/s²)
  and gyroscope (rad/s) readings in batches, steps and relative altitude,
  while the app is in front, with availability and permission calls (Core
  Motion on watchOS with `watchos.motionUsageDescription`, SensorManager on
  Wear OS).
- `@wearjs/plugin-sessions` behind `capabilities.sessions`: `start`,
  `update`, `end`, `getState` and the `expiring` / `ended` events keep a
  timer or an exercise running with the wrist down — a
  `WKExtendedRuntimeSession` of `watchos.sessionType` on watchOS, a
  special-use foreground service with an Ongoing Activity on Wear OS
  (`wearos.sessionDescription`).
- `Health.getDailyTotals({ metrics })` for today's steps, distance and total
  energy, `Health.readHeartRate({ maxAgeMs })` for the latest heart rate, the
  `dailyTotals` event, and `requestPermissions({ daily })`. watchOS sums the
  Health store and returns the newest stored heart-rate sample; Wear OS keeps
  the daily totals Health Services delivers while the app is in front (per
  local day) and reads the heart-rate sensor with the app in front.
- Push notifications on Wear OS through Firebase Cloud Messaging behind
  `capabilities.push`: `wearos.googleServicesFile` names the
  `google-services.json` that `wear sync` checks against the application id
  and copies into the project with the Google services Gradle plugin and
  Firebase Messaging (BoM 35.2.0); `registerForPush` returns the FCM token,
  and the shell shows each pushed data message on its notification channels,
  with taps reaching `action`. `wear push --platform wearos` sends through the
  FCM HTTP v1 API with a service account key kept outside the project
  (`push.fcmServiceAccountPath`, `WEAR_FCM_SERVICE_ACCOUNT`), reading the token
  over adb once and caching it.
- Push notifications on watchOS behind `capabilities.push`:
  `Notifications.registerForPush()` returns the APNs device token, a pushed
  notification shows at once also while the app is closed, and a tap reaches
  the `action` listener with the push's id and data. `wear push` sends one
  from the development machine with an APNs key kept outside the project
  (`push.apnsKeyId`, `push.apnsKeyPath`), reading the device token from the
  connected watch once and caching it. Wear OS rejects `registerForPush`
  until Firebase Cloud Messaging lands.
- `@wearjs/plugin-notifications` behind `capabilities.notifications`: local
  notifications with permission, immediate and scheduled delivery, up to three
  actions, a priority, and data handed back with the chosen action
  (UserNotifications on watchOS, `NotificationManager` with inexact alarms on
  Wear OS, re-armed after a restart). A tap or an action opens the app and
  reaches the script's `action` listeners, also when it launched the app.
  Notifications are checked in JS, at most 64 can be pending, and the
  development fallback records them and simulates the user's choice.
- `PhoneLink.transfer({ message })`: queued messages between the watch and
  the phone app that arrive in order even while the other app is closed
  (`transferUserInfo` on watchOS, urgent data items on Wear OS). The system
  may start a closed app in the background to take them; on the watch they
  wait in a durable inbox in the shell, keyed by a sortable id, and reach the
  app's `message` listeners when it next runs (taken and acknowledged, so a
  crash in between delivers them again). The phone modules gain `transfer`
  and keep every message that arrives while no `onMessage` is set.
- `capabilities.phoneLink`: `@wearjs/plugin-phone-link` gets native handlers
  and a companion phone app. On watchOS the iOS container becomes an iPhone
  app that embeds the watch app (`WKCompanionAppBundleIdentifier`,
  `WKRunsIndependentlyOfCompanionApp`), with `Companion/WearPhoneLink.swift`
  for the iPhone side of WatchConnectivity and an app-owned sample screen. On
  Wear OS a `phone` module with the watch app's application id and signing
  joins the Gradle project, with the Data Layer on both sides
  (`play-services-wearable` 20.0.1) and an app-owned sample screen. Payloads
  are JSON objects of at most 65536 bytes as UTF-8 JSON, carried as the same
  bytes on both platforms; `send` resolves once the phone has the message.
  `wear run` installs the phone app on a connected phone, and `wear doctor`
  reports `phone-link-companion`.
- Health on watchOS: `HKWorkoutSession` with `HKLiveWorkoutBuilder` for
  `startWorkout` and `endWorkout`, an anchored HealthKit query for
  `startUpdates` outside a workout, recovery of a workout after a crash through
  the app delegate, and the HealthKit entitlement, the workout-processing
  background mode and both usage descriptions in the generated project. All of
  it, including the `import HealthKit` sources, exists only with the
  capability on.
- Health on Wear OS: `ExerciseClient` owned by a foreground service of the
  `health` type, `MeasureClient` for heart rate while the app is in front,
  capability checks before each data type, runtime permissions requested by
  `requestPermissions`, and manifest permissions that follow
  `wearos.targetSdkVersion` (`BODY_SENSORS` up to API 35, `READ_HEART_RATE`
  from API 36). Adds `androidx.health:health-services-client` 1.0.0 and
  `com.google.guava:guava` 31.1-android, the version that library brings, to
  the Gradle file, and JVM tests for the permission set, the value shapes and
  the workout phases. The generated `gradle.properties` gives the Gradle
  daemon a 2 GB heap, as the Android Studio project template does; the default
  512 MB runs out while dexing these libraries.
- `wear doctor` reports `health-store-declarations` and `health-needs-team`;
  the guide describes what to declare on each store for health data.
- A TypeScript app entry: `<appDir>/app.ts` works in place of `<appDir>/app.js` in
  `wear sync`, `wear dev`, `wear build` and `wear run`, with error positions and
  the open-in-editor route naming the `.ts` file. Both files present is an error.
  Types are removed by the bundler and checked by the project's own `tsc`.
- `wear init --typescript`: the starter as `app/app.ts` with typed routes, a
  `tsconfig.json`, and, when there is no `package.json`, one with the
  dependencies and `dev`, `sync` and `typecheck` scripts.
- The `create-wear` package: `npm create wear@next my-app` creates a complete
  project from the CLI's init code (`--app-name`, `--app-id`, `--javascript`).
- App hooks `onPause` and `onResume` on `defineApp`: `onPause` runs when the
  app stops being in front and interactive, `onResume` when it is again. The
  shells report the phase (`active`, `inactive`, `background`) from the
  SwiftUI scene phase and the Activity lifecycle; the dev page reports tab
  visibility.
- Opt-in `restore` (`true` or `{ maxAgeSeconds }`, default 600): when the system
  ends the process of an app that is not in front, a relaunch within the
  window returns to the saved screen with its navigation stack, parameters
  and state. The snapshot is one private file, outside backups, read once and
  tied to the app's version and build; `onEnter` runs again for each restored
  screen. Each screen on the stack comes back scrolled to where the user left
  it: the shells keep a position per navigation level (the row at the top of the list on watchOS,
  the centre item and its offset on Wear OS) in the snapshot file beside the
  script's snapshot, and scroll to it once after the restored launch; a row
  that no longer exists leaves the screen at the top.
- The `Ui` plugin gains `saveSnapshot` and `seedLevels` calls and a
  `lifecycle` event; the generated shells include the snapshot file handling
  and, on Wear OS, JVM tests for its decisions.
- `wear dev --target` reloads the running app after a source change without
  a rebuild or reinstall: the server rebuilds the device bundle (the
  `wear sync --dev` pipeline), and the debug app restarts its script with it.
  A simulator, an emulator and a Wear OS watch fetch it from
  `GET /__wear/device/bundle`; a physical Apple Watch receives it as a file
  copied into its data container, followed by the instruction.
- A reload instruction (`{ "channel": "reload", "bundle": "<id>" }`) travels
  in the same array as the protocol commands and is handled by the app's
  channel, never by JavaScript. Tools cannot send one.
- Debug builds only: a release build contains no code that loads a bundle.
  Loading is limited to 8 MB and to those two sources; state is not kept
  across a reload.
- An app that connects after an edit (a native build that started earlier, or a
  relaunch) is told to load the newest device build at once: the HTTP hello
  names the build the script came from, and the console transport pushes the
  newest build when a process reports ready.
- `wear dev` shows where an error came from in the developer's own source:
  the Console panel's summary line and stack, the terminal line
  (`[app:error] ... (app/app.js:12:5)`) and a dismissible banner over the
  preview for an uncaught error. Frames of the runtime and of packages are
  collapsed. It reads the source map of the served bundle with a decoder in
  the CLI.
- A click on a stack frame opens that file at that line in the editor:
  `wear dev --editor <command>`, or `WEAR_EDITOR`, `VISUAL`, `EDITOR` and
  `code` on `PATH`. Known editors get the position in their own form, the
  server launches without a shell, at most once in 500 ms, and only a project
  file the bundle was built from.
- `POST /__wear/resolve` and `POST /__wear/open` on the dev server, with the
  page token, `Origin` and `Host` checks of the other page routes.
- An error that an app reports while it runs on a simulator, an emulator or a
  watch shows the position in the developer's own source: in the Console panel
  of a device session, as a frame that opens the editor, and in the terminal
  (`[<device name>:error] ... (app/app.js:12:5)`, once per identical line within
  two seconds). Development device bundles start with a line that declares a
  content id, which the runtime reports as `bundleId` in its `hello` and
  `error` events; the server keeps the maps of its last eight device builds and
  reads a position only through the map of the script the session reported.
- The inspector reads the stack formats of QuickJS (line and column) and Rhino
  (line only). `POST /__wear/resolve` takes a `session`, and the `script` the
  page saw, for the frames of a device session.
- Seventeen more `icon` names: `pause`, `stop`, `minus`, `timer`, `flame`,
  `bolt`, `walk`, `run`, `bike`, `moon`, `sun`, `cloud`, `drop`, `music`,
  `battery`, `clock` and `message`, which brings the set to 51. watchOS draws
  them with SF Symbols. `material-icons-core` has no counterpart, so a row of
  the table can now carry SVG path data (`path`, optional `fillRule`) in place
  of a Material icon; the paths are drawn for wear.js on a 24 by 24 grid.
- On Wear OS, generated projects build a vector for each such name from its
  path data (`WearIcons.kt`) and a unit test that builds all of them; the
  preview draws the same path data.
- `slider`, `stepper` and `chip` nodes (`slider`, `stepper`, `chip` and the
  `WSlider`, `WStepper`, `WChip` components). `onChange` of a slider or stepper
  receives a number: renderers send it as decimal text computed from the step
  index, and the app parses it strictly, snaps it to the step grid and drops
  and reports anything that is not a plain decimal or lies outside the range.
  A slider runs from `min` to `max` in steps of `step` (0 to 1 in tenths by
  default); a stepper has optional bounds and a `unit`; consecutive chips form
  a row that scrolls sideways on watchOS and wraps on Wear OS. The schema
  version stays 1. The preview and the inspector draw and label them, and the
  inspector's Change control takes a typed number.
- Browser end-to-end checks (`pnpm test:e2e`, `e2e/`) for the dev page, the
  inspector, device sessions, embed mode and the extension panel, run in
  headless Chrome with no added dependencies and in their own CI job.
- `wear doctor` reviews the project configuration after the toolchain checks:
  findings with an id, a level (`problem`, `warning`, `note`), what was found
  and what to do, covering the network allow list, capabilities against the
  plugin dependencies, signing files tracked by git, and store metadata left
  at defaults. It exits with 1 when there is a `problem` finding, and
  `wear doctor --json` prints `{ tools, config }`.
- Security guide for app authors (`docs/guide/security.md`).
- `image` node (`image`, `WImage`): a picture bundled with the app, from
  `<appDir>/assets/` (`assets/<path>.png`, `.jpg` or `.jpeg`), with `alt`,
  `height` (16 to 200), `fit` (`contain` or `cover`) and `radius` (0 to 32).
  watchOS draws it with `UIImage` and Wear OS with `BitmapFactory`, each
  decoding a file once and drawing a placeholder when it is missing. The
  schema version stays 1; the `src` rule is exported as `IMAGE_SRC_PATTERN`
  and every layer checks it.
- `wear sync` copies the images into each platform project as managed files,
  skips files that are not PNG or JPEG images, and stops with a message that
  names the file when one is over 1 MB, the total is over 8 MB, or a PNG is
  over 1024 pixels on its longer side.
- `wear dev` serves the images at `/__wear/assets/<path>` under the same
  request checks as its other routes, and the preview takes an `assetBase`
  option to request them.
- `icon` node (`icon`, `WIcon`) and an `icon` prop on buttons and list rows:
  a glyph from a set of 34 semantic names (`heart`, `play`, `settings`,
  `chevron-right`, and others) in sizes `small`, `medium` and `large`, with
  a semantic color. The set is exported as `ICONS` from `@wearjs/ui/schema`;
  watchOS draws each name with an SF Symbol and Wear OS with a Material icon
  of `material-icons-core`, the preview with its own inline SVG. The schema
  version stays 1, and a shell that does not know a name shows an unsupported
  placeholder.
- On Wear OS, generated projects declare
  `androidx.compose.material:material-icons-core`, which `compose-material`
  provides at run time only.
- `@wearjs/plugin-secure-storage`: string values kept by the platform
  keystore, with `get`, `set`, `remove`, `clear` and `keys`. Keychain
  Services on watchOS; an AES-256-GCM key in the Android Keystore on Wear OS,
  with each value bound to its key name. Opt-in through
  `capabilities.secureStorage`, which is off by default.
- On Wear OS, enabling `capabilities.secureStorage` generates backup rules
  that exclude the encrypted values file from cloud backup and device
  transfer, and JVM tests for the value format.
- A user guide under `docs/`: getting started, the app model, screens, state,
  plugins, configuration, developer tools, engine limits, shipping,
  troubleshooting, and a tutorial, with `examples/workouts` as the tutorial's
  finished app. A `docs` test project executes the guide's examples, bundles
  the example through the ES5 pipeline, and checks the guide's links,
  commands, flags, configuration keys, and quoted messages against the code.
- Shells: `runtime.emitPluginEvent(plugin, event, dataJson)` lets app-owned
  native code send an event to a plugin's JavaScript listeners from any
  thread. Before, only the built-in health source could emit events.

- Device sessions in `wear dev`. A device-side client says hello, posts
  developer-tools events in batches, and fetches commands by long-poll over
  plain HTTP, authenticated by a per-start device token
  (`wear dev --devices` prints the address and token for a client). The
  server stays on the loopback interface; an Android emulator's alias for
  the host is accepted on the device routes only, and requests a browser
  marks as its own are refused there.
- The dev page shows a target selector when a device session exists. With a
  device selected, the stage mirrors the device's screen, taps and back in
  the mirror go to the device, and the inspector follows that session.
- `@wearjs/devtools`: `createRelayAdapter`, which follows a device session
  through the dev server.

- `wear dev --target watchos` builds and launches a development build on a
  watchOS simulator, and `wear dev --target watchos --device [name]` on a
  paired Apple Watch; the app then appears as a device session in the dev
  page. The simulator talks to the dev server over HTTP on the loopback
  interface. A physical watch cannot be assumed to reach the development
  machine over the network, so its events travel on the app's console
  output through `devicectl` and commands are copied into the app's data
  container as files. While the watch display is off the app is suspended
  and commands wait until it is active again. `r` and Enter relaunches the
  app.
- The watchOS shell's side of that channel exists in Debug configurations
  only and adds no entitlements or Info.plist keys.
- `@wearjs/core`: the developer-tools hook forwards batched events to a
  transport the host provides and accepts commands from it.

- `wear dev --target wearos` does the same on a running Wear OS emulator,
  and `wear dev --target wearos --device [serial]` on a connected watch,
  reaching the dev server through the emulator's host alias or
  `adb reverse`. The app's log is streamed to the terminal. The channel's
  code is in the debug source set; the release variant gets a stand-in and
  contains none of it. This path is compiled and unit-tested but has not
  run on an emulator or a watch.

- A Visual Studio Code extension (`packages/vscode-extension`, not published
  to npm). It runs the CLI commands as tasks, lists watches, simulators, and
  emulators in an Explorer view with a target picker in the status bar,
  opens the `wear dev` preview and inspector in a panel beside the editor,
  validates and completes `wear.config.json` from the bundled schema, and
  adds snippets for the Glance components, generated from the node specs.
  It is not enabled in untrusted workspaces, and its default CLI command
  never downloads a package.
- `wear devices --json` prints the device list as a JSON array.
- `wear dev --embed` prints a second URL carrying a per-start token; a
  request with that token may be framed by an editor. Without the flag, and
  for any request without the token, framing and cross-site requests are
  refused as before.

- A Chrome extension (`packages/chrome-extension`, not published to npm) that
  shows the inspector as a `wear.js` panel in the browser's DevTools for any
  tab with the developer-tools hook. It is Manifest V3 and requests no
  permissions, content scripts, or background worker: it reads the inspected
  tab only through DevTools. Preview highlighting and picking work when the
  tab is a `wear dev` page. The build writes an unpacked extension and a
  deterministic zip in the store's upload format.

- `wear dev` shows the inspector beside the preview: selecting a node in the
  tree outlines it in the preview, the Inspect button picks a node in the
  preview and selects it in the tree, and every panel works against the
  running app. When `@wearjs/devtools` is not built, the page falls back to
  its console panel and the terminal says so.
- `@wearjs/core`: in development builds the runtime hook publishes
  `console.debug`, `log`, `info`, `warn`, and `error` output as `log`
  events, so every inspector host receives it. Release builds leave `console`
  untouched. An error reported through `reportError` appears once, as an
  `error` event.
- `@wearjs/ui`: when developer tools attach at start, the runtime announces
  the navigation stack, the app state, and each named store along with its
  greeting, so a tool that connects later has the whole picture.
- `@wearjs/preview`: `setPicker` on the preview handle (click to pick a node
  without activating it), and `createPreviewPage({ panel: 'none' })`, which
  leaves the right column to an embedding tool.

- `wear build watchos --release`: archives the app and exports it for App
  Store Connect into `platforms/watchos/build/release/export`. It signs with
  `watchos.teamId` through the account signed in to Xcode, or through an App
  Store Connect API key given as `WEAR_ASC_KEY_PATH`, `WEAR_ASC_KEY_ID`, and
  `WEAR_ASC_ISSUER_ID`. The command does not upload.
- `wear build wearos --release`: builds a signed Android App Bundle
  (`app/build/outputs/bundle/release/app-release.aab`). Signing settings are
  read from `platforms/wearos/keystore.properties`, which the CLI never
  creates and the generated `.gitignore` excludes; without a complete file
  the command stops with the steps to create an upload key.
- `watchos.usesNonExemptEncryption` (default `false`), written as
  `ITSAppUsesNonExemptEncryption`, so an upload is not asked the
  export-compliance questions.

- `@wearjs/devtools`: the inspector. A framework-free session model
  (`@wearjs/devtools/model`) turns developer-tools events into the render
  tree outline, console, actions, navigation, state, bridge calls, and
  performance figures. The UI mounts in any page through a host adapter and
  has a Tree panel (outline, props with their schema reference, a control
  that sends a node's action) and a Console panel (level and text filters,
  collapsed repeats, stack frames). Adapters connect to the runtime hook of
  the same page or replay a recorded session; a static demo page is built
  from one.
- `@wearjs/devtools`: four more panels. State shows the app state and named
  stores as value trees, edits a value in place, and keeps a timeline with a
  diff and restore per change. Navigation shows the stack and its history,
  with back and navigate controls. Bridge lists plugin calls and native
  events, flags slow pending calls, and can emit a plugin event. Performance
  shows render figures, payload and render-time charts, and warnings against
  configurable thresholds.

- `@wearjs/cli`: `wear.config.json` is described by one data spec. It drives a
  JSON Schema shipped as `schema/wear.config.schema.json`, the validator's
  patterns, and the configuration reference. `wear init` writes a `$schema`
  key pointing at the schema, so editors complete and check the file.
- `@wearjs/cli`: `wear sync` warns about, and `wear doctor` reports, keys in
  `wear.config.json` that are not known, with the closest known key.
- `@wearjs/cli`: a README whose command and configuration references are
  generated from the registered commands and the spec (a test fails when they
  are stale; `pnpm reference` regenerates them), and a license file.

- `wear dev`: runs the app in a browser preview on `127.0.0.1`, rebuilds when
  a source file changes, and reloads the page. Build errors are shown over
  the preview while the last working build keeps running; runtime errors and
  `console` output appear in the page's console panel and in the terminal,
  next to one line per render, action, and navigation. `--port`, `--skin`,
  `--size`, and `--open` set the port, the initial skin and device size, and
  whether a browser is opened. The preview runs in the browser's JavaScript
  engine; the watch engines' limits are applied by `wear sync`.
- The dev server accepts only loopback `Host` headers, rejects requests a
  browser marks as cross-site, requires a per-start token on its event and
  log routes, and requires a matching `Origin` on `POST`.
- `@wearjs/preview`: `createPreviewPage` builds the preview page (toolbar,
  device frame, console panel, build-error overlay) and can attach to a dev
  session.
- `@wearjs/ui`: outside a watch, `start()` renders into a host that a page
  provided as `globalThis.__WEAR_HOST__`, so the same bundle runs in a
  preview without code changes.

- Store-ready generated projects.
  - `wear.config.json` accepts `version` (default `1.0.0`), `build` (a
    positive integer, default `1`) and `icon`, a path to a 1024×1024 opaque
    PNG. Both shells take their version and build number from it. Without
    `icon` a default icon is generated; an icon of the wrong size or with
    transparency is rejected.
  - watchOS: an asset catalog with the app icon set, and a privacy manifest
    (`PrivacyInfo.xcprivacy`) that declares the storage plugin's use of
    `UserDefaults` when `capabilities.storage` is on.
  - Wear OS: an adaptive launcher icon, a splash screen showing the icon on
    black, and `gradle/wrapper/gradle-wrapper.properties` pinning the Gradle
    version. `wear build` and `wear run` use `./gradlew` when the wrapper
    scripts exist.

- `@wearjs/preview`: draws a render payload in a browser, with a watchOS and
  a Wear OS skin and device frames for common watch sizes. A pure
  `renderPreview` / `toHtml` pair carries node paths and action descriptors
  for inspectors and server rendering; `mountPreview` and `createPreviewHost`
  run an app in a browser tab. It is a development preview and approximates
  the native renderers.

- Developer-tools protocol and runtime hook. `@wearjs/core/devtools` defines a
  versioned protocol: events for renders, actions and their outcome,
  navigation, app and store state, bridge traffic, and errors; and commands to
  dispatch an action, set state, patch a store, navigate, set the theme, and
  inject a plugin event. In development builds the runtime publishes
  `__WEAR_DEVTOOLS__` for transports, with a bounded event buffer. Nothing is
  emitted or attached in release builds.
- `@wearjs/wearx`: `createStore` accepts an optional `name`; named stores can
  be observed and patched by tools.
- `@wearjs/cli`: `--dev` on `sync`, `build`, and `run` builds a development
  bundle (`__WEAR_DEV__` true, not minified). Release bundles are minified
  after lowering. `wear build` now syncs first, like `wear run`.

- App-owned native code. `wear add` writes `Native/AppPlugins.swift` (watchOS)
  and `wearjs/app/AppPlugins.kt` (Wear OS), each with a `registerAppPlugins`
  hook the runtime calls after its built-in plugins. `wear sync` creates them
  when missing and never overwrites them, so custom native plugin handlers
  survive shell regeneration.
- Capability-gated plugins. `capabilities.haptics` and `capabilities.storage`
  (default on) join `capabilities.health`; a native handler, and on Wear OS the
  `VIBRATE` permission, is generated only for an enabled capability. A call to
  a disabled built-in plugin fails with the setting to enable, and
  `capabilities` is validated.
- The network policy applies to redirects: the watchOS session checks every
  redirect target, and the Wear OS shell follows at most five redirects
  itself, checking each hop.

- `@wearjs/ui`: the render-tree schema is machine-readable. `NODE_SPECS`,
  `PAYLOAD_SPEC`, and `ACTION_SPEC` describe every node, prop, and payload
  field; they are exposed as `@wearjs/ui/schema` and stay out of app bundles.
  `validatePayload` checks a payload against them and reports problems with
  paths. `GLANCE_COLORS`, `TEXT_ROLES`, and `BUTTON_ROLES` are the single
  source for the semantic enums.
- `@wearjs/ui`: a package README whose node reference is generated from the
  specs (`pnpm reference` regenerates it; a test fails when it is stale), and
  an `all-nodes.json` golden fixture covering every node and prop.
- Tests driven by the specs: both native renderers must decode every schema
  node and prop and nothing else, and the node interfaces must agree with the
  specs at compile time.

- Native back navigation. Render payloads carry `depth`, the number of
  screens below the current one. The watchOS shell mirrors the JS stack with a
  `NavigationStack` path, so the system back button and the edge swipe pop it
  and covered screens keep their scroll position. The Wear OS shell handles
  system back and swipe-to-dismiss, keeps a scroll state per stack level, and
  drops the in-list Back button. Apps that send no `depth` keep the previous
  single-screen layout. The generated watchOS UI test covers the back button
  and the edge swipe.

- Shells: scripts run sandboxed and bounded. On Wear OS the engine scope
  exposes no Java classes or other host-language APIs. On both platforms an
  evaluation that runs longer than 10 seconds is aborted and the runtime stays
  usable; the watchOS engine heap is capped at 64 MB, and interrupted or
  out-of-memory evaluations report a descriptive error.
- `@wearjs/cli`: `network.allow` in `wear.config.json` — host names and `*.`
  subdomain wildcards. The native `fetch` enforces the policy before a
  request is sent: release builds accept only HTTPS, and only listed hosts
  when a list is present; debug builds also allow HTTP to loopback hosts.
  Wear OS requests have 30-second connect and read timeouts, and cleartext
  traffic is enabled only in debug builds.

- `@wearjs/ui`: actions are tied to the render they came from. Each payload
  carries a `renderId` that the shells echo with every action. An action runs
  against the handlers of that render; it is dropped when that render is no
  longer recent or its screen is no longer on top, so a double tap cannot
  repeat a navigation. Shells that send no id keep working.
- `@wearjs/ui`: writes made by one handler (`set`, store writes, `navigate`)
  are sent as a single render instead of one per write, for the writes it
  makes before it returns; writes after an `await` render on their own.
- `@wearjs/core`: `reportError` and `setErrorReporter`. Errors thrown by event
  listeners, by tap/select/change handlers, and by screen render functions are
  reported as `[wear] <context>: <Name>: <message>` with the stack; a failing
  render keeps the previous screen. `console.error(error)` in the shells
  prints the error instead of `{}`.
- `@wearjs/ui`: `defineTheme` validates colors (`#RRGGBB`, `RRGGBB`, `#RGB`),
  normalizes them, and re-renders a running app when the theme changes.
- Shells: a payload whose schema version is newer than the shell supports
  renders a message to run `wear sync` instead of a partial screen.

- `@wearjs/cli`: `wear sync` regenerates the native shell. A change to
  `wear.config.json` (a capability, the app name, the signing team, the
  application id) or a CLI upgrade now reaches platforms that were already
  added. Unchanged files are not rewritten, so native builds stay incremental.
  Files the CLI no longer generates are removed, tracked through
  `platforms/<name>/.wear/generated.json`; files the CLI did not generate are
  never deleted. Generated text sources start with a marker line, and `sync`
  and `run` report how many shell files were refreshed.

- `@wearjs/cli`: run on a real Apple Watch. `wear run watchos --device [name]`
  picks a paired watch from Xcode's device list, builds it signed with the team
  set in `wear.config.json` (`"watchos": { "teamId": "…" }`), registers the
  watch with that team when needed, then installs and launches it with
  `devicectl`, so a failed install is reported rather than hidden.
  `wear build watchos --device` builds the signed app without installing it,
  and `wear devices` lists watches, simulators, and emulators with their
  readiness. Missing pairing, Developer Mode, or team id each fail with the
  step to take. A platform added after `teamId` is set also carries the team
  in its generated Xcode project, so running from Xcode signs with it too.
  Native builds
  now stop early when less than 4 GB of disk is free, and use fewer parallel
  jobs on Macs with 8 GB of memory. On Wear OS, `--device` targets a connected
  physical watch by serial and never an emulator.

- `@wearjs/ui`: navigation guards. A screen definition can add `canEnter(ctx)`,
  which runs before the screen is pushed by `navigate` (with the target's
  params in context) and either allows it (`true`/nothing), blocks it
  (`false`), or redirects with `{ redirect, params }`. The redirect target is
  type-checked against the routes map, and the redirect runs the target's own
  guard. This is the last `wear-router` piece: stack params, screen lifecycle,
  typed routes, and now guards.

- `@wearjs/ui`: typed routes. `defineApp` takes an optional routes map as its
  second type argument — `defineApp<State, Routes>(...)` where `Routes` maps
  each screen id to its params (`undefined` for a param-less screen). With it,
  `navigate(id, params)` is compile-time checked (unknown id, missing params,
  wrong param type, or params passed to a param-less route are all errors), and
  each screen reads its own params fully typed via `ctx.params`. Omitting the
  routes map keeps the previous untyped behavior, so existing apps are
  unaffected. Verified by a compile-time type-test (`routes.type-test.ts`,
  `@ts-expect-error` assertions) run in CI via a new `typecheck` lane; the file
  is excluded from the build so it ships nowhere.

- `@wearjs/ui`: screen lifecycle hooks. A screen can now be
  `{ render, onEnter?, onLeave? }` instead of a bare render function — `onEnter`
  fires when the screen is pushed onto the stack (and once for `home` on
  start), `onLeave` when it is popped by the back gesture. Both get the same
  context as `render`, so `onEnter` loads the screen's data (a `set()` inside
  re-renders after the screen is shown) and `onLeave` tears down what it
  started. Returning to a covered screen does not re-fire its `onEnter`. Bare
  render functions keep working unchanged. Part of `wear-router`, alongside
  route params.

- `@wearjs/ui`: route params on the navigation stack — a screen hands data to
  the next via `navigate(screenId, params)`, read back through `ctx.params` in
  the screen function. Params live on the stack frame, so they're restored when
  the back gesture returns to a screen. This replaces the "stash the hand-off
  value in global state" workaround; the starter app now passes the tapped
  workout as `navigate('detail', { workout: id })`. Untyped for now
  (`RouteParams` is `Record<string, unknown>`); typed routes, guards, and
  screen lifecycle (`onEnter`/`onLeave`) follow as the rest of `wear-router`.

- Native tests: generated Wear OS shells now ship (1) JVM unit tests for the
  render-tree parser (`RenderPayload.parse`), run by `gradle
testDebugUnitTest` with no emulator, and (2) an on-device Compose
  interaction test that taps a control and asserts the tap round-trips
  through the bridge to JS and back to a new screen (`gradle
connectedDebugAndroidTest`). CI runs both, closing the gap where the
  native side was only compile-checked — the interaction test catches
  exactly the class of bug (a tap that never reaches JS) that previously
  shipped and was caught only by hand.
- Native tests: generated watchOS shells now ship an on-device XCUITest
  (`RenderInteractionUITests`) that launches the app and drives the same
  round-trip — tap a list row → `navigate('detail')` → tap the detail's Done
  button → `app.back()` pops to the list — asserting each tap reaches JS and
  re-renders. XcodeGen emits a `bundle.ui-testing` target and a scheme, so
  `xcodebuild test` runs it on a watch simulator; CI adds a `watchos-interaction`
  lane. XCTest UI testing has been available for watchOS apps since Xcode 12.5 /
  watchOS 7.4; with it, the interaction coverage that previously existed only on
  Wear OS now covers both renderers.

- `@wearjs/ui`: `WCard` (`card({ body })`) — a container node that holds
  child nodes and nests. The serializer and both renderers recurse into it,
  so cards can contain any nodes, including other cards. The watchOS renderer
  moved to a recursive `NodeView`, the Wear OS renderer to a reusable
  `RenderNodeContent`.
- `@wearjs/ui`: the Glance component model — `defineGlance({ render })` makes
  a reusable component (props in, render tree out, composed by nesting), and
  the built-in `W*` layer (`WScreen`, `WMetric`, `WList`, …) is the blessed
  authoring surface over the nodes. Components are stateless; state stays in
  wearx or the screen.
- `@wearjs/wearx`: `whenever(selector, (next, prev) => …)` runs a side effect
  when a state slice changes (by `Object.is`) — for reacting to state, not
  rendering. Returns an unsubscribe.

- `@wearjs/ui`: `toggle({ label, value, onChange })` — an on/off switch row.
  `onChange` receives the new boolean; native round-trips through the same
  handler registry as list/button. Renders as a state-colored chip on
  Wear OS and a native `Toggle` on watchOS.
- `@wearjs/ui`: `sectionHeader(label)` and `divider()` structural nodes for
  grouping list-heavy screens — a muted uppercase group label and a hairline
  separator, rendered natively on both platforms. First of the schema v2
  component set.
- `@wearjs/ui`: `defineTheme` sets an app's semantic palette (accent,
  positive, warning, critical, muted) as hex overrides that ride the render
  payload to both native renderers; unset colors fall back to the built-in
  brand defaults. The render-tree schema gains an optional, additive
  `theme` field (renderers ignore it when absent, so no version bump).
- `@wearjs/wearx`: explicit, selector-based global state for cross-screen
  state — `createStore` with `select`, `setState`, computed values (lazy
  getters), and bound actions, all `Proxy`-free. Screens that `select` from a
  store auto-subscribe, so exactly those screens re-render when it changes,
  including from async sources (sensor streams, timers, fetch).

- `@wearjs/plugin-health`: one heart-rate and workout API over HealthKit
  (watchOS) and Health Services (Wear OS) — `requestPermissions`,
  `startUpdates` / `stopUpdates`, `startWorkout` / `endWorkout`, and
  `sample` / `workout` events with normalized units (bpm, count, kcal).
  Dev fallback grants permissions and simulates the sample stream. Opt-in:
  needs platform capabilities/permissions and a native handler (contract in
  the package README).
- `@wearjs/plugin-phone-link`: one message API for the paired phone over
  WatchConnectivity (watchOS) and the Wear OS Data Layer — `send`
  (interactive), `updateContext` (coalesced state), `isReachable`, and
  `message`/`context`/`reachabilityChange` events, with a dev fallback.
  Opt-in: needs a companion phone app and a native handler (contract in the
  package README).
- `@wearjs/cli`: `wear run` now drives the device end to end — it syncs,
  builds, then deploys and launches: on watchOS it picks a booted watch
  simulator (booting one when needed) and installs via `simctl`; on
  Wear OS it checks `adb devices` and fails with guidance when nothing is
  connected. `wear build watchos` writes to a deterministic
  `-derivedDataPath build` so run can locate the .app.

### Changed

- The watchOS shell bundles QuickJS 2026-06-04 in place of 2024-01-13,
  taking in the fixes of the releases in between. Upstream removed the
  bignum extensions, so the build no longer sets `CONFIG_BIGNUM`; the
  engine's version flag is read from the vendored `VERSION` file.
- The Wear OS shell uses Rhino 1.7.15.1, the patch release that fixes
  GHSA-3w8q-xq97-5j7x (slow number formatting). Language support is
  unchanged.
- **Breaking:** the generated watchOS project has a second target, an iOS
  container that embeds the watch app, because `xcodebuild` exports for App
  Store Connect only in that shape. The container takes the configured bundle
  identifier and the watch app becomes `<bundle id>.watchkitapp`. A
  development build installed under the earlier identifier is a separate app;
  remove it from the watch or simulator.
- `@wearjs/cli` depends on esbuild 0.28. Earlier releases are subject to
  GHSA-67mh-4wv8-2f99, which concerns esbuild's own development server; the
  CLI does not use that server. Development dependencies are updated within
  their ranges, and CI audits production dependencies.
- watchOS shell: a screen scrolls in a system list, with one row per node and
  per list item, so the Digital Crown plays a haptic detent as rows pass.
  The appearance of nodes is unchanged, and a screen keeps its scroll position
  while it re-renders and while another screen covers it.
- `@wearjs/cli`: values that are written into generated build files are
  validated: `watchos.deploymentTarget` must be a watchOS version of 9 or
  later, `wearos.minSdkVersion` and `wearos.targetSdkVersion` must be API
  levels of 30 or higher with the target not below the minimum, and the
  `watchos`, `wearos`, and `network` sections must be objects.
- Wear OS projects target API 35 by default (required by Google Play for
  Wear OS apps) and build with Android Gradle Plugin 8.6.0.
- Wear OS shell sources are generated under the fixed package `wearjs.shell`
  instead of the application id's package, so changing `wearos.applicationId`
  no longer moves source files. The activity is `wearjs.shell.MainActivity`.

### Fixed

- `@wearjs/ui` exports the `AuthoredCard` type, which `WCard` returns.
- `@wearjs/cli`: the Wear OS progress ring no longer animates a new value
  while the screen is dimmed, where the always-on guidance asks to pause or
  remove all animations, progress indicators included
  ([always-on](https://developer.android.com/training/wearables/always-on)).
  The Material 3 indicator animates every change of its value; while
  dimmed, with the system's reduce-motion setting on, or with animators off
  (the animator duration scale at 0, or Battery Saver), the renderer draws
  the ring with the indicator's own non-animating drawing
  ([`drawCircularProgressIndicator`](https://developer.android.com/reference/kotlin/androidx/wear/compose/material3/package-summary)),
  so the value is drawn at once. While the screen is on, the ring still
  moves to a new value. JVM tests hold the test clock and compare the ring
  a few frames after a change with the ring at rest.
- `@wearjs/cli`: on a square Wear OS screen the scroll indicator of a list
  is a straight bar at the end of the screen, where it was the arc of a
  round screen. The `ScrollIndicator` reference says it draws a curve or a
  line by the screen's shape
  ([ScrollIndicator](https://developer.android.com/reference/kotlin/androidx/wear/compose/material3/ScrollIndicator.composable)),
  but Material 3 1.7.2 draws an arc on every screen, so the renderer draws
  the bar itself there: the 50 dp track of the position indicator guidance,
  the thumb placed and sized from the list as the curved indicator does, in
  the colours and the position animation of `ScrollIndicatorDefaults`. A
  round screen keeps the curved indicator.
- `@wearjs/cli`: on a square Wear OS screen the time at the top of the
  screen is one straight line, as the time text guidance draws it on a
  rectangular screen
  ([time text](https://developer.android.com/training/wearables/compose/time-text)).
  The Material 3 `TimeText` draws a curve on every screen, so the renderer
  draws the time itself there, in the style, colour and top padding of
  `TimeTextDefaults`. A round screen keeps the curved time; the scroll-away
  with the list and the dimmed time are unchanged.
- `@wearjs/cli`: on the dimmed Wear OS screen, the placeholder of an empty
  input is drawn in the dimmed secondary colour, the colour of a muted text,
  and a value in the dimmed content colour, as the screen tells them apart
  while it is on; both were drawn in the content colour, so only the text
  told a placeholder from a value. A low-bit display draws both in white, as
  it draws muted text. watchOS already draws the placeholder in the
  secondary style and the value in the primary style, dimmed or not.
- `@wearjs/cli`: on the dimmed Wear OS screen, the fields of pickers and
  picker groups and the slider are drawn as outlines on black, as buttons
  are, following the always-on guidance to use outlines rather than solid
  fills; they kept their filled containers before. The slider's selected bar
  is toned down and the rest of the bar is dark grey (black on a low-bit
  display). The stepper's buttons,
  already outlines, are covered by reference images too. The `dimmed` hints
  apply to these nodes as to every other.
- `@wearjs/cli`: on Wear OS, the text of an input whose system input was open
  when the activity was recreated (a configuration change the activity does
  not handle, or the system ending the process) is no longer dropped. The
  renderer keeps the open input in saved state, by its level and identity
  path, and sends the text with the first render of the restarted script, to
  the field's handler in that render, when that render is at the same level
  and holds the field; otherwise nothing is sent. With `restore` on, that is
  the screen the user left; without it the app starts at `home`, so only a
  field on `home` receives the text.
- `@wearjs/cli`: the renderers' own on-device tests are managed files that
  `wear sync` keeps in step with the renderers:
  `UITests/RenderShellUITests.swift` (`PickerCrownShellUITests`) and
  `app/src/androidTest/java/wearjs/shell/RenderShellTest.kt`
  (`PickerSurfaceShellTest`, `InputFieldShellTest`,
  `InputRecreationShellTest`), listed in `.wear/generated.json`. They were
  part of the app-owned interaction tests, which `wear add` writes once, so a
  project from an older CLI kept tests that no longer matched its renderer. The interaction tests keep only the tests of
  the starter app's screens and stay the app's; an existing copy is not
  changed, and the new classes have names of their own, so a copy that still
  holds the earlier renderer tests builds next to them. A managed file that
  is on the disk but not in `.wear/generated.json` and differs from the
  generated one is kept in `platforms/<name>/.wear/orig/<path>` and named in a
  warning before it is replaced.
- `@wearjs/cli`: a watchOS project with `capabilities.health` and the haptics
  or speech capability on now declares the `audio` background mode in
  `WKBackgroundModes`, next to `workout-processing`. A workout session that
  plays audio or gives haptic feedback needs both. A project with health and
  neither capability keeps `workout-processing` only. The `wear doctor` note
  `store-background-modes` lists `audio` with that reason. Run `wear sync` to
  regenerate the project.
- `@wearjs/cli`: a promise job that runs QuickJS out of memory is reported as
  `Unhandled promise rejection: script failed: out of memory or uncatchable error`
  on watchOS and Wear OS, once per entry. The engine can throw `null` when it
  cannot allocate the error object of an out-of-memory failure; the report
  then read `Unhandled promise rejection: null`. The shim now knows the cause
  from its allocator's refusal. An entry that throws that `null` fails with the same
  message. The prebuilt Wear OS libraries are rebuilt.
- `@wearjs/cli`: a chain of promises that runs QuickJS out of memory is
  reported with the same message wherever the heap limit stops it. When the
  refused allocation was the one for the next promise job, QuickJS dropped
  that job and left its out-of-memory error pending, the chain stopped
  without a rejection, and the entry ended with no error and no report. The
  shim now takes that pending error after an entry or a job and reports it
  once. The prebuilt Wear OS libraries are rebuilt.
- `@wearjs/cli`: the source map of a development bundle names its sources from
  the real path of the project, and `wear replay` and the recording read them
  from that path. A project reached through a symbolic link (the temporary
  folder of macOS) had its sources named from the link, so a replay started
  from the real path missed the project's files.
- `@wearjs/cli`: the watchOS shell draws `chevron-left`, `chevron-right`, `send`,
  and `list` flipped in a right-to-left layout, as the Wear OS shell does.
- `@wearjs/cli`: on a round Wear OS screen the ends of a row could reach
  the round edge toward the top and the bottom of the screen: the outer
  buttons of a row of round buttons, a trailing unit, and a stack in a row
  drawn top to bottom. A row now fits its nodes into the
  width the curve leaves at its place on the screen, less the list's side
  margin, while the list scrolls: the space beyond the gap shrinks first, and
  nodes that still reach the edge are drawn smaller. Whether the row fits on
  one line does not depend on its place. The list's side margin is 5.2 % of
  the screen width and a screen title adds 7.3 %, the margins of the Wear OS
  list guidance, instead of a fixed 10 dp. Generated output changes,
  and so does the shell fingerprint.
- `@wearjs/cli`: the scripted shell of `wear test`, `launch()` and the engine
  and device runs wrote the transcript as soon as the last step returned, so
  a warning that step logged without awaiting anything was missing. The
  run now ends at the idle that follows the last step.
- `@wearjs/cli`: after a protocol mismatch, the development build of each
  shell sent two `error` events: its own `incompatible <protocol> protocol`
  event and the uncaught error the script throws because of the mismatch.
  It sends its own event only. Generated output changes, and so does the
  shell fingerprint.
- The Wear OS emulator check ran at whatever font scale the emulator had,
  and a larger scale left there by an earlier run wraps the lines the steps
  read and moves the chips below them. The check now sets the font scale to
  1.0 when it starts and puts back the value it found when it ends.
- `@wearjs/cli`: an error that nothing caught in the script (while it loads,
  or in a call the shell made into it) reached the native log only. The
  development build of each shell also sends it to the developer tools as an
  `error` event, with the context `uncaught error in <file or function>`; a
  reload whose script throws sends one such event, with the context
  `reload of build <id>`. Generated output changes, and so does the shell
  fingerprint.
- `@wearjs/cli`: an error thrown by a timer callback reached the console
  only, so a development build sent it as a log line. The shells'
  `bootstrap.js` hands it to the reporter that `@wearjs/core` installs with
  the native bridge (`__wearReportError`), as the runtime reports a
  handler's error: the console line is `[wear] timer callback:` followed by
  the error and its stack, and a development build sends an `error` event.
  Generated output changes, and so does the shell fingerprint.
- `@wearjs/cli`: an error thrown by a timer callback was logged with its
  message only. The shells' `bootstrap.js` logs it as `console.error` logs an
  error: `timer error:` followed by its name, its message and its stack.
  Generated output changes, and so does the shell fingerprint: a development
  build made before refuses reloads until it is built again.
- The fetch step of the Wear OS emulator check (7) could time out while the
  app showed the right refusal. The refusal of a host outside
  `network.allow` takes several lines, more with a larger font scale, and
  can push the Redirect chip below the edge; reaching the chip scrolled the
  list, and the outcome line at the top of the screen was then outside the
  screen dump the step waited on. The step now reads each outcome with the
  list back at its top, and the outcome it waits for after Redirect is not
  the refusal shown before it.
- `@wearjs/cli`: a Wear OS app was laid out left to right in a right-to-left
  language. The generated manifest now declares `android:supportsRtl`, so
  rows, stacks and the screen follow the layout direction of the watch's
  language, as on watchOS. Each text takes its direction from its first
  strong character, so an English string keeps its order on a mirrored
  screen.
- `@wearjs/cli`: `console.debug` was not defined on a watch, so a call threw
  a `TypeError` there while it worked in the preview. The shells'
  `bootstrap.js` defines it, and its lines start with `debug: `, as `warn`
  and `error` lines start with theirs: the level the developer tools give
  each method.
- Wear OS: a script that filled the Java heap ended the app. The engine
  stopped an entry at its time limit but caught no `OutOfMemoryError`, and a
  chain of promises in which each one waits for the next can fill the heap
  before the time limit: the error left the JS thread uncaught and Android
  ended the process. The shell now checks the heap where it checks the
  deadline. An entry that takes the heap above three quarters of what the
  device allows, read again after a garbage collection, is stopped like one
  that reaches the time limit: the engine's context is replaced, the promise
  jobs still queued are dropped, the entry's error is
  `script failed: out of memory or uncatchable error`, and the app keeps
  running. An `OutOfMemoryError` from one allocation larger than the heap can
  hold is handled the same way. On watchOS an entry whose own code ran out of
  the engine's 64 MB reported the engine's `InternalError: out of memory`
  instead of the documented text; the shim now reports that text there too.
- `@wearjs/cli`: after a development reload, the first time the app left the
  front ran no `onPause` and saved no snapshot for a relaunch, and the return
  to the front that followed ran no `onResume`. The script ignores the first
  phase it is told, and neither shell told the new script a phase after a
  reload. Each shell now remembers the phase it reported last and tells it to
  the new script once that script has loaded, as a launch does.
- watchOS Health: the pause control of the system's workout display, and
  pressing the Digital Crown and the side button together, did nothing during
  a workout. Both arrive
  as a request to pause or resume, which the plugin did not answer; it now
  pauses or resumes the session.
- `@wearjs/cli`: classes changed their behaviour in the ES5 bundle of
  `wear sync`. An instance of a class that extends `Error`, an error type,
  `Array` or `RegExp` was not `instanceof` the class and lacked its methods;
  a getter read through `super` ran with the parent's prototype as `this`,
  and a setter assigned through `super` wrote on the parent's prototype,
  shared by every instance. A transform in the lowering stage now keeps the
  behaviour of the source, with four ES5 helpers in the bundle's banner; on
  Wear OS, `map`, `filter` and `slice` of an `Array` subclass still return
  plain arrays, because Rhino does not use `Symbol.species`.
- `@wearjs/cli`: a class that extends `Map`, `Set`, `WeakMap`, `WeakSet`,
  `Promise`, a typed array, `ArrayBuffer` or `DataView` threw when it was
  constructed in the ES5 bundle of `wear sync`. The lowering now constructs
  these built-ins with `new` through a bound function; the instances have
  the subclass's methods, and `then`, `resolve` and `all` of a `Promise`
  subclass keep the subclass.
- `@wearjs/cli`: `wear sync` reported nothing about the classes that the ES5
  lowering cannot keep. A class that extends `Date`, `String`, `Number` or
  `Boolean`, a parent built-in reached through another name, and a logical
  assignment to a `super` property are now warnings of `wear sync` and findings of
  `wear sync --check`, with their file, line and column.
- watchOS Health: a workout could be left running with no way to stop it
  from the app. A workout session outlives the app's process, and the system
  asks the app to recover it on some of the starts that follow only. On a
  start without that request the plugin knew of no workout: `endWorkout`
  answered that none was running, `startWorkout` failed, and the system's
  workout display kept counting. The plugin now asks HealthKit for a session
  that is still active at every start.
- watchOS: a debug build of an app could end when the app left the front or
  was started in the background. Leaving the front waits for the JS thread
  through a helper that woke its caller while the thread still held the
  caller's block, and a debug build stops the process when a block outlives
  the call that lent it. The helper now lets go of the block before it wakes
  the caller.
- `@wearjs/preview`: the back button draws its chevron centred and at its
  own size. The general rule for buttons in the device frame outranked the
  back button's, so the chevron took the screen's font size and its text
  alignment, which put it at the left edge of the button in the watchOS
  skin.
- `@wearjs/cli`: on Wear OS, `Promise.allSettled` gave a rejected entry the
  status `" rejected"`, with a leading space, so a comparison with
  `'rejected'` missed it. The Wear OS shell's `bootstrap.js` wraps the
  engine's function and writes `'rejected'`; the conformance set's contract
  app checks the statuses in Rhino, which now runs the set with the Wear OS
  `bootstrap.js` only.
- watchOS Motion: an app with `capabilities.motion` showed the system's
  motion and fitness prompt at its first launch, before the script asked for
  anything. The plugin stopped every sensor when it was attached and when the
  app left the front, and a call to the pedometer or the altimeter, also one
  that stops updates, makes watchOS ask for access. It now stops only the
  sensors it started, so the prompt appears when the app calls
  `Motion.requestPermissions()`.
- `@wearjs/cli`: `wear run watchos` and `wear dev --target watchos` stopped
  on a simulator with Xcode 27, where the step `open -a Simulator` finds no
  such app. The step now opens the app the selected Xcode has for showing a
  simulator, by its path: Simulator.app in the developer directory, or
  Device Hub beside it, with a line that says to choose the simulator
  there. Where neither exists the app is still installed and launched, and
  the command says that the simulator has no window.
- `@wearjs/cli`: the documented `gradle wrapper --gradle-version 8.7` failed
  on a generated Wear OS project, because the wrapper task refuses a
  properties file that carries `distributionSha256Sum` when the command
  gives none; a project without the wrapper then built with whatever system
  Gradle was installed. `wear build wearos`, `wear run wearos` and
  `wear dev --target wearos` now create the wrapper first when the project
  has none (`gradle wrapper` with the pinned version and the checksum from
  the CLI) and build with `./gradlew` (`gradlew.bat` on Windows), so every
  build runs the pinned Gradle. Commit `gradlew`, `gradlew.bat` and
  `gradle/wrapper/gradle-wrapper.jar`. The CI workflow passes the checksum
  to `gradle wrapper`.
- Wear OS: `Health.startWorkout` ended the app's process once Health
  Services had started the exercise, and `Health.endWorkout` would have done
  the same: the result of those calls is `Void`, always null, and the
  callback that received it was checked as non-null. Both callbacks now take
  the result as nullable.
- `@wearjs/ui`: a `set`, a store write or a `navigate` inside a screen
  function started a second render inside the first, and the first then sent
  its outdated tree after the newer one, with a higher `renderId`, at the
  depth of the screen the second one drew and with its handlers filed under
  that screen. Now the outdated tree is dropped and the screen function runs
  again; after 10 runs in a row that each change something, the last tree is
  sent and the loop is reported as `render of screen "<id>"`.
- `@wearjs/wearx`: a collection begun inside another emptied the outer one,
  so a screen that wrote state while it rendered stopped following the stores
  it read.
- `@wearjs/ui`: under a stream of updates that change nothing on screen, a
  tap could arrive with a `renderId` more than four renders old and be
  dropped. Renders that send nothing no longer advance the `renderId`.
- watchOS: the notifications plugin kept its category definitions under
  `wear.notifications.categories`, inside the `wear.` prefix whose keys
  `Storage.clear()` removes. The shell's own keys now use `wearjs.`, and the
  old key is moved once.
- Wear OS: `Storage.get`, `set` and `remove` refuse a missing key or a value
  that is not text (`Storage.set needs key and value`), as on watchOS, instead
  of storing an empty string.
- watchOS: a `fetch` of a URL that Foundation cannot parse rejects with
  `invalid URL` instead of never settling, and a header value that is not text
  no longer drops every header of the request. `bootstrap.js` sends header
  values as text on both platforms, as a browser does.
- `wear run wearos` without `--device` installed on every attached device
  (`installDebug`) and launched with a bare `adb` command, which fails when
  more than one is attached. It now picks one (an emulator first) and names it
  with `adb -s <serial>` in every step.
- `wear run` checks a platform's tools before it lists devices with them, so
  a missing `adb` or `xcrun` gives the "install it" message instead of
  `spawn ENOENT`.
- Wear OS: the runtime and the plugin sources hold the application context
  instead of the activity, and `shutdown` clears the process-wide hooks the
  runtime set (the notification and session callbacks, the permission prompt,
  the sign-in activity), so nothing outside keeps a finished activity alive.

- `@wearjs/core`: removing a listener handle a second time no longer drops
  the listeners added to the same event since the first removal.
- `@wearjs/core`: `registerPlugin` behaves the same on both watches. The
  implementation is resolved at registration on watchOS too, as it already
  was on Wear OS; every method returns a promise and a method that throws
  synchronously rejects; and a plugin can be awaited or returned from an
  async function, which never settled before. The registration error for an
  async watch factory reads
  `Plugin "<name>" needs a synchronous implementation on <platform>`.
- `@wearjs/plugin-motion`: with two accelerometer listeners on watchOS, the
  second received values scaled twice (1 g read as 96.17 m/s²). Each listener
  now gets its own scaled copy and the event is left unchanged.
- `@wearjs/wearx` and `@wearjs/ui`: a store subscriber, a `whenever`
  callback or a theme listener that throws no longer stops the ones after
  it, so the screen still renders. Every one runs, then the first error is
  thrown.
- `@wearjs/ui`: failures that went unreported are reported: a render the
  watchOS or Wear OS shell rejects (`drawing render <renderId>`), the
  rejection of an async handler (`handler on screen "<id>"`), and the
  rejection of an async `onEnter`, `onLeave`, `onPause` or `onResume`.
- `@wearjs/ui`: a hook that throws no longer leaves the runtime's stack
  apart from the shell's. `back` removes the screen even when its `onLeave`
  throws, `start()` runs `home`'s `onEnter` and every restored `onEnter`
  even when one throws, and a guard that throws blocks the navigation; each
  is reported with the screen id. A tree that cannot be serialized (two
  buttons with `primaryAction`) is reported as a failed render, as a
  throwing screen function is, instead of making `start()` or a `set`
  throw.
- `@wearjs/ui`: a restored stack runs the `canEnter` guard of each screen
  above `home` again and ends below the first one that blocks, redirects or
  throws. Guards were skipped on the grounds that their state was restored,
  which is not so for wearx stores.
- `@wearjs/ui`: the builders turn text props given as numbers (a `text`
  value, labels, units, list item ids) into strings, and a `progressRing`,
  `slider` or `stepper` value that is `NaN` or infinite into the low end of
  its range. watchOS dropped the whole frame on either.
- `@wearjs/plugin-phone-link` and `@wearjs/plugin-notifications`: a failed
  pull of queued messages or held actions is reported instead of being an
  unhandled rejection.
- `@wearjs/plugin-buttons`: when turning capture on fails, the failure is
  reported and `addListener` rejects without keeping the listener, so a
  later `addListener` asks for capture again; before, no later listener
  ever did.
- The inspector's header counts read "1 render", "1 error" and "1 warning"
  in the singular.
- Wear OS: each entry of a list at the top of a screen is its own item of
  the scrolling list, as each is its own row on watchOS, so the list scales
  and scrolls entries one by one and the saved scroll position counts them.
- Wear OS: a button is a full-width chip, Wear's control for an action with
  a text label, like the full-width button on watchOS; it was the round
  icon button, sized to its label. A long button label wraps to two lines
  and a long chip label ends in an ellipsis.
- Accessibility of the rendered screens: a section header (and, on Wear OS,
  the screen title) is announced as a heading, a metric's label, value and
  unit are read as one item, and the Wear OS progress ring reports its
  value. Wear OS shows a progress indicator until the script's first
  render, as watchOS does.
- watchOS: a destructive button takes the app theme's `critical` colour,
  as on Wear OS, instead of always the system red.
- watchOS: a selected chip is filled with the app theme's accent, as on
  Wear OS, instead of always the brand green.
- `wear dev --target watchos --device`: a command sent to the watch could be
  reported as not sent although the app had received it. The app deleted a
  command file as soon as it had read it, and `devicectl` looks a file up
  again after writing it. The app now delivers each file once and deletes it
  a few seconds later.
- `@wearjs/ui`: after a shell stopped a handler at its execution limit, the
  screen never updated again. The engines stop a script without running its
  `finally` blocks, which left the runtime waiting for a dispatch that would
  never end. The runtime now closes such a dispatch on the next timer tick
  or the next action, reports the error, and renders the state the handler
  left.
- The install steps (README, CLI README, the hint printed by `wear init`)
  list `@wearjs/wearx`, which `@wearjs/ui` needs as a peer.
- Documentation corrected where it disagreed with the code: wearx's README
  on what `set` changes, the health plugin's README on the starter app, and
  the mirror configuration type in `@wearjs/core`.
- The unused `docs:dev` and `docs:build` scripts and their ignore entries
  are removed; `pnpm lint` covers `docs/` and `examples/`.
- `wear build wearos` and `wear run wearos` failed with "./gradlew was not
  found on your PATH" once the project had Gradle wrapper scripts. A command
  given as a path is now looked up in the project.
- `@wearjs/ui`: guards that redirect to each other fail after 10 redirects,
  with the chain in the message, instead of overflowing the stack.
- watchOS shell: primary buttons and toggles use the theme accent. Wear OS
  shell: `text` roles map to type styles and `button` roles are honoured.
- `@wearjs/cli`: app names containing `&`, `<`, `>`, quotes, `:` or `#` now
  produce valid manifest, project, and Gradle files, and the watchOS
  Info.plist carries the app name as `CFBundleDisplayName`.
  `watchos.bundleId` and `wearos.applicationId` are validated, and an app id
  that is not a valid Android application id (for example one with a hyphen)
  fails with the setting to add.
- `@wearjs/cli`: the ES5 lowering in `sync` no longer breaks iteration. `for…of`
  over a `Set`, `Map`, or generator, spreading one (`[...set]`), and array
  destructuring from one were lowered as index loops over `.length`, so they
  silently produced nothing on both engines. The bundle now goes through the
  iterator protocol (tsc `downlevelIteration`), at a cost of roughly 8% in
  bundle size for the starter app.
- watchOS shell: the QuickJS shim re-anchors the engine's stack top on every
  evaluation (`JS_UpdateStackTop`). The shell runs JS on a serial dispatch
  queue, which does not pin work to one thread; when an evaluation landed on a
  different thread than the one that created the engine, the engine's
  stack-overflow check rejected it and every later call failed with
  "unknown js error".
- `@wearjs/wearx`: reading `store.computed.x` inside a screen now subscribes
  the screen to the store, as `select` does. A screen that rendered only from
  computed values never re-rendered when the store changed.
- `@wearjs/core`: the `registerPlugin` documentation showed async `import()`
  factories for `watchos` and `wearos`; those are rejected on Wear OS, where
  the implementation is resolved at registration. The docs now show
  synchronous watch factories.
- watchOS shell: the health sample timestamp is built as `Int64`. `Int` is 32
  bits on arm64_32 watches (models before Series 9 and Ultra 2), so converting
  epoch milliseconds to `Int` would have trapped on the first sample there.
- `@wearjs/cli`: `sync` now lowers the app bundle to ES5 (esbuild bundles at
  ES2017, then tsc finishes the lowering). Rhino 1.7.15 rejects ES2015
  default and destructured parameters at parse time with "missing formal
  parameter", even at `VERSION_ES6`; QuickJS executes ES5 identically.
  Found on the first live Wear OS emulator boot.
- Wear OS shell: `WearRuntime` now assigns itself to `RenderModel.runtime`,
  so Compose taps reach the JS handlers. Previously rendering worked
  one-way and every tap silently no-oped through the null reference.

### Security

- A Wear OS app ignores an intent for its activity whose extras throw when
  they are read, where reading the open request or a notification choice
  let the error through before. The log line names the error's class and
  none of the content. A Parcelable of a class the app does not have can
  make the read throw.
- The development channel of a debug build stops for the rest of the process
  after eight failed requests in a row (about a minute) or when the dev server
  answers that it no longer knows the app's session, where it retried without
  end and said hello again: an app no longer keeps calling an address its
  dev server has left. On Wear OS it also forgets the settings it read, so an
  activity created again in the same process has no channel; a launch from
  `wear dev` starts one again.
- `fetch` stops sending the `Authorization`, `Cookie` and
  `Proxy-Authorization` headers the script set once a redirect leaves the
  origin of the hop before it (scheme, host or port; host names compared
  without case on each platform). Before, only `Authorization` and `Cookie`
  were dropped, at another host only, and Wear OS compared host names with
  case.
- `fetch` refuses a URL, and a redirect's `Location`, with a backslash
  before its path or with a user name or password, on each platform and in
  the preview. The reasons are
  `URL has a backslash before its path` and
  `URL has a user name or password`. Parsers disagree on the host of such a
  URL, so the host the policy checked could differ from the one a
  connection reached.
- watchOS `fetch` gives up after 30 seconds without an answer or data, follows
  at most five redirects (`too many redirects` after that), and stops sending
  the `Authorization` and `Cookie` headers the script set once a redirect
  leaves the host of the hop before it, as the Wear OS shell does.
- A release build made in Xcode (Release configuration) or Android Studio
  (release variant) fails when the bundled script is a development bundle,
  with a message that says to run `wear sync` or `wear build --release`.
- The renderers log the path of a bundled image that fails to load in debug
  builds only.

- Wear OS: every engine context has a class shutter that hides all Java
  classes from scripts. Before, Rhino gave a caught error the Java exception
  behind it (`e.javaException`, `e.rhinoException`), a Java object that
  reached host APIs despite the safe standard scope.
- Deep recursion and deeply nested JSON no longer end the process. watchOS
  runs the engine on its own thread with a 4 MiB stack and sets QuickJS's
  stack limit to 3 MiB (never more than the thread has left), so a script
  gets a catchable `InternalError: stack overflow`. Wear OS bounds nested
  calls at 10,000 (Rhino's interpreter kept them on the heap) and reports
  running out of the thread's stack as a script error, with a new engine
  context, since Rhino can leave the old one refusing every evaluation.
- Wear OS: a notification choice reaches the script only from an intent that
  carries a per-install random secret, kept in the app's private
  preferences and compared in constant time. Another app could start the
  exported activity with forged choice extras.
- Wear OS: the development channel reads its server, token and client id
  from a file in the app's private storage, which `wear dev --target wearos`
  writes with `adb shell run-as` (debuggable builds only) before each launch
  and the app deletes once read, instead of from launch intent extras that
  any app could send.
- `fetch` reads at most 8 MB of a response body on both platforms; a larger
  body rejects with `response body exceeds the 8 MB fetch limit`.
- Script console output and the text of script errors reach logcat (Wear OS)
  and standard output (watchOS) in debug builds only.
- With `network.allow` set, `SignIn.signInWithWeb` refuses an authorization
  URL whose host the list does not allow.
- The watchOS privacy manifest declares system boot time (`35F9.1`, and
  `8FFB.1` with motion) and declares user defaults for notifications as well
  as storage; the companion iPhone app of `capabilities.phoneLink` gets its
  own manifest.
- The watchOS `Info.plist` has no App Transport Security exception; Debug
  builds use `Info-Debug.plist`, which XcodeGen derives from it with
  `NSAllowsLocalNetworking`.
- The Wear OS Gradle wrapper pins the SHA-256 checksum gradle.org publishes
  for the Gradle 8.7 distribution.
- The generated Wear OS `.gitignore` excludes `app/google-services.json`, and
  `wear doctor` warns (`google-services-tracked`) when git tracks it.
- The VS Code extension quotes every argument it passes through `cmd.exe` on
  Windows and refuses a device name or setting with characters that shell
  interprets.
- The CI and release workflows pin their actions to commit SHAs.
- `packages/cli/scripts/engine-currency.mjs` checks the bundled engines
  against their upstream releases: the vendored QuickJS against the releases
  on bellard.org (download page and Changelog, with the changes and the
  archive of each newer release in its report), the upstream archive of the
  vendored release against the checksum in PROVENANCE.md, and the pinned
  Rhino of the Wear OS fallback against Maven Central (a newer release of its
  line is a warning). A weekly workflow (`engine-currency.yml`, also started
  by hand) runs it and fails when the engine is behind or a record disagrees;
  the main CI job runs `--offline`, which compares `VERSION`, PROVENANCE.md,
  the Rhino pin and the `provenance.json` of the prebuilt Wear OS library.
  That file now records the QuickJS archive and its checksum
  (`quickjsArchive`); the libraries are unchanged.
- `wear dev --record` creates the recordings folder and each recording's
  folder for their owner only (mode 0700) and writes their files with mode
  0600; an existing recordings folder is set to 0700.
- `wear dev --target wearos` passes the server address, the device token and
  the client id to `adb shell run-as` on its standard input, so the token is
  no longer part of a command's arguments.
- `wear doctor` reports an Apple key (`.p8`) or certificate file (`.p12`)
  that git tracks as signing material (`signing-material-tracked`).
- The CI workflow builds a release artifact of each shell from the starter
  project and fails when any file of it holds text of the development
  channel, or when the Release watch app's `Info.plist` has an App Transport
  Security exception; the debug artifact must hold all of that text.
- The release workflow runs `engine-currency.mjs` against the upstream
  releases on the tagged commit before it publishes, and stops when the
  vendored QuickJS is behind, a record disagrees, or an upstream source
  cannot be read.

## [0.1.0-alpha.1] - 2026-07-05

First alpha tag; the npm publish did not complete, so this version is not on
the registry. Experimental: APIs will change before 0.1.0.
Runtime verified live on the watchOS 26.2 simulator; the generated Wear OS
project builds to an APK in CI.

### Added

- `@wearjs/core`: platform detection (watchos/wearos/dev), lazy plugin
  registry, and the JSON bridge protocol shared by both host shells.
- `@wearjs/ui`: Glance DSL (screen, text, metric, list, button,
  progressRing, spacer), reactive store, JS-owned navigation, and the
  render-tree schema v1 that every native renderer implements.
- `@wearjs/cli`: `wear init | add | sync | build | run | open | doctor`.
  `sync` bundles the app with esbuild into a single ES2017 file.
- watchOS shell: SwiftUI renderer + vendored QuickJS (watchOS has no
  WKWebView and no JavaScriptCore) behind a one-function C shim, with
  console/timers/fetch shims and the plugin bridge.
- Wear OS shell: Compose for Wear OS renderer + Rhino on a dedicated JS
  thread (Wear OS has no WebView), standalone-watch manifest.
- Plugins: `@wearjs/plugin-haptics` and `@wearjs/plugin-storage` with
  native handlers pre-registered in both shells and dev fallbacks.
