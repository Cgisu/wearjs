# create-wear

Creates a [wear.js](https://github.com/cgisu/wearjs) smartwatch app: one JavaScript or TypeScript
codebase for Apple watchOS and Google Wear OS.

```sh
npm create wear@latest my-app
cd my-app
npm install
npm run dev
```

`npm create wear@latest` runs this package. It needs Node.js 20 or later, and it makes the
directory `my-app` (a new one, or an existing empty one). npm hands flags to the initializer after
`--`:

```sh
npm create wear@latest my-app -- --app-name "My Watch App" --app-id com.example.mywatchapp
npm create wear@latest my-app -- --javascript
```

| Flag                | Meaning                                                                                |
| ------------------- | -------------------------------------------------------------------------------------- |
| `--app-name <name>` | The app name. Default: the directory name, as words.                                   |
| `--app-id <id>`     | A reverse-DNS id, for example `com.example.mywatchapp`. Default: `com.example.<name>`. |
| `--javascript`      | Write `app/app.js` and no TypeScript files.                                            |
| `-h, --help`        | Print the usage.                                                                       |

There are no prompts. The command stops, and creates nothing, when the directory argument is
missing, when the directory is not empty, or when the id is not reverse-DNS.

## What it writes

| File               | Content                                                                                                                               |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json`     | The `@wearjs/*` dependencies, `@wearjs/cli` and `typescript` as development dependencies, the scripts `dev`, `sync`, and `typecheck`. |
| `wear.config.json` | The app name, the id, and the app directory.                                                                                          |
| `app/app.ts`       | The starter app, with typed routes. `app/app.js` with `--javascript`.                                                                 |
| `tsconfig.json`    | For `npm run typecheck`. Not written with `--javascript`.                                                                             |
| `.gitignore`       | `node_modules/`, `.DS_Store`, `*.log`.                                                                                                |
| `README.md`        | The commands of the project.                                                                                                          |

The config, the starter app, `tsconfig.json`, and `package.json` come from the init code of
`@wearjs/cli` (`wear init --typescript`), not from templates of this package. Types are removed by
the bundler and checked by `npm run typecheck`, not by `wear dev` or `wear sync`.

## License

MIT
