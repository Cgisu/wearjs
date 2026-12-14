# @wearjs/preview

Draws [wear.js](https://github.com/cgisu/wearjs) screens in a browser, in a watchOS or Wear OS style.
`wear dev` uses it for its preview page.

The preview approximates the native renderers. Check layout, fonts and motion on a simulator, an
emulator or a watch.

## Install

```sh
npm install @wearjs/preview@next
```

## Usage

In a page:

```ts
import { createPreviewHost, mountPreview } from '@wearjs/preview'

const preview = mountPreview(document.getElementById('watch')!, { skin: 'watchos' })
app.start(createPreviewHost(preview))
```

Without a DOM, for example on a server:

```ts
import { PREVIEW_CSS, renderPreview, toHtml } from '@wearjs/preview'

const tree = renderPreview(payload, { skin: 'wearos', size: 'wearos-large' })
const html = `<style>${PREVIEW_CSS}</style>${toHtml(tree)}`
```

| Option      | Values                                                                        |
| ----------- | ----------------------------------------------------------------------------- |
| `skin`      | `watchos` or `wearos`                                                         |
| `size`      | `watchos-41`, `watchos-45`, `watchos-49`, `wearos-small` or `wearos-large`    |
| `assetBase` | URL prefix of the app's images; without it, images are drawn as labeled boxes |

[REFERENCE.md](REFERENCE.md) covers the preview handle, node paths, the page module and device
sessions.

## Documentation

- [Developer tools](../../docs/guide/developer-tools.md#wear-dev)

## License

MIT
