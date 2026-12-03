# Browser end-to-end checks

The DOM code of this repository has no unit tests (jest runs without a DOM):
`packages/preview/src/{dom,page}.ts`, the Vue inspector in
`packages/devtools/src/ui`, the Chrome extension's panel and the client that
`wear dev` bundles. These checks run it in a real headless Chrome, driven over
the DevTools protocol with Node's built-in `WebSocket` and `fetch`. There are
no dependencies to install.

## Run

```sh
pnpm build          # the checks use built output and say so when it is missing
pnpm test:e2e       # all checks, one after another
pnpm test:e2e dev-page embed     # only the named ones
node e2e/embed.e2e.mjs           # one file directly
```

Requirements: Node 22 and a Chrome or Chromium. It is found at run time: the
`CHROME_PATH` environment variable, a macOS application, or `google-chrome`,
`google-chrome-stable`, `chromium`, `chromium-browser` on `PATH`. Without one
the run fails with a message; `E2E_SKIP_WITHOUT_BROWSER=1` turns that into a
skip for machines that cannot have a browser. On Linux hosts that restrict
unprivileged user namespaces, `CI=true` or `E2E_NO_SANDBOX=1` starts the
browser without its sandbox. `E2E_EXTENSION_DIR` points the extension check at
another build of the panel.

## What is covered

| File                      | Subject                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dev-page.e2e.mjs`        | `wear dev` on the workouts example: preview render, inspector tree, tree selection outline, Inspect picking, a tap navigating, an action from the details pane, console to panel and terminal, State panel and a `setState` command, an empty Bridge panel, skin and size (persisted over a reload), the page and inspector following the system colour scheme, Compare with both skins (sizes per skin, highlight and a pick in both frames, remembered over a reload), the tree filter with `/`, Escape and a warning mark on a slider without a label, reload on edit, build-error overlay with the previous screen kept, recovery, an error thrown in a handler shown with its source file and line in the Console panel and the terminal, a frame opening the editor at that position, the banner for an uncaught error, a sensor preset (heart rate ramp) run and stopped from the Bridge panel with its events listed, no page errors. |
| `device-session.e2e.mjs`  | `wear dev --devices` with a scripted device: hello and render, target selector, mirror with the platform skin, inspector following the device, a tap in the mirror and an inspector action arriving as `dispatchAction`, an editor command arriving as `navigate`, switching back.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `extension-panel.e2e.mjs` | The built panel page (`packages/chrome-extension/dist`) served with the Manifest V3 extension-page policy and a simulated `chrome.devtools`: empty state with the guide link, mounting when the hook appears, outline, an action, console and state, reload and reattach, a DevTools theme change, the empty state after navigating to a page without an app, no CSP violation or page error.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `embed.e2e.mjs`           | `wear dev --embed`: the `tools:` line and the command route (a `navigate` sent before the page loads is shown once it has, then `back` and another `navigate`, and a command without `Origin` is refused); the page framed through the embed URL from another site loads and follows the editor theme kinds posted to it; the frame is refused without the token or with a wrong one; cross-site requests are refused for everything but the tokened page.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

Each check copies `examples/workouts` into the OS temporary directory, links the
workspace packages into it, starts `wear dev --port 0` there and starts one
browser with a fresh profile (so the inspector's remembered tab and the page's
stored skin cannot leak between runs). Files edited by a check are edited in the
copy. Every port is chosen by the operating system.

## Reading a failure

Output is `ok - <step> (<ms>)` or `not ok - <step>: <reason>`. A reason from a
wait reads `timed out after N ms waiting for <what>; last value: <value>`: the
condition that never held and what was observed instead. On failure the check
also prints the terminal output of `wear dev` and writes a screenshot to
`e2e/.artifacts/` (ignored by git; CI uploads it). The first failing step ends
that file after cleanup; `run.mjs` continues with the next file and exits
non-zero if any file failed.

## Add a step

Steps are `await suite.step('name', async () => { ... })` calls in a
`*.e2e.mjs` file (any file with that suffix is picked up by `run.mjs`). Use
`page.waitFor(fn, 'what you wait for')` or `page.waitForExpression(js, 'what')`
for anything asynchronous; there are no fixed sleeps. Register things that need
undoing with `suite.cleanup(fn)` (they run in reverse order, also after a
failure). Shared queries for the dev page and the inspector are in
`lib/inspector.mjs`.

Library in `lib/`: `env.mjs` (paths, build check, `freePort`, `waitFor`),
`browser.mjs` (`findBrowser`, `launchBrowser`, `Browser`, `Page`: `evaluate`,
`waitFor`, `screenshot`, `takeErrors`, frame attach), `project.mjs`
(`createProject`, which copies `examples/workouts` or, with
`{ example: 'run-coach' }`, `examples/run-coach`; `startDev`),
`extension-panel.mjs` (the extension's panel page with a simulated
`chrome.devtools`), `static-server.mjs`, `device-client.mjs`, `suite.mjs`
(`runSuite`).

## Store images

`pnpm store:screenshots` (`store-screenshots.mjs`, not one of the checks) uses
the same library to make the images of the Chrome Web Store and Marketplace
listings: it runs `wear dev` on a copy of `examples/run-coach` with a planted
error for the Console view, and captures at 1280 x 800, light and dark, the
extension's panel page (`chrome/`) and the `wear dev` page (`dev-page/`) on the
Tree, State, Bridge, Console and Performance views, then the 440 x 280 promo
tile and the built icons. Every image is checked for its size. The output goes
to `e2e/.store/`, which git ignores and `pnpm test:e2e` leaves alone.

The files are not collected by jest: its `testMatch` lists only
`packages/**/*.spec.ts` and `docs/**/*.spec.ts`, and these files end in
`.e2e.mjs`.

## Limits

- Headless Chrome only; no other browser engine.
- The extension is exercised through its panel page, served over HTTP, with a
  simulated DevTools channel. It is not loaded into the browser's own DevTools
  (chrome://extensions, Load unpacked, `packages/chrome-extension/dist`).
- The VS Code extension is not covered.
- No watch simulator, emulator or device; device sessions use a scripted client.
- Layout is not judged; look at the screenshots when changing styles.
