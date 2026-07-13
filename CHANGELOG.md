# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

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
  lane. watchOS gained XCUITest support in the Xcode 26 toolchain, so the
  interaction coverage that previously existed only on Wear OS now covers both
  renderers.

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

### Fixed

- `@wearjs/cli`: `sync` now lowers the app bundle to ES5 (esbuild bundles at
  ES2017, then tsc finishes the lowering). Rhino 1.7.15 rejects ES2015
  default and destructured parameters at parse time with "missing formal
  parameter", even at `VERSION_ES6`; QuickJS executes ES5 identically.
  Found on the first live Wear OS emulator boot.
- Wear OS shell: `WearRuntime` now assigns itself to `RenderModel.runtime`,
  so Compose taps reach the JS handlers. Previously rendering worked
  one-way and every tap silently no-oped through the null reference.

## [0.1.0-alpha.1] - 2026-07-05

First public alpha. Experimental: APIs will change before 0.1.0.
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
