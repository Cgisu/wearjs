# Tempo

A run-tracking app in TypeScript: training plans with spoken steps, live pace and heart rate, laps, a
breathing exercise, and an optional account.

![Tempo's Run screen on the Apple Watch Series 12 simulator and on the Wear OS emulator](../../docs/assets/screenshots/tempo-run.png)

## Run it

From the root of the repository, in the browser preview:

```sh
pnpm install
pnpm build
pnpm tempo:dev
```

On a simulator, an emulator or a watch, from a copy of this folder outside the repository:

```sh
npm install
npx wear add watchos
npx wear run watchos
```

Use `wearos` in place of `watchos` for Wear OS. A build for a physical Apple Watch needs
`watchos.teamId`. [SETUP.md](SETUP.md) covers that, the sign-in providers and the server.

## What it shows

| Part                                                                                                            | File                              |
| --------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| [Typed routes, guards and lifecycle](../../docs/guide/app-model.md#typed-routes)                                | `app/app.ts`                      |
| [Stores](../../docs/guide/state.md)                                                                             | `app/stores.ts`, `app/breathe.ts` |
| [A theme changed at run time](../../docs/guide/screens.md#themes)                                               | `app/theme.ts`                    |
| [Workouts and heart rate](../../docs/guide/plugins.md#health)                                                   | `app/coach.ts`                    |
| [Speech](../../docs/guide/plugins.md#speech) and [haptics](../../docs/guide/plugins.md#haptics)                 | `app/voice.ts`                    |
| [Sessions](../../docs/guide/plugins.md#sessions)                                                                | `app/breathe.ts`                  |
| [Sign-in](../../docs/guide/plugins.md#sign-in) and [secure storage](../../docs/guide/plugins.md#secure-storage) | `app/account.ts`                  |
| The build's name, version and capabilities                                                                      | `app/build.ts`                    |
| [Plugin errors](../../docs/guide/plugins.md#handling-plugin-errors)                                             | `app/errors.ts`                   |

Distance is estimated from the step count, at a stride of 1 m. The app does not use location. A run
shorter than a minute is not saved to the health records. The heart rate is shown during a run and on
Today, and is not kept with the finished runs.

Accounts are optional in a build as well: with `capabilities.signIn` off, the app has no Account
section and sends nothing to a server
([A build without accounts](SETUP.md#a-build-without-accounts)).

The app runs without any of these features: when a capability is off, a permission is refused or the
hardware is missing, the screen says so.
