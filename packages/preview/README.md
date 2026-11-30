# @wearjs/preview

Draws a wear.js render payload in a browser. Use it for a development preview,
for an inspector that maps a rendered element back to its payload node, and
for live examples in documentation.

The preview approximates the native renderers (SwiftUI on watchOS, Compose on
Wear OS). Fonts, spacing, motion and input differ from a real watch, so it is
not a substitute for testing on a device or an emulator.

## Pure entry point

`renderPreview` turns a payload into a small virtual tree and needs no DOM, so
it runs in Node, in tests and on a server.

```ts
import { renderPreview, toHtml, PREVIEW_CSS } from '@wearjs/preview'

const tree = renderPreview(payload, { skin: 'wearos', size: 'wearos-large' })
const page = `<style>${PREVIEW_CSS}</style>${toHtml(tree)}`
```

Each virtual node is `{ tag, attrs, classes, text?, children, action?, path }`.

- `path` locates the source node in the payload (`screen`, `body.0`,
  `body.3.body.1`, `body.2.items.0`) and is emitted as `data-wear-path`.
  Chrome such as the frame and the back button has an empty path.
- `action` is what activating the node sends: `{ handlerId, value? }`. List
  rows send the item id, toggles send the flipped boolean as a string, and the
  back button sends `__back`. A list without `onSelect` has no action.

`toHtml` escapes text and attribute values.

## DOM entry point

```ts
import { mountPreview, createPreviewHost } from '@wearjs/preview'

const preview = mountPreview(document.getElementById('watch')!, { skin: 'watchos' })
preview.onAction(action => console.log(action))
preview.render(payload)

// Run an app in the browser:
app.start(createPreviewHost(preview))
```

`mountPreview(container, options)` injects the stylesheet once and draws a
device frame, the screen title, the body and, when `payload.canGoBack`, a back
button. Escape does the same as the back button. It returns a handle:

| Member             | Purpose                                                        |
| ------------------ | -------------------------------------------------------------- |
| `render(payload)`  | Draw a payload. Scroll position is kept per `payload.depth`.   |
| `onAction(fn)`     | Subscribe to actions, each with the `renderId` of its payload. |
| `setOptions(part)` | Change skin or size and redraw the last payload.               |
| `highlight(path)`  | Outline the element for a payload path; `null` clears it.      |
| `destroy()`        | Remove the preview and its listeners.                          |

`createPreviewHost(handle)` returns a `UiHost` for `app.start`. It stamps
actions with the `renderId` of the last payload drawn when the handle did not.

## Options

| Option | Values                    | Default                                              |
| ------ | ------------------------- | ---------------------------------------------------- |
| `skin` | `'watchos'` or `'wearos'` | required                                             |
| `size` | a key of `DEVICE_SIZES`   | `watchos-45` for watchOS, `wearos-large` for Wear OS |

`DEVICE_SIZES` holds logical sizes (width, height, `round`) for `watchos-41`,
`watchos-45`, `watchos-49`, `wearos-small` and `wearos-large`. Skin and size
are independent: a watchOS skin can be drawn at a round size.

## Behavior

- Semantic colors resolve through `--wear-accent`, `--wear-positive`,
  `--wear-warning`, `--wear-critical` and `--wear-muted`. They are set on the
  frame from `payload.theme`, with the same defaults the native renderers use.
  Values that are not six-digit hex colors are ignored.
- An unknown node type renders `unsupported: <type>`.
- A payload whose `version` is newer than this package supports renders one
  message asking to update, instead of the tree.
- `PREVIEW_CSS` is plain CSS with no images or web fonts and is exported so a
  server-rendered page can inline it. Under a strict Content-Security-Policy
  the DOM layer sets sizes and colors through the style API, not attributes.

## Not covered

Native navigation transitions, haptics, the digital crown, system fonts that
are not installed in the viewer's browser, and platform accessibility
behavior.
