# Chrome Web Store listing

The text and answers for the Chrome Web Store item of the wear.js DevTools
extension, and where the images come from. The fenced blocks are pasted into
the developer dashboard as they are; `listing.spec.ts` checks the summary
against the store limit and against the manifest.

## Name

The store takes the name from the manifest (`name` in
`src/build/manifest.ts`).

```text
wear.js Inspector
```

## Summary

The manifest `description`, at most 132 characters.

```text
Inspect wear.js smartwatch apps in DevTools: screen tree, state, navigation, plugin calls, logs and performance.
```

## Category

The primary category, chosen from the dashboard's list: the one for
developer tools.

Language: English.

## Detailed description

```text
wear.js is a JavaScript runtime for smartwatch apps. It runs on Apple watchOS and Google Wear OS. During development, the app also runs in a browser page served by the wear dev command, and its runtime reports what it does to the developer tools.

This extension adds a wear.js panel to Chrome DevTools. It shows the same inspector as the wear dev page, for the tab whose DevTools is open. On a page without a wear.js app, the panel says so and links to the guide.

Panels:

- Activity: what the app did, in one list: taps, plugin calls, requests, plugin events, console output and errors, each with its result and duration. Filters choose a kind or the problems, a search box finds text, and a line opens its details, which can be copied. On a wear dev page, stack frames point at the source files and open them in the editor.
- Screen: the outline of the latest render, with each node's props. On a wear dev page, selecting a node outlines it in the preview and a click in the preview can pick a node; a node's action (tap, select, change) can be sent to the app. A filter box narrows the outline, and a mark shows nodes that a renderer will not draw as written or that have no accessible label.
- State: the app state and each named store, with the changed keys and a timeline of changes with diffs. A value can be edited and an earlier snapshot restored.
- Navigation: the screen stack with its parameters and the history of changes. It can go back or open a screen with JSON parameters.
- Simulate: makes a plugin call fail, and sends ready-made sensor events (a heart rate ramp, a short walk, steps, button presses and more) and custom events, to try the app's handlers without a watch.
- Performance: render counts, payload size and render time as charts, with warnings for large payloads, slow renders and slow plugin calls.

On a wear dev page that lists apps running on a watch, simulator or emulator, the panel can follow one of them, as the page does. A session can be saved to a file and opened again later, with the app's data left out unless you include it.

The panel follows the DevTools light or dark theme.

Privacy: the extension requests no permissions. It reads only the inspected tab, only while its DevTools window is open, and only through the DevTools API. It has no content scripts and no background worker, loads no remote code, collects no data and sends nothing over the network itself; on a wear dev page it asks the page to make the requests the page's own inspector makes to its local dev server. A session is written to a file only when you save it, and a file is read only when you open it.

wear.js is released under the MIT license.
```

## Graphic assets

`pnpm store:screenshots` (from the repository root, after `pnpm build`)
writes these files into `e2e/.store/`, which git ignores:

| Store item           | Size       | File                                                               |
| -------------------- | ---------- | ------------------------------------------------------------------ |
| Store icon           | 128 x 128  | `icons/chrome-icon-128.png` (96 x 96 artwork, 16 px clear padding) |
| Screenshots (1 to 5) | 1280 x 800 | `chrome/light/01-activity.png` … `05-performance.png`              |
| Small promo tile     | 440 x 280  | `promo/small-promo-tile-440x280.png`                               |
| Marquee promo tile   | 1400 x 560 | not made; optional                                                 |

The screenshots show the extension's panel page, built from
`packages/chrome-extension/dist` and served with its extension-page policy,
inspecting `examples/tempo` in `wear dev`: Activity with an error and its
stack, Screen with a selected node, State with the timeline of the `run`
store, Simulate with the heart rate ramp running, and Performance.
`chrome/dark/` holds the same views in the dark theme, and `dev-page/` the
`wear dev` page with the preview beside the inspector. Images have square
corners and no padding. The promo tile is drawn from
`store/promo-tile.html`.

## Privacy practices

### Single purpose

```text
Inspect wear.js smartwatch apps running in the inspected tab from a DevTools panel: their screen tree, state, navigation, plugin calls, logs and render performance.
```

### Permission justification

The dashboard asks for a justification per permission the manifest declares.
The manifest declares none, so there is nothing to justify; this is the
answer wherever a free-text field asks:

```text
None. The manifest requests no permissions and no host permissions, and declares no content scripts and no background service worker. The panel reads the inspected tab only through chrome.devtools.inspectedWindow, while DevTools is open.
```

### Remote code

Answer: "No, I am not using remote code." Every script is in the package,
and extension pages keep the default policy `script-src 'self'`.

### Data use

Data types collected: none of the checkboxes.

The panel shows the inspected app's own events (render trees, state, plugin
calls, logs) inside DevTools. They stay in the panel's memory, are not sent
anywhere, and are gone when DevTools closes, unless the developer saves the
session to a file of their choice with Save.

Certifications: each statement the dashboard shows, including compliance
with the limited use policy, holds for an item that collects no user data;
check them all.

### Privacy policy

Not required, because the item handles no user data. The text below is for
a page on the documentation site once its domain is chosen; the dashboard
field stays empty until then.

```text
wear.js Inspector (Chrome extension): privacy policy

The wear.js Inspector extension does not collect, store or transmit personal data or any other data.

It requests no browser permissions. It runs only inside Chrome DevTools, for the tab whose DevTools is open, and reads that tab only while DevTools is open. What it shows (the render tree, state, navigation, plugin calls, logs and performance figures of a wear.js app in development) stays in the memory of the DevTools panel and is discarded when DevTools closes. When you save a session, it is written to a file you choose on your computer, and nowhere else; a file is read only when you open it.

The extension makes no network requests of its own, loads no remote code and contains no analytics or advertising. On a page served by the wear.js development server, it asks that page to make the requests the page's own inspector makes to that local server.

The only link that leaves the panel is the link to the wear.js developer tools guide, opened in a new tab when you click it.

Questions: open an issue in the wear.js repository.
```

## Code review notes

- The package is the zip that `pnpm --filter @wearjs/chrome-extension build`
  writes (`dist/wearjs-devtools-extension.zip`).
- `devtools-page.js` and `panel.js` are esbuild bundles that are not
  minified. `inspector.js` is the `@wearjs/devtools` build, which Vite
  minifies; it is not obfuscated, and its source is `packages/devtools`.
- The manifest `version` is derived from `package.json` (`0.1.0-alpha.1`
  becomes `0.1.0.1001`); `version_name` keeps the original string.

## Open decisions

| Decision                         | Notes                                                                                                                                                      |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Store name                       | The manifest says `wear.js Inspector`; the alternative is `wear.js DevTools`. Changing it is one line in `src/build/manifest.ts` and the Name block above. |
| Developer account                | A one-time registration, with the trader or non-trader declaration.                                                                                        |
| Public home for the privacy text | The documentation site, once its domain is chosen.                                                                                                         |
| Minified inspector               | Ship `inspector.js` unminified for review, which needs a build option in `@wearjs/devtools`, or keep the minified build.                                   |
| Public repository                | The description, the privacy text and the panel's guide link refer to the repository, which has to be public before submission.                            |
| Screenshot choice                | The store takes up to five; the set is Activity, Screen, State, Simulate, Performance. Navigation is not captured.                                         |
