# create-wear

Creates a [wear.js](https://github.com/cgisu/wearjs) app.

```sh
npm create wear@next my-app
cd my-app
npm run dev
```

Requires Node.js 22 or later. The command asks for the app name, the id, the language, the watches
and the plugins. Flags answer the questions in advance:

```sh
npm create wear@next my-app -- --platforms wearos --plugins haptics,health
```

| Flag                 | Description                                                                          |
| -------------------- | ------------------------------------------------------------------------------------ |
| `--name <name>`      | App name. Default: from the directory name                                           |
| `--id <id>`          | Reverse-DNS id, such as `com.example.mywatchapp`. Default: `com.example.<directory>` |
| `--javascript`       | Use JavaScript instead of TypeScript                                                 |
| `--platforms <list>` | `watchos`, `wearos` or `none`. Default: `watchos,wearos`                             |
| `--plugins <list>`   | Plugin names, or `none`. Default: `haptics,storage`                                  |
| `--no-install`       | Do not install the dependencies                                                      |
| `-y, --yes`          | Accept the default of every other question                                           |
| `--no-banner`        | Print the name as text                                                               |
| `--no-color`         | Print without color                                                                  |

## Documentation

- [Getting started](../../docs/guide/getting-started.md#create-a-project)

## License

MIT
