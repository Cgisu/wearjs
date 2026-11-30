# @wearjs/devtools

The inspector for wear.js apps. In development builds the runtime reports what
it does through the developer-tools protocol (`@wearjs/core/devtools`): renders,
actions, navigation, state, bridge calls, logs and errors. The inspector reads
that stream, shows it, and sends commands back.

One UI serves every host. Everything host-specific sits behind a small adapter,
so the same package runs in a page served by the dev server, a browser DevTools
panel and an editor webview.

## Entry points

| Import                          | Contents                                                   |
| ------------------------------- | ---------------------------------------------------------- |
| `@wearjs/devtools`              | `mountDevtools`, the adapters, the panel list (needs Vue)  |
| `@wearjs/devtools/model`        | `createSession` and the tree, reference and format helpers |
| `@wearjs/devtools/host`         | The `HostAdapter` contract and both adapters               |
| `@wearjs/devtools/devtools.js`  | One self-contained script (Vue and the schema bundled in)  |
| `@wearjs/devtools/devtools.css` | The stylesheet for `mountDevtools`                         |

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
380 px side panel to a wide window, and follows `adapter.colorScheme` or
`prefers-color-scheme`.

## Host adapter

```ts
interface HostAdapter {
  connect(onEvent): { send(command): void; disconnect(): void }
  storage: { get(key): string | null; set(key, value): void }
  openInEditor?(file: string, line: number, column?: number): void
  highlight?(path: string | null): void
  onPreviewSelect?(listener: (path: string) => void): () => void
  colorScheme?: 'light' | 'dark'
}
```

- `createPageHookAdapter(options?)` connects to `globalThis.__WEAR_DEVTOOLS__`
  in the same page. The hook may appear after the tools load, so it looks for it
  on a short bounded timer, replays the buffered events once, then follows the
  stream.
- `createReplayAdapter(events, options?)` feeds a recorded list of events and
  records the commands, highlights and editor opens it receives.

`highlight` and `onPreviewSelect` connect the tree to a preview made with
`@wearjs/preview`: node paths use the same scheme as its `data-wear-path`.
Stack frames in the console become buttons when `openInEditor` is present.

## Session model

`createSession(options?)` consumes protocol events with `push` and publishes
immutable snapshots through `subscribe`. Protocol semantics live only there.

| Section       | Content                                                                     |
| ------------- | --------------------------------------------------------------------------- |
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

Panels are registered in `src/ui/panels.ts`:

```ts
interface PanelDefinition {
  id: string
  title: string
  component: Component
  badge?: (snapshot: SessionSnapshot) => number | string | undefined
}
```

A panel is a Vue component without props that calls `useDevtools()` for the
session, the latest snapshot, the adapter and `send`. Pass `options.panels` to
`mountDevtools` to use a different list.

## Demo

`pnpm build` also writes `dist/demo/index.html`: the inspector over a recorded
session, with no app attached. It opens from a file address. The session is
recorded from a scripted app by `src/model/recorded.spec.ts`; regenerate it
with `UPDATE_REFERENCE=1 npx jest --selectProjects devtools`.
