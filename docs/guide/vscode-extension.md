# Visual Studio Code extension

`packages/vscode-extension` runs the CLI from the editor, lists watches, simulators, and emulators in an Explorer view, opens the `wear dev` page and inspector in a panel beside the code (`wear.js: Open Preview` starts `wear dev --port 0 --embed`), completes and validates `wear.config.json` from the bundled schema, adds a snippet for each Glance component, and shows problems from the CLI in the Problems panel. It is private and not published to npm.

```sh
pnpm install
pnpm build
```

Then open `packages/vscode-extension` in the editor and start the `Run Extension` launch configuration (F5). In the window that opens, open a folder that holds a `wear.config.json` and run `wear.js: Open Preview` from the command palette. The extension needs the CLI installed in the project, because its default command is `npx --no -- wear`, which never downloads a package; the `wearjs.cliCommand` setting changes how the CLI is started, for example to `pnpm exec wear`. It is disabled in untrusted workspaces and in virtual workspaces, and in a remote window it runs on the remote side, where the project is. The preview panel follows the editor's colour theme, light, dark, or high contrast, also when it changes while the panel is open: a script in the panel posts the theme kind to the framed page. Opening a node's source from the inspector and choosing a specific simulator are not available yet; [DEVELOPMENT.md](../../packages/vscode-extension/DEVELOPMENT.md#not-there-yet) lists what is missing.

`wear.js: Open Session File` asks for a saved session file ([Session files](developer-tools.md#session-files)) and shows it in the inspector, read-only, in a panel of its own beside the editor; it needs no running preview. The panel follows the editor's theme, and a mapped frame opens its file in the editor at its line and column when the file is inside the project. A file that cannot be opened is refused with the reason as an error notification.

`wear.js: Start Recording` and `wear.js: Stop Recording` do what Record and Stop recording do on the page of `wear dev` ([Recording and replay](device-sessions.md#recording-and-replay)), for the preview that `wear.js: Open Preview on Target` started; without such a preview they say so. `wear.js: List Recordings` runs `wear replay --list`, and `wear.js: Replay Recording` asks for one of the project's recordings and runs `wear replay <name>` in a terminal. `wear.js: Replay with Debugger…` asks for a recording and for where to stop, starts `wear replay <name> --inspect=0 --break <error or start>`, and attaches the editor's JavaScript debugger, as a `node` attach configuration, to the address that the command prints; ending the debug session ends the replay ([Debugging](debugging.md)). `wear.js: Write as Scenario…` asks for a recording and runs `wear replay <name> --to-scenario` in a terminal ([Writing a recording as a scenario](debugging.md#writing-a-recording-as-a-scenario)).

## Commands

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
| Start Recording, Stop Recording | Record and Stop recording of the `wear dev` page, for the running preview's device sessions                    |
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

## Project view, welcome text, and walkthrough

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

## Diagnostics in the editor

The extension runs two CLI commands in the background, one at a time, 400 ms after the last event, and drops the result of a run that a newer one has overtaken:

| When                                  | Command                    | Shown                                                                                                                          |
| ------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `wear.config.json` is opened or saved | `wear doctor --json`       | The configuration findings on the file, at the key in each finding's `path`, with the fix; the toolchain checks are not shown. |
| A source file under `appDir` is saved | `wear sync --check --json` | The bundle's errors and warnings at their file, line, and column; a clean run removes them.                                    |

`wear sync --check` builds the bundle that `wear sync` would write, through the same stages, and writes nothing, so it needs no platform project. Its JSON is `{ "errors": [...], "warnings": [...] }`; each entry has a `message` and, when the bundler names a place, a `file` relative to the project, a 1-based `line` and `column` (the column counted in UTF-16 code units, as editors count), and a `length`. An error stops `wear sync` and makes the check exit with 1; a warning, for example a BigInt literal that the ES2017 stage cannot express, does not. The entries include what the engines of the added platforms lack ([Checked at build time](engines.md#checked-at-build-time)); with `--dev` they carry the place in the developer's file, and without it the place is named in the message. `--json` without `--check` is refused, and so is a platform with `--check`.

The extension runs the check without `--dev`, so the engine findings come without a `file`. An entry without a `file` is not shown as a diagnostic: the extension writes it to its `wear.js` output channel as one line with the severity and the message, which names the place.

Two findings of `wear doctor` are not shown: `unknown-config-key`, because the bundled schema marks a key it does not describe, and `config-invalid` when the file is not JSON, because the editor marks the syntax error. When the CLI is missing or prints something else, the extension writes one line to its `wear.js` output channel and shows nothing else.

## Quick fixes

A finding that carries `edits` in `wear doctor --json` ([The configuration review in wear doctor](security.md#the-configuration-review-in-wear-doctor)) gets a quick fix at its key, titled with the finding's fix: turning on the capability a plugin dependency needs, adding a missing usage description, or removing `"notifications": false` when `capabilities.push` is on. A finding that carries `fixes` gets one quick fix per alternative, titled with it, and none is marked preferred: for a capability that is on without its plugin, `Turn off capabilities.<name>` and `Add <package> to package.json`. The extension makes the CLI's edits on the text as it is, each with the minimal edit a capability checkbox makes (comments, key order, and indentation kept), and saves the file, which runs `wear doctor` again. An edit of `package.json` is made on the file next to `wear.config.json`, and the extension then says to install the dependencies with the project's package manager. A fix that changes a capability runs `wear sync` when a platform is added. A file with other unsaved changes is edited and left unsaved. A usage description is added with placeholder text that starts with `TODO:`; the CLI refuses that text, so the next diagnostic points at it until it is replaced.

## Preview lens

Above each screen of `defineApp({ screens: { … } })` in a JavaScript or TypeScript file under `appDir`, a `Preview` lens opens the preview, starting `wear dev` when it does not run, and shows that screen. A screen that expects route params shows `Preview (needs params)` and asks for them as a JSON object; leaving the box empty opens the screen without params. Which screens expect params comes from the routes type of `defineApp<State, Routes>` when `Routes` is declared in the same file (a route typed `undefined`, or optional, takes none), and otherwise from whether the screen's code reads `params`. The screens are found by a scanner that never looks inside strings, template literals, comments, or regular expressions, and that shows no lens for `screens` given as a variable, a spread, or a computed key. `wearjs.codeLens.enabled` turns the lens off.

The lens sends the protocol's `navigate` command to the dev server, which passes it to the page; the page gives it to the app it shows, the app in the page or the device session on show. While no page is connected, the server keeps the latest command for 30 seconds and gives it to the next page, so a screen requested while the panel opens is shown once the app has started.

`wear dev --embed` also prints the line `tools: <base url> <token>` for this, with the token of the page's own routes; the page that the embed URL serves holds the same token. The command route is `POST /__wear/command?token=<token>` with a matching `Origin` and a body of `{ "type": "navigate", "screenId", "params"? }` or `{ "type": "back" }`. It answers 204 when a page took the command, 202 when it waits for one, and 400 for any other command. An events stream opened with `client=observer` receives the session list and never a command.

## Watch logs

While a preview runs, the extension follows its device sessions the way the inspector does and writes each app's `log` and `error` events to the `wear.js: Watch` output, one line per entry with the time, the device name, and the level:

```text
09:05:07.042 [Series 10] info: workout started
09:05:09.310 [Series 10] error (handler): TypeError: x is not a function
    at onTap (app/app.js:12:5)
```

The dev server maps an error's frames through the source map of the script the session runs ([Source positions on a device](device-sessions.md#source-positions-on-a-device)); a frame it cannot map keeps the text the engine printed. A device session needs a development build connected to the preview's server: `wear.js: Open Preview on Target` starts the preview with `--target <platform>` on the target selected in the status bar, with `--device=<name>` for a watch. The output is created with its first line and shows itself at most once per window, as `wearjs.watchLogs.reveal` says: `onError` (the default) on the first error, `always` on the first line, `never` not at all.
