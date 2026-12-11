# wear.js for Visual Studio Code

Drives the `wear` command-line tool from the editor and shows the browser preview
and inspector of `wear dev` beside the code. It adds a schema for
`wear.config.json` and snippets for the Glance components.

This package is private: it is built and run from the repository, and not published.
The `publisher` field in `package.json` (`publisher-id-not-chosen`) is a placeholder
until the publisher id is chosen.

## Features

- Commands for `wear sync`, `run`, `build`, `build --release`, `doctor` and `add`,
  run as VS Code tasks (named `wear: <command>`) in the project folder, so the output
  is in the terminal panel.
- A `Wear Devices` view in the Explorer that lists watches, simulators and emulators
  (from `wear devices --json`) by platform, with kind and readiness. The target
  selected there or through `wear.js: Select Target` is kept per workspace and shown
  in the status bar; a target that is not ready shows a warning.
- `wear.js: Open Preview` starts `wear dev --port 0 --embed` and frames the page in a
  panel beside the editor, inspector included. One preview per project; closing the
  panel, `wear.js: Stop Preview` or closing the editor stops the server.
- Completion, descriptions and warnings for `wear.config.json`, from a copy of the
  CLI's schema that ships with the extension.
- Snippets for JavaScript and TypeScript: one per Glance component (`WScreen`,
  `WText`, `WMetric`, and so on), generated from the UI package's node specs, with a
  tab stop for each prop in the documented order.
- Diagnostics in the Problems panel, from the CLI (see below).
- A `Wear Project` view under `Wear Devices`: the platforms and what can be told about
  their sync state, and the capabilities of `wear.config.json` as checkboxes (see
  below).
- A second status bar item for `wear sync`: a spinner while a sync task runs, then
  `wear: synced`, `wear: needs sync` or `wear: sync failed`. A click runs `wear sync`.
- Welcome text in both views when the workspace has no `wear.config.json` (links to
  create an app and to the guide) or when the CLI does not start in the project (a
  link that installs it).
- A walkthrough, `Get Started with wear.js`, of five steps: create an app, open the
  preview, inspect a screen, run on a watch, turn on a capability.
- Quick fixes on `wear.config.json` for the findings whose fix the CLI can make
  itself (see Diagnostics).
- A `Preview` lens above each screen of `defineApp` that shows that screen in the
  preview (see below).
- A `wear.js: Watch` output with the log lines of apps in device sessions of the
  preview (see below).
- `wear.js: Open Session File` shows a saved session file in the inspector,
  read-only, in a panel of its own (see below).

## Requirements

- The CLI installed in the project (`npm install --save-dev @wearjs/cli`). The default
  command is `npx --no -- wear`: `--no` stops npx from downloading anything, because the
  bare name `wear` on npm is an unrelated package. Without the CLI installed the
  command fails instead.
- Node.js 22 or later, and the vendor toolchains for the platforms you run on
  (`wear.js: Doctor` checks them).
- Visual Studio Code 1.93 or later.
- A trusted workspace: the extension runs the project's `wear` command, which executes
  code from the workspace, so it is disabled in restricted mode.
- Files on a disk: virtual workspaces (a repository opened from the web without a
  checkout) are not supported. In a remote window (SSH, a container, WSL) the
  extension runs on the remote side, where the project and its CLI are
  (`extensionKind` is `workspace`).

## Commands

All commands are in the category `wear.js`.

| Command                         | Runs                                                                                                           |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Sync                            | `wear sync`                                                                                                    |
| Run                             | `wear run <platform>` on the selected target (asks if none)                                                    |
| Run on Simulator or Emulator    | `wear run <platform>`; the platform of the target, else asked                                                  |
| Run on Watch                    | `wear run <platform> --device[=name]`                                                                          |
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
| Create App                      | `npm create wear@latest <name>` in a folder you pick                                                           |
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

## Session files

`wear.js: Open Session File` asks for a file with the editor's open dialog
(or takes the file it is run on), reads it, and opens a panel beside the
editor whose page checks it with the inspector's `parseSessionFile`. A file
that is not a session file, or of another version, closes the panel and shows
the reason as an error notification. Otherwise the panel, titled
`wear.js Session: <name>`, shows the inspector over the file: read-only, with
the session's name and the time it was saved, and no running preview needed.
The inspector's script and stylesheet ship with the extension
(`dist/inspector/`, copied from `@wearjs/devtools` by the build); the panel's
policy allows those files, one inline script by its nonce, and inline styles.
The panel follows the editor's theme kind. A source frame that the session had
mapped opens its file at that line and column, when the path lies inside the
project; any other path is not opened.

Save in the inspector of the preview panel writes the session through the
editor. When the framed page loads, the panel's script tells it, at the frame's
origin, that the editor saves files (`wear-host-files`). The page then posts a
request (`wear-save-file`, with an id, a suggested name and the text) to its
parent at that origin, instead of starting a download. The script relays only
a request from the frame's window and origin within its size limits. The
extension accepts it (`wear-save-file-accepted`), shows the save dialog in the
project folder with the base name of the suggested name (a directory part from
the page is never used), checks that the text is a JSON object, writes it with
the workspace file system, and answers (`wear-save-file-result`): `Saved as
<path>.`, `Not saved.` for a cancelled dialog, or the reason of a refusal. One
dialog is open at a time; a second request meanwhile is refused. The page
waits 10 seconds for the acceptance and then says `Not saved: the editor did
not answer.`; after the acceptance only the answer ends the request, however
long the dialog stays open. A page of an earlier CLI ignores the offer and
downloads as before, and the page offers nothing to a parent that does not
send it.

## Getting a project ready

The views are shown once the extension is active: in a workspace with a
`wear.config.json`, or after one of its commands ran. When they have nothing to show,
they say why:

- **No `wear.config.json`.** Links to `Create App` and to the getting started guide.
  Create App asks for a parent folder and a folder name (a new or empty folder, as
  create-wear requires; letters, digits, dots, dashes and underscores), runs
  `npm create wear@latest <name>` there as a task, and offers to open the new folder
  when it ends without an error. In a window without a folder, where a task has no
  scope to run in, the command runs in a terminal instead and the offer is not made.
- **The CLI does not start.** On activation, and again when the `wearjs.cliCommand`
  setting or a `package.json` changes, the extension runs `wear --version` in the
  project. When the command cannot be started or exits with an error (with the
  default `npx --no -- wear`, npx exits with 1 when the CLI is not installed), both
  views offer `Install @wearjs/cli`. It runs the project's package manager as a task:
  the `packageManager` field of the nearest `package.json`, else the nearest
  lockfile (`pnpm-lock.yaml`, `yarn.lock`, `bun.lock`, `bun.lockb`,
  `package-lock.json`), looked for from the project folder up to the workspace
  folder, else npm. pnpm gets `--workspace-root` when the project folder holds
  `pnpm-workspace.yaml`. The check runs again when the install ends.

## Wear Project view

| Item         | Shows                                                    | Actions      |
| ------------ | -------------------------------------------------------- | ------------ |
| Platforms    | watchOS and Wear OS                                      | Sync         |
| a platform   | its state (below)                                        | Add Platform |
| Capabilities | how many are on                                          |              |
| a capability | a checkbox; `default` when the file does not set the key |              |

Add Platform shows only on a platform that is not added. The list of capabilities,
their descriptions (the tooltip) and their defaults come from the CLI's schema that
ships with the extension, so a capability the CLI adds appears with the next build.
The view refreshes when a `wear.config.json` or a `platforms/*/.wear/generated.json`
changes and when a sync, run or build task ends.

A checkbox, or `wear.js: Turn Capability On or Off`, sets `capabilities.<name>` in
`wear.config.json` through an edit of the open document: only that value changes, or
the key is added at the end of `capabilities` (which is created when missing) with the
indentation, line endings and comments of the file kept. The file is saved, and
`wear sync` runs when the project has a platform. A file with other unsaved changes is
edited and left unsaved; a file that is not a JSON object is not changed.

`wear sync` rewrites a generated file only when its content changes, so the age of the
files cannot prove that a sync is missing. The extension records, per project and
platform, the `wear.config.json` that each successful task it saw synced: `wear sync`
for every platform, `wear run <platform>` and `wear build <platform>` for theirs. A
platform shows:

| State        | When                                                                                                                                    |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `not added`  | there is no `platforms/<name>`                                                                                                          |
| `not synced` | `platforms/<name>` has no `.wear/generated.json`                                                                                        |
| `needs sync` | the list was written by another CLI version than `wear --version` reports, or `wear.config.json` changed after a sync the extension ran |
| `synced`     | a sync the extension ran saw the current `wear.config.json`, or a generated file is newer than it                                       |
| `added`      | none of these can be told, for example after a sync in a terminal that changed no file                                                  |

The status bar item follows the same states, and shows the result of the last sync
task the extension saw (from a command, the view, or `tasks.json`).

## Walkthrough

`Get Started with wear.js` in the editor's Welcome page has five steps, each with one
action: Create an App, Open the Preview, Open the Inspector, Run the App, Turn On a
Capability. A step is checked off when its command runs; the first one also when the
workspace has a project whose CLI starts. The images are SVG drawn with the theme's
colours.

## Diagnostics

The extension shows two kinds of problems from the CLI in one diagnostic collection,
`wear`. Both run in the background, after a pause of 400 ms with one run at a time; a
burst of saves gives one run, and the result of a run that a newer save has overtaken
is dropped.

- **Configuration.** When `wear.config.json` is opened or saved, the extension runs
  `wear doctor --json` in its folder and shows each configuration finding on the
  file: a `problem` as an error, a `warning` as a warning, a `note` as information,
  with the fix on a second line and the finding id as the code. A finding sits on the
  key the CLI names in its `path`; when that key is not in the file (a finding about
  a missing key), or there is no path, on the first line. The toolchain checks of
  `wear doctor` are left out. So is `unknown-config-key`, because the bundled schema
  already marks a key it does not describe, and `config-invalid` when the file is not
  JSON at all, because the editor marks the syntax error. `config-invalid` is kept
  otherwise: the schema covers types, patterns and allowed values, but not rules
  across keys, such as `capabilities.health` needing the usage descriptions.
- **Bundle.** When a source file under the app directory (`appDir`, `.js`, `.ts`,
  `.json` and the like) is saved, the extension runs `wear sync --check --json`, which
  builds the bundle `wear sync` would write, through the same stages, and writes
  nothing. Its errors (a syntax error, an import that does not resolve, syntax the
  ES2017 stage cannot express, such as top-level `await`) and warnings (for example a
  BigInt literal) appear at their file, line and column. A clean run removes them. An
  error without a file (no app entry, two entries) is written to the output channel.

The rules come from the CLI; the extension only places what it prints. Nothing runs
in an untrusted workspace, or for a `wear.config.json` outside the workspace folders.
When the CLI is missing, is too old to know `--check`, or prints something other than
the expected JSON, the extension shows no message: it writes one line to the
`wear.js` output channel and shows no diagnostics for that run.

### Quick fixes

A finding of `wear doctor --json` that carries `edits` gets a quick fix (the light
bulb, or Ctrl+. / Cmd+.) at its key, titled with the finding's fix; a finding that
carries `fixes` gets one quick fix per alternative, titled with the alternative, and
none of them is marked preferred. The CLI decides what a fix changes; the extension
only makes its edits:

| Finding                                      | Edits                                                                                     |
| -------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `plugin-without-capability-<name>`           | sets `capabilities.<name>` to `true`                                                      |
| `capability-without-plugin-<name>`           | either sets `capabilities.<name>` to `false`, or adds the plugin to `package.json`        |
| `watchos-usage-description-missing`          | adds `watchos.motionUsageDescription` or `locationUsageDescription` with placeholder text |
| `config-invalid`, health descriptions        | adds the missing `watchos.health…UsageDescription` keys with placeholder text             |
| `config-invalid`, push without notifications | removes `"notifications": false` from `capabilities`                                      |

Placeholder text starts with `TODO:`, and the CLI refuses a usage description that
still starts with it, so it never reaches a build: the fix puts the key in place and
the next diagnostic points at the text to replace. A finding whose fix needs the
developer's words or a command has no quick fix.

The edits are made on the text as it is, each with the same minimal edit as a
capability checkbox (comments, key order and indentation kept), then the file is
saved, which runs `wear doctor` again; a fix that changes a capability runs
`wear sync` when a platform is added. An edit that names `package.json` is made on
the `package.json` next to `wear.config.json`, and the extension then says to
install the dependencies with the project's package manager. A file with other
unsaved changes is edited and left unsaved.

## Preview lens

Above each screen of `defineApp({ screens: { … } })` in a JavaScript or TypeScript
file under the app directory, a `Preview` lens opens the preview (starting it when
needed) and shows that screen: the extension sends the developer-tools protocol's
`navigate` to the dev server, which passes it to the app the page shows, the web
preview or the device session on show. A screen sent before the page has loaded is
shown once it has.

A screen that expects route params shows `Preview (needs params)` and asks for them
as a JSON object (empty for none). The extension knows which screens expect params
from the routes type of `defineApp<State, Routes>` when that type is declared in the
same file (a route typed `undefined`, or optional, takes none), and otherwise from
whether the screen's code reads `params`.

The screens are found by a small scanner, not by the TypeScript compiler: it never
looks inside strings, template literals, comments or regular expressions, and shows
no lens for `screens` given as a variable, a spread or a computed key.
`wearjs.codeLens.enabled` turns the lens off. The lens needs a CLI that prints the
`tools:` line with `wear dev --embed`; with an older one the click writes a line to
the `wear.js` output channel.

## Watch logs

While a preview runs, the extension follows its device sessions, the way the
inspector in the page does, and writes the `log` and `error` events of each app to
the `wear.js: Watch` output, one line per entry:

```text
09:05:07.042 [Series 10] info: workout started
09:05:09.310 [Series 10] error (handler): TypeError: x is not a function
    at onTap (app/app.js:12:5)
```

An error's stack frames are mapped by the dev server, through the source map of the
script the session runs, where it can; a frame it cannot map keeps the text the
engine printed. Device sessions exist when the app runs a development build connected
to the server: `wear.js: Open Preview on Target` starts the preview with
`--target <platform>` on the selected target (`--device=<name>` for a watch), which
builds, installs and launches that build. The output is made with its first line and
shows itself at most once per window, as `wearjs.watchLogs.reveal` says: `onError`
(the default) on the first error, `always` on the first line, `never` not at all.

The extension reads the server with the token of the page's routes, which
`wear dev --embed` prints on its `tools:` line to the process that started it; the
same token is in the page that the embed URL serves.

## Recording and replay

`wear.js: Start Recording` and `wear.js: Stop Recording` do what the page's Record and
Stop do, for the preview that `wear.js: Open Preview on Target` started: the device
sessions reload to the recording form of the bundle, and each script start is written to
`.wear/recordings/` in the project. They need a preview with a target; without one the
command says so. `wear.js: List Recordings` runs `wear replay --list`, and `wear.js:
Replay Recording` asks for one of the project's recordings and runs `wear replay <name>`
in a terminal, which prints the report.

`wear.js: Replay with Debugger` asks for a recording and for where to stop (before the
first entry the watch flagged `error`, or before the app script), starts
`wear replay <name> --inspect=0 --break <where>` and attaches the editor's JavaScript
debugger to the address that the command prints, as a `node` attach configuration.
The replayed script carries the source map. Ending the debug session ends the replay. The guide's
Debugging page describes what a replay does and does not reproduce.

`wear.js: Write as Scenario` asks for a recording and runs `wear replay <name> --to-scenario`
in a terminal, which writes the recording as a scenario file in `.wear/recordings/` and prints
the line that runs it with `wear test`. The command stops when the file exists; run it in the
terminal with `--update` to replace the file.

## Settings

| Setting                   | Default            | Description                                                                   |
| ------------------------- | ------------------ | ----------------------------------------------------------------------------- |
| `wearjs.cliCommand`       | `npx --no -- wear` | How the CLI is started; arguments are appended. For example `pnpm exec wear`. |
| `wearjs.codeLens.enabled` | `true`             | The Preview lens above each screen.                                           |
| `wearjs.watchLogs.reveal` | `onError`          | When the `wear.js: Watch` output shows itself: `never`, `onError`, `always`.  |

Each token of the setting is passed to the shell as data: no expansion or shell syntax
in it is interpreted. Quote a token that contains spaces.

## Try it

```sh
pnpm install
pnpm build
```

Then open `packages/vscode-extension` in the editor and start the `Run Extension`
launch configuration (`.vscode/launch.json`, F5). In the window that opens, open a
folder that holds a `wear.config.json`, and run `wear.js: Open Preview` from the
command palette.

## Editor check

```sh
pnpm build
pnpm --filter wearjs-vscode test:editor
```

`scripts/test-editor.mjs` starts the installed Visual Studio Code with the built
extension in an Extension Development Host (`@vscode/test-electron`), on a project that
`wear init` made in a temporary folder, with the workspace packages linked in and one
recording made without a device (`e2e/lib/recording.mjs`), after which the app gets a
plugin of its own for the answer form. `test/editor/suite.ts` runs
inside the editor, executes the extension's commands with `vscode.commands` and reads
back what they did through the editor API: tasks and their exit codes, debug sessions,
the tabs of the panels, diagnostics and code lenses. The project's `wearjs.cliCommand`
runs the CLI through `scripts/editor-cli.mjs`, which keeps a copy of what each run
prints, since the output of a task is not readable through the API. The quick picks and
notifications of the extension are answered by the suite, not shown.

| Step                                     | What is checked                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Activation                               | the extension activates on `wear.config.json` and registers every command of the manifest                                                                                                                                                                                                                                                                                                       |
| Diagnostics                              | `capabilities.health` without its usage descriptions gives `config-invalid` on the file; a syntax error in the app shows at its line; both go after the fix                                                                                                                                                                                                                                     |
| List Recordings                          | the task `wear: replay --list` ends with 0 and lists the recording                                                                                                                                                                                                                                                                                                                              |
| Replay Recording                         | the recording is offered, and its replay ends with 0 and no difference                                                                                                                                                                                                                                                                                                                          |
| Write as Scenario                        | the task ends with 0 and the scenario file exists                                                                                                                                                                                                                                                                                                                                               |
| Replay with Debugger                     | a debug session starts and stops in the replay; ending the session ends the replay's processes                                                                                                                                                                                                                                                                                                  |
| Open Session File                        | the panel takes the name inside the file, which the inspector read; a file of version 2 is refused and its panel closed                                                                                                                                                                                                                                                                         |
| Open Preview, Preview lens, Stop Preview | the panel opens and `wear dev --embed` prints its address; a lens for each screen, and the one for the first screen runs without a problem reported; Stop closes the panel and ends the server                                                                                                                                                                                                  |
| Save in the preview                      | through the editor's debugging port, in the page the panel frames: with the save dialog answered by the suite, Save writes a session file that parses, and the inspector says where it went; no download starts; a cancelled dialog gives `Not saved.` and writes nothing; a request whose name has a directory part reaches the dialog with the base name only                                 |
| Answer form                              | in the Bridge panel of the framed inspector, an answer for the next call of a plugin of the app (the shell's `NOT_IMPLEMENTED`) is set and listed; the app's next call fails with that code and the call after it succeeds                                                                                                                                                                      |
| Start and Stop Recording                 | without a preview on a target, each says what it needs                                                                                                                                                                                                                                                                                                                                          |
| Run, Build, Add Platform                 | Run on Simulator or Emulator, Run on Watch, Build, Build for Release and Add Platform ask for the platform; dismissed, they start nothing                                                                                                                                                                                                                                                       |
| Devices                                  | Refresh Devices ends; Select Target, Run and Open Preview on Target offer one target per device that `wear devices --json` lists (compared by platform), or say there are none. The items of the Wear Devices view are not readable through the editor API                                                                                                                                      |
| Recording on the emulator                | with a Wear OS emulator running: the project gets the `wearos` platform, Open Preview on Target runs `wear dev --target wearos` on it, the framed page mirrors the device session; Start Recording, one tap in the mirror that the emulator follows, and Stop Recording leave a recording of the session, which List Recordings lists. Without a ready emulator the step is reported as skipped |

Requirements: macOS with Visual Studio Code in `/Applications`, or `WEAR_EDITOR_PATH`
set to the editor's executable; the editor is not downloaded. The editor runs with its own user
data and extensions folders in the temporary folder and with installed extensions off
(its built-in JavaScript debugger stays on), so an editor that is open meanwhile is not
touched. It also gets a debugging port on the loopback address, through which the suite
drives the page in the preview panel's frame; the extension itself opens no such port.
A window opens for about a minute and closes when the suite ends. The run is
limited to thirty minutes; the step on the emulator builds the app with Gradle. It prints `ok - <step>` or `not ok - <step>: <reason>`, and on a
failure the last lines the editor printed. It is not part of `pnpm test`.

Not covered: Create App (it asks for a folder with the system dialog), Install
@wearjs/cli, Doctor and Sync as tasks, the capability checkboxes and quick fixes, and
everything else that needs a watch, a simulator or an emulator (Run, Build, the
watchOS simulator and a watch as targets, the watch logs). The check starts no emulator:
the recording step runs only when one is running. For that step's project, the check
uses the Gradle wrapper scripts in `WEAR_EDITOR_GRADLE_WRAPPER` (a folder with `gradlew`
and `gradle/wrapper/gradle-wrapper.jar`) when it is set; otherwise the CLI makes them on
the first build.

### The packaged file

```sh
pnpm build
pnpm --filter wearjs-vscode package
pnpm --filter wearjs-vscode test:editor --packaged
```

With `--packaged` the check runs against `dist/wearjs-vscode-<version>.vsix` instead of
the package folder. It first reads the file's entries (the list the package script pins,
and its size limit), then installs the file with the editor's command line
(`--install-extension`) into the check's own extensions folder and checks the installed
version. The editor runs a suite only from a development extension, so the check writes
a stand-in one into the temporary folder: it contributes nothing and holds the suite. The
suite takes the `vscode` API of the installed extension, so the prompts it answers are
the ones the installed extension shows, and its first step fails when the extension
runs from anywhere but the installed folder. In this mode installed extensions are not
turned off; the check's extensions folder holds only the one installed from the file.
The steps are the same as above.

## How the preview works

The panel's page contains one frame that points at the embed URL printed by
`wear dev --embed`, and a Content Security Policy that allows only that frame source
and one inline script with a fresh nonce
(`default-src 'none'; frame-src <origin>; style-src 'unsafe-inline'; script-src 'nonce-<nonce>'`). The address goes
through `vscode.env.asExternalUri`, which forwards the port in a remote workspace.

The panel is created with `enableScripts: true`. The editor runs webview content in a
sandboxed frame and grants `allow-scripts` to it only when that option is on; a nested
frame inherits the sandbox, so with the option off the framed preview would not run.
The panel's own page runs one script: it reads the editor's theme kind from the
webview body (`data-vscode-theme-kind`, or the `vscode-light`, `vscode-dark`,
`vscode-high-contrast` and `vscode-high-contrast-light` classes) and posts it to the
frame's origin when the frame loads and whenever the theme changes. The page and the
inspector inside the frame follow it, high contrast included.

The embed URL carries a random token that exists only in the output of the process the
extension started. A request without it is refused as before.

## Not there yet

- A problem matcher for the tasks: the output of `wear sync` and `wear build` run as a
  task stays in the terminal; the Problems panel shows the diagnostics above.
- Open in editor: selecting a node in the inspector does not open its source.
- Choosing a specific simulator or emulator for `wear run`.

## Layout

| Path                   | Role                                                              |
| ---------------------- | ----------------------------------------------------------------- |
| `src/extension.ts`     | Activation and wiring of commands, views, preview and diagnostics |
| `src/cli.ts`           | Command lines, from the setting and the target                    |
| `src/devices.ts`       | Device parsing, grouping, status text                             |
| `src/devserver.ts`     | Parser for the lines `wear dev --embed` prints                    |
| `src/quickfix.ts`      | Quick fixes from the edits of the findings                        |
| `src/screens.ts`       | The screens of `defineApp` in a source file                       |
| `src/providers.ts`     | The quick fix and Preview lens providers                          |
| `src/watchlogs.ts`     | The device sessions' log lines, read from the dev server          |
| `src/diagnostics.ts`   | Diagnostics: events, runs and the `wear` collection               |
| `src/findings.ts`      | `wear doctor --json`: parsing and placing configuration findings  |
| `src/jsonpath.ts`      | Where a key path is in the text of `wear.config.json`             |
| `src/bundlecheck.ts`   | `wear sync --check --json`: parsing and placing bundle problems   |
| `src/runqueue.ts`      | Debounced runs, one at a time, with stale results dropped         |
| `src/output.ts`        | Reading the JSON a CLI command printed, at any exit code          |
| `src/preview.ts`       | One preview per project: process, panel, failure reporting        |
| `src/webview.ts`       | The panel's HTML and policy                                       |
| `src/tree.ts`          | The Wear Devices view                                             |
| `src/projecttree.ts`   | The Wear Project view                                             |
| `src/platformstate.ts` | What the files of `platforms/<name>` say about a platform         |
| `src/capabilities.ts`  | Capabilities from the bundled schema, and their state in a file   |
| `src/jsonedit.ts`      | One value of `wear.config.json` changed as text, comments kept    |
| `src/setup.ts`         | Create App, Install @wearjs/cli, the CLI check, the view states   |
| `src/syncstatus.ts`    | The sync item of the status bar                                   |
| `media/walkthrough/`   | The walkthrough images                                            |
| `src/build/`           | Build: bundle, schema copy, snippets, icon; packaging             |
| `test/vscode.ts`       | Stand-in for the `vscode` module in tests                         |

## Packaging

```sh
pnpm build
pnpm --filter wearjs-vscode package
```

`package` builds the extension and packages it with `@vscode/vsce` into
`dist/wearjs-vscode-<version>.vsix`, which git ignores. The logic is in
`src/build/package.ts` and `src/build/vsix.ts`:

- The packaged files are staged in `node_modules/.cache/wearjs-vscode/package/`: the
  manifest, `README.md`, `LICENSE`, the build output in `dist/` (the extension, the
  inspector, the configuration schema, the snippets and the icon) and the walkthrough
  images in `media/`. Sources, specs, source maps, scripts, tests and the listing kit
  stay out, and so does `node_modules`: vsce detects dependencies through npm or yarn;
  the extension is bundled, so the script passes `--no-dependencies` and nothing from
  `node_modules` is packaged.
- The Marketplace takes `major.minor.patch` only, so the staged manifest carries the
  version mapped from the workspace version: `0.1.0-alpha.N` is written as `0.1.N` and
  packaged with `--pre-release`; a version without a pre-release tag is used as it is.
  The tracked `package.json` is not changed.
- vsce rewrites the README's relative links to the repository; the script points them at
  this package's folder (`repository.directory`), which vsce does not read by itself.
- The written file is read back: its entries must be exactly the staged files (vsce
  stores the README as `readme.md` and the LICENSE as `LICENSE.txt`), and it must stay
  under 512 KB.

While `publisher` is `publisher-id-not-chosen`, the script ends with a line saying that
the file cannot be published until a publisher id is set. The file installs with
`code --install-extension dist/wearjs-vscode-<version>.vsix`.

## Store listing

`store/listing.md` is the Marketplace and Open VSX kit: display name, description,
categories, keywords, gallery banner, the pre-release plan, the Open VSX steps, the
publishing steps for GitHub Actions, and the open decisions.
`store/listing.spec.ts` checks it against `package.json` and the Marketplace limits.
The icon (`dist/icon.png`, 128 x 128) is drawn by the build. Candidate screenshots for
the README come from the browser-check harness:

```sh
pnpm build
pnpm store:screenshots
```

They are written to `e2e/.store/dev-page/`, which git ignores; the README can show
them once they have an HTTPS address.

## License

[MIT](LICENSE)
