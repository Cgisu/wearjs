# Run Coach

A run coach for the watch, in TypeScript. The runner picks a plan, and the coach times its steps, speaks each step and each lap, shows time, distance, pace and heart rate, and keeps the finished runs. An optional account sends each run to the app's server; without one the app is used as a guest.

It shows how the parts of wear.js fit together in one app. The [tutorial](../../docs/guide/tutorial.md) and [`examples/workouts`](../workouts/README.md) introduce them one at a time.

| Part                                                                  | Where it is used                                                                                                                                                                            |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Typed routes](../../docs/guide/app-model.md#typed-routes)            | `Routes` in `app/app.ts`: the plan, the run and the summary receive their parameters; `navigate` is checked by `tsc`.                                                                       |
| [Guards](../../docs/guide/app-model.md#lifecycle-hooks-and-guards)    | `account` sends a guest to `signIn`; `summary` sends an unknown run id to `history`.                                                                                                        |
| [Lifecycle](../../docs/guide/app-model.md#lifecycle-hooks-and-guards) | `home`'s `onEnter` loads what an earlier launch saved; `run` starts the run in `onEnter` and keeps it in `onLeave` when the system back gesture leaves it; `onResume` rechecks the account. |
| [wearx stores](../../docs/guide/state.md)                             | `app/stores.ts`: the run in progress with its computed elapsed time, distance, pace, laps and plan step; the history, the settings and the account.                                         |
| [Theme](../../docs/guide/screens.md#themes)                           | `app/theme.ts`.                                                                                                                                                                             |
| [Health](../../docs/guide/plugins.md#health)                          | `app/coach.ts`: a running workout, which also keeps the app running with the wrist down, and heart-rate and step samples.                                                                   |
| [Speech](../../docs/guide/plugins.md#speech)                          | `app/voice.ts`: a cue and a sentence for each plan step and each lap.                                                                                                                       |
| [Haptics](../../docs/guide/plugins.md#haptics)                        | `app/voice.ts`: a vibration with each cue.                                                                                                                                                  |
| [Storage](../../docs/guide/plugins.md#storage)                        | `app/stores.ts`: the last 20 runs and the settings.                                                                                                                                         |
| [Sign-in](../../docs/guide/plugins.md#sign-in)                        | `app/account.ts`: the platform's own sign-in and a web sign-in, a guest mode, the credential exchanged for a session at the app's server.                                                   |
| [Secure storage](../../docs/guide/plugins.md#secure-storage)          | `app/account.ts`: the session the server returned.                                                                                                                                          |

Distance is estimated from the step count and a stride length set on the watch, because the health plugin streams heart rate, steps and energy, not distance. Location is not used: it runs only while the app is in front.

## Files

| File                      | Role                                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------------ |
| `app/app.ts`              | The routes and the eight screens                                                           |
| `app/stores.ts`           | The wearx stores and what is saved between launches                                        |
| `app/coach.ts`            | The run: workout, samples, clock, and the spoken steps and laps                            |
| `app/voice.ts`            | Speech and haptics behind availability checks                                              |
| `app/account.ts`          | Sign-in, the session in secure storage, and sending a run; `SERVER` holds the placeholders |
| `app/plans.ts`            | The training plans and where a run is in its plan                                          |
| `app/run-math.ts`         | Distance, pace, and laps                                                                   |
| `app/format.ts`           | Text for the screen and the voice                                                          |
| `app/errors.ts`           | Reading the messages plugin calls reject with                                              |
| `app/theme.ts`            | The semantic colors                                                                        |
| `app/*.spec.ts`           | Unit tests of the pure logic                                                               |
| `wear.config.json`        | The project configuration, with each capability the app uses                               |
| `tsconfig.json`           | What `npm run typecheck` checks; the tests are left out                                    |
| `tsconfig.workspace.json` | The same check inside this repository, against the packages' sources                       |
| `package.json`            | Dependencies, named as a project outside the repository would                              |

## When a feature is missing

Every plugin call can fail: the capability is off in a build, the watch lacks the hardware, the user refused a permission. None of these stops a run.

- `Health.requestPermissions` resolves with the metrics that were `granted`. Without `heartRate` the run shows `--`; without `steps` it has no distance, pace or laps. When the workout cannot start, the clock and the plan still run, and a note on the run screen says why.
- `Speech.getAvailability()` decides whether the coach speaks and plays cues. A `speak` that fails with one of the plugin's `SPEECH_MESSAGES` (no engine, no voice, no audio output) turns the voice off for the rest of the run.
- `SignIn.getAvailability()` decides which sign-in buttons are shown. A failed sign-in is read against `SIGN_IN_MESSAGES`: a closed sheet shows nothing, Sign in with Apple that is not set up and an unreachable phone each show a line.
- A call to a plugin whose capability is off fails with `<Plugin> is disabled: …`. `app/errors.ts` recognizes it, and the app hides that feature.

A test in the repository bundles the app for both shells, runs each bundle on an engine without `Proxy`, and drives a run twice: once with every plugin answering, once with every plugin turned off.

## Run it

The packages are not on npm yet, so `npm install` in this folder cannot resolve them. Inside the repository, `npx jest --selectProjects examples` runs the unit tests, `npx jest --selectProjects docs` bundles the app for both shells and drives it, and `pnpm typecheck` checks its types. In a project that has the packages installed:

```sh
npx wear dev
```

The [browser preview](../../docs/guide/developer-tools.md#wear-dev) runs the plugins' development fallbacks: the workout starts, permissions are granted, speech is silent, and a sign-in succeeds at once. The fallback of the health plugin sends no samples, so the clock and the plan move and the distance stays at zero. The preview has no server: a sign-in there keeps a session marked as not verified, and runs are not sent.

On a watch:

```sh
npx wear add watchos
npx wear add wearos
npx wear run watchos
npx wear run wearos
```

## Setup for each capability

`wear.config.json` turns on `capabilities.health`, `capabilities.speech`, `capabilities.signIn` and `capabilities.secureStorage`; `capabilities.haptics` and `capabilities.storage` are on by default and are listed to show what the app uses. [Capabilities](../../docs/guide/plugins.md#capabilities) lists what each one adds to the generated projects.

**Apple Developer team.** Set `watchos.teamId` before building for a watch: HealthKit and Sign in with Apple are entitlements, which only a signed build carries. `wear doctor` warns until it is set. See [Running on an Apple Watch](../../docs/guide/getting-started.md#running-on-an-apple-watch).

```json wear.config.json fragment
{ "watchos": { "teamId": "ABCDE12345" } }
```

**Health.** `watchos.healthShareUsageDescription` and `watchos.healthUpdateUsageDescription` are the texts of the watchOS permission prompt. Both stores ask what health data the app handles; see [Health data on the stores](../../docs/guide/security.md#health-data-on-the-stores).

**Speech.** No store setup. On watchOS the voice plays at the media volume, also in Silent mode; the settings screen turns it off.

**Sign in with Apple (watchOS).** `watchos.signInWithApple` adds the entitlement. The App ID of the watch app (`com.example.runcoach.watchkitapp`, from `appId`) needs the Sign in with Apple capability in the Apple Developer account; with automatic signing, building once from Xcode signed in to the team adds it.

**Google accounts (Wear OS).** Create an OAuth client of the type web application for your server in the Google Cloud console and put its client id in `SERVER.googleServerClientId` in `app/account.ts`. The server checks that the ID token's audience is that client id.

**Web sign-in.** Put your provider's authorization endpoint and the app's client id in `SERVER.web`. Register `com.example.runcoach:/oauth` as the redirect URI for watchOS, and `https://wear.googleapis.com/3p_auth/com.example.runcoach` for Wear OS, where the page opens on the phone.

**The server.** `SERVER.sessionUrl` receives each credential, verifies it as [Verifying a sign-in on the server](../../docs/guide/plugins.md#verifying-a-sign-in-on-the-server) describes, and answers with `{ session, name }`; `SERVER.runsUrl` receives finished runs with the session as a bearer token. Put the server's host in `network.allow` in place of `api.example.com` ([network policy](../../docs/guide/configuration.md#network-policy)).

**Secure storage.** No store setup. The session is kept in the Keychain on watchOS and under an Android Keystore key on Wear OS, never in a store or in app state.
