# Developer tools

Four tools show what a running app does: the `wear dev` page, the same inspector as a panel in Chrome's DevTools, the same inspector inside Visual Studio Code, and device sessions that connect the page to an app running on a simulator, an emulator, or a watch. They all read one stream of events that the runtime publishes in development builds. Release builds define `__WEAR_DEV__` as `false`, so the hook, the console capture, and the channel code are not part of them (see [SECURITY.md](../../SECURITY.md)).

## wear dev

```sh
npx wear dev
```

| Option                | Effect                                                                                                                                                   |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--port <n>`          | Port on `127.0.0.1`. Default `5180`; `0` picks a free one.                                                                                               |
| `--skin <skin>`       | Initial skin, `watchos` or `wearos`.                                                                                                                     |
| `--size <id>`         | Initial device size.                                                                                                                                     |
| `--open`              | Opens the page in the default browser.                                                                                                                   |
| `--embed`             | Prints a second URL with a token that lets an editor frame the page, and a `tools:` line for the editor.                                                 |
| `--devices`           | Prints the address and token a device-side client uses.                                                                                                  |
| `--editor <command>`  | The editor that a click on a stack frame opens; see below.                                                                                               |
| `--target <platform>` | Also builds and launches a development build on a device target.                                                                                         |
| `--device [name]`     | With `--target`, uses a real watch instead of a simulator or emulator.                                                                                   |
| `--record`            | With `--target` or `--devices`, records each script start of a device session to `.wear/recordings/`; see [Recording and replay](#recording-and-replay). |
| `--include-app-data`  | With `--record`, also writes the session's events, with the app's state and screens.                                                                     |
| `--redact <name>`     | With `--record`, withholds a plugin's answers and events, or a host's response bodies; it can be repeated.                                               |

The terminal prints the page address as a line that starts with "wear dev:" and the address, then one line per rebuild, render, action, and navigation, and the app's `console` output and errors. The server listens on the loopback interface only, accepts loopback `Host` headers, refuses requests a browser marks as cross-site, and requires a per-start token on its event and log routes and a matching `Origin` on `POST`.

### The page

- **Bar.** The app's name, the targets while a device is connected ([Device sessions](#device-sessions)), and a status that says which app is on show: `Running on this computer`, `Live from your watch`, `Not connected`, `Build failed`. After them Hide watch, Reload app, Dim screen and the recording controls. Dim screen draws the dimmed screen and sends the app `onDim` and `onPause`; a second press turns the screen on again.
- **Watch.** The app runs in the page's JavaScript engine and draws into a device frame, with a line under it that says whether this is the app on the watch or the copy in the page. Below it are the skin, the device size, Compare and Inspect. Skin, size, and Compare are remembered in the browser. Escape does what the back button does. The divider beside the watch moves with the mouse and the arrow keys, and a double click brings back its first place; Hide watch gives the whole width to the inspector. In a narrow window the watch stands above the inspector.
- **Colours.** The page and the inspector follow the system's light or dark setting and its increased-contrast setting. Framed by an editor, they follow the editor's theme instead (see [Visual Studio Code extension](#visual-studio-code-extension)).
- **Rebuilds.** Saving a source file rebuilds the bundle and reloads the page. An app with `restore` comes back on the screen it showed, with its state ([A reload that keeps the app's place](#a-reload-that-keeps-the-apps-place)). A build error is shown under the bar, and the last working build keeps running.
- **Inspector.** Next to the watch, with the panels below. If `@wearjs/devtools` has not been built, the page falls back to a console panel and the terminal prints `inspector unavailable: ...; using the console panel`.

The preview approximates the native renderers. Fonts, spacing, motion, and input differ from a real watch, and native navigation transitions, haptics, and the Digital Crown are not covered. The preview runs in the browser's engine, so it does not enforce the limits of the watch engine; `wear sync` does (see [What the watch engines support](engines.md)).

### Source positions and the editor

An error of the app shows where it came from in your own source file, in the Activity panel and in the terminal. The dev server keeps the source map of the bundle it serves and answers for positions of that bundle only, so the page's addresses (`http://127.0.0.1:5180/__wear/app.js:2171:9`) become project-relative paths and positions:

- **Activity panel.** The line of an error shows the first frame in your own code (`onTap (app/app.js:12:5)`). The stack in its details lists your frames; frames of the runtime and of packages stay behind a "Show library frames" toggle, and a package is named by its package name and path (`@wearjs/ui/...`). The panel draws the entry first and replaces the frames when the answer arrives, so a slow or absent answer never delays it.
- **Terminal.** A forwarded error ends with its first project frame: `[app:error] Error in handler on screen "home": boom (app/app.js:12:5)`.
- **Error banner.** An error that nothing in the app caught (a failure in a timer or an unhandled rejection) shows a banner over the preview with the message and the first project frame as a button. Dismiss closes it, and the next reload of the page clears it.
- **Open in the editor.** A project frame is a button. A click asks the dev server to start the editor with that file at that line. The server accepts only a project file that the bundle was built from, at most one launch every 500 ms, and takes no other argument from the page; it starts the editor without a shell and does not wait for it.

The editor is the first of these that is set: the `--editor` option, the `WEAR_EDITOR` environment variable, `VISUAL`, `EDITOR`, then `code` if it is on `PATH`. A value is split into an executable and arguments (quotes group words, nothing else is expanded), for example `--editor "code -r"`. Editors that take a position are started with it:

| Editor                                                  | Arguments added                                        |
| ------------------------------------------------------- | ------------------------------------------------------ |
| `code`, `code-insiders`, `codium`, `cursor`, `windsurf` | the editor's goto option with `<file>:<line>:<column>` |
| `zed`, `subl`                                           | `<file>:<line>:<column>`                               |
| `webstorm`, `idea`                                      | the launcher's line and column options, then `<file>`  |
| any other                                               | `<file>`                                               |

`vim`, `nvim`, `emacs` and other editors that need a terminal are not started from the server. If `VISUAL` or `EDITOR` names one, it is skipped and the search goes on; if `--editor` or `WEAR_EDITOR` names one, the panel says so.

Limits: this section covers the browser preview, that is the bundle `wear dev` serves; [device sessions](#source-positions-on-a-device) are mapped through the device bundle. A `console.log` or `console.error` call carries no stack, so only errors and rejections have frames. Positions are resolved against the build the page loaded; after a rebuild the page reloads, and an older tab is not mapped against the new bundle. The check runs in headless Chrome; the stack formats of other browsers are parsed but have not been run.

### The browser's debugger

The preview runs the app as a script of the page, `/__wear/app.js`. It is the development bundle, not minified, and it ends with an inline source map that holds the text of every source file. The browser's developer tools read that map, so the app is debugged in its own files:

- **Where the source appears.** The map's paths are relative to the script, so a project file appears under the page's address in the `__wear` folder, at its path in the project: `app/app.js` as `__wear/app/app.js` in Chrome's Sources panel.
- **Breakpoints.** A breakpoint on a line of a project file stops the page the next time that line runs. The browser sets it on the position of `/__wear/app.js` that the map gives for the line.
- **Stepping and scope.** A step over stops at the next statement of the source file, and the Scope section lists the paused function's variables under the names in the source.
- **The Console.** While the page is stopped, an expression is evaluated in the paused frame, with its variables. Otherwise it is evaluated in the page's global scope, where the app's variables do not exist (the bundle is one function); the developer-tools hook is there as `__WEAR_DEVTOOLS__`.

A save rebuilds the bundle and reloads the page, which starts the app again, on the screen it showed when the app has `restore`. `pnpm test:e2e breakpoints` checks this in headless Chrome: it reads the map of `/__wear/app.js`, finds the file and its text in it, sets a breakpoint on a line of `app/app.js` through the map, taps a list row in the preview, and expects the pause at that file and line, the screen function's variables evaluated in the paused frame, a step to the next statement of the file, the app going on after resume, and a global scope without the app's variables. Other browsers have not been tried.

What it does not cover: the preview's script is not the one a watch runs. A watch runs the device bundle in its shell's engine, with the plugins' native handlers; the preview runs a bundle made for the browser, in the browser's engine, with the development fallbacks. A fault that shows only on a watch, in its engine, in a native handler's answer or in a device's timing, does not happen in the preview. On a device an error is mapped to source ([Source positions on a device](#source-positions-on-a-device)), and no debugger attaches to the engines of the shells. A session recorded on a device can be replayed on the development machine under Node's debugger ([Debugging](debugging.md)).

### A reload that keeps the app's place

With `restore` on ([The app model](app-model.md#restoring-after-a-relaunch)), a reload of the page after a source edit returns to the screen the app showed, with its parameters and the app state, instead of starting at the first screen. It goes through the snapshot the runtime takes for a relaunch on a watch:

1. Before the page reloads for a new build, it tells the app that it leaves the front, so the app's `onPause` runs, with or without `restore`. With `restore` the runtime then saves its snapshot: the app state and the navigation stack with each screen's parameters. A page that is hidden at that moment told the app when it was hidden, and the snapshot saved then is used.
2. The page keeps the snapshot in the tab's `sessionStorage` across the reload, and offers it to the new bundle before it runs, as a shell offers one at a launch. It is used once.
3. The new script applies it as at a launch: the first render is the screen that was on top, going back leads to the screens below it, the `canEnter` guards run again, and `onEnter` runs again for each screen of the stack.

The limits are those of a relaunch. A snapshot of another layout, one whose stack names a screen the new bundle does not have, and one older than the app's window are dropped, and the app starts at `home` with its initial state; a key the new state no longer declares is dropped. Timers, requests in flight, subscriptions and wearx stores are not restored, and in the preview the scroll position is not either. The page tells the app its phase when it starts, as a shell does, so hiding the page runs `onPause` and showing it again runs `onResume`.

Without `restore`, and after Reload app or a reload by the browser, the app starts at its first screen. A script reload on a device keeps the app's place the same way ([Reload without a rebuild](#reload-without-a-rebuild)). `pnpm test:e2e reload` checks the preview in headless Chrome: it turns a toggle off, opens a detail screen, edits the source, and expects the same detail screen with the edited text, the toggle still off on the screen below, a snapshot whose screen the edit removed dropped, and Reload app starting at the first screen.

### Skins and sizes

| Skin      | Sizes (logical, width x height)                                              | Default        |
| --------- | ---------------------------------------------------------------------------- | -------------- |
| `watchos` | `watchos-41` (176 x 215), `watchos-45` (198 x 242), `watchos-49` (205 x 251) | `watchos-45`   |
| `wearos`  | `wearos-small` (192 x 192, round), `wearos-large` (227 x 227, round)         | `wearos-large` |

The watchOS sizes are the point sizes Apple documents per case size, and the Wear OS sizes are the small and large round classes from the Wear OS design guidance. Skin and size are independent: a watchOS skin can be drawn at a round size. `--size` takes one of the ids above and fails with `Unknown size "<id>". Use one of: ...` otherwise.

Compare, under the watch, draws the same screen with both skins side by side, the chosen skin first, each with a caption. The skin selector is hidden while it is on. A size applies to the frame of its own skin, so `watchos-41` changes the watchOS frame and `wearos-small` the Wear OS frame; each frame keeps the size last chosen for its skin. Taps, highlighting, and Inspect work in both frames. With a device session as the target, the mirror is drawn twice the same way.

## The inspector

The tabs, in order:

| Panel       | What it shows and does                                                                                                                                                                                                                                                                            |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Activity    | What the app did, in one list, newest first: taps, plugin calls, `fetch` calls, plugin events, `console` output and errors, each with its result and duration. Filters choose a kind or the problems, and the search box finds text. A line opens its details: arguments, result, headers, stack. |
| Screen      | The outline of the latest render, with each node's props and the schema entry they come from. A control sends a node's action to the app.                                                                                                                                                         |
| State       | The app state and each named store as a value tree, with the changed keys and a timeline of changes with diffs. Editing a value or restoring a snapshot sends the change to the app.                                                                                                              |
| Navigation  | The stack from the root to the current screen with its parameters, and the history with the reason for each change; a blocked navigation stands out. It can go back, navigate to a screen with JSON parameters, or send an open request (see below).                                              |
| Simulate    | Makes a plugin call fail, and sends sensor data and custom plugin events, without a watch that produces them.                                                                                                                                                                                     |
| Performance | Render counts, payload size and render time as charts, and warnings against thresholds: a payload over 8192 bytes, a render over 16 ms, more than 10 renders in a second, a plugin call over 1000 ms, and a call pending over 5000 ms.                                                            |

The text of every panel can be selected with the mouse, and Copy buttons take a line's details, all the lines shown, the outline, a node's props or a state as text. The divider between two parts of a panel moves with the mouse or, focused, with the arrow keys; a double-click puts it back, and its place is remembered. In a narrow panel the parts stand one above the other.

The Screen and Performance panels see the payloads the app sends. A render whose payload equals the last one sent is not sent ([What a render is](app-model.md#what-a-render-is)), so it adds no bar to the charts and does not count toward the renders in a second. A panel never keeps an optimistic copy: after a command it shows what the app reports next. A panel with nothing to show says what will appear there and the next step, for example "Everything the app does appears here: taps, plugin calls, requests, events and logs." Before the app connects, every panel says so and offers to ask the app to connect.

### Open requests from the inspector

The Navigation panel's Open request form asks the app to show a screen the way a notification or another source outside the app does ([Opening the app at a screen](app-model.md#opening-the-app-at-a-screen)). It takes a route, the route's parameters as a JSON object and a `detail` JSON object, and sends the protocol's `navigate` command with `open: { source: 'devtools', detail }`. The app handles it as a request while it runs: the screen must declare `open`, which checks the parameters; `onOpen` sees the source `devtools`; the screen's guard runs; and when the screen on top is the route with equal parameters, nothing changes. Navigate, beside it, pushes a screen without these checks.

A history line whose navigation an open request caused shows the request's outcome in place of the reason, with its source and route: Opened, Replaced (the screen on top was the route with other parameters), Unchanged, Ignored (`onOpen` ignored it, or it named no screen), Refused (the guard refused it) or Dropped (it failed its checks, and the app printed the warning line with the reason). Refused and Dropped stand out as a blocked navigation does. This holds for a request from the form and from a notification chosen in the preview's fallback.

The form is checked with the app in the page and in the Chrome panel, and the editor's preview frames the same page. With a device session as the target, the command is sent to the device. It does not start the app with a request; a scenario covers that start with `t.relaunch({ open })` ([The step object](testing.md#the-step-object)).

### Filtering the tree and warnings

The box above the outline filters it: a node is kept when its type, its label, or one of its plain prop values contains every word typed, case ignored (handler ids are not matched). Matches are set in bold, their ancestors stay visible, and a line below the box counts the matches. `/`, or Ctrl+F (Cmd+F on macOS), moves the keyboard to the box while the Screen panel has focus; Down or Enter moves to the first match; Escape clears the box.

A node gets a warning mark when the renderers will not draw it as written, or when assistive technology cannot name it. Each mark has a tooltip, and its text is part of the row for screen readers; the details pane lists the reasons under Warnings. A button with the warning count shows only the marked nodes.

| Warning       | When                                                                                                                                                                                                                                                                                                 |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Platforms     | The node type is not in the render-tree schema, so neither renderer draws it; a prop is not in the schema, so the renderers ignore it; or a value is not in the prop's list, such as an icon name the icon set lacks.                                                                                |
| Accessibility | An interactive node whose type has a `label` (button, chip, toggle, slider, stepper, and list rows) has no label or a blank one, so VoiceOver and TalkBack have no name to read.                                                                                                                     |
| Layout        | A row or a stack holds a node it cannot hold, which the renderers draw as unsupported (the mark is on that node), or a row holds more than three nodes besides spacers, or three buttons when one shows its label (the mark is on the row); see [row](screens.md#row) and [stack](screens.md#stack). |

The checks come from the schema only. An image without `alt` is not marked, because the schema defines it as decorative, and an icon has no label prop to check.

### Plugin calls in the preview

In the browser preview the plugins run their development fallbacks, and the Activity panel lists each call of a plugin's API with its arguments, its result or its failure and code, and its duration, marked "fallback". On a watch it lists the bridge calls the plugin makes, which can differ: a method of a plugin's API can make no bridge call or several, and `Health.checkPermissions` on watchOS is answered in JavaScript. The arguments and results of the calls that carry credentials are shown as `[redacted]` in the preview as on a watch: `SecureStorage.get` and `set`, the sign-in and credential calls of `SignIn`, and the key and token calls of `Attestation`. A plugin of the app names its own with the `redact` option of `registerPlugin`. The bridge events of such a call carry `redacted: true`, so a tool tells a withheld value from a value that is the text `[redacted]`.

### Simulating sensors

The Simulate panel lists ready-made plugin events under "Send sensor data", grouped by plugin. Send delivers a single event. Run starts a sequence: the first event goes out at once and the rest follow one interval apart, the row shows "Sample n of m", and Stop ends it. One sequence runs per plugin: starting another preset of the same plugin stops the running one. A sequence goes on while another panel is shown. Sequences stop when the inspector closes or switches to another target. Edit copies the first event of a preset into the form under "Send a custom event", which sends any plugin, event, and JSON data.

| Plugin          | Preset                 | What it sends                                                                                                                   |
| --------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `Health`        | Heart rate ramp        | 31 `sample` events with `metric: 'heartRate'`, from 70 to 150 bpm over 30 s, one a second                                       |
| `Health`        | Heart rate sample      | One `sample` at 72 bpm                                                                                                          |
| `Health`        | Steps                  | 10 `sample` events with `metric: 'steps'`, from 2 to 20, one a second                                                           |
| `Location`      | Short walk             | 10 `position` events 3 m apart, heading north from the Royal Observatory, Greenwich (51.4779, -0.0015), accuracy 5 m, every 2 s |
| `Location`      | Location lost and back | `availability` with `available: false`, then `true` 5 s later                                                                   |
| `Motion`        | Step count rises       | 10 `steps` readings, from 2 to 20, one a second                                                                                 |
| `Motion`        | Climb 10 m             | 11 `altitude` readings, relative altitude from 0 to 10 m and the air pressure falling with it, one a second                     |
| `Buttons`       | Press stem1            | `press` with `button: 'stem1'`                                                                                                  |
| `Sessions`      | Session expiring       | `expiring`                                                                                                                      |
| `Sessions`      | Session ended          | `ended` with `reason: 'expired'`                                                                                                |
| `PhoneLink`     | Message from the phone | `message` with a `text` field                                                                                                   |
| `Notifications` | Notification tapped    | `action` with `id: 'dev-1'` and `actionId: 'tap'`                                                                               |
| `SignIn`        | Credential revoked     | `revoked`                                                                                                                       |

The walk starts at a public landmark, so a recorded session never holds a private place. The payloads follow the TypeScript types of the plugins: when a plugin changes an event name or a payload field, the type check of `@wearjs/devtools` fails until its presets follow. Timestamps are the time each event is sent. Speech and attestation have no events, so they have no presets.

Every preset event, like a custom one, is the `emitPluginEvent` command. On a watch the native bridge hands it to the plugin's listeners as if the platform had sent it. In the browser preview there is no bridge: the runtime reports the event, which the Activity panel lists, and hands it to the plugin's development fallback (`DevHealth` and the others), which the app creates on its first call to the plugin.

Presets of some plugins are listed last and marked:

- "Capability off": the capability is off in `wear.config.json`. A development build declares its capabilities to the tools (`wear dev` and `wear sync --dev` do), and a watch build without the capability has no native handler for these events. The browser preview still delivers them to the development fallback.
- "Not used yet": the app reports plugin calls and none of them went to this plugin. Apps on a watch report their calls, and in the browser preview the development fallbacks report theirs ([Plugin calls in the preview](#plugin-calls-in-the-preview)).
- "Not on watchOS": watchOS gives apps no hardware buttons, so the Buttons presets carry this mark when the app runs on watchOS.

### Answering plugin calls

A failed call shows its code, such as `PERMISSION_DENIED` or `UNAVAILABLE`, next to its status in the Activity panel: the code the app reads as `error.code`, and the selected call shows the code before the message. The search box matches codes as well. "Make this call fail" in the details of a call opens the Simulate panel with that call filled in.

"Make a plugin call fail" in the Simulate panel gives the calls of one plugin method an answer a shell gives, so that the app's handling of it can be tried without a watch that produces it. The form reads as a sentence, "When the app calls Storage get answer with DISABLED the next time":

- **The plugin and the method**: the plugins the app registered, and the methods that the plugin's failure table names, its permission requests, and the methods called so far, with the one called last chosen. "Another method…" takes any other name.
- **The answer**, in this order:
  - "every permission denied", for a permission request (`requestPermissions` of Health, Location, Motion and Notifications). The call resolves with the data the shells send when the user denies every permission the request asks for; it does not reject. In the preview the development fallback records the denial, so its `checkPermissions` and its calls that need the permission agree. The watchOS shell does not report a refused HealthKit read, so a device session on watchOS does not offer it for Health.
  - The `PERMISSION_DENIED` failures of the plugin's failure table, then its other failures: the `..._FAILURES` table each plugin package exports (see [Plugins](plugins.md)). Only failures that a shell raises are offered; in a device session, only those that the shell of that platform raises; and an entry whose message names another method is left out.
  - The failures of the shell itself, with its messages: `DISABLED`, as the shell answers a call of a plugin whose capability is off in `wear.config.json` (for the built-in plugins, which name their capability), and `NOT_IMPLEMENTED`, as it answers a call of a plugin of the app it has no handler for. A built-in plugin is not offered `NOT_IMPLEMENTED`: the shell answers its calls with its handler, or with `DISABLED` when its capability is off. In the preview, `NOT_IMPLEMENTED` needs the platform the message names, `watchos` or `wearos`.

  A placeholder of a message other than those the app fills in (the method, the plugin, the setting), such as `{reason}`, needs a value.

- **How often**: the next time only, or every time until the answer is removed.

Set answer sends the `setPluginAnswer` command. The app checks it against what its plugins describe, then holds the answer, which the panel lists with a Remove button, or refuses it and says why, for example `Storage has no failure "melted" in its failure table.` A plugin the app has not registered, a failure that is not in the plugin's table, a failure only the plugin's JavaScript raises, one the platform's shell never raises, a failure of another method, a placeholder without a value, `DISABLED` for a plugin without a capability, `NOT_IMPLEMENTED` for a built-in plugin, and every permission denied for a method that is not a permission request the plugin describes are refused. A failure rejects the call with a `WearError` that has the failure's code and message and the call's `plugin` and `method`, as a failure of the shell would; the Activity panel marks the call "answered", and the panel says when an answer for the next call has been used.

Where an answer applies:

- In a device session (a simulator, an emulator or a watch), the runtime answers the bridge call of that name before it is sent, so the shell never receives it; every permission denied resolves it with the data the shell sends for a denial, which the plugin reads as it reads the shell's answer. The method is the bridge method, which for most calls is the method of the plugin's API. A call that a plugin answers in JavaScript without the bridge, such as `Health.checkPermissions` on watchOS, is not answered.
- In the browser preview there is no bridge. The runtime answers the call of the plugin's API, such as `Storage.get(...)`, before the development fallback runs.
- Answers belong to the running script: a reload of the page, or of the app on a device, forgets them.

A plugin tells the tools about itself with `describePlugin({ failures, capability, denials })` from `@wearjs/core`: its failure table, the capability that turns it on, and, for each permission request, the data a shell sends for a denial and what the call returns in the preview. The built-in plugins call it at load inside a `__WEAR_DEV__` check, so that a release bundle holds neither the description nor the code that answers calls. A plugin of the app without a description can still be answered with `NOT_IMPLEMENTED`.

### Requests

The Activity panel lists the app's `fetch` calls with the time, the method, the host and path, the status and the duration; Requests shows only them. A call that failed shows its message and a kind read from it: `BLOCKED` for a refusal of the network policy, `TOO_MANY_REDIRECTS`, `TOO_LARGE` for a body over 8 MB, `INVALID_URL`, and `NETWORK_ERROR` for any other failure, which keeps the platform's message (the shells reject a `fetch` with a message and no code). A refusal reads "Refused", and its details give the policy's reason, such as `host api.example.org is not in network.allow`. The details show the URL, the request headers, the size of the response body, and the request's body: a text body up to its first 2000 characters with its size, or the kind of another body in brackets (`[Blob]`). The values of `Authorization`, `Cookie` and `Proxy-Authorization` are `[redacted]`, and the response body is not shown, only its size. A refused or failed call and a status of 400 or more count as problems, which the Problems filter shows and the tab's badge counts. The search box matches the method, the URL, the status, the kind and the message.

The runtime hook lists the calls from the script's side, in development builds only: it wraps the global `fetch` and leaves what the app's promise settles with as it is. On a device the shell is not changed; a refusal there is the shell's own message. In the preview the page's own requests to the dev server are not listed, and the app's `fetch` follows the network policy of the project.

### The network policy in the preview

The preview applies `network.allow` of `wear.config.json` to the app's `fetch` as a debug build of a shell does, with the shells' messages, so the app sees the refusals a shell gives ([Network policy](configuration.md#network-policy)). The page reads the list at each load:

- A URL that is not HTTPS is refused with `blocked by network policy: only https URLs are allowed`, except plain HTTP to `localhost`, `127.0.0.1` and `::1`, which a debug build allows and a release build refuses.
- A URL with a backslash before its path, or with a user name or password, is refused from its text before the browser parses it, with `blocked by network policy: URL has a backslash before its path` or `blocked by network policy: URL has a user name or password`.
- A host the list does not name is refused with `blocked by network policy: host <host> is not in network.allow`, and a URL without a host, such as a relative one, with `blocked by network policy: URL has no host`. A URL the browser cannot parse rejects with `invalid URL`, as on watchOS.
- A response that a redirect brought from a URL the policy refuses rejects with the same message; the browser has followed that redirect by then, where a shell stops before it. A body over 8 MB rejects with `response body exceeds the 8 MB fetch limit`. The call resolves once the body has arrived, as on a watch.

What a browser does not show a page is not applied: it follows redirects by itself, so the preview checks where the redirects ended and not each hop, and not their count of five; the headers that a shell stops sending after a redirect to another origin are the browser's to handle (it removes `Authorization`, and a page cannot set `Cookie` or `Proxy-Authorization`), and so are the browser's own cookies and cache; and the shells' 30-second timeout is not applied. A browser applies CORS, which the shells do not, so a server that sends no CORS headers fails in the preview. The Wear OS emulator's name for the development machine, `10.0.2.2`, is not a loopback host in a browser.

`pnpm test:e2e requests` checks this in headless Chrome: an allowed call to a loopback server listed with its status, a call to a host the list does not name refused with the policy's message on the screen and listed with its reason, the `Authorization` header shown as `[redacted]`, and none of the page's own requests listed.

### Picking a node

Selecting a node in the Screen panel outlines it in the preview. The Inspect button under the watch works the other way: it arms the preview for one pick, the next click on a rendered node selects it in the Screen panel, which opens, instead of activating it, and the button turns off. Escape or a second click on the button cancels. Highlighting and picking need a preview made with `@wearjs/preview`, which `wear dev` and a documentation page can provide.

### Session files

Save in the inspector's bar writes what the inspector holds to a file: the session's events as they arrived, each kind kept as far back as its panel keeps it (by default 50 renders, 500 log and error entries, 200 actions, 100 navigation changes, 100 changes per state scope, 200 plugin calls, 200 plugin events and 200 requests), the latest `hello`, and the source positions found for the frames of its errors. What a panel's Clear removed is not saved. Save asks for a name (the app id and platform by default) and whether to include app data, and suggests the file name `<name>-<time>.wear-session.json`. Open reads a saved file and shows it in the inspector in place of the app: the bar says `Session file`, and a line under it gives the name, the time it was saved, and whether app data was left out. Nothing is executed and no command is sent: Refresh is gone, the State panel neither edits nor restores, the Navigation panel neither goes back nor navigates, and the other controls that send a command (a node's action, a sensor preset) do nothing. Close file returns to the app, which went on in the meantime.

Without Include app data, the file holds the app data's shape and not its values:

| Event                                    | Replaced                                                                                                                                                                                                                  | Kept                                                                                                                                                                                                           |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `state`                                  | The value of the app state and of each store.                                                                                                                                                                             | The store name and the changed keys.                                                                                                                                                                           |
| `render`                                 | Every text on the screen (`[removed]`), a control's value (the lowest it allows; a toggle's becomes off), node keys and list row ids (stand-ins `key-1`, `row-1`, the same for the same value, also inside a handler id). | Node types, handler ids, roles, colours, icon names, image asset paths, bounds, steps, sizes, other on/off props, the screen id and the timings.                                                               |
| `navigation`                             | The params of each screen on the stack.                                                                                                                                                                                   | The screen ids and the reason.                                                                                                                                                                                 |
| `action`                                 | The value, or the stand-in of the row it names.                                                                                                                                                                           | The handler id (its keys replaced as on the screen) and the outcome.                                                                                                                                           |
| `bridge`                                 | The arguments of a call, and the data of a result or a plugin event.                                                                                                                                                      | The plugin, method, event name, callback id, phase, timings, the failure message and code, whether the tools answered the call (`simulated`), and whether its arguments and result were withheld (`redacted`). |
| `request`                                | The headers and the body of a call, the values of the URL's query, its fragment, and the credentials before its host.                                                                                                     | The method, the scheme, host, port and path, the names of the query, the status, the sizes, the timings, the failure message and kind, and the policy's reason.                                                |
| `pluginAnswers`                          | Left out: the answers the tools give to plugin calls, with the values typed for their messages.                                                                                                                           | Nothing.                                                                                                                                                                                                       |
| `test`                                   | Left out: the results of `wear test --target`, which hold the screens and calls of a scenario.                                                                                                                            | Nothing.                                                                                                                                                                                                       |
| `record`                                 | Left out: the records of a recording, which hold the answers and events the app received.                                                                                                                                 | Nothing.                                                                                                                                                                                                       |
| `hello`, `log`, `error`, `failureTables` | Nothing.                                                                                                                                                                                                                  | Everything, as the app reported it.                                                                                                                                                                            |
| another type                             | Every field.                                                                                                                                                                                                              | `type` and `at`.                                                                                                                                                                                               |

A shape keeps the structure: an object keeps its keys, an array its length, every string becomes `[removed]`, every number 0 and every boolean false, so object keys stay. Log lines, error messages and the failure messages of plugin calls and requests are kept as the app wrote them: they are your own diagnostics, so keep user data out of them, or do not share the file. Every field of every event type has a rule in the inspector (`EVENT_FIELD_RULES`), and a field without one is left out, so a field that a later version of the protocol adds reaches a file only once it has a rule. A node or prop that the inspector's schema does not know becomes its shape, apart from nested node types and handler ids. With Include app data the events are saved as they arrived.

The file is JSON:

```json session
{
  "format": "wearjs-session",
  "version": 1,
  "name": "com.example.workouts on watchos",
  "savedAt": "2026-12-05T10:15:30.000Z",
  "appData": "removed",
  "events": [
    {
      "type": "hello",
      "platform": "watchos",
      "protocolVersion": 1,
      "schemaVersion": 1,
      "at": 1764929730000
    }
  ],
  "frames": [
    {
      "file": "app.js",
      "line": 12,
      "column": 5,
      "resolved": { "file": "app/app.js", "line": 40, "column": 9, "inProject": true }
    }
  ]
}
```

`events` are developer-tools protocol events; `frames` holds each position of an error's stack that the dev server answered for, with the source position (`resolved`, or `null` when it had none), so an opened file shows the same mapped frames without a server. A mapped frame opens the editor when the host can: the `wear dev` page and the Chrome panel ask the dev server, the Visual Studio Code panel opens the project file. These tools open version 1. A file that is not JSON, not a session file, or of another version is refused with one of:

```text message
This file is not a wear.js session file. It is not JSON.
```

```text message
This session file has version <n>; these tools open version <m>. Open it with the wear.js tools that saved it.
```

Where it works: the `wear dev` page (Save downloads the file through the browser, Open uses its file chooser), the Chrome panel (the same, and Open session file is also on the panel's empty page), and Visual Studio Code: in the preview panel Save shows the editor's save dialog, starting in the project folder, and writes the file where you choose; the bar then says where it went, or `Not saved.` when the dialog is cancelled. To open a saved file there, use `wear.js: Open Session File` (below), which needs no running preview.

## Device sessions

A device session connects the dev page to an app that runs on a simulator, an emulator, or a watch. A device-side client, built with the developer-tools hook (`--dev`), says hello to the dev server, posts the app's events in batches, and fetches commands by long poll over plain HTTP. The client is the app itself, except for a physical Apple Watch, where the CLI speaks for the app (see the table below). Requests carry a per-start device token that is never part of the page; `wear dev --devices` prints it as `device: <base url> <token>`. An Android emulator reaches the host as `10.0.2.2` ([Android: emulator networking](https://developer.android.com/studio/run/emulator-networking)), and the server accepts that alias on the device routes only.

When a session exists, the page's bar offers the devices by name and `Copy on this computer`, the app in the page. A device that connects is shown by itself: the page mirrors its screen, taps and back in the mirror go to the device, and the inspector follows that session. A second device that connects does not take over, and once you choose the copy on this computer, the page stays with it until you choose a device or close the tab. When the session on show ends, the page returns to the copy and says so.

The app and the tools work together only when they speak the same developer-tools protocol and render-tree schema version. A session of another version is still listed, and the inspector shows a banner across its panels with the reason. For another developer-tools protocol the inspector reads nothing after the app's hello, Refresh is off, and the server answers a command for the session with HTTP 409 instead of delivering it. For another schema the events are shown, and the Screen panel shows the message instead of an outline.

### Targets

`wear dev --target <platform>` starts the server and then builds, installs, and launches a development build.

| Target                             | How the app reaches the server                                                                                                                                                                                                                       |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `watchos` (simulator)              | The simulator shares the Mac's loopback, so the app talks to the server over HTTP.                                                                                                                                                                   |
| `watchos --device [name]`          | A physical watch cannot be assumed to reach the Mac over the network. Events travel on the app's console output through `devicectl`, and commands are copied into the app's data container as files.                                                 |
| `wearos` (emulator)                | The app is its own client and reaches the server at `10.0.2.2`.                                                                                                                                                                                      |
| `wearos --device [name or serial]` | A physical watch, never an emulator. The CLI adds an `adb reverse` rule for the port ([Android: adb port forwarding](https://developer.android.com/tools/adb)), so the app reaches the server at `127.0.0.1`, and removes it when the command stops. |

- `--device` needs `--target`, and fails with `--device needs --target <platform>, for example --target watchos.` otherwise. On watchOS it also needs `watchos.teamId`.
- The page shows how far the app is: build, copy, start. The device is shown by itself once the app on it has started; until then the page runs the copy on this computer.
- The CLI streams the app's log into the terminal as `[app] ...`. Type `r` and Enter to start the app again without rebuilding; Ctrl+C stops it. Reload app in the page does the same while the device is on show.
- When the connection to a physical Apple Watch drops while the app is copied to it, the copy is tried two more times. If those fail too, the server keeps running, and Try again in the page, or `r` and Enter, installs the app that is already built.
- When the copy to a device fails for another reason, the server keeps running too: the page and the terminal give the tool's reason, and Try again installs the app without a new build. A failed build ends the command.
- A command from the tools, such as an answer for a plugin call, is sent to a physical Apple Watch up to three times while the watch cannot be reached.
- When the app on a physical Apple Watch ends, or the connection to the watch drops while it runs, the page says so, keeps the last screen and the inspector's lists, and offers Start the app.
- On a physical Apple Watch the app is suspended while the display is off, and commands wait until it is active again.
- Over HTTP the app retries a failed request after 1 second, doubling the wait up to 15 seconds. After eight failed requests in a row, about a minute, or when the server answers that it no longer knows the app's session (after ten minutes without a request from the app, or when 16 newer sessions replaced it), the app stops its channel for the rest of the process and logs `dev channel stopped: <reason>. Launch the app from wear dev to connect again.` A restarted `wear dev` has a new device token, which an app of the earlier run does not have, so that app does not connect to it either: `wear dev --target`, and `r` in its terminal, launch the app again with the current settings.
- On Wear OS the CLI hands the app its server address, token and client id as a file in the app's private storage, written with `adb shell run-as` before each launch. `run-as` works for debuggable builds only, and no other app can write there. The app reads the file once when it starts and deletes it, so an app started any other way, by the launcher or by another app, has no channel.
- The channel exists in debug builds only. On watchOS it adds no entitlements; its HTTP to the dev server needs the local-networking exception of App Transport Security, which only the Debug configuration's Info.plist carries. On Wear OS the release source set holds a stand-in with no network code, and cleartext HTTP is allowed in debug builds only.

### Reload without a rebuild

With `--target` or `--devices`, saving a source file updates the running app without building or installing it again. The browser page rebuilds as before. The server also builds a device bundle after a short quiet period of about 150 ms (a burst of saves gives one build) with the same steps `wear sync --dev` uses, one script for every platform. It gives each successful build an id and tells the connected app to load it. The app restarts its script with the new bundle: an app with `restore` comes back on the screen it showed, and another app shows its first screen. A build that fails is reported in the terminal and in the page like any build error, and the app keeps running what it has.

| Target                          | How the bundle reaches the app                                                                                                                                                                                                                      |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `watchos` (simulator), `wearos` | The app receives a reload instruction on its commands long poll, fetches `GET /__wear/device/bundle` with the device token and its session, checks that the build id in the `X-Wear-Bundle-Id` header is the one it was told about, and restarts.   |
| `watchos --device [name]`       | The CLI copies the bundle to `Documents/wear-dev/bundle/<id>.js` in the app's data container with `devicectl device copy to`, and only then copies a command file that carries the instruction. A failed copy is reported and sends no instruction. |

- Time to appear: the rebuild takes a fraction of a second for a typical app. Over HTTP the app is told within its poll, so the restart follows at once. On a physical Apple Watch the app looks for command files every 500 ms (and when the Mac posts a notification) while it is active, and each `devicectl` copy takes about as long as one command; plan on a few seconds in total.
- A reload for an older build is never delivered after a newer one: a queued reload is replaced by the next one, and the CLI skips a build that a newer one overtook.
- A reload goes only to an app built from the project's native side as it is now. A development build carries a shell fingerprint, a hash of the files `wear sync` generates into the platform, and sends it in its hello (on a physical Apple Watch, in its ready line). When `wear.config.json`, a plugin package, an image or the CLI changed after the app was built, the server computes another value, the app keeps its script, and the terminal and the Activity panel say `The app on <device> was built from an older native project than this one (wear.config.json, a plugin or the CLI changed since). Run "wear run <platform>" to rebuild and install it; the running script was left as it is.` Run `wear run <platform>`, or restart `wear dev --target`, to install a new build.
- An app with `restore` keeps its place, through the snapshot it saves for a relaunch ([The app model](app-model.md#restoring-after-a-relaunch)). When the app is in front, the shell first tells the old script that the app leaves the front, so its `onPause` runs and the snapshot is saved; an app that is not in front saved it when it left. The shell offers the snapshot to the new script as a launch does, with the scroll position of each screen, and the new script comes back on the screens it showed, with their parameters and the app state. The limits are those of a relaunch: a snapshot of another layout, one whose stack names a screen the new bundle does not have, and one older than the app's window are dropped, and the app starts at `home`.
- Without `restore` the script starts again from its first screen. In either case the old script's globals, timers, requests in flight, subscriptions and wearx stores are gone. Plugin data that is stored natively (for example Storage) stays.
- The lifecycle goes on as after a launch. Once the new script has loaded, the shell tells it the phase the app is in, so the app's `onPause` and `onResume` hooks run and a snapshot for a relaunch (`restore`) is saved when the app leaves the front.
- A watch whose display is off suspends the app, so the reload is applied when the app is active again; the terminal line for a physical watch says so.
- The inspector's bar shows the app's phase from the last lifecycle event, with `dimmed` while the screen is dimmed, and counts the renders sent while dimmed. For a watch session, the page's Dim screen sends the development channel's display instruction, `{ "channel": "display", "state": "dimmed" }` or `"on"`, which a debug build applies as the system's always-on dimming: the renderer's dimmed drawing, the hints, `onDim` and `onWake`. The screen's brightness and the system's own transition are not part of it. This is the only instruction a tool may send on the channel.
- When the new bundle throws while it loads, the app shows a plain "Reload failed" screen and reports the error to the terminal and the Activity panel. The next successful reload recovers.
- After a restart the app says hello again with the same client id, the server clears the session's buffer, and the new script's starting snapshot follows. The page starts the inspector over for the session on show.
- An app that connects after an edit is brought up to date at once. The native build bundles the source as it was when `wear dev` started, and a relaunch with `r` starts from that bundle. Over HTTP the hello carries the build the running script was loaded from (absent for the built-in bundle), and the server queues a reload when a newer build exists. On a physical Apple Watch the CLI pushes the newest build at the first ready line of each app process. Nothing is sent while only the first build exists, and the hello after a reload names the loaded build, so a reload is never repeated.
- A debug build refuses a bundle over 8 MB and loads one only from the dev server's bundle route or from `Documents/wear-dev/bundle` (physical Apple Watch). None of this exists in release builds: on watchOS it sits inside `#if DEBUG`, and on Wear OS in the debug source set, while the release stand-in holds no bundle loading.

Status: the Wear OS path has run on an emulator and not on a watch, and the watchOS path on a simulator. `pnpm test:emulator:wearos` and `pnpm test:simulator:watchos` check the channel, a reload, a reload that keeps the app's place and a mapped error. [ROADMAP.md](../../ROADMAP.md) lists what remains: the Wear OS path on a watch.

`wear run <platform> --dev` builds and launches a development build without a session.

### Recording and replay

`wear dev --target <platform> --record` keeps what the watch sent into the script, so the session can be run again on the development machine under Node's debugger. With a device session, the page's bar has the controls for it:

- **Record** (while a device is the target) and **Stop recording**. Record builds the recording form of the device bundle, which has the recorder in front of the app's script, and reloads the device sessions to it; the page shows what is written to `.wear/recordings/` and what is left out. Stop recording reloads them to the plain bundle and ends the recording.
- The project's recordings in a list, with **Replay** and **Replay with debugger**. A replay is a process of its own that says hello to the server as a device named after the recording. It appears among the targets; with it chosen, the page mirrors the replayed app and the inspector reads it. The terminal prints the replay's report with the prefix `[replay]`. With the debugger, the process waits for a client on Node's inspector and the page shows its address.

`wear replay --to <url> --token <token>` starts the same kind of replay by hand; the address and the token are on the `device:` line. Recording, replaying, what a recording holds and leaves out, and the debugger are described in [Debugging](debugging.md).

### Source positions on a device

An error that the runtime catches for the app (a handler or listener that threw) reaches the server as an `error` event with the stack the engine printed. The server maps it to your own source file, as it does for the browser preview. An error that nothing caught (the script threw while it loaded, or in a call the shell made into it) is sent by the shell of a development build as an `error` event too, with the engine's message and the context `uncaught error in <file or function>`; a reload whose script throws sends one, with the context `reload of build <id>`. After a protocol mismatch the shell sends its `incompatible <protocol> protocol` event, and not the error the script throws because of it.

- **Activity panel.** With the device session on show, the line of an error has the first frame in your own code (`onTap (app/app.js:12:5)`), library frames stay behind the toggle, and a project frame opens the editor. The entry is drawn first and its frames are replaced when the answer arrives.
- **Terminal.** `[<device name>:error] TypeError: x is not a function (app/app.js:12:5)`. The name is the session's name, or its id when it has none. Without a frame in your source (no stack, a script the server did not build) the line ends after the message. An identical line for the same session is printed once and not again within two seconds. It is printed for both transports, over HTTP and through the console of a physical Apple Watch.

How a position finds its map: the device bundle of a development build, which is what `wear sync --dev` writes and what the server hands to a running app, starts with one line that declares a content id (`var __WEAR_BUNDLE_ID__ = "…";`). The id is a hash of the bundle text and of the source map that belongs to it. The runtime reports it as `bundleId` in its `hello` and `error` events. The server keeps the maps of its last eight device builds under that id and reads a position only through the map of the script the session reported, so it answers with the right position or with none:

- An app built from older source than the server's reports an id the server never built, and its positions stay unmapped.
- An app that reloaded to an earlier build while the server is at a later one is still mapped, through that earlier build, as long as it is among the last eight.
- After the server restarts while the app keeps running, the app is mapped when the new server built the same script (the source did not change) and unmapped when it did not.
- A session forgets its script when the app connects again and learns it from the hello event that follows, so positions of the old script are never read through the new one. The inspector names the script it asks about, and the server answers only while the session still runs it.

What is and is not mapped:

- Only frames of the app's script, which the shells evaluate as `app.js` (watchOS, and Wear OS after a reload) or `app/app.js` (the Wear OS asset). Frames of other scripts and native frames (`at map (native)`) keep the text the engine printed.
- QuickJS prints a line and a column (`at onTap (app.js:12:5)` on watchOS, `at onTap (app/app.js:12:5)` on Wear OS), and the frame is mapped to a line and a column. It has no `Error.captureStackTrace`.
- A `console.log` or `console.error` call has no stack. An exception that nothing caught while the script loads is reported by the shell as its message only, so it has no frame to map.
- A release bundle has no id and no maps; a device never reports one.

## Chrome extension

`packages/chrome-extension` shows the same inspector as a `wear.js` panel in Chrome's DevTools, for any tab whose page exposes the developer-tools hook (`globalThis.__WEAR_DEVTOOLS__`), such as a `wear dev` page. It is private and not published to npm; load it from source.

```sh
pnpm install
pnpm build
```

1. Open `chrome://extensions` and turn on Developer mode.
2. Choose Load unpacked and select `packages/chrome-extension/dist`.
3. Open a page with a wear.js app (for example `wear dev`), open DevTools, and choose the `wear.js` panel.

The extension is Manifest V3 and requests no permissions, content scripts, or background worker. It reads the inspected tab only through DevTools, and only while DevTools is open. On a `wear dev` page the panel does what the page's inspector does:

- **Source positions and the editor.** An error's frames are mapped to your source files and a project frame opens the editor, as in [Source positions and the editor](#source-positions-and-the-editor). The panel asks the page, and the page asks its dev server, so the extension makes no request of its own. On a page without a dev server the frames keep the text the engine printed, and a click on a frame says "This page cannot open files in an editor. Open the panel on a page served by wear dev."
- **Device sessions.** While the page lists device sessions, a Target selector above the panel lists them too, with their platform and status. Choosing one points the panel at that session through the page's relay routes: its events, its commands, and its frames, mapped through the script the session runs. The panel and the page choose their targets separately; highlighting and picking work while both show the same one. When the session ends, the panel returns to the copy on this computer and says so.
- **Session files.** Save and Open as on the page ([Session files](#session-files)); the panel's page also offers Open a session file while the tab has no app.

Highlighting and picking work when the tab is a `wear dev` page. The panel follows the DevTools theme, also when it changes while the panel is open. On a page without a wear.js app it says "No wear.js app on this page. Open a page served by wear dev." with a link to this guide, and it comes back to that text about three seconds after the tab navigates to such a page. The build output, the store listing and how the panel works are in [DEVELOPMENT.md](../../packages/chrome-extension/DEVELOPMENT.md).

## Visual Studio Code extension

`packages/vscode-extension` runs the CLI from the editor, lists watches, simulators, and emulators in an Explorer view, opens the `wear dev` page and inspector in a panel beside the code (`wear.js: Open Preview` starts `wear dev --port 0 --embed`), completes and validates `wear.config.json` from the bundled schema, adds a snippet for each Glance component, and shows problems from the CLI in the Problems panel. It is private and not published to npm.

```sh
pnpm install
pnpm build
```

Then open `packages/vscode-extension` in the editor and start the `Run Extension` launch configuration (F5). In the window that opens, open a folder that holds a `wear.config.json` and run `wear.js: Open Preview` from the command palette. The extension needs the CLI installed in the project, because its default command is `npx --no -- wear`, which never downloads a package; the `wearjs.cliCommand` setting changes how the CLI is started, for example to `pnpm exec wear`. It is disabled in untrusted workspaces and in virtual workspaces, and in a remote window it runs on the remote side, where the project is. The preview panel follows the editor's colour theme, light, dark, or high contrast, also when it changes while the panel is open: a script in the panel posts the theme kind to the framed page. Opening a node's source from the inspector and choosing a specific simulator are not available yet; [DEVELOPMENT.md](../../packages/vscode-extension/DEVELOPMENT.md#not-there-yet) lists what is missing.

`wear.js: Open Session File` asks for a saved session file ([Session files](#session-files)) and shows it in the inspector, read-only, in a panel of its own beside the editor; it needs no running preview. The panel follows the editor's theme, and a mapped frame opens its file in the editor at its line and column when the file is inside the project. A file that cannot be opened is refused with the reason as an error notification.

`wear.js: Start Recording` and `wear.js: Stop Recording` do what the page's Record and Stop do for the preview that `wear.js: Open Preview on Target` started; without such a preview they say so. `wear.js: List Recordings` runs `wear replay --list`, and `wear.js: Replay Recording` asks for one of the project's recordings and runs `wear replay <name>` in a terminal. `wear.js: Replay with Debugger…` asks for a recording and for where to stop, starts `wear replay <name> --inspect=0 --break <error or start>`, and attaches the editor's JavaScript debugger, as a `node` attach configuration, to the address that the command prints; ending the debug session ends the replay ([Debugging](debugging.md)). `wear.js: Write as Scenario…` asks for a recording and runs `wear replay <name> --to-scenario` in a terminal ([Writing a recording as a scenario](debugging.md#writing-a-recording-as-a-scenario)).

### Commands

All commands are in the category `wear.js`.

| Command                         | Runs                                                                                                           |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Sync                            | `wear sync`                                                                                                    |
| Run                             | `wear run <platform>` on the selected target (asks if none)                                                    |
| Run on Simulator or Emulator    | `wear run <platform>`; the platform of the target, else asked                                                  |
| Run on Watch                    | `wear run <platform> --device`, with `=<name>` for a chosen watch                                              |
| Build                           | `wear build <platform>` (`--device` for a physical target)                                                     |
| Build for Release               | `wear build <platform> --release`, platform asked                                                              |
| Doctor                          | `wear doctor`                                                                                                  |
| Add Platform                    | `wear add <platform>`, platform asked                                                                          |
| Refresh Devices                 | `wear devices --json`, shown in the view                                                                       |
| Select Target                   | picks the target for Run and Build                                                                             |
| Open Preview, Stop Preview      | `wear dev --port 0 --embed` in a panel                                                                         |
| Open Preview on Target          | the same with `--target <platform>` (and `--device=<name>`)                                                    |
| Start Recording, Stop Recording | the page's Record and Stop, for the running preview's device sessions                                          |
| List Recordings                 | `wear replay --list`                                                                                           |
| Replay Recording                | `wear replay <recording>`, the recording asked                                                                 |
| Replay with Debugger            | `wear replay <recording> --inspect=0 --break <error or start>`, then attaches the editor's JavaScript debugger |
| Write as Scenario               | `wear replay <recording> --to-scenario`, the recording asked                                                   |
| Open Session File               | a saved session file in the inspector, read-only                                                               |
| Create App                      | `npm create wear@next <name>` in a folder you pick                                                             |
| Install @wearjs/cli             | the project's package manager adds the CLI (see below)                                                         |
| Turn Capability On or Off       | edits `capabilities` in `wear.config.json`, then `wear sync`                                                   |

Create App can run in any window. Install @wearjs/cli shows in the command palette in a
folder with a `wear.config.json`, and Turn Capability On or Off and Open Preview on
Target once the CLI starts there. Two more commands, `wear.previewScreen` and
`wear.applyFix`, belong to the Preview lens and the quick fixes and are not in the
palette.

With several workspace folders, or a `wear.config.json` in a subfolder, the project is
the nearest folder with a `wear.config.json` above the active file, else the first
workspace folder with one, else the first one found in the workspace. The status bar
message shows which project a command acts on.

`wear run` has no option to choose one simulator, so a simulator target selects the
platform; a physical watch is passed by name.

### Project view, welcome text, and walkthrough

The Explorer has a second view, Wear Project, under Wear Devices:

- **Platforms.** watchOS and Wear OS, each `not added`, `not synced`, `needs sync`, `synced`, or `added`. Sync is on the Platforms row and Add Platform on a platform that is not added. Because `wear sync` rewrites a file only when its content changes, `needs sync` is shown only when it is certain: the generated files' list was written by another CLI version, or `wear.config.json` changed after a sync the extension ran. A status bar item next to the target shows a spinner while a `wear sync` task runs and the result after it.
- **Capabilities.** One checkbox per capability of `wear.config.json`, from the CLI's schema that ships with the extension, with its description as the tooltip and `default` when the file does not set it. A change edits only that value of the file (or adds the key at the end of `capabilities`), keeps its formatting and comments, saves it, and runs `wear sync` when a platform is added. `wear.js: Turn Capability On or Off` does the same from the command palette.

The states of a platform:

| State        | When                                                                                                                                    |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `not added`  | there is no `platforms/<name>`                                                                                                          |
| `not synced` | `platforms/<name>` has no `.wear/generated.json`                                                                                        |
| `needs sync` | the list was written by another CLI version than `wear --version` reports, or `wear.config.json` changed after a sync the extension ran |
| `synced`     | a sync the extension ran saw the current `wear.config.json`, or a generated file is newer than it                                       |
| `added`      | none of these can be told, for example after a sync in a terminal that changed no file                                                  |

When a view has nothing to show it says why. Without a `wear.config.json` it links to `wear.js: Create App`, which runs `npm create wear@next <name>` in a folder you pick, and to [Getting started](getting-started.md). When the CLI command does not start in the project (the extension runs `wear --version` to find out), it links to `wear.js: Install @wearjs/cli`, which adds the CLI with the package manager the project uses, read from the `packageManager` field or the lockfile.

The walkthrough `Get Started with wear.js` on the editor's Welcome page has five steps: create an app, open the preview, inspect a screen, run on a watch, and turn on a capability.

### Diagnostics in the editor

The extension runs two CLI commands in the background, one at a time, 400 ms after the last event, and drops the result of a run that a newer one has overtaken:

| When                                  | Command                    | Shown                                                                                                                          |
| ------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `wear.config.json` is opened or saved | `wear doctor --json`       | The configuration findings on the file, at the key in each finding's `path`, with the fix; the toolchain checks are not shown. |
| A source file under `appDir` is saved | `wear sync --check --json` | The bundle's errors and warnings at their file, line, and column; a clean run removes them.                                    |

`wear sync --check` builds the bundle that `wear sync` would write, through the same stages, and writes nothing, so it needs no platform project. Its JSON is `{ "errors": [...], "warnings": [...] }`; each entry has a `message` and, when the bundler names a place, a `file` relative to the project, a 1-based `line` and `column` (the column counted in UTF-16 code units, as editors count), and a `length`. An error stops `wear sync` and makes the check exit with 1; a warning, for example a BigInt literal that the ES2017 stage cannot express, does not. The entries include what the engines of the added platforms lack ([Checked at build time](engines.md#checked-at-build-time)); with `--dev` they carry the place in the developer's file, and without it the place is named in the message. `--json` without `--check` is refused, and so is a platform with `--check`.

The extension runs the check without `--dev`, so the engine findings come without a `file`. An entry without a `file` is not shown as a diagnostic: the extension writes it to its `wear.js` output channel as one line with the severity and the message, which names the place.

Two findings of `wear doctor` are not shown: `unknown-config-key`, because the bundled schema marks a key it does not describe, and `config-invalid` when the file is not JSON, because the editor marks the syntax error. When the CLI is missing or prints something else, the extension writes one line to its `wear.js` output channel and shows nothing else.

### Quick fixes

A finding that carries `edits` in `wear doctor --json` ([The configuration review in wear doctor](security.md#the-configuration-review-in-wear-doctor)) gets a quick fix at its key, titled with the finding's fix: turning on the capability a plugin dependency needs, adding a missing usage description, or removing `"notifications": false` when `capabilities.push` is on. A finding that carries `fixes` gets one quick fix per alternative, titled with it, and none is marked preferred: for a capability that is on without its plugin, `Turn off capabilities.<name>` and `Add <package> to package.json`. The extension makes the CLI's edits on the text as it is, each with the minimal edit a capability checkbox makes (comments, key order, and indentation kept), and saves the file, which runs `wear doctor` again. An edit of `package.json` is made on the file next to `wear.config.json`, and the extension then says to install the dependencies with the project's package manager. A fix that changes a capability runs `wear sync` when a platform is added. A file with other unsaved changes is edited and left unsaved. A usage description is added with placeholder text that starts with `TODO:`; the CLI refuses that text, so the next diagnostic points at it until it is replaced.

### Preview lens

Above each screen of `defineApp({ screens: { … } })` in a JavaScript or TypeScript file under `appDir`, a `Preview` lens opens the preview, starting `wear dev` when it does not run, and shows that screen. A screen that expects route params shows `Preview (needs params)` and asks for them as a JSON object; leaving the box empty opens the screen without params. Which screens expect params comes from the routes type of `defineApp<State, Routes>` when `Routes` is declared in the same file (a route typed `undefined`, or optional, takes none), and otherwise from whether the screen's code reads `params`. The screens are found by a scanner that never looks inside strings, template literals, comments, or regular expressions, and that shows no lens for `screens` given as a variable, a spread, or a computed key. `wearjs.codeLens.enabled` turns the lens off.

The lens sends the protocol's `navigate` command to the dev server, which passes it to the page; the page gives it to the app it shows, the app in the page or the device session on show. While no page is connected, the server keeps the latest command for 30 seconds and gives it to the next page, so a screen requested while the panel opens is shown once the app has started.

`wear dev --embed` prints a third line for this, `tools: <base url> <token>`, with the token of the page's own routes; the page that the embed URL serves holds the same token. The command route is `POST /__wear/command?token=<token>` with a matching `Origin` and a body of `{ "type": "navigate", "screenId", "params"? }` or `{ "type": "back" }`. It answers 204 when a page took the command, 202 when it waits for one, and 400 for any other command. An events stream opened with `client=observer` receives the session list and never a command.

### Watch logs

While a preview runs, the extension follows its device sessions the way the inspector does and writes each app's `log` and `error` events to the `wear.js: Watch` output, one line per entry with the time, the device name, and the level:

```text
09:05:07.042 [Series 10] info: workout started
09:05:09.310 [Series 10] error (handler): TypeError: x is not a function
    at onTap (app/app.js:12:5)
```

The dev server maps an error's frames through the source map of the script the session runs ([Source positions on a device](#source-positions-on-a-device)); a frame it cannot map keeps the text the engine printed. A device session needs a development build connected to the preview's server: `wear.js: Open Preview on Target` starts the preview with `--target <platform>` on the target selected in the status bar, with `--device=<name>` for a watch. The output is created with its first line and shows itself at most once per window, as `wearjs.watchLogs.reveal` says: `onError` (the default) on the first error, `always` on the first line, `never` not at all.
