# @wearjs/devtools

The inspector for wear.js apps. In development builds the runtime reports what
it does through the developer-tools protocol (`@wearjs/core/devtools`): renders,
actions, navigation, state, bridge calls, logs and errors. The inspector reads
that stream, shows it, and sends commands back.

One UI serves every host. Everything host-specific sits behind a small adapter,
so the same package runs in a page served by the dev server, a browser DevTools
panel and an editor webview.

## Entry points

| Import                          | Contents                                                                   |
| ------------------------------- | -------------------------------------------------------------------------- |
| `@wearjs/devtools`              | `mountDevtools`, the adapters, the panel list (needs Vue)                  |
| `@wearjs/devtools/model`        | `createSession` and the tree, value, state, bridge and performance helpers |
| `@wearjs/devtools/host`         | The `HostAdapter` contract and both adapters                               |
| `@wearjs/devtools/devtools.js`  | One self-contained script (Vue and the schema bundled in)                  |
| `@wearjs/devtools/devtools.css` | The stylesheet for `mountDevtools`                                         |

The model needs neither Vue nor a DOM and runs in Node.

## Mounting

```html
<link rel="stylesheet" href="devtools.css" />
<div id="root" style="height: 100vh"></div>
<script src="devtools.js"></script>
<script>
  WearDevtools.mountDevtools(document.getElementById('root'), WearDevtools.createPageHookAdapter())
</script>
```

`mountDevtools(root, adapter, options?)` returns `{ unmount(), session }`. The
root element needs a height; the inspector fills it. The layout works from a
380 px side panel to a wide window. Its colours follow the host's scheme
(`adapter.colorScheme`, then `adapter.onColorSchemeChange`) or, without one,
`prefers-color-scheme` and `prefers-contrast`. The schemes are `light`,
`dark`, `high-contrast` and `high-contrast-light`; the high contrast ones use
system colours, 3 px focus rings, and a border, weight or glyph for every
state. `prefers-reduced-motion` turns transitions off.

## Host adapter

```ts
interface HostAdapter {
  connect(onEvent): { send(command): void; disconnect(): void }
  storage: { get(key): string | null; set(key, value): void }
  openInEditor?(
    file: string,
    line: number,
    column?: number,
  ): void | Promise<{ message?: string } | void>
  resolveFrames?(positions): Promise<(ResolvedFrame | null)[]>
  highlight?(path: string | null): void
  onPreviewSelect?(listener: (path: string) => void): () => void
  colorScheme?: 'light' | 'dark' | 'high-contrast' | 'high-contrast-light'
  onColorSchemeChange?(listener: (scheme: ColorScheme) => void): () => void
}
```

`onColorSchemeChange` reports a theme switch of the host while the inspector
is open. Hosts copy adapters with spread, so it is a plain function that does
not use `this`.

- `createPageHookAdapter(options?)` connects to `globalThis.__WEAR_DEVTOOLS__`
  in the same page. The hook may appear after the tools load, so it looks for it
  on a short bounded timer, replays the buffered events once, then follows the
  stream.
- `createPlaybackAdapter(events, options?)` feeds a recorded list of events and
  records the commands, highlights and editor opens it receives.
- `createRelayAdapter({ eventsUrl, commandsUrl, ...features })` follows an app on
  a device through the `wear dev` session relay: protocol events arrive on a
  server-sent events stream (the buffered ones first), and each command is one
  POST of its JSON to `commandsUrl`. Reconnecting is the `EventSource`'s own. A
  command that cannot be delivered is dropped and reported through
  `onProblem({ kind, message })`; nothing is thrown. `EventSource` and `fetch`
  can be injected. The adapter is also on the self-contained script as
  `WearDevtools.createRelayAdapter`.

`highlight` and `onPreviewSelect` connect the tree to a preview made with
`@wearjs/preview`: node paths use the same scheme as its `data-wear-path`.
Stack frames in the console become buttons when `openInEditor` is present; a
host that cannot open one may resolve to a `message`, which the console shows
once. With `resolveFrames`, the console asks for the source position behind
each frame of a served script after the entry is drawn, shows the mapped
frames when the answer arrives, and collapses frames outside the project.

## Session model

`createSession(options?)` consumes protocol events with `push` and publishes
immutable snapshots through `subscribe`. Protocol semantics live only there.

| Section       | Content                                                                     |
| ------------- | --------------------------------------------------------------------------- |
| `latestAt`    | Time of the newest event; pending calls are measured against it             |
| `connection`  | `waiting` or `connected`, with the `hello` details                          |
| `render`      | The current payload, ids, depth, size, duration and the outline             |
| `renders`     | Bounded history of render summaries                                         |
| `console`     | Log and error entries, consecutive duplicates collapsed, error/warn counts  |
| `actions`     | Bounded list of actions with their outcomes                                 |
| `navigation`  | The current stack and a bounded history                                     |
| `state`       | App state and each named store, with changed keys and a timeline            |
| `bridge`      | Calls paired by callback id, plus native events                             |
| `performance` | Render count, renders in the last second, average and maximum size and time |

`reset()` forgets everything (a page reload); `clear(section)` empties one
section. Limits are options (`renders`, `console`, `actions`, `navigation`,
`state`, `bridge`). Unknown event types are counted and ignored.

The outline (`render.tree`) lists nodes as `{ path, type, label, props,
children, action? }`. Handler props come from the schema (`NODE_SPECS`), and
`describeNode(node)` returns the schema reference, prop types, unknown props
and per-platform support for one node.

## Panels

The tabs, in order: Tree, State, Navigation, Bridge, Console, Performance.

| Panel       | Shows                                                                                                                             | Sends                                                                                                             |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Tree        | The outline of the latest render with a filter and warning marks, schema details for a node                                       | `dispatchAction` for a node's handler                                                                             |
| State       | App state and each named store as a value tree, changed keys, a timeline with diffs                                               | `setState` / `patchStore` (edit a leaf, restore a snapshot)                                                       |
| Navigation  | The stack from root to top with params, the history with reasons (a blocked one stands out)                                       | `back`, `navigate` (screen id and JSON params)                                                                    |
| Bridge      | Plugin calls (filtered by plugin, text and failure code, arguments, result), native events, slow calls, presets, answers to calls | `emitPluginEvent` (presets, sequences, custom events), `setPluginAnswer`, `clearPluginAnswers`, `requestFailures` |
| Console     | Log and error entries, with stacks                                                                                                | none                                                                                                              |
| Performance | Render figures, payload and render-time charts, warnings, the slowest bridge calls                                                | none                                                                                                              |

A panel never keeps an optimistic copy: after a command it shows what the app
reports next. An empty panel says what will appear there and one next step
(`emptyState(panel, snapshot)` in the model).

The Tree filter (`filterTree`) keeps a node whose type, label or plain prop
value contains every word typed, and the ancestors of each match; `/`, Ctrl+F
or Cmd+F focuses it while the panel has focus, and Escape clears it.
`nodeWarnings` marks a node type, prop or value that is not in the schema
(the renderers do not draw it as written) and an interactive node whose type
has a `label` but carries none. The marks have a tooltip and screen-reader
text, and the details pane lists them. Editing a leaf in State sends the smallest top-level partial that
carries the change (the commands merge at the top level, so an edit inside a
nested value sends that whole key). Restoring a snapshot sends its top-level
keys; keys the snapshot lacks keep their current value.

Limits that flag slow or large work are `Thresholds`, with defaults in
`DEFAULT_THRESHOLDS` and overrides in `mountDevtools(root, adapter, { thresholds })`:

| Threshold          | Default | Flags (strictly greater)                                          |
| ------------------ | ------- | ----------------------------------------------------------------- |
| `payloadBytes`     | 8192    | a render payload larger than this                                 |
| `renderMs`         | 16      | a render that took longer than this                               |
| `rendersPerSecond` | 10      | more renders than this within one second                          |
| `bridgeCallMs`     | 1000    | a bridge call that took longer than this                          |
| `slowPendingMs`    | 5000    | a call without a response this long, measured to the newest event |

Panels are registered in `src/ui/panels.ts`; the ids, titles and badges come
from `PANEL_META` in the model:

```ts
interface PanelDefinition {
  id: string
  title: string
  component: Component
  badge?: (snapshot: SessionSnapshot, thresholds: Thresholds) => number | string | undefined
  badgeTone?: 'error' | 'warn'
}
```

A panel is a Vue component without props that calls `useDevtools()` for the
session, the latest snapshot, the adapter, `send` and the thresholds. Pass
`options.panels` to `mountDevtools` to use a different list.

The model also holds every computation the panels use, so it is tested in Node:
`flattenValue` (rows of a value tree, with caps on children and depth),
`diffState`, `smallestPartial`, `parseLeafInput`, `navigateCommand`,
`emitEventCommand`, `filterCalls`, `isSlowPending`, `slowestCalls`,
`performanceWarnings`, `renderChart`, and for the sensor presets
`SENSOR_PRESETS`, `presetGroups` (order and marks from the capabilities and
platform of the app's `hello`) and `createPresetRunner` (one timed sequence
per plugin, with an injectable timer and clock).

The presets are typed against the event types of the plugins with native
events (`@wearjs/plugin-health` and the others, development dependencies used
for types only), so a change to an event name or payload fails the type check
here.

## Demo

`pnpm build` also writes `dist/demo/index.html`: the inspector over a recorded
session, with no app attached. It opens from a file address. The session is
recorded from a scripted app by `src/model/recorded.spec.ts`; regenerate it
with `UPDATE_REFERENCE=1 npx jest --selectProjects devtools`.
