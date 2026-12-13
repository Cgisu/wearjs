# create-wear

Creates a [wear.js](https://github.com/cgisu/wearjs) smartwatch app in JavaScript or TypeScript,
for Apple watchOS and Google Wear OS.

```sh
npm create wear@next my-app
cd my-app
npm run dev
```

`npm create wear@next` runs this package. It needs Node.js 22 or later, and it makes the
directory `my-app` (a new one, or an existing empty one). In a terminal it asks for the folder,
the app name, the app id, the language, the watches, the plugins, and whether to install the
dependencies; then it writes the files, installs, generates the project of each chosen watch, and
checks their toolchains. Every question has a flag. npm hands flags to the initializer after `--`:

```sh
npm create wear@next my-app -- --name "My Watch App" --id com.example.mywatchapp
npm create wear@next my-app -- --javascript --platforms wearos --plugins haptics,health
npm create wear@next my-app -- --yes --no-install
```

| Flag                 | Meaning                                                                                |
| -------------------- | -------------------------------------------------------------------------------------- |
| `--name <name>`      | The app name. Default: the directory name, as words. Also `--app-name`.                |
| `--id <id>`          | A reverse-DNS id, for example `com.example.mywatchapp`. Default: `com.example.<name>`. |
| `--javascript`       | Write `app/app.js` and no TypeScript files.                                            |
| `--platforms <list>` | `watchos`, `wearos`, or `none`. Default: `watchos,wearos`.                             |
| `--plugins <list>`   | Plugin names, or `none`. Default: `haptics,storage`.                                   |
| `--install`          | Install the dependencies (the default). `--no-install` leaves them out.                |
| `-y, --yes`          | Take the default answer of every question no flag answers.                             |
| `--no-banner`        | Print the name as text instead of the banner (also `WEAR_NO_BANNER=1`).                |
| `--no-color`         | Print without colour (also `NO_COLOR`).                                                |
| `-h, --help`         | Print the usage.                                                                       |

`--app-id` is the same flag as `--id`. In a script or a CI job, or when the output is not a
terminal, nothing is asked: the directory argument is required and the other answers take their
defaults. The command stops, and creates nothing, when the directory argument is missing there,
when the directory is not empty, or when the id is not reverse-DNS. Ctrl+C stops it and says
which files were already written.

The project of a watch needs the installed plugin packages, whose native code the CLI reads from
`node_modules`. Without the install and with at least one plugin, as with `--yes --no-install`,
no watch project is generated, and the closing lines name the install and then `wear add` for
each chosen watch.

The health, motion, location, and sessions plugins need texts that only the developer can word.
The plugin is a dependency, its capability stays off, and the closing lines name the keys to set.
The keys under `watchos` (the permission prompts of watchOS, the session type) are left out of
that list when the chosen watches do not include watchOS, so `--platforms wearos --plugins health`
turns health on; `wear add watchos` asks for them later. With `--platforms none` every key is named.

## What it writes

| File               | Content                                                                                                                               |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json`     | The `@wearjs/*` dependencies, `@wearjs/cli` and `typescript` as development dependencies, the scripts `dev`, `sync`, and `typecheck`. |
| `wear.config.json` | The app name, the id, and the app directory.                                                                                          |
| `app/app.ts`       | The starter app, with typed routes. `app/app.js` with `--javascript`.                                                                 |
| `tsconfig.json`    | For `npm run typecheck`. Not written with `--javascript`.                                                                             |
| `.gitignore`       | `node_modules/`, `/.wear/`, `.DS_Store`, `*.log`.                                                                                     |
| `README.md`        | The commands of the project.                                                                                                          |

The config, the starter app, `tsconfig.json`, and `package.json` come from the init code of
`@wearjs/cli` (`wear init --typescript`), not from templates of this package. Types are removed by
the bundler and checked by `npm run typecheck`, not by `wear dev` or `wear sync`.

## License

MIT
