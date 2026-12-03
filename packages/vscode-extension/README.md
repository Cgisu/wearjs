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

## Requirements

- The CLI installed in the project (`npm install --save-dev @wearjs/cli`). The default
  command is `npx --no -- wear`: `--no` stops npx from downloading anything, because the
  bare name `wear` on npm is an unrelated package. Without the CLI installed the
  command fails instead.
- Node.js 20 or later, and the vendor toolchains for the platforms you run on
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

| Command                      | Runs                                                          |
| ---------------------------- | ------------------------------------------------------------- |
| Sync                         | `wear sync`                                                   |
| Run                          | `wear run <platform>` on the selected target (asks if none)   |
| Run on Simulator or Emulator | `wear run <platform>`; the platform of the target, else asked |
| Run on Watch                 | `wear run <platform> --device[=name]`                         |
| Build                        | `wear build <platform>` (`--device` for a physical target)    |
| Build for Release            | `wear build <platform> --release`, platform asked             |
| Doctor                       | `wear doctor`                                                 |
| Add Platform                 | `wear add <platform>`, platform asked                         |
| Refresh Devices              | `wear devices --json`, shown in the view                      |
| Select Target                | picks the target for Run and Build                            |
| Open Preview, Stop Preview   | `wear dev --port 0 --embed` in a panel                        |
| Create App                   | `npm create wear@latest <name>` in a folder you pick          |
| Install @wearjs/cli          | the project's package manager adds the CLI (see below)        |
| Turn Capability On or Off    | edits `capabilities` in `wear.config.json`, then `wear sync`  |

Create App can run in any window. Install @wearjs/cli shows in the command palette in a
folder with a `wear.config.json`, and Turn Capability On or Off once the CLI starts
there.

With several workspace folders, or a `wear.config.json` in a subfolder, the project is
the nearest folder with a `wear.config.json` above the active file, else the first
workspace folder with one, else the first one found in the workspace. The status bar
message shows which project a command acts on.

`wear run` has no option to choose one simulator, so a simulator target selects the
platform; a physical watch is passed by name.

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

## Setting

| Setting             | Default            | Description                                                                   |
| ------------------- | ------------------ | ----------------------------------------------------------------------------- |
| `wearjs.cliCommand` | `npx --no -- wear` | How the CLI is started; arguments are appended. For example `pnpm exec wear`. |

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
| `src/devserver.ts`     | Parser for the two lines `wear dev --embed` prints                |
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
| `src/build/`           | Build: bundle, schema copy, snippets, icon                        |
| `test/vscode.ts`       | Stand-in for the `vscode` module in tests                         |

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
