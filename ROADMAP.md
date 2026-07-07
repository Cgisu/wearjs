# Roadmap

wear.js measures itself against the frameworks it draws from — Capacitor
(runtime/CLI/plugins), Ionic (UI layer), React Native/Flutter (declarative
native rendering) — translated to watch-class devices.

## v0.1 (current)

- Core runtime, Glance DSL + render-tree schema v1, CLI with both shells
  (watchOS/QuickJS + SwiftUI, Wear OS/Rhino + Compose), haptics and storage
  plugins, dev fallbacks.
- Both shells verified live: watchOS 26.2 simulator and a Wear OS emulator
  run the same demo app end to end, including the full interaction
  round-trip (tap → handler → state → navigate → back).

## v0.2

1. **Dev loop** — `wear run` driving simulators (xcrun simctl / adb):
   boot-if-needed, install, launch ✅; dev-build live reload of the bundled
   app is the remaining half. First because every other item's verification
   runs through it — both v0.1 shell defects were found only by hand-driving
   the emulator.
2. **Phone-link plugin** ✅ — `@wearjs/plugin-phone-link` ships the JS API
   and dev fallback (`send` / `updateContext` / `isReachable` + events) over
   WatchConnectivity and the Wear OS Data Layer. A plugin, not core: apps
   that never talk to the phone should not carry the glue. Remaining: wire
   the native `WCSession` / Data Layer handlers into the shells behind an
   opt-in flag (contract documented in the package README).
3. **Health & sensors plugin** ✅ — `@wearjs/plugin-health` ships the JS API
   and dev fallback: `requestPermissions`, heart-rate/steps/energy sample
   streams, and workout sessions over HealthKit and Health Services.
   Remaining: the native `HKAnchoredObjectQuery` / `MeasureClient` handlers
   behind an opt-in flag (contract in the package README).
4. **Huawei Lite Wearable target** — compile the Glance render tree to the
   JS+HML+CSS stack (the DSL was designed as a transpile source).
5. **Complications & tiles from the DSL** — WidgetKit complication and
   ProtoLayout tile generated from a `glance()` declaration.
6. **create-wear starter** — `npm create wear@latest` with TS, bundler, and
   plugins pre-wired.
7. **Documentation site** — VitePress guides (get-started, DSL reference
   generated from the schema, per-platform guides, plugin authoring),
   extending what the package READMEs cover today.

## Known architectural debts (tracked, not hidden)

- **Render diffing**: every state change re-serializes and repaints the
  full tree. Fine at glance scale; large lists need keyed diffing before
  the DSL grows list-heavy nodes.
- **No native-side unit tests**: shell logic (bridge parsing, storage
  handlers) is verified by compilation and JS-side contract tests only.
  This debt has already bitten once: the Wear OS shell shipped with its
  action wiring unset (`model.runtime` never assigned), so taps silently
  never reached JS — exactly the class of defect a native test catches.
- **Renderer visual parity**: mostly paid — both renderers now share one
  brand design system (green accent, metric stat tile with large value +
  unit, progress ring with a centered label, consistent spacing and type).
  Remaining: richer node treatments as the schema grows (v2 forms/images),
  and closer-to-mockup polish without flattening each platform's native
  feel (Wear chips, watchOS crown scrolling).

Paid since first written: watchOS JS now runs on a dedicated serial queue
(main thread only for UI/haptics), bridge calls support an opt-in
timeout with a typed error, and the app bundle is lowered to ES5
(esbuild, then tsc) because Rhino 1.7.15 rejects ES2015 parameter syntax
at parse time.

## v0.3+

- Engine adapters: QuickJS via NDK (or Hermes) replacing Rhino when
  measurements justify it; shared engine benchmarks in CI — the
  Rhino-first choice is a pragmatic default, not a measured one yet.
  Replacing Rhino also lifts the ES5 bundle constraint, dropping the tsc
  lowering stage from `wear sync`.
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
