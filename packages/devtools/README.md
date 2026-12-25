# @wearjs/devtools

The inspector for [wear.js](https://github.com/Cgisu/wearjs) apps: screens, state, navigation, plugin
calls, requests, logs and performance of a running app.

`wear dev`, the Chrome extension and the Visual Studio Code extension include it. Install this package
to add the inspector to a tool of your own.

## Install

```sh
npm install @wearjs/devtools@next
```

## Usage

```html
<link rel="stylesheet" href="devtools.css" />
<div id="root" style="height: 100vh"></div>
<script src="devtools.js"></script>
<script>
  WearDevtools.mountDevtools(document.getElementById('root'), WearDevtools.createPageHookAdapter())
</script>
```

| Import                         | Contents                                            |
| ------------------------------ | --------------------------------------------------- |
| `@wearjs/devtools`             | `mountDevtools` and the adapters; needs `vue` 3.5   |
| `@wearjs/devtools/devtools.js` | One script with everything included                 |
| `@wearjs/devtools/model`       | The session model; runs in Node                     |
| `@wearjs/devtools/host`        | The adapters that connect the inspector to its host |

[REFERENCE.md](REFERENCE.md) covers the host adapter, the session model, the panels and the session
file format.

## Documentation

- [The inspector](../../docs/guide/developer-tools.md#the-inspector)
- [Session files](../../docs/guide/developer-tools.md#session-files)

## License

MIT. The licenses of the packages bundled into `devtools.js` are in
[THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt).
