# @wearjs/chrome-extension

The wear.js inspector as a panel in the browser's own DevTools, for any tab
whose page exposes the developer-tools hook (`globalThis.__WEAR_DEVTOOLS__`):
a page served by `wear dev`, or a documentation page with a live example. The
panel runs the same UI as `@wearjs/devtools` (Tree, State, Navigation, Bridge,
Console, Performance). On a `wear dev` page it also does what the page's own
inspector does: stack frames are mapped to source files, a project frame opens
the editor, and a device session the page lists can be followed. A session
can be saved to a file and a saved one opened, also from the panel's empty
page.

This package is private: it is built and loaded unpacked, and not published to
npm.

## Build

```sh
pnpm install
pnpm --filter @wearjs/chrome-extension build
```

The build needs the inspector build (`@wearjs/devtools`, built first by the
root `pnpm build`) and fails with a message when it is missing. It writes:

- `dist/`: the unpacked extension (`manifest.json`, pages, scripts, stylesheets, icons).
- `dist/wearjs-devtools-extension.zip`: the same files as a zip, the store upload format.

The icons are generated during the build, so no binary file is tracked: the
wear.js mark, a "w." in the brand green on a dark rounded tile. The 128 px icon
is the store icon, 96 px of artwork inside 16 px of transparent padding; the
16, 32 and 48 px icons fill their canvas. The
manifest `version` is derived from `package.json`: a version needs one to four
integers, so `0.1.0-alpha.1` becomes `0.1.0.1001` (alpha 1000+n, beta 2000+n,
rc 3000+n, release 4000) and the original string is kept as `version_name`.

## Store listing

`store/listing.md` is the Chrome Web Store kit: the name, the summary (the
manifest `description`, checked by `store/listing.spec.ts`), the detailed
description, the privacy practices answers, the privacy policy text to host
later, and the open decisions. The images come from the browser-check harness:

```sh
pnpm build
pnpm store:screenshots
```

It writes the 1280 x 800 screenshots of the panel (light and dark), the
440 x 280 promo tile drawn from `store/promo-tile.html`, and copies of the
built icons into `e2e/.store/`, which git ignores.

## Load it in Chrome

1. Open `chrome://extensions` and turn on Developer mode.
2. Choose Load unpacked and select `packages/chrome-extension/dist`.
3. Open a page with a wear.js app (for example `wear dev`), open DevTools and
   choose the `wear.js` panel.

`pnpm test:e2e:chrome-devtools` loads the built extension unpacked into a
headless Chrome, through the DevTools protocol's `Extensions.loadUnpacked`,
and drives the panel in that browser's own DevTools on a `wear dev` page
(`e2e/README.md`, "Chrome DevTools check").

## What it can read

- Only the tab whose DevTools is open, and only while DevTools is open.
- Only through `chrome.devtools.inspectedWindow.eval`. The manifest declares no
  `permissions`, no `host_permissions`, no content scripts, no background
  service worker and loads no remote code. Extension pages keep the default
  Content Security Policy (`script-src 'self'`).
- Page side, it adds one global, `__wearDevtoolsBridge`. It reads
  `__WEAR_DEVTOOLS__` (events, commands) and, when present, `__WEAR_PAGE__`
  (highlight and pick in the preview, mapping stack frames, opening the
  editor) and `__WEAR_DEV_SESSIONS__` (the device sessions a `wear dev` page
  lists and their relay routes). Nothing else on the page is touched.
- It makes no network request of its own. On a `wear dev` page, the page
  makes the requests its own inspector makes, to its own dev server: mapping
  positions, opening a file in the editor, and the event stream and commands
  of a followed device session. The routes and their token stay in the page.
- Save and Open use the browser's download and file chooser; a file is read
  only when the developer chooses it, and written only when they save.

## How it works

The panel installs a small bridge in the page. The bridge subscribes to the
hook (replaying its buffered events once) and queues events, up to 2000; the
oldest are dropped first and the panel logs how many. The panel polls the queue
about every 250 ms while events arrive and about every second when idle or when
the page has no hook, and sends commands with `__WEAR_DEVTOOLS__.send`. A page
navigation resets the session and installs the bridge again. Until the first
event arrives the panel says "No wear.js app on this page. Open a page served by
wear dev." with a link to the developer tools guide (built from the `repository`
of `package.json`), instead of the inspector. After three polls in a row without
the hook, counted from a navigation, the explanation comes back; the inspector
shows again when an app appears.

`inspectedWindow.eval` returns JSON values, and its documentation does not say
that it waits for a promise, so the page's answers to the panel's questions
(the source positions of frames, the outcome of opening the editor) wait in
the bridge and come back with the next poll, which the panel asks for at once. A question without an answer
within 15 seconds counts as none.

While a `wear dev` page lists device sessions (`__WEAR_DEV_SESSIONS__`), a
Target selector above the inspector lists them as the page labels them. The
choice is the panel's own: the bridge drops what it queued, stops reading the
hook and opens the session's event stream in the page (buffered events first);
commands go to the session's command route, and frames are mapped through the
script the session's latest `hello` names. When the app on the device starts
its script again (the session's `connectedAt` changes), the panel starts over
and reads the session from its start; when the session is gone, it returns to
the page's app and says so. Highlight and pick act only while the page shows
the same target as the panel.

The panel follows the DevTools theme: `chrome.devtools.panels.themeName` when it
opens, then `chrome.devtools.panels.setThemeChangeHandler` while it is open.

## Relation to the dev page

`wear dev` mounts the inspector inside its own page, next to the preview. The
extension runs the same UI in DevTools instead; the preview highlight and pick
features work in both because the dev page exposes `__WEAR_PAGE__`. Both can be
open at once: each reads the hook independently.

## Layout

| Path                   | Role                                                                                            |
| ---------------------- | ----------------------------------------------------------------------------------------------- |
| `src/adapter.ts`       | The `HostAdapter`, with the extension API injected                                              |
| `src/bridge.ts`        | The page-side code and the expressions the adapter evaluates                                    |
| `src/panel.ts`         | Panel entry: waits for events, then mounts the inspector; the target selector and session files |
| `src/devtools-page.ts` | DevTools page entry: creates the panel                                                          |
| `src/build/`           | Manifest, icons, zip writer and the build function                                              |
| `store/`               | Store listing kit and the promo tile template                                                   |
| `scripts/build.mjs`    | Command-line entry for the build                                                                |
