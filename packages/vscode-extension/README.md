# wear.js for Visual Studio Code

Build, preview, inspect and run [wear.js](https://github.com/Cgisu/wearjs) apps from the editor.

> Not on the Marketplace yet. [DEVELOPMENT.md](DEVELOPMENT.md) describes how to build and install it.

## Features

- Browser preview and inspector in a panel beside the code
- Watches, simulators and emulators in the Explorer, with a target for Run and Build
- Platform state and capabilities in the Explorer
- Problems from `wear doctor` and `wear sync --check`, with quick fixes
- Completion and validation for `wear.config.json`
- Component snippets for JavaScript and TypeScript
- A Preview lens above each screen
- Logs of apps running on a device
- Session recording and replay, with the editor's debugger

## Requirements

- Visual Studio Code 1.93 or later
- Node.js 22 or later
- `@wearjs/cli` in the project
- The [toolchain](../../docs/guide/getting-started.md#requirements) of each platform you build for

## Getting started

Run `wear.js: Create App` from the command palette, or open a folder that has a
`wear.config.json` and run `wear.js: Open Preview`.

## Commands

| Command                                          | Action                                      |
| ------------------------------------------------ | ------------------------------------------- |
| Create App                                       | Create a project                            |
| Open Preview, Stop Preview                       | Preview in the browser engine               |
| Open Preview on Target                           | Preview connected to a watch or a simulator |
| Select Target, Refresh Devices                   | Choose a device                             |
| Run, Run on Simulator or Emulator, Run on Watch  | Build, install and launch                   |
| Sync, Build, Build for Release                   | Bundle and build                            |
| Add Platform, Turn Capability On or Off          | Change the project                          |
| Doctor, Install @wearjs/cli                      | Check and set up the tools                  |
| Start Recording, Stop Recording, List Recordings | Record a device session                     |
| Replay Recording, Replay with Debugger           | Replay a recording                          |
| Write as Scenario                                | Turn a recording into a test                |
| Open Session File                                | Open a saved inspector session              |

## Settings

| Setting                   | Default            | Description                                               |
| ------------------------- | ------------------ | --------------------------------------------------------- |
| `wearjs.cliCommand`       | `npx --no -- wear` | Command that starts the CLI                               |
| `wearjs.codeLens.enabled` | `true`             | Show the Preview lens                                     |
| `wearjs.watchLogs.reveal` | `onError`          | When the device log opens: `never`, `onError` or `always` |

See [Developer tools](../../docs/guide/developer-tools.md#visual-studio-code-extension) for details.

## License

[MIT](LICENSE)
