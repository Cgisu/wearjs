# Developing the Visual Studio Code extension

The [README](README.md) lists what the extension offers, and the guide's
[Visual Studio Code extension](../../docs/guide/vscode-extension.md) page describes it.
The package is private. The `publisher` field in `package.json` (`publisher-id-not-chosen`) is a
placeholder until the publisher id is chosen.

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
| Answer form                              | in the Simulate panel of the framed inspector, an answer for the next call of a plugin of the app (the shell's `NOT_IMPLEMENTED`) is set and listed; the app's next call fails with that code and the call after it succeeds                                                                                                                                                                    |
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
  inspector, the licenses of the packages bundled into it, the configuration schema, the
  snippets and the icon) and the walkthrough images in `media/`. Sources, specs, source maps, scripts, tests and the listing kit
  stay out, and so does `node_modules`: vsce detects dependencies through npm or yarn;
  the extension is bundled, so the script passes `--no-dependencies` and nothing from
  `node_modules` is packaged.
- The Marketplace takes `major.minor.patch` only, so the staged manifest carries the
  version mapped from the workspace version: a pre-release is written into
  the minor before its release (`0.2.0-alpha.2` as `0.1.1002`, `1.0.0-rc.1` as
  `0.99.3001`) and packaged with `--pre-release`; a version without a pre-release tag is used as it is.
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
