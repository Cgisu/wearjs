# Tempo

Tempo is the showcase app of wear.js, in TypeScript. Today shows the week's running goal and the latest heart rate; a plan of timed and measured steps coaches a run with a step clock, spoken steps and laps, and a Lap button; a breathing exercise draws a ring that follows the breath; the settings change the accent while the app runs. An optional account sends each finished run to the app's server; without one the app is used as a guest.

![Tempo's Run screen in the Apple Watch and the Wear OS skins of the browser preview](../../docs/assets/screenshots/tempo-hero.png)

It shows how the parts of wear.js fit together in one app. The [tutorial](../../docs/guide/tutorial.md) and [`examples/workouts`](../workouts/README.md) introduce them one at a time.

| Part                                                                  | Where it is used                                                                                                                                                                                                                                         |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Typed routes](../../docs/guide/app-model.md#typed-routes)            | `Routes` in `app/app.ts`: the plan, the run and the summary receive their parameters; `navigate` is checked by `tsc`.                                                                                                                                    |
| [Guards](../../docs/guide/app-model.md#lifecycle-hooks-and-guards)    | `account` sends a guest to `signIn`; `summary` sends an unknown run id to `history`.                                                                                                                                                                     |
| [Lifecycle](../../docs/guide/app-model.md#lifecycle-hooks-and-guards) | `home`'s `onEnter` loads what an earlier launch saved; `run` starts the run in `onEnter` and keeps it in `onLeave` when the system back gesture leaves it; `breathe` ends the exercise in `onLeave`; `onResume` rechecks the account and the heart rate. |
| [wearx stores](../../docs/guide/state.md)                             | `app/stores.ts`: the run in progress with its computed elapsed time, distance, pace, laps and plan step; the history, the latest heart rate, the settings and the account. `app/breathe.ts`: the breathing exercise and its phase.                       |
| [Theme](../../docs/guide/screens.md#themes)                           | `app/theme.ts`: the palette, and the accent the Settings screen applies with `defineTheme` while the app runs.                                                                                                                                           |
| [Keys](../../docs/guide/screens.md#keys)                              | The nodes below a note that comes and goes (a refused permission, a feature that is off) carry a `key`, so their handlers keep their ids.                                                                                                                |
| [Health](../../docs/guide/plugins.md#health)                          | `app/coach.ts`: a running workout, which also keeps the app running with the wrist down, heart-rate and step samples, and the latest heart rate for Today.                                                                                               |
| [Speech](../../docs/guide/plugins.md#speech)                          | `app/voice.ts`: a cue and a sentence for each plan step and each lap, and the word of each breath phase, at the voice speed of the settings.                                                                                                             |
| [Haptics](../../docs/guide/plugins.md#haptics)                        | `app/voice.ts`: a vibration with each cue and each breath phase, when the Haptics setting is on.                                                                                                                                                         |
| [Sessions](../../docs/guide/plugins.md#sessions)                      | `app/breathe.ts`: a session for the breathing exercise, which keeps it running with the wrist down.                                                                                                                                                      |
| [Storage](../../docs/guide/plugins.md#storage)                        | `app/stores.ts`: the last 20 runs and the settings.                                                                                                                                                                                                      |
| [Sign-in](../../docs/guide/plugins.md#sign-in)                        | `app/account.ts`: the platform's own sign-in and a web sign-in, a guest mode, the credential exchanged for a session at the app's server.                                                                                                                |
| [Secure storage](../../docs/guide/plugins.md#secure-storage)          | `app/account.ts`: the session the server returned.                                                                                                                                                                                                       |

Distance is estimated from the step count at a stride of 1 m, because the health plugin streams heart rate, steps and energy, not distance. Location is not used: it runs only while the app is in front, and no coordinates are kept. The watch shows the user's own metrics and nothing else personal; the name a sign-in returns is not shown.

## Screens

| Screen   | What it shows                                                                                                                                                         |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Today    | The week goal (5 km, from the runs since Monday) as a ring with its caption, the latest heart rate, Train (Easy run, Intervals, Breathe) and You (History, Settings). |
| Plan     | The steps of the chosen plan, the Spoken cues toggle, and Start, the screen's primary action (Double Tap on watchOS, the first multifunction button on Wear OS).      |
| Run      | Pace, heart rate, a ring with the step clock, `Step n of m · next: …`, Lap (the primary action) and End run.                                                          |
| Summary  | Distance, time, the laps with their pace, where the run went (`Kept on this watch.` for a guest), and Done.                                                           |
| Breathe  | A ring that fills while breathing in, stays full while holding and empties while breathing out; the breaths a minute; Minutes; Calm, Focus and Sleep; Begin.          |
| Settings | Accent (Lime, Coral, Sky, Violet), Spoken cues, Haptics, Voice speed, and the account row that leads to the sign-in screen or to the account.                         |
| History  | The finished runs; each opens its summary.                                                                                                                            |
| Sign in  | The platform's sign-in, the web sign-in, and Continue as guest.                                                                                                       |
| Account  | How the user signed in, and Sign out.                                                                                                                                 |

A run shorter than a minute ends its workout with `save: false` (`MIN_SAVED_WORKOUT_MS` in `app/coach.ts`), so trying the app on a watch leaves nothing in the user's health records; the run is still kept in the history.

## Files

| File                      | Role                                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------------ |
| `app/app.ts`              | The routes and the nine screens                                                            |
| `app/stores.ts`           | The wearx stores and what is saved between launches                                        |
| `app/coach.ts`            | The run: workout, samples, clock, laps, the spoken steps and laps; Today's heart rate      |
| `app/breathe.ts`          | The breathing exercise: its store, the session, the phase cues                             |
| `app/voice.ts`            | Speech and haptics behind availability checks and the settings                             |
| `app/account.ts`          | Sign-in, the session in secure storage, and sending a run; `SERVER` holds the placeholders |
| `app/plans.ts`            | The training plans and where a run is in its plan                                          |
| `app/breath.ts`           | The breathing patterns and where a session is in its breath                                |
| `app/run-math.ts`         | Distance, pace, laps, and the week                                                         |
| `app/format.ts`           | Text for the screen and the voice                                                          |
| `app/errors.ts`           | Reading the codes and messages plugin calls reject with                                    |
| `app/theme.ts`            | The palette and the accents                                                                |
| `app/*.spec.ts`           | Unit tests of the pure logic                                                               |
| `wear.config.json`        | The project configuration, with each capability the app uses                               |
| `tsconfig.json`           | What `npm run typecheck` checks; the tests are left out                                    |
| `tsconfig.workspace.json` | The same check inside this repository, against the packages' sources                       |
| `package.json`            | Dependencies, named as a project outside the repository would                              |

## When a feature is missing

Every plugin call can fail: the capability is off in a build, the watch lacks the hardware, the user refused a permission. None of these stops a run or a breathing exercise, and the screen says what is missing.

- `Health.checkPermissions()` decides whether Today reads the latest heart rate; before the first run it says the heart rate shows after it. `Health.requestPermissions` resolves with the metrics that were `granted`. Without `heartRate` the run shows `--`; without `steps` it has no distance, pace or laps. When the workout cannot start, the clock and the plan still run, and a note on the run screen says why. Without a step count a step measured in meters ends when Lap is pressed, and a note says so.
- `Speech.getAvailability()` decides whether the coach speaks and plays cues. A `speak` that fails with one of the plugin's `SPEECH_MESSAGES` (no engine, no voice, no audio output) turns the voice off, and Plan and Settings say so.
- `Sessions.start` that rejects leaves the exercise running while the screen is on; the note follows `error.code`: `DISABLED` (off in this build), `UNAVAILABLE` (the watch keeps no session), or another failure. A session the watch ends (`ended` with `left`, `expired`, `system` or `error`) ends the exercise with a note.
- A vibration that fails with `DISABLED` adds a note under the Haptics toggle.
- `SignIn.getAvailability()` decides which sign-in buttons are shown. A failed sign-in is read against `SIGN_IN_MESSAGES`: a closed sheet shows nothing, Sign in with Apple that is not set up and an unreachable phone each show a line.
- A call to a plugin whose capability is off rejects with the code `DISABLED`. `app/errors.ts` reads it, and the app shows the feature as off.

A test in the repository bundles the app for both shells, runs each bundle on an engine without `Proxy`, and drives a coached run, a breathing session and an accent change with every plugin answering, then the same screens with every plugin turned off.

## Run it

The packages are not on npm yet, so `npm install` in this folder cannot resolve them. Inside the repository, `npx jest --selectProjects examples` runs the unit tests, `npx jest --selectProjects docs` bundles the app for both shells and drives it, and `pnpm typecheck` checks its types. From the root of the repository, after `pnpm build`, `pnpm tempo:dev` runs the app in the browser preview from a temporary copy. In a project that has the packages installed:

```sh
npx wear dev
```

The [browser preview](../../docs/guide/developer-tools.md#wear-dev) runs the plugins' development fallbacks: the workout starts, permissions are granted, speech is silent, a session starts, and a sign-in succeeds at once. The fallback of the health plugin sends no samples of its own; the inspector's Bridge view sends heart-rate and step samples, so the pace, the distance and the heart rate move. The preview has no server: a sign-in there keeps a session marked as not verified, and runs are not sent.

On a watch:

```sh
npx wear add watchos
npx wear add wearos
npx wear run watchos
npx wear run wearos
```

`wear doctor` reports one warning for this project, `health-needs-team`, because `watchos.teamId` is left out of the tracked configuration; set it as below to build for a watch.

## Setup for each capability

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

## The screenshots

The images of the repository's README are made from this app: `pnpm readme:screenshots` at the root of the repository, after `pnpm build`, runs `wear dev` on a copy of it, drives it into a run in progress, a week goal, a breathing session in the middle of a phase and the Coral accent, and writes each screen in the Apple Watch and the Wear OS skins of the preview to `docs/assets/screenshots/`. Run it again after a change that alters how the app looks, and commit the images with the change.
