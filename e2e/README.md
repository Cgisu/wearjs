# Browser end-to-end checks

The DOM code of this repository has no unit tests (the unit tests run in Node, without a DOM):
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

| File                       | Subject                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `breakpoints.e2e.mjs`      | `wear dev` on the workouts example with the browser's debugger on: `/__wear/app.js` carries an inline source map that lists `app/app.js` with its text as on disk, at `/__wear/app/app.js` beside the script; a breakpoint set on a line of `app/app.js` through the map binds, a tap on a list row pauses at that file and line with the screen function's variables readable, a step over stops at a later line of the same file, and the app shows the detail screen after resume, with none of its variables in the page's global scope.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `dev-page.e2e.mjs`         | `wear dev` on the workouts example: preview render, inspector tree, tree selection outline, Inspect picking, a tap navigating and the back button's chevron centred at its own size, an action from the details pane, console output in the Activity panel and the terminal, State panel and a `setState` command, the named store of the example in the State panel and a `patchStore` command that renders the screen and adds to its timeline, an empty Activity panel, skin and size (persisted over a reload), the page and inspector following the system colour scheme, Compare with both skins (sizes per skin, highlight and a pick in both frames, remembered over a reload), the tree filter with `/`, Escape and a warning mark on a slider without a label, reload on edit, build-error overlay with the previous screen kept, recovery, an error thrown in a handler shown with its source file and line in the Activity panel and the terminal, a frame opening the editor at that position, the banner for an uncaught error, a sensor preset (heart rate ramp) run and stopped from the Simulate panel with its events listed under Activity, no page errors. |
| `device-session.e2e.mjs`   | `wear dev --devices` with a scripted device: hello and render, the page choosing the device by itself, mirror with the platform skin, inspector following the device, a tap in the mirror and an inspector action arriving as `dispatchAction`, an editor command arriving as `navigate`, the Open request form arriving as `navigate` with `open` and the outcome the device reports shown in the history, switching back.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `extension-panel.e2e.mjs`  | The built panel page (`packages/chrome-extension/dist`) served with the Manifest V3 extension-page policy and a simulated `chrome.devtools`: empty state with the guide link, mounting when the hook appears, outline, an action, console and state, reload and reattach, the Open request form opening the detail screen with its outcome in the history, a DevTools theme change, Save of the session without app data, the empty state after navigating to a page without an app, a session file opened from that empty state and closed again, no CSP violation or page error.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `embed.e2e.mjs`            | `wear dev --embed`: the `tools:` line and the command route (a `navigate` sent before the page loads is shown once it has, then `back` and another `navigate`, and a command without `Origin` is refused); the page framed through the embed URL from another site loads and follows the editor theme kinds posted to it; the frame is refused without the token or with a wrong one; cross-site requests are refused for everything but the tokened page.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `answers.e2e.mjs`          | `wear dev` on a copy of the showcase example whose app shows what its last Storage or Health call settled with: a call the development fallback answered is listed as such; the Simulate panel's answer form offers the app's plugins and the answers of the method; the next call fails with a failure of the table and the screen shows its code, listed as answered; the shell's NOT_IMPLEMENTED is not offered for a built-in plugin and answers every call of a plugin of the app until Remove, with the shell's message; the shell's DISABLED names the plugin's capability; `Health.requestPermissions` resolves with every permission denied and the fallback's later answers agree; a failure outside the table is refused with the reason in the panel; no page errors.                                                                                                                                                                                                                                                                                                                                                                                              |
| `layout.e2e.mjs`           | `wear dev` on the workouts example with its app replaced by a screen of rows: a row of two progress rings drawn side by side in the large round Wear OS frame and top to bottom in the small one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `motion.e2e.mjs`           | `wear dev` on the workouts example with its app replaced by a screen with a keyed metric that has the motion hint: the first draw shows the value at once, a tap that changes it fades the new value in, the render after a toggle's change and a change under reduced motion draw it at once.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `page-bar.e2e.mjs`         | The dev page's bar and the watch: the app's name and the status, Dim screen arriving at a scripted device, and at 1280, 760 and 420 px nothing cut off and the divider following the mouse; the arrow keys, its place kept over a reload, and Hide watch and Show watch.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `panels.e2e.mjs`           | The inspector's demo page, a recorded session with no app, at 1100, 480 and 320 px: the text of a line is selected with the mouse without opening the line, a click opens its details and Copy takes them, the divider follows the mouse and an arrow key, and in every tab no two parts overlap and nothing is cut off or scrolls sideways; no page errors.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `picker.e2e.mjs`           | `wear dev` on the workouts example with its app replaced by a screen of pickers and a picker group that count the actions they receive: in each skin a field opens the picker on a surface, three arrow keys or one turn of the mouse wheel and confirm send one action with the value the wheel rests on, a wheel turned back to the value the app holds sends none, confirm on the surface of a group sends one action for the picker that changed, and the close button of the watchOS skin and Escape close a surface without an action and stay on the screen.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `input.e2e.mjs`            | `wear dev` on the workouts example with its app replaced by a screen with an input that counts the actions it receives: typing sends nothing, Enter sends the text once, cut to `maxLength`, Escape and leaving the field send nothing and put the app's value back, and in the Wear OS skin an empty Enter sends the empty string.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `open-request.e2e.mjs`     | `wear dev` on the workouts example with its detail screen declaring `open` and a button that posts a notification with `open`: the Navigation panel's Open request form (an empty route refused in the form; a request that opens the screen, the same request again leaving it unchanged, a request for a screen without `open` dropped and marked, each with its outcome in the history), and a notification chosen in the preview's fallback (`DevNotifications.choose`) opening the screen its `open` names.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `extension-parity.e2e.mjs` | The panel on a par with the dev page: an error's frame mapped to `app/app.js` through the page and opening the editor, the device sessions the page lists in the panel's Target selector, a device chosen there (its render, a tap reaching the device, nothing outlined in a page that shows another target, a device error mapped), Save of the device session, back to the app in the page, and a session file opened from the panel's empty page; no CSP violation or page error.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `recording.e2e.mjs`        | `wear dev --devices` with a scripted device that plays the script it is sent in the CLI's scripted shell and posts the recorder's records: Record is offered for the device and not for the app in the page, and reloads the device to the recording form with the statement of what is written and left out; the records are written to `.wear/recordings/`, whose folder ignores itself, and listed in the page; Stop reloads the device to the plain build and the recording ends; Replay runs the folder under Node as a session of the page, listed among the targets with its screen mirrored and the inspector reading it, and the terminal has its report; Replay with debugger shows the inspector address the replay waits on and no second replay is offered meanwhile; no page errors.                                                                                                                                                                                                                                                                                                                                                                             |
| `reload.e2e.mjs`           | `wear dev` on the workouts example with `restore` on: a toggle turned off and a detail screen opened, then an edit of the source reloads the page on the same detail screen with the edited text, the screen below shows the toggle still off, a snapshot whose screen the edit removed is dropped and the app starts at its first screen, the toolbar's Reload starts at the first screen, no page errors.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `replay-debugger.e2e.mjs`  | `wear replay --inspect=0 --break error` on a recording of the workouts example with a timer that throws, made in the scripted shell under Node: the process prints the inspector's address and waits, a DevTools-protocol client (the one the browser checks use, on the inspector's socket; no browser starts) attaches, the replay pauses before the entry flagged `error`, stepping into it reaches `app.js` of the recording, and that frame maps through the script's inline map to the app's file and the line of the `throw`; after a resume the replay ends with no difference.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `requests.e2e.mjs`         | `wear dev` on the workouts example with an app that fetches and `network.allow` set: an allowed call to a loopback server answers and is listed in the Activity panel with its status, a call to a host the list does not name is refused with the shells' message on the screen and listed as refused with the reason, its `Authorization` header shown as `[redacted]`, none of the page's own requests listed, no page errors.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `session-files.e2e.mjs`    | Session files on the dev page: Save downloads the session without app data (no screen text, `[removed]` in its place, the error message and its mapped frame kept), Save with Include app data keeps the text, Open through the file chooser shows the file read-only with its name, saved time and no Refresh or Save, the file's tree without app text, its mapped frame opening the editor, Close file back to the app, and a file of version 2 refused with the reason.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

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
`{ example: 'tempo' }`, `examples/tempo`; `startDev`),
`extension-panel.mjs` (the extension's panel page with a simulated
`chrome.devtools`), `chrome-devtools.mjs` (the DevTools window of a browser
started with `launchBrowser({ extension })`, and an extension's panel in it), `files.mjs` (downloads into a folder of the check and the next file chooser answered with a file), `static-server.mjs`, `device-client.mjs` (a scripted device), `device-tools.mjs` (the tools' side of a device session), `suite.mjs`
(`runSuite`).

## Store images

`pnpm store:screenshots` (`store-screenshots.mjs`, not one of the checks) uses
the same library to make the images of the Chrome Web Store and Marketplace
listings: it runs `wear dev` on a copy of `examples/tempo` with a planted
error for the Console view, and captures at 1280 x 800, light and dark, the
extension's panel page (`chrome/`) and the `wear dev` page (`dev-page/`) on the
Activity, Screen, State, Simulate and Performance views, then the 440 x 280 promo
tile and the built icons. Every image is checked for its size. The output goes
to `e2e/.store/`, which git ignores and `pnpm test:e2e` leaves alone.

## Trying the showcase app

`pnpm tempo:dev` (`tempo-dev.mjs`, not one of the checks) runs `wear dev` on
a temporary copy of `examples/tempo` until Ctrl-C and prints its URL, so the app
can be tried from a clone.

The files are not collected by the unit tests: each project in
`vitest.config.mts` collects the `*.spec.ts` files below its own folders under
`packages/`, `docs/` and `examples/`, and these files end in `.e2e.mjs`.

## Limits

- Headless Chrome only; no other browser engine.
- The extension checks here exercise its panel page, served over HTTP, with a
  simulated DevTools channel. The Chrome DevTools check below loads the
  extension into the browser's own DevTools; it is not one of these checks.
- Save and Open use the browser's download and file chooser, driven over the
  protocol (`files.mjs`): the download lands in a folder of the check and the
  chooser is answered with a file, so no dialog is shown.
- The VS Code extension is not covered here; its editor check runs it in
  Visual Studio Code (`pnpm --filter wearjs-vscode test:editor`, see
  `packages/vscode-extension/DEVELOPMENT.md`).
- No watch simulator, emulator or device; device sessions use a scripted client.
  The Wear OS emulator check and the watchOS simulator check below cover a real shell.
- Layout is not judged; look at the screenshots when changing styles.

# Chrome DevTools check

`e2e/chrome-devtools.mjs` loads the built extension
(`packages/chrome-extension/dist`, or the folder `E2E_EXTENSION_DIR` names)
unpacked into a headless Chrome and drives its panel in that browser's own
DevTools, on a `wear dev` page, with the real `chrome.devtools` channel. It is
not part of `pnpm test:e2e`: DevTools is told to show the panel through a
module of its front end (`ui/legacy/legacy.js`, `InspectorView`), which is not
a published interface and can change with a Chrome release. When it does, the
first step fails and says so.

## Run

```sh
pnpm build                       # the check uses built output and says so when it is missing
pnpm test:e2e:chrome-devtools
```

Requirements: those of the checks above (Node 22, a Chrome or Chromium found
the same way, `CI=true` or `E2E_NO_SANDBOX=1` for hosts without the sandbox).
The browser runs headless (`--headless=new`), so no display is needed. A run
ends within 4 minutes; after that it stops itself and cleans up.

## How the extension is loaded

Branded Chrome builds ignore `--load-extension` from Chrome 137 on. The check
starts the browser with `--remote-debugging-pipe` and
`--enable-unsafe-extension-debugging` and installs the extension with the
protocol's `Extensions.loadUnpacked`, which needs both. The protocol runs over
the pipe (file descriptors 3 and 4, messages ended by a NUL byte) instead of a
port; `launchBrowser({ extension })` in `lib/browser.mjs` does this, with a
fresh profile that is removed afterwards. `--auto-open-devtools-for-tabs` opens
DevTools for the browser's first tab. The DevTools front end is a page target
(`devtools://devtools/…`) and the extension's panel is a frame of it, in the
extension's process; `lib/chrome-devtools.mjs` attaches to the frames of the
front end through `Target.setAutoAttach`, holding each new one until a
listener for Content-Security-Policy violations is installed and its errors
are collected, then shows the panel as a click on its tab does.

## What is covered

Output is that of the checks above: `ok - <step> (<ms>)` or
`not ok - <step>: <reason>`, and on failure a screenshot of the inspected
page in `e2e/.artifacts/`, the text of the panel and the terminal output of
`wear dev`. The project is `examples/workouts` with a button that throws and a
button that reads Storage and shows how the call settled; `wear dev` runs with
`--devices` and an editor command that records its arguments, and a scripted
device (`lib/device-client.mjs`) stands in for a watch.

| Step              | What it shows                                                                                                                                                                                                                                                              |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| loading           | `Extensions.loadUnpacked` returns the extension's id; DevTools of the tab on the `wear dev` page lists the `wear.js` panel and shows it; the panel frame has `chrome.devtools.inspectedWindow.tabId`.                                                                      |
| render tree       | The panel's tree shows the render of the running preview.                                                                                                                                                                                                                  |
| frames and editor | An error thrown in a handler is listed in the panel's Console at its position in `app/app.js`, not in the served bundle; its frame starts the editor command with `--goto` at that position.                                                                               |
| answer form       | The Simulate panel offers the app's Storage plugin; `INVALID_ARGUMENT (getNeedsKey)` set for `Storage.get` is held by the app, the next call fails with `INVALID_ARGUMENT` on the screen, the answer is used up, and the call after it succeeds.                           |
| device session    | The Target selector, hidden without a device, lists the scripted device with the app in the page; choosing it shows the device's render, a Tap from the details pane arrives at the device as `dispatchAction`, and an error the device reports is mapped to `app/app.js`. |
| Save              | Save in the panel downloads the session of the device without app data.                                                                                                                                                                                                    |
| Open              | Back on the web preview, then on a page without an app the panel shows its empty page; Open a session file there shows the saved file read-only, with its tree.                                                                                                            |
| policy and errors | No Content-Security-Policy violation in the panel, no error in the panel, and none in the inspected page apart from the planted one.                                                                                                                                       |

Not covered: the DevTools theme change while the panel is open (the panel
page check above covers its handling), the window's own tab strip (the panel is
shown through the front end's module, not by a click on its tab), and a
browser with a window (`--headless=new` only).

# Wear OS emulator check

`e2e/emulator/wearos.mjs` runs the Wear OS shell on an emulator that is
already running: it makes scratch projects with `wear init`, builds and
installs them with the CLI's own `wear add wearos` and `wear run wearos`, and
drives them with adb. It is not part of `pnpm test:e2e`. Every step passes
on a Wear OS 5.1 (API 35), a Wear OS 6.0 (API 36) and a Wear OS 7.1 (API 37)
emulator image.

## Run

```sh
pnpm build                      # the check builds the packages when the CLI is missing
pnpm test:emulator:wearos       # every step
node e2e/emulator/wearos.mjs --only 2,3,4    # steps whose names start with these
```

Requirements: Node 22, the Android SDK (`adb`; found through `ADB`,
`ANDROID_HOME`, `ANDROID_SDK_ROOT`, the macOS default SDK location or `PATH`),
Gradle 9.6 or newer or a wrapper in the generated project, JDK 17 or newer,
and one running Wear OS emulator (API 33 or newer, a round profile; a system
image with Google Play services for the health, location and notification
steps) with internet access (the `fetch` step reaches a public host). Exactly one emulator may be
attached, because `wear run` and `wear dev` install on the first emulator and
take no serial; `--serial` only confirms which one that is. A physical device
may be attached as well: the check never addresses it and refuses to run on a
device that is not an emulator (by its serial and its `ro.kernel.qemu`
property) or not a watch. It keeps the screen on and the font scale at 1.0
while it runs, the scale the steps that read text are written for, and
restores the timeout, the font scale and Health Services' sensor providers
afterwards.
A full run takes about 15 minutes, most of it Gradle and waits for timers.

Options: `--scratch <dir>` puts the projects there instead of a new temporary
folder, `--keep` leaves them, `--reuse` keeps projects that already exist in
`--scratch` (the probe's app and configuration are copied in again), and
`--no-install` with `--reuse` launches the installed probe instead of building
it again. The last three are for working on the check itself.

`--variant measure` builds and installs the measure variant (`wear build wearos
--measure`, then `adb install`) in place of the debug build that `wear run
wearos` makes. That variant is shrunk with R8 under the release rules and is not
debuggable, so it is the check of the keep rules: the script runs on the shrunk
engine in every step. The steps that need a debug build (the generated
`connectedDebugAndroidTest`, `wear dev` and recording) are skipped; the steps
that read the shell's logcat messages look for the line a release build logs
(`js error in <file>`), the mismatch step for the fixed text of a release
build, the measurements step for the recorder's `start.cold` line, and the
storage step does not read the app's private files (`run-as`).

## What is covered

Each step prints `ok - <step> (<ms>): <evidence>`, `not ok - <step>: <reason>`
or `skip - <step>: needs <step>`. A failed step does not stop the run; the
steps that need it are skipped, and a summary closes the output. The exit code
is non-zero when a step failed. The evidence is text read from the screen
(`uiautomator dump`), logcat lines and `dumpsys` output.

| Step                         | What it shows                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 starter app                | `wear add wearos` and `wear run wearos` on the default starter; its first screen; a list row navigates, and Back, the swipe to the right and Done return; the generated `connectedDebugAndroidTest` passes (it uninstalls the app afterwards).                                                                                                                                                                                                                                                                                                                                                                  |
| probe app                    | The probe (`e2e/emulator/probe-app`, every capability on except `phoneLink` and `push`) built and launched through the CLI.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 2 renders driven by a timer  | A timer keeps the screen updating; ten writes of the same value, then a tap still counts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 3 engine limits              | Endless recursion is caught by the script; deeply nested `JSON.parse` is a `SyntaxError` the script catches; an endless loop is stopped at the 10 second limit; a tap works after each.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 23 engine                    | The probe's engine screen: the typeof facts of the conformance set (`conformance/expected/facts.quickjs.json`) hold, and regular expressions, typed arrays, `DataView`, `error.stack`, number formatting, `JSON`, `Date`, `Map` and `Set` give the values the screen expects.                                                                                                                                                                                                                                                                                                                                   |
| 24 tempo example             | `examples/tempo` (its configuration, with health, speech, sessions, sign-in and secure storage on) starts, opens Settings, Breathe and History and returns, with no shell error.                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 4 error codes                | `DISABLED` from a plugin whose capability is off, `INVALID_ARGUMENT`, `getBridgeInfo().shellVersion` 2, and no `java` or `Packages` in the script's scope.                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 18 entries                   | Two thousand awaited plugin calls are each answered; a promise rejection that no handler takes is logged and the app goes on; promise jobs that queue one another without end are stopped at the 10-second limit, and the next tap counts; a chain of promises in which each one waits for the next ends at the heap limit in the same process (the job that runs out of the 64 MB cap rejects its promise and the unhandled-rejection report is logged), and the next tap counts.                                                                                                                              |
| 31 rows                      | A row of three glyph buttons, low on a small round screen, where its ends are moved inward: a tap on each one, found by the name TalkBack reads, reaches its own handler.                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 7 fetch                      | An HTTPS request to an allowed host; a host outside `network.allow` and a redirect to one are refused with `blocked by network policy`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 8 buttons                    | `KEYCODE_STEM_1` reaches a `press` listener, and runs the primary action without one. From API 37 (Wear OS 7), the button shows the gesture's hint (the gesture service's `notifyHintShown` for the app in logcat, after `cmd IWearGestureService hint clear`), and the double pinch that the service injects (`cmd IWearGestureService gesture DoublePinch`) runs it as well.                                                                                                                                                                                                                                  |
| 9 location                   | Fixes from `adb emu geo fix` after `pm grant`; `PERMISSION_DENIED` after `pm revoke`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 10 health                    | A workout with Health Services' synthetic providers delivers heart-rate and step samples; `endWorkout({ save: false })` resolves.                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 21 health pause              | A synthetic workout pauses and resumes: the `workout` event with `paused` (a paused state in the exercise update) comes before `pauseWorkout()` resolves, a second pause resolves at once, `resumeWorkout()` resolves after the running event, and `getWorkout()` reports no workout, paused, running and no workout again.                                                                                                                                                                                                                                                                                     |
| 30 health readings           | With the synthetic providers, `readHeartRate()` resolves a reading measured for the call, the same one for two calls made together; `dailyTotals` events bring today's steps, distance and energy, which `getDailyTotals()` then returns, counted from the local midnight of the script's clock; a new process returns the totals of the day with its first call.                                                                                                                                                                                                                                               |
| 34 heart-rate prompt         | The probe's heart-rate permission (`READ_HEART_RATE` on API 36 or higher, `BODY_SENSORS` below) is revoked and its user-set and user-fixed flags are cleared, so the system asks again. `Ask` (`requestPermissions`) shows the system's dialog: the permission controller's, or from API 36 Health Connect's controller. Its buttons carry no resource id and are found by their text in the dialog's package. Refused, the request resolves `denied` and `checkPermissions` reads `denied`; allowed, both read `granted` and `dumpsys package` has the permission granted. The permission is left granted.     |
| 11 motion                    | Accelerometer batches from `adb emu sensor set acceleration`, and none after `stopUpdates`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 12 notifications             | A scheduled notification in `dumpsys notification`; its action chosen in the notification stream reaches the `action` listener; the exported activity started with the extras and no secret, or a wrong one, is ignored.                                                                                                                                                                                                                                                                                                                                                                                        |
| 32 repeating notifications   | A daily repeat due in a minute or two and one on three weekdays. With the process ended, the daily one is shown, and the stored list and the alarm in `dumpsys alarm` have it a day later before the app runs again; a change of the time zone (`cmd alarm set-timezone`) moves both to the same time of the day there; `am force-stop` clears the alarms and the next start sets them; `cancel` leaves none. Debug builds only.                                                                                                                                                                                |
| 6 storage                    | Storage and SecureStorage values survive `am force-stop`; `remove` and `clear`; `clear` leaves the shell's own preference files unchanged.                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 13 sessions                  | The foreground service in `dumpsys` and, below API 37, its Ongoing Activity (the post in logcat up to Wear OS 5, the `android.wearable.ongoingactivities.EXTENSIONS` extras of the notification record on Wear OS 6); on API 37 or higher its Live Update (`FLAG_PROMOTED_ONGOING`, 0x00040000, in the flags of the notification record of `dumpsys notification --noredact`); `ended` when the countdown ends and after `end()`, and the service gone.                                                                                                                                                         |
| 14 speech                    | Availability; `speak` resolves `completed: true` with the emulator's TTS engine; `playCue`; `stop` interrupts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 15 sign-in and attestation   | Availability; `signInWithWeb` without a phone is `UNAVAILABLE`; `assert` before `prepare` and `prepare` with a made-up Cloud project number fail with the documented codes.                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 16 lifecycle                 | Home and back in the same process; `am kill` in the background, then a launch restores the stack two screens deep; a font scale change keeps the script running.                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 19 keys                      | Twelve keyed rows scrolled to the tenth show it, not the first, after `am kill` and a launch; after a row is inserted at the top, a keyed row keeps its tap count and a tap reaches its own handler.                                                                                                                                                                                                                                                                                                                                                                                                            |
| 20 mismatch                  | A second project whose script sends a render of another schema version: the shell shows the mismatch sentence, logs it once, and leaves the plugin call after it unanswered.                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 17 measurements              | `am start -W` TotalTime, the debug log line `first render after <n> ms`, PSS after the start and after two minutes on a ticking screen, debug APK and bundle sizes. Printed, not judged.                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 5 `wear dev --target wearos` | The app reads and deletes its channel file; a source edit reloads it without a rebuild; an error thrown in a handler is mapped to `app/app.js:<line>` in the terminal; an edit while the second screen shows reloads the app onto that screen, in the same process; sent home from there, with the server stopped and `am kill`, a launch without the channel opens on that screen.                                                                                                                                                                                                                             |
| 22 recording                 | `wear dev --target wearos --record` on the starter: the server reloads the app to the recording form, a list row is opened and left, the app leaves the front, and the folder under `.wear/recordings/` has the QuickJS header (`form` `stage1`) and entries without a gap; `wear replay` of it under Node exits 0 with no difference; `wear replay --to-scenario` writes it as a scenario file in the check project with no action left as a comment, and `wear test` of that file passes.                                                                                                                     |
| 29 tools                     | `wear dev --target wearos` on the probe app, with the check in the inspector's place (`lib/device-tools.mjs`). `getNeedsKey` set for `Storage.get` answers the next call, and the one after it reaches the shell; `DISABLED` set for every `Health.checkPermissions` holds until it is cleared; `Health.requestPermissions` resolves denied without reaching the shell; a failure only the watchOS shell raises is refused. A `fetch` to an allowed host and one to another host arrive as request events, with the status and the reason of the refusal. Debug builds only.                                    |
| 25 always-on                 | A project with `display.alwaysOn` `true` and the always-on display turned on in the settings; the manifest declares `WAKE_LOCK`. After `KEYCODE_SLEEP`: `onDim` logs its details and `onPause` the phase `inactive`, the placeholder is drawn, the hidden text is gone, the render of `onDim` is drawn at once, the activity record stays `RESUMED`, and later renders are held until the system's update of the dimmed screen. After `KEYCODE_WAKEUP`: `onWake` and `onResume`, and the values are back. Screenshots before and while dimmed go to the run's scratch folder.                                   |
| 35 dimmed without always-on  | The project of step 25 with `display.alwaysOn` left out, as the default target API 36 builds it. On API 36 or higher, where Wear OS 6 keeps an app that targets 36 visible and resumed while dimmed, the same checks as step 25. Below API 36 the activity does not observe ambient mode: after `KEYCODE_SLEEP` `onPause` runs, `onDim` does not, and the activity record is not `RESUMED`; after `KEYCODE_WAKEUP` `onResume` runs, `onWake` does not, and the values are back.                                                                                                                                 |
| 36 target 35 heart rate      | A project with `wearos.targetSdkVersion` 35 and `capabilities.health` (`e2e/emulator/heart-rate-app`): the manifest declares `BODY_SENSORS` without `maxSdkVersion` and no `READ_HEART_RATE`, and the plugin asks for `BODY_SENSORS`. The dialog is refused, then allowed, as in step 34; `dumpsys package` has `BODY_SENSORS` and, on API 36 or higher, `READ_HEART_RATE`, which Wear OS 6 requests for such an app, denied, then granted. `readHeartRate()` then reads a value. The app is uninstalled at the end.                                                                                            |
| 26 open requests             | The probe app shows a stack two screens deep above home. A request in the intent extra `wearjs.open.request` without the install's secret is ignored (logcat) and makes the secret, which `run-as` reads. A start with the request and the secret after `am force-stop` opens the app at the request's screen (`launch`); one while the app runs reaches the running activity and replaces that screen (`running`); a start as the launcher makes while it runs leaves one `MainActivity` record and the same process; back leads to home, not to a restored screen. Debug builds only.                         |
| 27 notifications with open   | The probe posts a notification with `open` and two buttons. With its process ended, the button without its own `open` is chosen in the notification stream: the app starts at the notification's screen above home, and the `action` listener heard the choice. The same while the app runs (same process), then the button with its own `open` opens its screen. A tap on the card of a notification with buttons expands it in the notification stream, so the step taps the buttons.                                                                                                                         |
| 28 links                     | The probe app declares the scheme `wearprobe` (`links.schemes`), and a `VIEW` intent with `BROWSABLE` and a link of it resolves to the activity. With its process ended, `am start -a android.intent.action.VIEW -d 'wearprobe://open/opened?tag=urlcold'` starts the app at that screen (`launch`, source `url`); the same while it runs reaches the running activity (`running`, same process). A link with a path of two segments is ignored by the shell (logcat), and a link to `home`, which does not declare `open`, is dropped by the runtime; the screen stays and there is one `MainActivity` record. |

Not covered, and listed as such at the end of the output: the phone-link
plugin (a paired phone), push through FCM (a Firebase project), Google
account sign-in (an account on the emulator) and a Play Integrity verdict
(an app installed from Play and a Cloud project). Steps that an emulator
cannot stand in for (rotary input, haptics, real sensors, a screen that goes
off) need a watch.

## Reading a failure

The reason of a wait names what was awaited and the screen text seen last. The
probe shows codes only; it logs the message of a failed call as
`[probe] <screen>: <code> <message>` (tag `wear js`, debug builds), so
`adb logcat -s "wear js"` shows it. Shell errors are under the tag `wear`.

# watchOS simulator check

`e2e/simulator/watchos.mjs` runs the watchOS shell on a watch simulator: it
makes scratch projects with `wear init`, builds and installs them with the
CLI's own `wear add watchos` and `wear run watchos`, and drives them through the
accessibility tree. It is not part of `pnpm test:e2e`.

## Run

```sh
pnpm build                       # the check builds the packages when the CLI is missing
pnpm test:simulator:watchos      # every step
node e2e/simulator/watchos.mjs --only 18,19    # steps whose names start with these
```

Requirements: macOS with Xcode and its watchOS simulator runtime, XcodeGen,
Node 22, and a watch simulator. `--udid <simulator udid>` names the one to run
on; without it the check takes the booted watch simulator, or else the first
one of the newest installed watchOS. No other watch simulator should be booted:
`wear run` and `wear dev` use a booted watch when one exists. The check boots
the simulator and shuts it down at the end when it started it. `wear run
watchos` also opens the simulator viewer of the selected Xcode.

Options: `--scratch <dir>` puts the projects there instead of a new temporary
folder, `--keep` leaves them, and `--reuse` keeps projects that already exist in
`--scratch`. The last two are for working on the check itself.

## How it reads the screen

`e2e/simulator/agent/SimulatorAgentUITests.swift` is a UI test that serves
commands from a folder until it is told to stop: read the accessibility tree of
an app, tap or drag at a point, swipe on the app, turn the Digital Crown, press
Home, bring an app to the front. The check copies it into the first project's
`platforms/watchos/UITests/`, starts it
with `xcodebuild test-without-building`, and sends commands from Node. The test
reaches the app that is running by its bundle id and never installs or
launches it; `wear run`, `wear dev` and `simctl` do that. While it waits for a
command, the test runs its main run loop, where XCTest receives the app's state
changes; a test that sleeps there keeps reporting a process that ended. The check
waits until the test sees a launched app in front and does not ask it to bring
that app to the front: for an app the test sees as not running, that starts a
second copy without what the launch passed. What the app prints
(the script's errors, the mismatch line, the recorder's markers) is read from a
file that an attached `simctl launch --console-pty` writes. The output of the xcodebuild runs is
`agent.log` in the scratch folder, and the app's output is under `logs/`. A tap that finds no element saves a screenshot under `shots/`.

A scroll is checked in the tree: the positions of the elements before and after
a gesture tell whether the list moved, and which way. A drag at a point can
leave the list where it was without an XCTest failure, so a gesture that does
not move the list is followed by the next one: a drag in the lower part of the
screen, a longer drag from another point, a tenth of a turn of the crown, a
swipe on the app. The drags end with a hold, so the list stops where they end;
the crown and the swipe can take it past a row, so a search for a row that
reaches the end of the list goes back the other way. A list moved by a later
gesture is printed as
`# scroll <direction>: …` with each gesture and its time. When none of the
four moves it, the list is at its end, which is remembered for 30 seconds
while the screen keeps its layout. A search that reaches both ends gives up
with the gestures tried, the rows it saw after each, the tree and a screenshot.
Before and after an event, XCTest waits for the app to idle, so a busy app holds
a gesture; its answer is waited for up to two minutes before the next command
goes out, and one that took longer than 10 seconds is printed as
`# agent slow (<command>): …`.

## What is covered

Each step prints `ok - <step> (<ms>): <evidence>`, `not ok - <step>: <reason>`
or `skip - <step>: <reason>`, as the emulator check does, and a summary closes
the output. The exit code is non-zero when a step failed.

| Step                          | What it shows                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 starter app                 | `wear add watchos` and `wear run watchos` on the default starter; its first screen; a list row round-trips to JS and opens the detail screen, Back and Done return.                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| probe app                     | The probe (`e2e/simulator/probe-app`) built and launched through the CLI.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 18 entries                    | Two thousand awaited plugin calls are each answered; a promise rejection that no handler takes is reported and the app goes on; promise jobs that queue one another are stopped at the 10-second limit; a chain of promises is stopped at the heap budget, which QuickJS reports as an unhandled rejection, in the same process; the next tap counts after each.                                                                                                                                                                                                                                                    |
| 31 rows                       | A row of three glyph buttons: a tap on each one, found by the name VoiceOver reads, reaches its own handler.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 19 keys                       | Twelve keyed rows scrolled to the tenth show it, not the first, after the app leaves the front, its process ends and it is launched again; after a row is inserted at the top, a keyed row keeps its tap count and a tap reaches its own handler.                                                                                                                                                                                                                                                                                                                                                                   |
| 20 mismatch                   | A second project whose script sends a render of another schema version: the shell shows the mismatch sentence, logs it once, and leaves the plugin call after it unanswered.                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 17 measure build              | `wear build watchos --measure` installed on the simulator: the recorder's `[wear perf]` lines are printed. Skipped with the reason when the build prints none.                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 5 `wear dev --target watchos` | The server reports a reload sent to the connected session; a source edit reloads the app without a rebuild, in the same process; an error thrown in a handler is mapped to `app/app.js:<line>` in the terminal; an edit while the second screen shows reloads onto that screen; with the server stopped, a launch after the process ended restores it.                                                                                                                                                                                                                                                              |
| 22 recording                  | `wear dev --target watchos --record` on the starter: a list row is opened and left, the app leaves the front, and the folder under `.wear/recordings/` has the QuickJS header (`form` `stage1`) and entries without a gap; `wear replay` of it under Node exits 0 with no difference; `wear replay --to-scenario` writes it as a scenario file in the check project with no action left as a comment, and `wear test` of that file passes.                                                                                                                                                                          |
| 29 tools                      | `wear dev --target watchos` on the probe app, with the check in the inspector's place (`lib/device-tools.mjs`). `getNeedsKey` set for `Storage.get` answers the next call, and the one after it reaches the shell; `DISABLED` set for every `Notifications.checkPermissions` holds until it is cleared; `Notifications.requestPermissions` resolves denied without reaching the shell; a failure only the Wear OS shell raises is refused. A `fetch` to an allowed host and one to another host arrive as request events, with the status and the reason of the refusal.                                            |
| 25 always-on                  | `wear dev --target watchos` on the starter with the dim app. The step checks that the development channel's `display` instruction, sent as the inspector's Dim sends it, dims the screen (the render of `onDim`, the hints applied) and turns it on again (the render of `onWake`, the values back). The step dims the screen through that instruction, so it covers the renderer's reduction and the hooks, not the system's transition or its dimming. It saves a screenshot before and one while dimmed in the run's scratch folder.                                                                             |
| 26 open requests              | The probe app shows a stack two screens deep, leaves the front and its process ends; a launch whose environment names a request (`WEAR_OPEN_REQUEST`, read by development builds) opens the app at the request's screen, and back leads to home, not to the restored screens. A request while the app runs is checked on the Mac (`runtime-host.spec.ts`) and in a `wear test --target watchos` run of a scenario with `t.open`.                                                                                                                                                                                    |
| 32 repeating notifications    | A daily repeat due in a minute or two and one on three weekdays: `getPending` lists each once with its next time, the daily one a day later after it was due; with 61 others pending, one on three weekdays is taken and one on four is refused; `cancel` leaves none. The step reads the schedule, not the card the system draws.                                                                                                                                                                                                                                                                                  |
| 27 notifications with open    | The probe app asks for the notification permission and answers the system alert with Allow, schedules a notification with `open` and ends; the notification is delivered on the watch face and tapped there. The app starts at the notification's screen, which says whether the request came before the first render or after it, and back leads to home, not to the restored screen. The system UI is not in the accessibility tree the agent reads: the step scrolls the alert with the crown and taps both at their place on the screen, known for a 208×248-point screen only; on another size the step skips. |
| 33 push buttons               | The probe app, with `capabilities.push`, registers a push category with two buttons and ends; `xcrun simctl push` delivers a payload that names the category and carries no buttons of its own. The notification shows in full with the category's buttons, and the first, chosen on the watch face, starts the app at that button's screen; back leads to home. The step sends no push through APNs.                                                                                                                                                                                                               |

Not covered, and listed as such at the end of the output: Health and
motion (they need a physical watch), a push sent through APNs (a signing
key and a device token; step 33 delivers one with `simctl push`), the phone-link plugin (a paired iPhone), the Digital
Crown and Double Tap hardware, haptics and wrist sensors, and Sign in with Apple
and App Attest. The generated UI tests (`xcodebuild test` of the project) are
not run by this check, because a second test session would replace the app
under the first.
