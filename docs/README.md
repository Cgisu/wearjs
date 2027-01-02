# wear.js guide

This guide takes a reader who has not seen the project to a working watch app, and then covers what the current code offers. The packages are on npm. Each page says plainly what exists. [ROADMAP.md](../ROADMAP.md) lists what is planned.

## Start

Create a project, build one complete app, and learn how an app is put together.

| Page                                             | What it covers                                                                                                |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| [Getting started](guide/getting-started.md)      | What wear.js is, requirements, install, `wear init`, `wear dev`, sync, run, and running on an Apple Watch.    |
| [Tutorial: a workout tracker](guide/tutorial.md) | One complete app, built from an empty folder in seven steps.                                                  |
| [The app model](guide/app-model.md)              | `defineApp`, screens, navigation with parameters, typed routes, guards, lifecycle, and when a render happens. |

## Build

Screens, state, and the configuration.

| Page                                    | What it covers                                                            |
| --------------------------------------- | ------------------------------------------------------------------------- |
| [Building screens](guide/screens.md)    | The node types and the `W*` components, `defineGlance`, and themes.       |
| [State with wearx](guide/state.md)      | Stores, `select`, computed values, actions, `whenever`, and named stores. |
| [Configuration](guide/configuration.md) | The keys of `wear.config.json`, the network policy, and the JSON Schema.  |

## Plugins

The hardware and the services of the watch, one package for each.

| Page                                               | What it covers                                                                               |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| [Overview](guide/plugins.md)                       | What a plugin is, its errors, events and permissions, and the capabilities that turn one on. |
| [Haptics](plugins/haptics.md)                      | Six vibrations for a tap, a success or a failure.                                            |
| [Storage](plugins/storage.md)                      | String values that stay after the app closes.                                                |
| [Health](plugins/health.md)                        | Heart rate, steps, energy, daily totals, and workouts.                                       |
| [Motion](plugins/motion.md)                        | The accelerometer, the gyroscope, steps and altitude.                                        |
| [Location](plugins/location.md)                    | The position of the watch, once or as it changes.                                            |
| [Notifications](plugins/notifications.md)          | Local notifications with buttons, repeats, and push.                                         |
| [Widgets](plugins/widgets.md)                      | Values of the app on the watch face, in the Smart Stack and as tiles.                        |
| [Sessions](plugins/sessions.md)                    | A timer or an exercise that goes on with the wrist down.                                     |
| [Speech](plugins/speech.md)                        | Spoken text and short cue sounds.                                                            |
| [Buttons](plugins/buttons.md)                      | The multifunction buttons of a Wear OS watch.                                                |
| [Phone link](plugins/phone-link.md)                | Messages and shared state with a phone app.                                                  |
| [Secure storage](plugins/secure-storage.md)        | Values in the keystore of the platform.                                                      |
| [Sign-in](plugins/sign-in.md)                      | Platform accounts, saved passwords and web sign-in, and what the server verifies.            |
| [Attestation](plugins/attestation.md)              | Evidence for a server that a request comes from the genuine app.                             |
| [Writing a native plugin](guide/native-plugins.md) | The JavaScript and the native side, project settings, the bridge, and plugin packages.       |

## Tools

See what a running app does, on this computer and on a watch, and test it.

| Page                                                      | What it covers                                                                              |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| [Developer tools](guide/developer-tools.md)               | The page of `wear dev` and its inspector, simulated sensors, and session files.             |
| [Device sessions](guide/device-sessions.md)               | The same tools for an app on a simulator, an emulator or a watch.                           |
| [Testing](guide/testing.md)                               | Scenarios that drive the app on Node, `launch()` in a test runner, and `wear test`.         |
| [Debugging](guide/debugging.md)                           | Recording a device session, replaying it under Node's debugger, and what a recording keeps. |
| [Chrome extension](guide/chrome-extension.md)             | The inspector as a panel of Chrome's DevTools.                                              |
| [Visual Studio Code extension](guide/vscode-extension.md) | The preview beside the code, devices, diagnostics, quick fixes, and watch logs.             |

## Ship

What a store build needs, and what the runtime enforces and costs.

| Page                                               | What it covers                                                                                          |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| [Shipping](guide/shipping.md)                      | Version, build, icon, the privacy manifest, `wear build --release`, and signing.                        |
| [Security](guide/security.md)                      | What the runtime enforces, what stays with the author, and the configuration review in `wear doctor`.   |
| [Performance](guide/performance.md)                | What the shells measure, the measure build and its scripts, the budgets for 1.0, and reference numbers. |
| [What the watch engines support](guide/engines.md) | The bundle pipeline, syntax and run-time APIs, globals, and execution limits.                           |
| [Troubleshooting](guide/troubleshooting.md)        | The messages the CLI, the runtime, and the shells produce, and what to do.                              |

## Example apps

The finished tutorial app is [`examples/workouts`](../examples/workouts/README.md).

[`examples/tempo`](../examples/tempo/README.md), the showcase app, is a complete app in TypeScript: typed routes, guards, screen lifecycle, a theme the user changes while the app runs, wearx stores with computed values, node keys, and the health, speech, haptics, sessions, storage, sign-in, and secure-storage plugins behind their capabilities, with a guest mode and a fallback for every feature a watch can lack.

## References

The references are generated from the code, so the guide links to them instead of repeating them.

- [Render-tree reference](../packages/ui/REFERENCE.md): every node, prop, color, and role, generated from the schema the native renderers implement.
- [CLI reference](../packages/cli/REFERENCE.md#commands): every command and option, and [every `wear.config.json` key](../packages/cli/REFERENCE.md#wearconfigjson).
- JavaScript API reference: what the entry point of each package exports, with its signature and its comment, generated from the TypeScript sources: [`@wearjs/core`](api/core.md), [`@wearjs/ui`](api/ui.md), [`@wearjs/wearx`](api/wearx.md), [`@wearjs/testing`](api/testing.md), [`@wearjs/plugin-attestation`](api/plugin-attestation.md), [`@wearjs/plugin-buttons`](api/plugin-buttons.md), [`@wearjs/plugin-haptics`](api/plugin-haptics.md), [`@wearjs/plugin-health`](api/plugin-health.md), [`@wearjs/plugin-location`](api/plugin-location.md), [`@wearjs/plugin-motion`](api/plugin-motion.md), [`@wearjs/plugin-notifications`](api/plugin-notifications.md), [`@wearjs/plugin-phone-link`](api/plugin-phone-link.md), [`@wearjs/plugin-secure-storage`](api/plugin-secure-storage.md), [`@wearjs/plugin-sessions`](api/plugin-sessions.md), [`@wearjs/plugin-sign-in`](api/plugin-sign-in.md), [`@wearjs/plugin-speech`](api/plugin-speech.md), [`@wearjs/plugin-storage`](api/plugin-storage.md), and [`@wearjs/plugin-widgets`](api/plugin-widgets.md).

`pnpm reference` regenerates all of them, and a test fails when one is out of date.

[`@wearjs/preview`](../packages/preview/REFERENCE.md), [`@wearjs/devtools`](../packages/devtools/REFERENCE.md) and [each plugin](guide/native-plugins.md#native-contracts-of-the-built-in-plugins) have a reference of their own, written by hand. [SECURITY.md](../SECURITY.md) describes the security model.

## How the examples are kept true

The guide is plain Markdown, and a test reads it. `npx vitest run --project docs` runs `docs/api-reference.spec.ts`, which compares the pages under `docs/api/` with what `docs/api-reference.ts` generates, and `docs/guide.spec.ts`, which

- runs every `js` block whose first line is `// run`, with the developer-tools hook off and the plugins' development fallbacks, and checks that it renders payloads that pass `validatePayload` (a block may end with `// expect: <screen title>`). Other `js`, `ts`, and `swift` blocks are fragments and are not run;
- runs the [tutorial](guide/tutorial.md) step by step, checks that the last step equals the files of `examples/workouts`, and drives the finished app through its flow;
- bundles `examples/workouts` with the CLI's own `syncProject` (bundle, minify) and runs the result in a `vm` context with the bridge of the Wear OS shell;
- bundles `examples/tempo` for each shell the same way and drives each bundle through a coached run, a breathing session and an accent change with every plugin answering, and through the same screens with every plugin turned off;
- checks that every relative link and anchor resolves, that every command and flag the guide shows after `wear` exists in the CLI, that every `wear.config.json` key it mentions is in the configuration spec, that every `wear.config.json` block passes the CLI's validation, that every `payload` block passes `validatePayload`, and that every quoted message appears in the sources.

The site at `docs/.vitepress/` draws the same Markdown. `docs/site.spec.ts` checks its parts, `docs/site-build.spec.ts` builds it and checks that every link between its pages and to their sections exists and that no page loads anything from another host, and `docs/home-example.spec.ts` that the example of the home page (`docs/example/`) passes its scenario, once the packages are built; `pnpm test:e2e docs-site` drives the built site in a browser. `pnpm docs:dev` serves it while a page is written. Run one build of the site at a time: two share the folder `docs/.vitepress/.temp/` and disturb each other.

The unit tests beside the sources of `examples/tempo` run in a test project of their own, `npx vitest run --project examples`, and `pnpm typecheck` checks its types.

The tables of the first sections are the site's menu: a second-level heading is a group, a row is a page, and its second column is the page's description.

Code fences carry these markers in their info string: `// run` on the first line of a runnable block, `file=<path>` for a tutorial file, `wear.config.json` (with `fragment` for a partial one) for a configuration block, `payload` for a render payload, and `message` (with `external` for another tool's text) for a quoted message.
