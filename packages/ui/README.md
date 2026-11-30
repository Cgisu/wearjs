# @wearjs/ui

The Glance UI layer of wear.js: a small declarative DSL for watch screens, plus the app shell
(`defineApp`) that handles state, navigation and rendering. One description is drawn natively as
SwiftUI on watchOS and as Compose on Wear OS.

```sh
npm install @wearjs/ui
```

```ts
import { defineApp, WScreen, WText, WMetric, WButton } from '@wearjs/ui'

const app = defineApp({
  state: { count: 0 },
  screens: {
    home: ({ state, set }) =>
      WScreen({
        title: 'Counter',
        body: [
          WText('Taps so far', { role: 'caption', color: 'muted' }),
          WMetric({ label: 'Count', value: state.count }),
          WButton({ label: 'Add', role: 'primary', onTap: () => set({ count: state.count + 1 }) }),
        ],
      }),
  },
})

app.start()
```

## Render-tree reference

Everything below is generated from the schema specs, which are also exported for tooling as
`@wearjs/ui/schema` (`NODE_SPECS`, `validatePayload`, `renderReference`). That entry point is kept
out of the main barrel so it never ships in a watch app bundle. Run `pnpm reference` at the
repository root to regenerate this section.

<!-- reference:start -->

### Nodes

| Node            | Builder         | Component        | Summary                                                             |
| --------------- | --------------- | ---------------- | ------------------------------------------------------------------- |
| `screen`        | `screen`        | `WScreen`        | The root of every payload: an optional title above a body of nodes. |
| `text`          | `text`          | `WText`          | A run of text styled by role and semantic color.                    |
| `metric`        | `metric`        | `WMetric`        | A labelled value, the workhorse of glanceable watch screens.        |
| `list`          | `list`          | `WList`          | A selectable list of labelled rows.                                 |
| `button`        | `button`        | `WButton`        | A tappable button.                                                  |
| `progressRing`  | `progressRing`  | `WProgressRing`  | A circular progress indicator with an optional label.               |
| `spacer`        | `spacer`        | `WSpacer`        | Flexible empty space between nodes.                                 |
| `toggle`        | `toggle`        | `WToggle`        | An on/off switch row.                                               |
| `card`          | `card`          | `WCard`          | A grouped container for child nodes, the layout building block.     |
| `sectionHeader` | `sectionHeader` | `WSectionHeader` | A group heading above a run of items.                               |
| `divider`       | `divider`       | `WDivider`       | A hairline separator between items.                                 |

### `screen`

The root of every payload: an optional title above a body of nodes. Not interactive. Holds child nodes.

| Prop    | Kind   | Required | Description                        |
| ------- | ------ | -------- | ---------------------------------- |
| `title` | string | no       | Heading shown above the body.      |
| `body`  | nodes  | yes      | The nodes of the screen, in order. |

### `text`

A run of text styled by role and semantic color. Not interactive. Leaf node.

| Prop    | Kind                                                       | Required | Description                                                   |
| ------- | ---------------------------------------------------------- | -------- | ------------------------------------------------------------- |
| `value` | string                                                     | yes      | The text to show. The builder takes it as its first argument. |
| `role`  | enum: title, body, caption                                 | no       | Type-scale role; renderers map it to the platform scale.      |
| `color` | color: default, accent, positive, warning, critical, muted | no       | Semantic color of the text.                                   |

### `metric`

A labelled value, the workhorse of glanceable watch screens. Not interactive. Leaf node.

| Prop    | Kind                                                       | Required | Description                                                               |
| ------- | ---------------------------------------------------------- | -------- | ------------------------------------------------------------------------- |
| `label` | string                                                     | yes      | What the value measures.                                                  |
| `value` | string                                                     | yes      | The value as a string; the builder also accepts a number and converts it. |
| `unit`  | string                                                     | no       | Unit shown next to the value.                                             |
| `color` | color: default, accent, positive, warning, critical, muted | no       | Semantic color of the value.                                              |

### `list`

A selectable list of labelled rows. Interactive. Leaf node.

| Prop       | Kind    | Required | Description                                                                                                          |
| ---------- | ------- | -------- | -------------------------------------------------------------------------------------------------------------------- |
| `items`    | items   | yes      | The rows of the list, in order.                                                                                      |
| `onSelect` | handler | no       | Handler id sent with the selected row id as the action value; the builder takes a function that receives the row id. |

Each entry of `items`:

| Prop     | Kind   | Required | Description                                                |
| -------- | ------ | -------- | ---------------------------------------------------------- |
| `id`     | string | yes      | Stable row id, sent back as the action value on selection. |
| `label`  | string | yes      | Primary text of the row.                                   |
| `detail` | string | no       | Secondary text of the row.                                 |

### `button`

A tappable button. Interactive. Leaf node.

| Prop    | Kind                       | Required | Description                                                        |
| ------- | -------------------------- | -------- | ------------------------------------------------------------------ |
| `label` | string                     | yes      | Text of the button.                                                |
| `onTap` | handler                    | yes      | Handler id sent as an action on tap; the builder takes a function. |
| `role`  | enum: primary, destructive | no       | Visual emphasis of the button.                                     |

### `progressRing`

A circular progress indicator with an optional label. Not interactive. Leaf node.

| Prop    | Kind                                                       | Required | Description                                                   |
| ------- | ---------------------------------------------------------- | -------- | ------------------------------------------------------------- |
| `value` | number, 0 to 1                                             | yes      | Progress from 0 to 1; the builder clamps out-of-range values. |
| `label` | string                                                     | no       | Caption shown with the ring.                                  |
| `color` | color: default, accent, positive, warning, critical, muted | no       | Semantic color of the ring.                                   |

### `spacer`

Flexible empty space between nodes. Not interactive. Leaf node.

No props.

### `toggle`

An on/off switch row. Interactive. Leaf node.

| Prop       | Kind    | Required | Description                                                                                                                             |
| ---------- | ------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `label`    | string  | yes      | Text beside the switch.                                                                                                                 |
| `value`    | boolean | yes      | Whether the switch is on.                                                                                                               |
| `onChange` | handler | yes      | Handler id sent with the new state as the action value, the string true or false; the builder takes a function that receives a boolean. |

### `card`

A grouped container for child nodes, the layout building block. Not interactive. Holds child nodes.

| Prop   | Kind  | Required | Description                        |
| ------ | ----- | -------- | ---------------------------------- |
| `body` | nodes | yes      | Child nodes of the card, in order. |

### `sectionHeader`

A group heading above a run of items. Not interactive. Leaf node.

| Prop    | Kind   | Required | Description                                              |
| ------- | ------ | -------- | -------------------------------------------------------- |
| `label` | string | yes      | Heading text. The builder takes it as its only argument. |

### `divider`

A hairline separator between items. Not interactive. Leaf node.

No props.

### Semantic colors

Colors are names, never raw values. Each renderer maps them to its own palette, and an app theme can override every name except `default`. Values: `default`, `accent`, `positive`, `warning`, `critical`, `muted`.

### Roles

| Used by     | Values                     |
| ----------- | -------------------------- |
| Text role   | `title`, `body`, `caption` |
| Button role | `primary`, `destructive`   |

### Payload envelope

Sent to the renderer on every render.

| Prop        | Kind    | Required | Description                                                                                          |
| ----------- | ------- | -------- | ---------------------------------------------------------------------------------------------------- |
| `version`   | number  | yes      | Schema version; a shell refuses payloads newer than it supports.                                     |
| `screen`    | object  | yes      | The screen node to draw.                                                                             |
| `canGoBack` | boolean | yes      | True when the navigation stack has somewhere to pop to.                                              |
| `theme`     | object  | no       | Hex overrides for the semantic palette, keyed by color name; absent means brand defaults.            |
| `renderId`  | number  | no       | Monotonic id of this render, echoed with each action so JS can route it to the tree that was tapped. |
| `depth`     | number  | no       | Screens below this one on the navigation stack, 0 at the root.                                       |

### Action payload

Sent back by the renderer when the user acts.

| Prop        | Kind   | Required | Description                                                                          |
| ----------- | ------ | -------- | ------------------------------------------------------------------------------------ |
| `handlerId` | string | yes      | Handler id from the tree, or the reserved id `__back` for the platform back gesture. |
| `value`     | string | no       | Action value, for example the selected row id or the new toggle state.               |
| `renderId`  | number | no       | The renderId of the render the action came from, when the shell sent one.            |

<!-- reference:end -->
