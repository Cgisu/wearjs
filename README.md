<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo/wearjs-logo-dark.svg">
    <img src="docs/assets/logo/wearjs-logo-light.svg" alt="wear.js logo" width="96" height="96">
  </picture>
</p>

<h1 align="center">wear.js</h1>

<p align="center">A JavaScript runtime for smartwatch apps.</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@wearjs/core"><img src="https://img.shields.io/npm/v/@wearjs/core?color=15803f&amp;label=npm" alt="Version on npm"></a>
  <a href="https://github.com/Cgisu/wearjs/actions/workflows/ci.yml?query=branch%3Amain"><img src="https://github.com/Cgisu/wearjs/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI on main"></a>
  <a href="LICENSE"><img src="https://img.shields.io/npm/l/@wearjs/core?color=15803f" alt="MIT license"></a>
</p>

<p align="center">
  <a href="https://wearjs.dev/guide/getting-started">Getting started</a> ·
  <a href="https://wearjs.dev">Documentation</a> ·
  <a href="examples">Examples</a> ·
  <a href="ROADMAP.md">Roadmap</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

<p align="center">
  <img src="docs/assets/screenshots/tempo-run.png" alt="The Run screen of the Tempo example on Apple Watch (left) and Wear OS (right)." width="560">
</p>

Apps are written in JavaScript or TypeScript with a declarative UI. wear.js runs
them in an embedded engine and draws the UI with SwiftUI on watchOS and Compose
on Wear OS. Plugins give access to device APIs.

## Getting started

Requires Node.js 22 or later.

```sh
npm create wear my-app
cd my-app
npm run dev
```

`npm run dev` serves a browser preview. To run the app on a simulator or an emulator:

```sh
npx wear run watchos
npx wear run wearos
```

See [Getting started](https://wearjs.dev/guide/getting-started) for the platform toolchains,
existing projects and physical watches, and [Shipping](https://wearjs.dev/guide/shipping) for
store builds.

## Example

```js
import { defineApp, WButton, WMetric, WScreen } from '@wearjs/ui'

const app = defineApp({
  state: { cups: 0 },
  screens: {
    home: ({ state, set }) =>
      WScreen({
        title: 'Water',
        body: [
          WMetric({ label: 'Today', value: state.cups, unit: 'cups' }),
          WButton({ label: 'Add', onTap: () => set({ cups: state.cups + 1 }) }),
        ],
      }),
  },
})

app.start()
```

[Tempo](examples/tempo) is a complete run-tracking app. [Workouts](examples/workouts) is
the app of the [tutorial](https://wearjs.dev/guide/tutorial).

## Platforms

| Platform    | UI                  | Engine  |
| ----------- | ------------------- | ------- |
| watchOS 10+ | SwiftUI             | QuickJS |
| Wear OS 3+  | Compose for Wear OS | QuickJS |

Huawei Lite Wearable is planned after 1.0.

## Packages

| Package                                        | Description                                  |
| ---------------------------------------------- | -------------------------------------------- |
| [`@wearjs/core`](packages/core)                | Runtime, plugin registry and native bridge   |
| [`@wearjs/ui`](packages/ui)                    | UI components, app model, navigation, themes |
| [`@wearjs/wearx`](packages/wearx)              | State management                             |
| [`@wearjs/cli`](packages/cli)                  | The `wear` command                           |
| [`@wearjs/testing`](packages/testing)          | App tests on Node                            |
| [`@wearjs/preview`](packages/preview)          | Browser preview                              |
| [`@wearjs/devtools`](packages/devtools)        | Inspector                                    |
| [`create-wear`](packages/create-wear)          | Project starter                              |
| [Chrome extension](packages/chrome-extension)  | Inspector panel in Chrome DevTools           |
| [VS Code extension](packages/vscode-extension) | Commands, devices and preview in the editor  |

### Plugins

| Plugin                                              | Description                                   |
| --------------------------------------------------- | --------------------------------------------- |
| [`attestation`](packages/plugins/attestation)       | App and device attestation                    |
| [`buttons`](packages/plugins/buttons)               | Hardware buttons (Wear OS)                    |
| [`haptics`](packages/plugins/haptics)               | Haptic feedback                               |
| [`health`](packages/plugins/health)                 | Heart rate and workouts                       |
| [`location`](packages/plugins/location)             | Position                                      |
| [`motion`](packages/plugins/motion)                 | Accelerometer, gyroscope, steps and altitude  |
| [`notifications`](packages/plugins/notifications)   | Local notifications                           |
| [`phone-link`](packages/plugins/phone-link)         | Messages to and from the paired phone         |
| [`secure-storage`](packages/plugins/secure-storage) | Keychain and Android Keystore                 |
| [`sessions`](packages/plugins/sessions)             | Long-running sessions                         |
| [`sign-in`](packages/plugins/sign-in)               | Sign in with Apple, Credential Manager, OAuth |
| [`speech`](packages/plugins/speech)                 | Speech and cue sounds                         |
| [`storage`](packages/plugins/storage)               | Key-value storage                             |
| [`widgets`](packages/plugins/widgets)               | Watch face widgets, Smart Stack and tiles     |

Plugins are published as `@wearjs/plugin-<name>`.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Report security issues as described in
[SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)

<sub>Apple Watch and watchOS are trademarks of Apple Inc. Wear OS and Android are trademarks of Google LLC.</sub>
