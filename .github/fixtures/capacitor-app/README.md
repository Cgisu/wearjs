# Capacitor phone app fixture

A phone app built with Capacitor 9 that talks to a wear.js watch app through
`@wearjs/plugin-phone-link/phone`. `src/app.ts` makes the calls a phone app
makes (`send`, `transfer`, `updateContext`, `isReachable` and the three
events); `www/` is the app's page.

```sh
pnpm build
.github/fixtures/capacitor-app/build.sh <folder>
```

`build.sh` packs `@wearjs/core` and `@wearjs/plugin-phone-link`, installs
them in a copy of the fixture in `<folder>` as a phone app installs them from
npm, checks `src/` with `tsc`, adds the iOS and Android projects with the
Capacitor CLI, checks that it registered the plugin (`PhoneLink`) in the iOS and Android projects,
adds `WearPhoneLink.shared.activate()` to the iOS app delegate, and builds the Android app (`assembleDebug`) and the iOS app (`xcodebuild`,
unsigned). The Capacitor CLI needs Node 24 or later; the packages of this
repository need Node 22. `npx cap sync` rewrites the plugin's
`Package.swift` in `node_modules` to the Capacitor package it installed, so
the Swift packages resolve without a download.
