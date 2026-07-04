# Roadmap

wear.js measures itself against the frameworks it draws from — Capacitor
(runtime/CLI/plugins), Ionic (UI layer), React Native/Flutter (declarative
native rendering) — translated to watch-class devices.

## v0.1 (current)

- Core runtime, Glance DSL + render-tree schema v1, CLI with both shells
  (watchOS/QuickJS + SwiftUI, Wear OS/Rhino + Compose), haptics and storage
  plugins, dev fallbacks.

## v0.2

1. **Huawei Lite Wearable target** — compile the Glance render tree to the
   JS+HML+CSS stack (the DSL was designed as a transpile source).
2. **Health & sensors plugin** — HealthKit workout sessions / Health
   Services exercise API; heart-rate stream as bridge events.
3. **Phone-link plugin** — WatchConnectivity / Data Layer MessageClient with
   one message API.
4. **Complications & tiles from the DSL** — WidgetKit complication and
   ProtoLayout tile generated from a `glance()` declaration.
5. **Dev loop** — `wear run` driving simulators (xcrun simctl / adb),
   dev-build live reload of the bundled app.
6. **create-wear starter** — `npm create wear@latest` with TS, bundler, and
   plugins pre-wired.
7. **Documentation site** — VitePress guides (get-started, DSL reference
   generated from the schema, per-platform guides, plugin authoring),
   extending what the package READMEs cover today.

## Known architectural debts (tracked, not hidden)

- **watchOS JS scheduling**: QuickJS currently evaluates on the main
  thread; the Wear OS shell already runs JS on a dedicated thread. Move
  watchOS evaluation to a serial queue with main-thread hops only for
  UI/model updates.
- **Bridge call timeouts**: a native handler that never completes leaves a
  pending promise forever. Add an optional per-call timeout with a typed
  error.
- **Render diffing**: every state change re-serializes and repaints the
  full tree. Fine at glance scale; large lists need keyed diffing before
  the DSL grows list-heavy nodes.
- **No native-side unit tests**: shell logic (bridge parsing, storage
  handlers) is verified by compilation and JS-side contract tests only.

## v0.3+

- Engine adapters: QuickJS via NDK (or Hermes) replacing Rhino when
  measurements justify it; shared engine benchmarks in CI — the
  Rhino-first choice is a pragmatic default, not a measured one yet.
- Render-tree schema v2: forms/inputs, images, per-node animation hints.
- Always-on display states and background refresh conventions.
- Watch-face complications marketplace guides; App Store / Play submission
  documentation per platform.

## Non-goals

- Tizen Galaxy Watch (EOL platform).
- Owning pixels via canvas — native renderers keep platform semantics
  (crown/bezel scrolling, back gestures, type scales, battery behavior).
- Executing downloaded code on watchOS (bundled scripts only, per App
  Review).
