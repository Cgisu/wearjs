# Roadmap

wear.js is a runtime for smartwatch apps: one JavaScript codebase — logic
plus a declarative Glance UI — rendered natively on Apple watchOS (SwiftUI)
and Google Wear OS (Compose). The state and reactivity model is explicit by
design, so it runs on the most constrained engine we target.

## v0.1 (current)

- Core runtime, Glance DSL + render-tree schema v1, CLI with both shells
  (watchOS/QuickJS + SwiftUI, Wear OS/Rhino + Compose), haptics and storage
  plugins, dev fallbacks.
- Both shells verified live: watchOS 26.2 simulator and a Wear OS emulator
  run the same demo app end to end, including the full interaction
  round-trip (tap → handler → state → navigate → back).
- `wear run` drives simulators end to end (boot-if-needed, install, launch);
  phone-link and health plugins with live event streams; a shared brand
  design system across both renderers.

## v0.2 — maturing the authoring surface

The foundation (dual native rendering, engines, bridge, CLI loop, plugins)
is done. v0.2 grows the surface developers actually write against, and lands
before going public — a thin surface shouldn't ship wide.

A component is a **Glance** — a reusable unit, not a stateful instance. Its
API is **props** (typed inputs), **events** (`onX` callback props that
round-trip through the bridge), and **slots** (child-node arrays via `body`
on container components). There are no per-component methods or lifecycle —
imperative needs are declarative props or plugin calls, and lifecycle lives
at app and screen level (below).

1. **Theming + wearx** — `defineTheme` lets an app set its accent, palette,
   and type scale as semantic tokens that flow to both renderers (no raw
   hex/px in app code). **wearx** is the global state store: explicit,
   selector-based, with computed values, for cross-screen state beyond a
   single screen's `set`. ✅ Next: `wearx.whenever(selector, cb)` to run a
   side effect when a state slice changes.
2. **Schema v2 components** — the watch-appropriate set beyond today's seven
   nodes: `image`, `icon`, `toggle` ✅, `slider`, `stepper`, `chip`,
   `sectionHeader` ✅, `card`, `input`, `divider` ✅. Each lands schema → DSL →
   both renderers → generated docs in one commit.
3. **Glance components** — `defineGlance({ props, render })` for composable,
   reusable units, and a built-in **`W*`** component layer (`WScreen`,
   `WMetric`, `WList`, …) as the blessed authoring surface over the nodes.
   Components are stateless (props in, tree out); state stays in `wearx` or
   the screen. Views are plain builder calls, not markup.
4. **wear-router** ✅ — routes with params, navigation guards, and screen
   lifecycle over the existing screen stack; the platform back gesture keeps
   feeding the same stack. ✅ Stack params: `navigate(id, params)` carries data
   to the next screen (read via `ctx.params`), restored per frame on back — no
   more stashing hand-off data in global state. ✅ Screen lifecycle: a screen
   can be `{ render, onEnter, onLeave }` — `onEnter` fires on push (load the
   screen's data), `onLeave` on pop (tear it down). ✅ Typed routes:
   `defineApp<State, Routes>` compile-checks `navigate(id, params)` and types
   each screen's `ctx.params`; omit the routes map to stay untyped. ✅ Guards:
   `canEnter(ctx)` runs before a push and can allow, block, or redirect (with a
   type-checked target).
5. **App lifecycle** — `onResume` / `onPause` for the foreground and
   wrist-down transitions, alongside the existing `start` / `stop`.
6. **Docs generated from source** — the API/DSL reference is emitted from the
   TypeScript types and the render-tree schema so it cannot drift from the
   code; guide prose stays hand-written. Plus interactive examples and copy
   buttons throughout.
7. **Dev loop → create-wear → publish** — live reload of the bundled app
   completes `wear run`; `npm create wear@latest` scaffolds a pre-wired
   project; then publish the matured alpha.

### Opt-in native handlers (carried from v0.1 plugins)

- **phone-link** — wire the native `WCSession` / Data Layer handlers into the
  shells behind an opt-in flag (JS API + dev fallback already ship; contract
  in the package README).
- **health** — wire the native `HKAnchoredObjectQuery` / `MeasureClient`
  handlers behind the existing `capabilities.health` flag (synthetic sample
  source ships today; contract in the package README).

## v0.3+ — new targets & surfaces

- **Huawei Lite Wearable target** — compile the render tree to the JS+HML+CSS
  stack (the DSL was designed as a transpile source).
- **Complications & tiles from the DSL** — WidgetKit complication and
  ProtoLayout tile generated from a `glance()` declaration.
- **Engine adapters** — swap the Wear OS engine when measurements justify it;
  shared engine benchmarks in CI. The current choice is a pragmatic default,
  not a measured one, and swapping it lifts the ES5 bundle constraint and
  drops the lowering stage from `wear sync`.
- **Per-node animation hints** in the schema.
- **Always-on display states** and background refresh conventions.
- **Submission guides** — App Store / Play packaging and review docs per
  platform; watch-face complication marketplace guidance.

## Known architectural debts (tracked, not hidden)

- **Render diffing**: every state change re-serializes and repaints the
  full tree. Fine at glance scale; large lists need keyed diffing before
  the DSL grows list-heavy nodes.
- **Native-side testing** (largely paid down): both shells now ship on-device
  interaction tests that drive a real tap through the bridge to JS and back —
  a Compose test on Wear OS (`connectedDebugAndroidTest`) and an XCUITest on
  watchOS (`xcodebuild test`), plus JVM parser unit tests on Wear OS. All run
  in CI, and each interaction test provably catches a tap that never reaches
  JS (the class of bug — `model.runtime` wiring — that previously shipped).
  Remaining: Swift decoder unit tests for parity with the Kotlin parser tests.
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

## Non-goals

- Tizen Galaxy Watch (EOL platform).
- Owning pixels via canvas — native renderers keep platform semantics
  (crown/bezel scrolling, back gestures, type scales, battery behavior).
- Executing downloaded code on watchOS (bundled scripts only, per App
  Review).
