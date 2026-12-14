# @wearjs/ui

The Glance UI layer of wear.js: a small declarative DSL for watch screens, plus the app shell
(`defineApp`) that handles state, navigation and rendering. A screen description is drawn as
SwiftUI on watchOS and as Compose on Wear OS.

```sh
npm install @wearjs/ui@next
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

## App lifecycle

`defineApp` takes `onPause` and `onResume` hooks that follow the app as it leaves and returns to the
front, and an opt-in `restore` that brings the app back on the screen the user left after the system
ended its process.

```ts
const app = defineApp({
  state: { count: 0 },
  restore: { maxAgeSeconds: 900 }, // `true` uses 600
  onPause: ({ state, set }) => set({ count: state.count }),
  onResume: ({ phase }) => console.log(phase), // 'active'
  screens: { home: ({ state }) => WScreen({ title: String(state.count), body: [] }) },
})
```

The hooks receive `{ state, phase, set, getState, navigate, back }`; `set` takes the changed keys
or a function of the current state, and `getState()` reads the current state after an `await`. The state must be
JSON-serializable (at most 256 kB) and hold no secrets; timers and requests are not restored, and
`onEnter` runs again for each restored screen. Each screen comes back scrolled to the row the user left it at, as long as its list still has that row. The guide's app model page has the
details.

## Opening the app at a screen

An open request asks the app to show a screen, from a tap outside the app or from `app.open`. A
screen is closed to requests unless it declares `open`: `true` for a route without params, or a
function that checks the raw params and returns the route's params (or `undefined` to refuse).

```ts
const app = defineApp({
  state: {},
  screens: {
    home: () => WScreen({ title: 'Runs', body: [] }),
    run: {
      render: ({ params }) => WScreen({ title: `Run ${params.id}`, body: [] }),
      open: raw => (typeof raw.id === 'string' ? { id: raw.id } : undefined),
    },
  },
  onOpen: request => (request.source === 'url' ? false : undefined), // optional
})
app.open({ route: 'run', params: { id: 'r7' } }) // 'opened'
```

A request that fails its checks changes nothing and prints one warning line. A request that
opens the app wins over a restored stack (`home` and the target; the restored state stays); while
the app runs the target is pushed, or kept or replaced when it is already on top. The guide's app
model page has the details.

## Render-tree reference

Everything below is generated from the schema specs, which are also exported for tooling as
`@wearjs/ui/schema` (`NODE_SPECS`, `validatePayload`, `renderReference`). That entry point is kept
out of the main barrel so it never ships in a watch app bundle. Run `pnpm reference` at the
repository root to regenerate this section.

<!-- reference:start -->

### Nodes

| Node            | Component        | Summary                                                                                                                                                                                                                                                                                                                                                                 |
| --------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `screen`        | `WScreen`        | The root of every payload: an optional title above a body of nodes.                                                                                                                                                                                                                                                                                                     |
| `text`          | `WText`          | A run of text styled by role and semantic color.                                                                                                                                                                                                                                                                                                                        |
| `metric`        | `WMetric`        | A labelled value, the workhorse of glanceable watch screens.                                                                                                                                                                                                                                                                                                            |
| `list`          | `WList`          | A selectable list of labelled rows.                                                                                                                                                                                                                                                                                                                                     |
| `button`        | `WButton`        | A tappable button.                                                                                                                                                                                                                                                                                                                                                      |
| `progressRing`  | `WProgressRing`  | A circular progress indicator with an optional label.                                                                                                                                                                                                                                                                                                                   |
| `spacer`        | `WSpacer`        | Flexible empty space between nodes. In a row it takes the width its neighbours leave and pushes them apart; a row drawn top to bottom leaves it out.                                                                                                                                                                                                                    |
| `toggle`        | `WToggle`        | An on/off switch row.                                                                                                                                                                                                                                                                                                                                                   |
| `card`          | `WCard`          | A grouped container for child nodes, the layout building block.                                                                                                                                                                                                                                                                                                         |
| `stack`         | `WStack`         | Child nodes top to bottom as one group, without a card's surface. At the top of a screen it is one row of the screen's list. It holds every body node except a stack, a card and a list; inside a row, only text, metric, icon, image with a height and progressRing.                                                                                                   |
| `row`           | `WRow`           | Child nodes side by side, or top to bottom when they do not fit on one line; each renderer decides from the natural widths of the children. At the top of a screen it is one row of the screen's list. It holds at most three nodes besides spacers: text, metric (drawn smaller), icon, image with a height, progressRing, button, spacer and a stack of those leaves. |
| `sectionHeader` | `WSectionHeader` | A group heading above a run of items.                                                                                                                                                                                                                                                                                                                                   |
| `divider`       | `WDivider`       | A hairline separator between items.                                                                                                                                                                                                                                                                                                                                     |
| `icon`          | `WIcon`          | A glyph from the cross-platform icon set, drawn with SF Symbols on watchOS and with Material icons or vectors drawn for wear.js on Wear OS.                                                                                                                                                                                                                             |
| `image`         | `WImage`         | A picture bundled with the app, drawn with UIImage on watchOS and BitmapFactory on Wear OS.                                                                                                                                                                                                                                                                             |
| `slider`        | `WSlider`        | Pick a number in a range, drawn as the platform slider with decrease and increase buttons.                                                                                                                                                                                                                                                                              |
| `stepper`       | `WStepper`       | Raise or lower a number one step at a time, showing the value.                                                                                                                                                                                                                                                                                                          |
| `chip`          | `WChip`          | A compact pill that is tapped, optionally selected. Consecutive chips form one row that scrolls sideways on watchOS and wraps on Wear OS.                                                                                                                                                                                                                               |
| `picker`        | `WPicker`        | One value chosen from a list of options, or a number from min to max on a grid of whole steps, with the platform's picker. A picker takes one form only.                                                                                                                                                                                                                |
| `pickerGroup`   | `WPickerGroup`   | Pickers side by side that choose the parts of one value, such as hours, minutes and seconds: at most three pickers, each with its own value and handler.                                                                                                                                                                                                                |
| `input`         | `WInput`         | One line of text entered with the system's text input; the handler receives the text once the user confirms it. Not for passwords: there is no secure form.                                                                                                                                                                                                             |

### Props of every node

Every node of a body takes these props besides its own; the `screen` root does not. They are not repeated in the tables below.

| Prop     | Kind                    | Required | Description                                                                                                                                                                                                                                                        |
| -------- | ----------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `key`    | string, pattern         | no       | Identity among siblings, stable across renders; 1 to 64 characters, unique within one body. A node without one is identified by its position.                                                                                                                      |
| `dimmed` | enum: hide, placeholder | no       | How the node is drawn while the screen is dimmed, in the same frame as the dimming: `hide` keeps its space and draws nothing, `placeholder` draws `--` in place of the value (text and metric only). Without it the node is drawn as the renderer dims every node. |

### `screen`

The root of every payload: an optional title above a body of nodes. Not interactive. Holds child nodes.

| Prop    | Kind   | Required | Description                        |
| ------- | ------ | -------- | ---------------------------------- |
| `title` | string | no       | Heading shown above the body.      |
| `body`  | nodes  | yes      | The nodes of the screen, in order. |

### `text`

A run of text styled by role and semantic color. Not interactive. Leaf node.

| Prop      | Kind                                                       | Required | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --------- | ---------------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `value`   | string                                                     | yes      | The text to show. The component takes it as its first argument.                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `role`    | enum: title, body, caption                                 | no       | Type-scale role; renderers map it to the platform scale.                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `color`   | color: default, accent, positive, warning, critical, muted | no       | Semantic color of the text.                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `animate` | enum: value                                                | no       | Motion for a change of the value: `value` draws the new value with the platform motion for a changing value (watchOS: a numeric text transition on a metric, a fade on a text; Wear OS: a crossfade). Honoured only when the node and every container above it have a `key`. Never drawn while the screen is dimmed, under reduced motion, on the first render of a screen, after a navigation or on the render that follows a control's change. Without it a new value is drawn at once. |

### `metric`

A labelled value, the workhorse of glanceable watch screens. Not interactive. Leaf node.

| Prop      | Kind                                                       | Required | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --------- | ---------------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `label`   | string                                                     | yes      | What the value measures.                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `value`   | string                                                     | yes      | The value as a string; the component also accepts a number and converts it.                                                                                                                                                                                                                                                                                                                                                                                                               |
| `unit`    | string                                                     | no       | Unit shown next to the value.                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `color`   | color: default, accent, positive, warning, critical, muted | no       | Semantic color of the value.                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `animate` | enum: value                                                | no       | Motion for a change of the value: `value` draws the new value with the platform motion for a changing value (watchOS: a numeric text transition on a metric, a fade on a text; Wear OS: a crossfade). Honoured only when the node and every container above it have a `key`. Never drawn while the screen is dimmed, under reduced motion, on the first render of a screen, after a navigation or on the render that follows a control's change. Without it a new value is drawn at once. |

### `list`

A selectable list of labelled rows. Interactive. Leaf node.

| Prop       | Kind    | Required | Description                                                                                                            |
| ---------- | ------- | -------- | ---------------------------------------------------------------------------------------------------------------------- |
| `items`    | items   | yes      | The rows of the list, in order.                                                                                        |
| `onSelect` | handler | no       | Handler id sent with the selected row id as the action value; the component takes a function that receives the row id. |

Each entry of `items`:

| Prop     | Kind                                                                                                                                                                                                                                                                                                                                                                                                                       | Required | Description                                                                                                 |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------- |
| `id`     | string                                                                                                                                                                                                                                                                                                                                                                                                                     | yes      | Stable row id, sent back as the action value on selection; also the row's identity, unique within the list. |
| `label`  | string                                                                                                                                                                                                                                                                                                                                                                                                                     | yes      | Primary text of the row.                                                                                    |
| `detail` | string                                                                                                                                                                                                                                                                                                                                                                                                                     | no       | Secondary text of the row.                                                                                  |
| `icon`   | enum: heart, heart-outline, play, check, check-circle, close, plus, settings, bell, location, star, star-outline, phone, mail, chevron-right, chevron-left, chevron-up, chevron-down, info, warning, refresh, share, search, person, home, calendar, lock, send, delete, edit, list, menu, cart, thumb-up, pause, stop, minus, timer, flame, bolt, walk, run, bike, moon, sun, cloud, drop, music, battery, clock, message | no       | Glyph drawn before the row text, by semantic icon name.                                                     |

### `button`

A tappable button. Interactive. Leaf node.

| Prop            | Kind                                                                                                                                                                                                                                                                                                                                                                                                                       | Required | Description                                                                                                                                                                               |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `label`         | string                                                                                                                                                                                                                                                                                                                                                                                                                     | yes      | Text of the button.                                                                                                                                                                       |
| `onTap`         | handler                                                                                                                                                                                                                                                                                                                                                                                                                    | yes      | Handler id sent as an action on tap; the component takes a function.                                                                                                                      |
| `role`          | enum: primary, destructive                                                                                                                                                                                                                                                                                                                                                                                                 | no       | Visual emphasis of the button.                                                                                                                                                            |
| `icon`          | enum: heart, heart-outline, play, check, check-circle, close, plus, settings, bell, location, star, star-outline, phone, mail, chevron-right, chevron-left, chevron-up, chevron-down, info, warning, refresh, share, search, person, home, calendar, lock, send, delete, edit, list, menu, cart, thumb-up, pause, stop, minus, timer, flame, bolt, walk, run, bike, moon, sun, cloud, drop, music, battery, clock, message | no       | Glyph drawn before the label, by semantic icon name.                                                                                                                                      |
| `primaryAction` | boolean                                                                                                                                                                                                                                                                                                                                                                                                                    | no       | The screen's primary action, at most one per screen: Double Tap on watchOS 11 and later, the first multifunction button on Wear OS.                                                       |
| `iconOnly`      | boolean                                                                                                                                                                                                                                                                                                                                                                                                                    | no       | Draw the glyph of icon alone; the label stays the name VoiceOver and TalkBack read. Needs icon; a renderer that does not know the icon draws the label. False when omitted, in a row too. |

How the platforms draw it differently:

| Platform | Difference                                                                                                                                                                                                                       |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| watchOS  | A button drawn as its glyph alone is a bordered button as wide as one with a label: the full width outside a row, its share inside one.                                                                                          |
| Wear OS  | A button drawn as its glyph alone is the round icon button of Wear Material 3, centred, outside a row as inside one. Outside a row, a label longer than two lines ends in an ellipsis after the second; watchOS draws all of it. |

### `progressRing`

A circular progress indicator with an optional label. Not interactive. Leaf node.

| Prop    | Kind                                                       | Required | Description                                                     |
| ------- | ---------------------------------------------------------- | -------- | --------------------------------------------------------------- |
| `value` | number, 0 to 1                                             | yes      | Progress from 0 to 1; the component clamps out-of-range values. |
| `label` | string                                                     | no       | Caption shown with the ring.                                    |
| `color` | color: default, accent, positive, warning, critical, muted | no       | Semantic color of the ring.                                     |

### `spacer`

Flexible empty space between nodes. In a row it takes the width its neighbours leave and pushes them apart; a row drawn top to bottom leaves it out. Not interactive. Leaf node.

No props.

### `toggle`

An on/off switch row. Interactive. Leaf node.

| Prop       | Kind    | Required | Description                                                                                                                               |
| ---------- | ------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `label`    | string  | yes      | Text beside the switch.                                                                                                                   |
| `value`    | boolean | yes      | Whether the switch is on.                                                                                                                 |
| `onChange` | handler | yes      | Handler id sent with the new state as the action value, the string true or false; the component takes a function that receives a boolean. |

### `card`

A grouped container for child nodes, the layout building block. Not interactive. Holds child nodes.

| Prop   | Kind  | Required | Description                        |
| ------ | ----- | -------- | ---------------------------------- |
| `body` | nodes | yes      | Child nodes of the card, in order. |

### `stack`

Child nodes top to bottom as one group, without a card's surface. At the top of a screen it is one row of the screen's list. It holds every body node except a stack, a card and a list; inside a row, only text, metric, icon, image with a height and progressRing. Not interactive. Holds child nodes.

| Prop    | Kind                             | Required | Description                                                                                                                                                                                                        |
| ------- | -------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `body`  | nodes                            | yes      | Child nodes of the stack, top to bottom. A stack, a card or a list among them is reported and drawn as unsupported, and inside a row any node other than text, metric, icon, image with a height and progressRing. |
| `gap`   | enum: none, small, medium, large | no       | Space between the children, a name each renderer maps to its own spacing; medium when omitted.                                                                                                                     |
| `align` | enum: start, center, end         | no       | Where the children sit across the width, and how the lines of its texts align: start, center or end, with start and end following the layout direction; center when omitted.                                       |

How the platforms draw it differently:

| Platform | Difference                                                                                                            |
| -------- | --------------------------------------------------------------------------------------------------------------------- |
| watchOS  | Consecutive chips in a stack form a row that scrolls sideways from the leading edge, whatever the align of the stack. |

### `row`

Child nodes side by side, or top to bottom when they do not fit on one line; each renderer decides from the natural widths of the children. At the top of a screen it is one row of the screen's list. It holds at most three nodes besides spacers: text, metric (drawn smaller), icon, image with a height, progressRing, button, spacer and a stack of those leaves. Not interactive. Holds child nodes.

| Prop      | Kind                             | Required | Description                                                                                                                                                                                                                                                                                                        |
| --------- | -------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `body`    | nodes                            | yes      | Child nodes, from the start edge. A node the row cannot hold is reported and drawn as unsupported, and a row of more than three nodes besides spacers is reported and draws its first three and one unsupported placeholder for the rest. Three buttons fit only when each is drawn as its glyph alone (iconOnly). |
| `gap`     | enum: none, small, medium, large | no       | Space between the children, a name each renderer maps to its own spacing; medium when omitted.                                                                                                                                                                                                                     |
| `align`   | enum: top, center, bottom        | no       | Where the children sit across the row's height: top, center or bottom; center when omitted.                                                                                                                                                                                                                        |
| `arrange` | enum: equal, start, center, end  | no       | How the row gives out its width: equal shares, each child centred in its share (the default), or each child at its own width with the group at the start, the center or the end. Spacers take the width that is left. Start and end follow the layout direction.                                                   |

How the platforms draw it differently:

| Platform | Difference                                                                                                                                                               |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| watchOS  | A button in a row is a capsule that fills its share of the width when the row gives out equal shares.                                                                    |
| Wear OS  | A button in a row keeps its own width: a compact button with its label, or a round icon button when drawn as its glyph alone, at the small size in a row of three nodes. |

### `sectionHeader`

A group heading above a run of items. Not interactive. Leaf node.

| Prop    | Kind   | Required | Description                                                 |
| ------- | ------ | -------- | ----------------------------------------------------------- |
| `label` | string | yes      | Heading text. The component takes it as its first argument. |

### `divider`

A hairline separator between items. Not interactive. Leaf node.

No props.

### `icon`

A glyph from the cross-platform icon set, drawn with SF Symbols on watchOS and with Material icons or vectors drawn for wear.js on Wear OS. Not interactive. Leaf node.

| Prop    | Kind                                                                                                                                                                                                                                                                                                                                                                                                                       | Required | Description                                                                                 |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------- |
| `name`  | enum: heart, heart-outline, play, check, check-circle, close, plus, settings, bell, location, star, star-outline, phone, mail, chevron-right, chevron-left, chevron-up, chevron-down, info, warning, refresh, share, search, person, home, calendar, lock, send, delete, edit, list, menu, cart, thumb-up, pause, stop, minus, timer, flame, bolt, walk, run, bike, moon, sun, cloud, drop, music, battery, clock, message | yes      | Semantic icon name. A renderer that does not know the name shows its unsupported treatment. |
| `color` | color: default, accent, positive, warning, critical, muted                                                                                                                                                                                                                                                                                                                                                                 | no       | Semantic color of the glyph.                                                                |
| `size`  | enum: small, medium, large                                                                                                                                                                                                                                                                                                                                                                                                 | no       | Glyph size, small, medium or large; medium when omitted.                                    |

### `image`

A picture bundled with the app, drawn with UIImage on watchOS and BitmapFactory on Wear OS. Not interactive. Leaf node.

| Prop     | Kind                     | Required | Description                                                                                                                                                                                                   |
| -------- | ------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src`    | string, pattern          | yes      | Path of a PNG or JPEG file under the app directory, written assets/<name>.png (or .jpg, .jpeg), each segment starting with a letter or digit and continuing with letters, digits, dot, underscore and hyphen. |
| `alt`    | string                   | no       | Description for assistive technology. Without it the image is decorative and hidden from it.                                                                                                                  |
| `height` | number, 16 to 200, whole | no       | Height in points or dp. Without it the image takes the width of the row and its own aspect ratio.                                                                                                             |
| `fit`    | enum: contain, cover     | no       | How the picture fills the box when height is set: contain (the whole picture, the default) or cover (fills the box and crops).                                                                                |
| `radius` | number, 0 to 32, whole   | no       | Corner radius in points or dp; 0 when omitted.                                                                                                                                                                |

### `slider`

Pick a number in a range, drawn as the platform slider with decrease and increase buttons. Interactive. Leaf node.

| Prop       | Kind                                                       | Required | Description                                                                                                                                                                                                                                                 |
| ---------- | ---------------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `value`    | number                                                     | yes      | Current value, from min to max. A value outside the range is a validation error, not clamped.                                                                                                                                                               |
| `min`      | number                                                     | no       | Lowest value; 0 when omitted. Must be below max.                                                                                                                                                                                                            |
| `max`      | number                                                     | no       | Highest value; 1 when omitted.                                                                                                                                                                                                                              |
| `step`     | number                                                     | no       | Distance between values, at least 0.000001 and at most max minus min; a tenth of the range when omitted. Values are min plus whole multiples of the step; when the step does not divide the range the last value is the last one below max.                 |
| `label`    | string                                                     | no       | Shown above the control and announced by assistive technology.                                                                                                                                                                                              |
| `color`    | color: default, accent, positive, warning, critical, muted | no       | Semantic color of the filled part of the bar.                                                                                                                                                                                                               |
| `onChange` | handler                                                    | yes      | Handler id sent with the new value as the action value, a plain decimal string with at most 9 decimals (for example 0.3); the registry parses it, snaps it to the step grid and drops anything else. The component takes a function that receives a number. |

### `stepper`

Raise or lower a number one step at a time, showing the value. Interactive. Leaf node.

| Prop       | Kind    | Required | Description                                                                                                                                                                                                                               |
| ---------- | ------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `value`    | number  | yes      | Current value; between min and max where those are given, otherwise a validation error.                                                                                                                                                   |
| `min`      | number  | no       | Lowest value; without it the value is unbounded below. When present it is the origin of the step grid.                                                                                                                                    |
| `max`      | number  | no       | Highest value; without it the value is unbounded above. Must be above min.                                                                                                                                                                |
| `step`     | number  | no       | Distance between values, at least 0.000001 and, with both bounds, at most max minus min; 1 when omitted. Without min the grid starts at the current value.                                                                                |
| `label`    | string  | no       | Describes the value; shown above it and announced by assistive technology.                                                                                                                                                                |
| `unit`     | string  | no       | Shown after the value.                                                                                                                                                                                                                    |
| `onChange` | handler | yes      | Handler id sent with the new value as the action value, a plain decimal string with at most 9 decimals; the registry parses it, snaps it to the step grid and drops anything else. The component takes a function that receives a number. |

### `chip`

A compact pill that is tapped, optionally selected. Consecutive chips form one row that scrolls sideways on watchOS and wraps on Wear OS. Interactive. Leaf node.

| Prop       | Kind                                                                                                                                                                                                                                                                                                                                                                                                                       | Required | Description                                                          |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------- |
| `label`    | string                                                                                                                                                                                                                                                                                                                                                                                                                     | yes      | Text of the chip.                                                    |
| `selected` | boolean                                                                                                                                                                                                                                                                                                                                                                                                                    | no       | Draw the chip as selected; false when omitted.                       |
| `icon`     | enum: heart, heart-outline, play, check, check-circle, close, plus, settings, bell, location, star, star-outline, phone, mail, chevron-right, chevron-left, chevron-up, chevron-down, info, warning, refresh, share, search, person, home, calendar, lock, send, delete, edit, list, menu, cart, thumb-up, pause, stop, minus, timer, flame, bolt, walk, run, bike, moon, sun, cloud, drop, music, battery, clock, message | no       | Glyph drawn before the label, by semantic icon name.                 |
| `onTap`    | handler                                                                                                                                                                                                                                                                                                                                                                                                                    | yes      | Handler id sent as an action on tap; the component takes a function. |

### `picker`

One value chosen from a list of options, or a number from min to max on a grid of whole steps, with the platform's picker. A picker takes one form only. Interactive. Leaf node.

| Prop        | Kind                  | Required | Description                                                                                                                                                                                                                                                                                            |
| ----------- | --------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `label`     | string                | yes      | Names the value: shown with the picker and read by VoiceOver and TalkBack.                                                                                                                                                                                                                             |
| `options`   | items                 | no       | Options form: the choices in order, 1 to 100. A picker with options takes no min, max, step, minDigits or unit.                                                                                                                                                                                        |
| `min`       | number                | no       | Range form: the lowest value, below max; required with max.                                                                                                                                                                                                                                            |
| `max`       | number                | no       | Range form: the highest value; required with min.                                                                                                                                                                                                                                                      |
| `step`      | number                | no       | Range form: the distance between values, at least 0.000001 and at most max minus min; 1 when omitted. Values are min plus whole steps, at most 1000 of them; when the step does not divide the range the last value is the last one below max.                                                         |
| `minDigits` | number, 1 to 4, whole | no       | Range form: the least number of whole digits shown, padded with zeros (2 shows 5 as 05). The action value is not padded.                                                                                                                                                                               |
| `unit`      | string                | no       | Range form: shown after the value.                                                                                                                                                                                                                                                                     |
| `value`     | string                | yes      | The id of the chosen option, or in the range form the number as plain decimal text inside the range; the component takes a number in the range form and converts it.                                                                                                                                   |
| `wrap`      | boolean               | no       | The values form a cycle, such as minutes or a compass: the Wear OS picker repeats them (repeatItems). False when omitted. Honoured on Wear OS only.                                                                                                                                                    |
| `onChange`  | handler               | yes      | Handler id sent once per choice with the chosen option id, or the number as plain decimal text; the registry calls the handler only with an id of an option of the render, or with a number it parsed and snapped to the grid. The component takes a function that receives the option id or a number. |

Each entry of `options`:

| Prop    | Kind   | Required | Description                                                                        |
| ------- | ------ | -------- | ---------------------------------------------------------------------------------- |
| `id`    | string | yes      | Sent back as the action value when the option is chosen; unique within the picker. |
| `label` | string | yes      | Text of the option.                                                                |

How the platforms draw it differently:

| Platform | Difference                                                                                                                                                                                                                                                                  |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| watchOS  | A field with the label and the value; a tap opens SwiftUI's wheel picker in a sheet, with no focus handling and no crown handler of the shell's own, and its confirm button sends the action. The sheet's close button closes it without one. The shell does not read wrap. |
| Wear OS  | A field with the label and the value; a tap opens the picker on a surface of its own, and its confirm button sends the action. Back and the swipe close the surface without one.                                                                                            |

### `pickerGroup`

Pickers side by side that choose the parts of one value, such as hours, minutes and seconds: at most three pickers, each with its own value and handler. Not interactive. Holds child nodes.

| Prop        | Kind            | Required | Description                                                                                                                                                                                                       |
| ----------- | --------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `label`     | string          | yes      | Names the value the pickers choose together: shown above them and read by VoiceOver and TalkBack.                                                                                                                 |
| `separator` | string, pattern | no       | Text drawn between two pickers, 1 to 3 characters, such as a colon.                                                                                                                                               |
| `body`      | nodes           | yes      | The pickers, from the start edge. Any other node is reported and drawn as unsupported, and a group of more than three pickers is reported and draws its first three and one unsupported placeholder for the rest. |

How the platforms draw it differently:

| Platform | Difference                                                                                                                                                                                                                               |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| watchOS  | One field with the label and the values; a tap opens the wheels side by side in a sheet, and its confirm button sends one action for each picker whose value changed. The sheet's close button sends none.                               |
| Wear OS  | One field with the label and the values; a tap opens the pickers together on a surface of their own, the row of pickers centred and the first one selected, and its confirm button sends one action for each picker whose value changed. |

### `input`

One line of text entered with the system's text input; the handler receives the text once the user confirms it. Not for passwords: there is no secure form. Interactive. Leaf node.

| Prop          | Kind                     | Required | Description                                                                                                                                                                                                                                                                                                                                      |
| ------------- | ------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `value`       | string                   | yes      | The text the field holds, one line without a line break and at most maxLength long; empty for none.                                                                                                                                                                                                                                              |
| `placeholder` | string                   | no       | Shown in a muted colour while the value is empty, and as the prompt of the system input.                                                                                                                                                                                                                                                         |
| `label`       | string                   | no       | Names the value: shown above it and read by VoiceOver and TalkBack. Without it the placeholder names the field.                                                                                                                                                                                                                                  |
| `maxLength`   | number, 1 to 1000, whole | no       | The most UTF-16 code units (JavaScript string length) the text holds. Neither platform limits its system input, so the confirmed text is cut to it, never inside a character of two units. No limit when omitted.                                                                                                                                |
| `onChange`    | handler                  | yes      | Handler id sent once per confirm with the confirmed text as the action value, each line break turned into a space and the text cut to maxLength; an empty confirm sends the empty string and a cancelled input sends nothing. The registry applies the same rule before the handler runs. The component takes a function that receives the text. |

How the platforms draw it differently:

| Platform | Difference                                                                                                                                                                                                                                              |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| watchOS  | A field with the label and the value or the placeholder; a tap opens the system's text input (dictation, Scribble, or a keyboard where the watch has one) through SwiftUI's TextFieldLink, with the placeholder as its prompt.                          |
| Wear OS  | A field with the label and the value or the placeholder; a tap opens the system's remote input (voice, a keyboard, emoji) through RemoteInputIntentHelper, with the label as its title and the placeholder as its hint, each standing in for the other. |

### Semantic colors

Colors are names, never raw values. Each renderer maps them to its own palette, and an app theme can override every name except `default`. Values: `default`, `accent`, `positive`, `warning`, `critical`, `muted`.

### Roles

| Used by     | Values                     |
| ----------- | -------------------------- |
| Text role   | `title`, `body`, `caption` |
| Button role | `primary`, `destructive`   |

### Icons

The glyphs of `icon` nodes and of the `icon` prop of buttons and list items, in sizes `small`, `medium`, `large`. Each name maps to an SF Symbol on watchOS and, on Wear OS, to a Material icon of `material-icons-core` or to a vector built from path data drawn for wear.js.

| Name            | SF Symbol                       | Wear OS glyph                            |
| --------------- | ------------------------------- | ---------------------------------------- |
| `heart`         | `heart.fill`                    | `Filled.Favorite`                        |
| `heart-outline` | `heart`                         | `Filled.FavoriteBorder`                  |
| `play`          | `play.fill`                     | `Filled.PlayArrow`                       |
| `check`         | `checkmark`                     | `Filled.Check`                           |
| `check-circle`  | `checkmark.circle.fill`         | `Filled.CheckCircle`                     |
| `close`         | `xmark`                         | `Filled.Close`                           |
| `plus`          | `plus`                          | `Filled.Add`                             |
| `settings`      | `gearshape.fill`                | `Filled.Settings`                        |
| `bell`          | `bell.fill`                     | `Filled.Notifications`                   |
| `location`      | `location.fill`                 | `Filled.LocationOn`                      |
| `star`          | `star.fill`                     | `Filled.Star`                            |
| `star-outline`  | `star`                          | `Outlined.Star`                          |
| `phone`         | `phone.fill`                    | `Filled.Phone`                           |
| `mail`          | `envelope.fill`                 | `Filled.Email`                           |
| `chevron-right` | `chevron.forward`               | `AutoMirrored.Filled.KeyboardArrowRight` |
| `chevron-left`  | `chevron.backward`              | `AutoMirrored.Filled.KeyboardArrowLeft`  |
| `chevron-up`    | `chevron.up`                    | `Filled.KeyboardArrowUp`                 |
| `chevron-down`  | `chevron.down`                  | `Filled.KeyboardArrowDown`               |
| `info`          | `info.circle.fill`              | `Filled.Info`                            |
| `warning`       | `exclamationmark.triangle.fill` | `Filled.Warning`                         |
| `refresh`       | `arrow.clockwise`               | `Filled.Refresh`                         |
| `share`         | `square.and.arrow.up`           | `Filled.Share`                           |
| `search`        | `magnifyingglass`               | `Filled.Search`                          |
| `person`        | `person.fill`                   | `Filled.Person`                          |
| `home`          | `house.fill`                    | `Filled.Home`                            |
| `calendar`      | `calendar`                      | `Filled.DateRange`                       |
| `lock`          | `lock.fill`                     | `Filled.Lock`                            |
| `send`          | `paperplane.fill`               | `AutoMirrored.Filled.Send`               |
| `delete`        | `trash.fill`                    | `Filled.Delete`                          |
| `edit`          | `pencil`                        | `Filled.Edit`                            |
| `list`          | `list.bullet`                   | `AutoMirrored.Filled.List`               |
| `menu`          | `line.horizontal.3`             | `Filled.Menu`                            |
| `cart`          | `cart.fill`                     | `Filled.ShoppingCart`                    |
| `thumb-up`      | `hand.thumbsup.fill`            | `Filled.ThumbUp`                         |
| `pause`         | `pause.fill`                    | vector drawn for wear.js                 |
| `stop`          | `stop.fill`                     | vector drawn for wear.js                 |
| `minus`         | `minus`                         | vector drawn for wear.js                 |
| `timer`         | `timer`                         | vector drawn for wear.js                 |
| `flame`         | `flame.fill`                    | vector drawn for wear.js                 |
| `bolt`          | `bolt.fill`                     | vector drawn for wear.js                 |
| `walk`          | `figure.walk`                   | vector drawn for wear.js                 |
| `run`           | `figure.run`                    | vector drawn for wear.js                 |
| `bike`          | `bicycle`                       | vector drawn for wear.js                 |
| `moon`          | `moon.fill`                     | vector drawn for wear.js                 |
| `sun`           | `sun.max.fill`                  | vector drawn for wear.js                 |
| `cloud`         | `cloud.fill`                    | vector drawn for wear.js                 |
| `drop`          | `drop.fill`                     | vector drawn for wear.js                 |
| `music`         | `music.note`                    | vector drawn for wear.js                 |
| `battery`       | `battery.100`                   | vector drawn for wear.js                 |
| `clock`         | `clock.fill`                    | vector drawn for wear.js                 |
| `message`       | `message.fill`                  | vector drawn for wear.js                 |

### Image sources

The `src` of an `image` node is a file of the app directory, written `assets/<path>.png`, `.jpg` or `.jpeg`. The path must match this regular expression, written without flags, in every layer (validator, `wear sync`, dev server, preview and each shell):

```text
^assets(?:/[A-Za-z0-9][A-Za-z0-9._-]*)+\.(?:[pP][nN][gG]|[jJ][pP][eE]?[gG])$
```

### Payload envelope

Sent to the renderer on every render.

| Prop        | Kind    | Required | Description                                                                                          |
| ----------- | ------- | -------- | ---------------------------------------------------------------------------------------------------- |
| `version`   | number  | yes      | Schema version; a shell draws only a payload of its own schema version.                              |
| `screen`    | object  | yes      | The screen node to draw.                                                                             |
| `canGoBack` | boolean | yes      | True when the navigation stack has somewhere to pop to.                                              |
| `theme`     | object  | no       | Hex overrides for the semantic palette, keyed by color name; absent means brand defaults.            |
| `renderId`  | number  | yes      | Monotonic id of this render, echoed with each action so JS can route it to the tree that was tapped. |
| `depth`     | number  | yes      | Screens below this one on the navigation stack, 0 at the root.                                       |

### Action payload

Sent back by the renderer when the user acts.

| Prop        | Kind   | Required | Description                                                                                                                                                                                           |
| ----------- | ------ | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `handlerId` | string | yes      | Handler id from the tree, or the reserved id `__back` for the platform back gesture.                                                                                                                  |
| `value`     | string | no       | Action value, always a string: for example the selected row id, the new toggle state (true or false), the new number of a slider or stepper as plain decimal text, or the text confirmed in an input. |
| `renderId`  | number | no       | The renderId of the render the action came from, when the shell sent one.                                                                                                                             |

<!-- reference:end -->
