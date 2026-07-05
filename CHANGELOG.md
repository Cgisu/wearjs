# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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
