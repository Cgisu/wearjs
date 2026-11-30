# wear.js for Visual Studio Code

Drives the `wear` command-line tool from the editor and shows the browser preview
and inspector of `wear dev` beside the code. It adds a schema for
`wear.config.json` and snippets for the Glance components.

This package is private: it is built and run from the repository, and not published.
The `publisher` field in `package.json` is a placeholder until the publisher id is
confirmed.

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

With several workspace folders, or a `wear.config.json` in a subfolder, the project is
the nearest folder with a `wear.config.json` above the active file, else the first
workspace folder with one, else the first one found in the workspace. The status bar
message shows which project a command acts on.

`wear run` has no option to choose one simulator, so a simulator target selects the
platform; a physical watch is passed by name.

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
(`default-src 'none'; frame-src <origin>; style-src 'unsafe-inline'`). The address goes
through `vscode.env.asExternalUri`, which forwards the port in a remote workspace.

The panel is created with `enableScripts: true`. The editor runs webview content in a
sandboxed frame and grants `allow-scripts` to it only when that option is on; a nested
frame inherits the sandbox, so with the option off the framed preview would not run.
The panel's own page has no script, and its policy forbids any.

The embed URL carries a random token that exists only in the output of the process the
extension started. A request without it is refused as before.

## Not there yet

- Diagnostics: build errors from `wear sync` and `wear dev` are not shown in the Problems
  panel (the tasks have no problem matcher yet).
- Open in editor: selecting a node in the inspector does not open its source.
- Choosing a specific simulator or emulator for `wear run`.

## Layout

| Path               | Role                                                                    |
| ------------------ | ----------------------------------------------------------------------- |
| `src/extension.ts` | Activation and wiring; the only file that talks to the editor at length |
| `src/cli.ts`       | Command lines, from the setting and the target                          |
| `src/devices.ts`   | Device parsing, grouping, status text                                   |
| `src/devserver.ts` | Parser for the two lines `wear dev --embed` prints                      |
| `src/preview.ts`   | One preview per project: process, panel, failure reporting              |
| `src/webview.ts`   | The panel's HTML and policy                                             |
| `src/tree.ts`      | The Wear Devices view                                                   |
| `src/build/`       | Build: bundle, schema copy, snippets, icon                              |
| `test/vscode.ts`   | Stand-in for the `vscode` module in tests                               |

## License

[MIT](LICENSE)
