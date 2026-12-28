---
layout: home
title: wear.js
titleTemplate: A JavaScript runtime for smartwatch apps
---

<div class="hero">

# A JavaScript runtime for smartwatch apps

<div class="intro">

An app's logic and screens are JavaScript or TypeScript. wear.js draws the screens with SwiftUI on Apple Watch and with Compose on Wear OS.

```sh
npm create wear@next my-app
```

<div class="actions">

[Get started<AppIcon name="arrow-right" />](guide/getting-started.md){.go}
[Tutorial](guide/tutorial.md){.go .second}

</div>
</div>
</div>

<LiveApp>

<<< @/example/app.ts

<<< @/example/app.scenario.ts

<<< @/example/wear.config.json

</LiveApp>

This app runs in the page. Tap "Add a cup" on a watch. The browser draws an approximation; a watch uses its own controls.

## What you work with

<div class="tiles">
<div class="tile wide">

### Plugins for the watch's hardware

Each one is a package with a typed API, its native code for each watch, and a replacement for the browser and for tests.

<PluginLinks />

</div>
<div class="tile">

### An inspector beside the app

`wear dev` lists each tap, plugin call and request. The list here shows the taps and renders of the app above.

<EventList />

</div>
<div class="tile">

### Release builds

One command makes the signed file that a store takes. You upload it yourself.

```sh
npx wear build watchos --release
npx wear build wearos --release
```

</div>
<div class="tile wide">

### Tests without a watch

A scenario taps through the app on Node, once for each watch, and checks what the app drew. This is what `wear test` prints for `app.scenario.ts` above.

```text
pass  app/app.scenario.ts  watchOS  a tap adds a cup
pass  app/app.scenario.ts  Wear OS  a tap adds a cup
2 passed
```

</div>
</div>

<div class="tempo">
<div>

## Tempo, a complete example

A run tracker in TypeScript with a coach, a breathing exercise and a weekly goal. It uses the health, speech, haptics, sessions, storage and sign-in plugins.

[Read its source<AppIcon name="arrow-right" />](../examples/tempo/README.md){.more}

</div>
<div class="shots">
  <img src="./assets/home/apple-today.webp" width="602" height="669" alt="Tempo's start screen on an Apple Watch: a ring at 62% of the week's goal.">
  <img src="./assets/home/wear-run.webp" width="595" height="595" alt="Tempo's Run screen on a Wear OS watch: pace 5:42 per kilometer, heart rate 148.">
  <img src="./assets/home/apple-breathe.webp" width="602" height="669" alt="Tempo's breathing exercise on an Apple Watch.">
</div>
</div>

## Find your way

<div class="cards">
<NavCard to="/guide/getting-started" icon="play" title="Getting started">From an empty folder to an app on a watch.</NavCard>
<NavCard to="/guide/tutorial" icon="graduation-cap" title="Tutorial">A workout tracker in seven steps.</NavCard>
<NavCard to="/guide/screens" icon="layout-template" title="Building screens">Every part a screen can hold, and themes.</NavCard>
<NavCard to="/guide/plugins" icon="plug" title="Plugins">Haptics, health, storage and more.</NavCard>
<NavCard to="/guide/shipping" icon="package" title="Shipping">Icons, signing and the files the stores take.</NavCard>
<NavCard to="/guide/troubleshooting" icon="wrench" title="Troubleshooting">Look up a message and find its fix.</NavCard>
</div>

## Supported watches

| Watch           | System             | Screens drawn with  |
| --------------- | ------------------ | ------------------- |
| Apple Watch     | watchOS 9 or later | SwiftUI             |
| Wear OS watches | Wear OS 3 or later | Compose for Wear OS |

The packages are on npm as an alpha, under the tag `next`, and some parts are unfinished. Each page of the guide says what exists, and the [roadmap](../ROADMAP.md) lists what has to be true before 1.0.
