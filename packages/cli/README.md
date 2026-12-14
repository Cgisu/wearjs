# @wearjs/cli

The `wear` command of [wear.js](https://github.com/cgisu/wearjs): create, preview, test, build and
run watch apps.

## Install

A new project from `npm create wear@next my-app` includes the CLI. To add it to an existing
project:

```sh
npm install --save-dev @wearjs/cli@next
```

Requires Node.js 22 or later. Install the package before running `npx wear`: the npm package named
`wear` is unrelated.

## Commands

| Command                       | Description                                             |
| ----------------------------- | ------------------------------------------------------- |
| `wear init <appName> <appId>` | Create `wear.config.json` and a starter app             |
| `wear add <platform>`         | Add the `watchos` or `wearos` project                   |
| `wear dev`                    | Serve a browser preview that reloads on change          |
| `wear test [files...]`        | Run the app's scenario files on Node                    |
| `wear sync [platform]`        | Bundle the app and update the platform projects         |
| `wear run <platform>`         | Build and launch on a simulator, an emulator or a watch |
| `wear build <platform>`       | Build the app, or the store artifact with `--release`   |
| `wear open <platform>`        | Open the project in Xcode or Android Studio             |
| `wear devices`                | List watches, simulators and emulators                  |
| `wear push`                   | Send a push notification to a watch                     |
| `wear replay [recording]`     | Replay a recorded device session on Node                |
| `wear doctor`                 | Check the toolchains and the project configuration      |

[REFERENCE.md](REFERENCE.md) lists every option and every `wear.config.json` key.

## Platform projects

`wear sync` regenerates the files under `platforms/`. Native code and project settings of your own
belong in the [files it does not overwrite](REFERENCE.md#generated-platform-projects).

## Documentation

- [Getting started](../../docs/guide/getting-started.md)
- [Configuration](../../docs/guide/configuration.md)
- [Shipping](../../docs/guide/shipping.md)

## License

MIT
