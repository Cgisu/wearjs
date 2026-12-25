# Setting up Tempo

## Capabilities, accounts and the server

`wear.config.json` turns on `capabilities.health`, `capabilities.speech`, `capabilities.sessions`, `capabilities.signIn` and `capabilities.secureStorage`; `capabilities.haptics` and `capabilities.storage` are on by default and are listed to show what the app uses. [Capabilities](../../docs/guide/plugins.md#capabilities) lists what each one adds to the generated projects.

**Apple Developer team.** Set `watchos.teamId` before building for a watch: HealthKit and Sign in with Apple are entitlements, which only a signed build carries. See [Running on an Apple Watch](../../docs/guide/getting-started.md#running-on-an-apple-watch).

```json wear.config.json fragment
{ "watchos": { "teamId": "ABCDE12345" } }
```

**Health.** `watchos.healthShareUsageDescription` and `watchos.healthUpdateUsageDescription` are the texts of the watchOS permission prompt. Both stores ask what health data the app handles; see [Health data on the stores](../../docs/guide/security.md#health-data-on-the-stores).

**Speech.** No store setup. On watchOS the voice plays at the media volume, also in Silent mode; the settings screen turns it off.

**Sessions.** `watchos.sessionType` is `mindfulness`, the extended runtime session type for a breathing exercise that App Review expects; it keeps the exercise running in front with the wrist down for up to an hour. `wearos.sessionDescription` is the text Google Play reviews for the foreground service. See [Sessions](../../docs/guide/plugins.md#sessions).

**Sign in with Apple (watchOS).** `watchos.signInWithApple` adds the entitlement. The App ID of the watch app (`com.example.tempo.watchkitapp`, from `appId`) needs the Sign in with Apple capability in the Apple Developer account; with automatic signing, building once from Xcode signed in to the team adds it.

**Google accounts (Wear OS).** Create an OAuth client of the type web application for your server in the Google Cloud console and put its client id in `SERVER.googleServerClientId` in `app/account.ts`. The server checks that the ID token's audience is that client id.

**Web sign-in.** Put your provider's authorization endpoint and the app's client id in `SERVER.web`. Register `com.example.tempo:/oauth` as the redirect URI for watchOS, and `https://wear.googleapis.com/3p_auth/com.example.tempo` for Wear OS, where the page opens on the phone.

**The server.** `SERVER.sessionUrl` receives each credential, verifies it as [Verifying a sign-in on the server](../../docs/guide/plugins.md#verifying-a-sign-in-on-the-server) describes, and answers with `{ session, name }`; `SERVER.runsUrl` receives finished runs with the session as a bearer token. Put the server's host in `network.allow` in place of `api.example.com` ([network policy](../../docs/guide/configuration.md#network-policy)).

**Secure storage.** No store setup. The session is kept in the Keychain on watchOS and under an Android Keystore key on Wear OS, never in a store or in app state.

`wear doctor` reports one warning for this project, `health-needs-team`, because `watchos.teamId` is left out of the tracked configuration; set it as above to build for a watch.

### A build without accounts

Accounts need a server of your own. For a build without one, set `capabilities.signIn` and `capabilities.secureStorage` to `false`, remove `watchos.signInWithApple`, and remove `@wearjs/plugin-sign-in` and `@wearjs/plugin-secure-storage` from `package.json`. `app/build.ts` reads the capability when the app is bundled: Settings then has no Account section, no route leads to a sign-in, and the app sends nothing to a server. The Privacy screen in Settings follows it. Leave `network.allow` as it is: the app makes no request, and without a host in the list a release build may reach any. `app/account.ts` loads the plugins with `import()` in a `try`, so the bundle builds without their packages; `npm run typecheck` still looks for their types.

## In the browser preview

The [browser preview](../../docs/guide/developer-tools.md#wear-dev) runs the plugins' development fallbacks: the workout starts, permissions are granted, speech is silent, a session starts, and a sign-in succeeds at once. The fallback of the health plugin sends no samples of its own; the inspector's Bridge view sends heart-rate and step samples, so the pace, the distance and the heart rate move. The preview has no server: a sign-in there keeps a session marked as not verified, and runs are not sent.

## When a feature is missing

Every plugin call can fail: the capability is off in a build, the watch lacks the hardware, the user refused a permission. None of these stops a run or a breathing exercise, and the screen says what is missing.

- `Health.checkPermissions()` decides whether Today reads the latest heart rate; before the first run it says the heart rate shows after it. `Health.requestPermissions` resolves with the metrics that were `granted`. Without `heartRate` the run shows `--`; without `steps` it has no distance, pace or laps. When the workout cannot start, the clock and the plan still run, and a note on the run screen says why. Without a step count a step measured in meters ends when Lap is pressed, and a note says so.
- `Speech.getAvailability()` decides whether the coach speaks and plays cues. A `speak` that fails with one of the failures of the plugin's `SPEECH_FAILURES` table (no engine, no voice, no audio output) turns the voice off, and Plan and Settings say so.
- `Sessions.start` that rejects leaves the exercise running while the screen is on; the note follows `error.code`: `DISABLED` (off in this build), `UNAVAILABLE` (the watch keeps no session), or another failure. A session the watch ends (`ended` with `left`, `expired`, `system` or `error`) ends the exercise with a note.
- A vibration that fails with `DISABLED` adds a note under the Haptics toggle.
- `SignIn.getAvailability()` decides which sign-in buttons are shown. A failed sign-in is read against `SIGN_IN_FAILURES`: a closed sheet shows nothing, Sign in with Apple that is not set up and an unreachable phone each show a line.
- A call to a plugin whose capability is off rejects with the code `DISABLED`. `app/errors.ts` reads it, and the app shows the feature as off.

## Tests

Inside the repository, `npx vitest run --project examples` runs the unit tests, `npx vitest run --project docs` bundles the app for each shell and drives it, and `pnpm typecheck` checks its types.

A test in the repository bundles the app for each shell, runs each bundle on an engine without `Proxy`, and drives a coached run, a breathing session and an accent change with every plugin answering, then the same screens with every plugin turned off.
