# Preview reference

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
  `body.3.body.1`, `body.2.items.0`) and is emitted as `data-wear-path`. A
  node with a `key` uses `k:<key>` in place of its index (`body.k:lap`), so
  its path stays the same when siblings move; list rows stay index-based.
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

| Option      | Values                    | Default                                              |
| ----------- | ------------------------- | ---------------------------------------------------- |
| `skin`      | `'watchos'` or `'wearos'` | required                                             |
| `size`      | a key of `DEVICE_SIZES`   | `watchos-45` for watchOS, `wearos-large` for Wear OS |
| `assetBase` | a URL prefix              | none: images are drawn as labelled boxes             |

`DEVICE_SIZES` holds logical sizes (width, height, `round`) for `watchos-41`,
`watchos-45`, `watchos-49`, `wearos-small` and `wearos-large`. Skin and size
are independent: a watchOS skin can be drawn at a round size.

## Behavior

- Semantic colors resolve through `--wear-accent`, `--wear-positive`,
  `--wear-warning`, `--wear-critical` and `--wear-muted`. They are set on the
  frame from `payload.theme`, with the same defaults the native renderers use.
  Values that are not six-digit hex colors are ignored.
- An unknown node type renders `unsupported: <type>`.
- Icons are inline SVG, one 24 by 24 path per name of the schema's icon table
  (`ICON_DRAWINGS`), drawn for this package and colored through the same
  variables as text. They resemble the platform glyphs without reproducing
  them. An icon node with a name the preview cannot draw renders
  `unsupported: icon <name>`; a button or row with such a name shows no glyph.
- An image node draws an `<img>` whose URL is `assetBase` followed by the
  node's `src` (`/__wear/` and `assets/route.png` give
  `/__wear/assets/route.png`; the dev page sets it and serves that route from
  the project's assets folder). `alt` is the alternative text, empty for a
  decorative image; `height`, `fit` and `radius` become CSS. Without
  `assetBase`, and for a `src` that does not follow the schema's rule, no URL
  is requested: the first case draws a labelled box and the second renders
  `unsupported: image <file name>`. `IMAGE_SRC_PATTERN` is a copy of the
  schema's rule; a test keeps the two equal.
- A slider draws a track filled up to the value between a minus and a plus
  button, and a stepper draws minus, the value with its unit, and plus. The
  buttons and the left and right arrow keys of the focused track or value send
  the decimal text of the neighbouring step (`0.3`, never
  `0.30000000000000004`), the same text the shells send; a button at a bound is
  disabled. The grid functions are a copy of those in `@wearjs/ui`, and a test
  runs both on one table. Consecutive chips are drawn in one row that scrolls
  sideways in the watchOS skin and wraps in the Wear OS skin.
- A payload whose `version` is newer than this package supports renders one
  message asking to update, instead of the tree.
- `PREVIEW_CSS` is plain CSS with no images or web fonts and is exported so a
  server-rendered page can inline it. Under a strict Content-Security-Policy
  the DOM layer sets sizes and colors through the style API, not attributes.

## Page module

`createPreviewPage(root, options)` builds a small development page inside
`root`: a toolbar (skin, device size, Compare, Reload, Inspect, status), the
preview stage and a console panel. `PAGE_CSS` is a neutral stylesheet for it
(preview on the left, console on the right, stacked below 720 px) with dark,
light and high contrast palettes; inline it next to `PREVIEW_CSS`.

```ts
import { createPreviewPage } from '@wearjs/preview'

const page = createPreviewPage(document.getElementById('root')!, {
  skin: 'wearos',
  session: { eventsUrl: '/events?token=…', logUrl: '/log?token=…' },
})
page.setStatus('ready', 'ok')
```

- It sets `globalThis.__WEAR_HOST__` to a preview host. An app that calls
  `start()` without a host and is not running on a watch renders into the page.
  Load the app script after the page is created.
- The console panel shows one line per developer-tools event (`action`,
  `navigation`, `bridge`, `render`, `log`, `error`) read from
  `globalThis.__WEAR_DEVTOOLS__`, which a development bundle exposes. The
  panel attaches when the hook exists and replays its buffer. Console output
  reaches it as `log` events published by the runtime hook, which wraps the
  console methods in development builds. The page itself records `window`
  `error` and `unhandledrejection`.
- `panel: 'none'` builds no console column. The returned `panelRoot` is an
  empty element that fills that column (about 55% of the width, at least
  380 px, below the stage under 900 px) for a tool such as the inspector.
- `onPick(listener)` returns an unsubscribe. While at least one listener
  exists the toolbar shows an Inspect toggle (`aria-pressed`). It arms the
  preview's picker for one pick: the next click on a rendered node reports its
  payload path to the listeners instead of activating the node, and the toggle
  turns off. Escape or a second click on the toggle cancels.
- `preview.setPicker(listener | null, onCancel?)` is the underlying handle
  method: while set, clicks report `data-wear-path`, the node under the pointer
  is outlined, and Escape clears the picker without going back.
- `showBuildError(text)` and `clearBuildError()` toggle an overlay over the
  stage. Skin and size choices persist in `localStorage` when it is available.
- Compare (`page.setCompare(on)`, `page.compare`, the toolbar toggle with
  `aria-pressed`) draws each payload in a second frame with the other skin.
  A size choice applies to the frame of its own skin (`skinOfSize`), and
  highlight, picking and taps work in both frames: `page.preview` and
  `page.mirror` are paired handles (`pairPreviews`). The choice is kept in
  `options.storage` (any `{ get, set }`, such as the inspector's
  `createStorage()`) under `preview.compare`, or in the page's own
  `localStorage` entry.
- Colours: `page.colorScheme` is `light`, `dark`, `high-contrast` or
  `high-contrast-light`, from `prefers-color-scheme` and `prefers-contrast`,
  or from the embedding frame: the direct parent may post
  `{ type: 'wear-host-theme', theme }` with a scheme name or an editor theme
  kind (`vscode-light`, `vscode-dark`, `vscode-high-contrast`,
  `vscode-high-contrast-light`); other messages and senders are ignored.
  `page.onColorSchemeChange(listener)` reports changes. The page sets
  `data-scheme` and `data-contrast` on `.wear-page`.
- With `session`, the page opens an `EventSource`: a `reload` message reloads
  the page, `build-error` and `build-ok` show and clear the overlay. Before
  such a reload the page tells the app that it leaves the front, so its
  `onPause` runs, and carries the snapshot the app then saves (`restore`) to
  the next load in `sessionStorage`, where it is offered to the new bundle as
  `__WEAR_RESTORE__`, once. The toolbar's Reload starts the app without one.
  The lifecycle the page gives the app tells the phase at once, then each
  change of the page's visibility. `log` and
  `error` lines are posted as JSON to `logUrl`, at most one request per 250 ms
  with a bounded queue.
- With `network` (`{ allow, maxBodyBytes? }`), the global `fetch` becomes
  the app's: `createPolicyFetch` applies the shells' network policy to it,
  with their messages, and `page.fetch` is the browser's own, which the page
  uses for its own requests and gives to its tools. `networkViolation`,
  `hostAllowed` and `fetchLimitMessage` are the policy's pure parts.
- Device sessions: when the dev server relays a device (a simulator, an
  emulator or a watch), a `sessions` message carries the list and the toolbar
  shows a target selector, only while the list is not empty. The choice is
  kept for the page's lifetime; when the chosen session is removed the page
  returns to the web preview and says so in the status label. With a device
  target the app in the page keeps running, but the stage shows
  `page.mirror`, a second preview handle with the skin of the session's
  platform. The caller draws the session's `render` payloads in it and
  forwards its actions; `withMirror(mirror, connect)` does both around a
  connection, and `mirrorCommand` maps a tap to `dispatchAction` (with the
  payload's render id) and the back affordance to `back`.
- `page.target`, `page.setTargets(sessions)` and `page.onTargetChange(listener)`
  expose the target; `page.highlight(path)` and the Inspect toggle act on the
  active preview (both of its frames in compare mode).
- The pure parts (`eventToEntry`, `parseSessionMessage`, `normalizePageOptions`,
  `BoundedQueue`, and the target helpers `updateTargets`, `selectTarget`,
  `targetLabel`, `adapterKind`, `mirrorOptions`, `mirrorCommand`) have no DOM
  access.

`wear dev` serves this page. Its bundle runs in the browser's engine and is
not lowered to ES5, so the preview does not enforce the limits of the watch
engines (QuickJS, and Rhino where a Wear OS project chooses it). `wear sync` enforces them.

## Not covered

Native navigation transitions, haptics, the digital crown, system fonts that
are not installed in the viewer's browser, and platform accessibility
behavior.
