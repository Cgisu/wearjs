---
layout: home
title: wear.js

hero:
  name: wear.js
  text: A JavaScript runtime for smartwatch apps.
  tagline: An app's logic and screens are JavaScript or TypeScript. The shells draw the screens with SwiftUI on watchOS and with Compose on Wear OS.
  actions:
    - theme: brand
      text: Getting started
      link: /guide/getting-started
    - theme: alt
      text: Tutorial
      link: /guide/tutorial
    - theme: alt
      text: API reference
      link: /api/core

features:
  - title: Screens and navigation
    details: An app is JavaScript or TypeScript. defineApp holds the screens, typed routes, guards, and the screen lifecycle; the UI is declared with Glance.
    link: /guide/app-model
    linkText: The app model
  - title: State
    details: wearx is an explicit store with computed values, actions, and whenever. It does not use Proxy.
    link: /guide/state
    linkText: State with wearx
  - title: Plugins
    details: Haptics, storage, health, phone link, notifications, and more, each behind a capability in wear.config.json, and a way to write a native plugin.
    link: /guide/plugins
    linkText: Plugins
  - title: Developer tools
    details: wear dev serves a preview with an inspector. A device session can be recorded and replayed under Node's debugger, and scenarios run the app on Node.
    link: /guide/developer-tools
    linkText: Developer tools
---

## Start a project

<div class="start">
<div>

`create-wear` makes the project, installs the packages and generates the native projects of the watches you choose. `npm run dev` opens the app in a browser preview with the inspector beside it.

```sh
npm create wear@next my-app
cd my-app
npm run dev
```

</div>
<div>

```ts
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

</div>
</div>

## How it runs

The watches give apps no web view and no general-purpose JavaScript engine, so each shell embeds one (QuickJS) and runs the app's bundle in it. The script describes its screens as a tree of nodes; the shell draws each node with the platform's own control, and taps and plugin answers come back to the script as events.

<div class="screens">
  <figure>
    <img src="./assets/screenshots/tempo-run.png" alt="Run on the Apple Watch simulator and on the Wear OS emulator: pace 5:43 and 5:42 per kilometer, heart rate 148 bpm.">
    <figcaption>Run</figcaption>
  </figure>
  <figure>
    <img src="./assets/screenshots/tempo-breathe.png" alt="Breathe on the Apple Watch simulator and on the Wear OS emulator: the ring filling during the phase In, 6 breaths a minute.">
    <figcaption>Breathe</figcaption>
  </figure>
  <figure>
    <img src="./assets/screenshots/tempo-settings.png" alt="Settings on the Apple Watch simulator and on the Wear OS emulator, with the Coral accent chosen among Lime, Coral, Sky and Violet.">
    <figcaption>Settings</figcaption>
  </figure>
</div>

These are [Tempo](../examples/tempo/README.md), the showcase app; its source is in the repository, and the [tutorial](guide/tutorial.md) builds a smaller app from an empty folder.

## Status

The packages are on npm as an alpha, under the tag `next`, and some parts are unfinished; each page of the guide says what exists and what remains, and the [roadmap](../ROADMAP.md) lists what has to be true before 1.0.
