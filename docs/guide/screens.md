# Building screens

A screen function returns a tree of nodes. Each node type has a component, a function under a `W` name (`WScreen`, `WText`, `WMetric`, and so on) that `@wearjs/ui` exports; calling it returns the node:

```js
// run
import { defineApp, WScreen, WText } from '@wearjs/ui'

console.log(WText('ok').type)

defineApp({
  state: {},
  screens: { home: () => WScreen({ title: 'Components', body: [WText('ok')] }) },
}).start()
// expect: Components
```

A screen function builds its tree on each call and does not change a tree it has returned ([What a render is](app-model.md#what-a-render-is)).

The full property tables, the allowed values of roles and colors, and the payload envelope are in the [render-tree reference](../../packages/ui/REFERENCE.md), which is generated from the schema that the native renderers implement. This page shows one example per node and describes what each component does with its arguments.

Colors are names, never values: `default`, `accent`, `positive`, `warning`, `critical`, `muted`. Each renderer maps a name to its own palette, and an app theme can override every name except `default` (see [Themes](#themes)). Text roles are `title`, `body`, and `caption`; button roles are `primary` and `destructive`.

## Nodes

### screen

The root of every screen: an optional title and a body of nodes.

The current time is at the top of every screen. On watchOS the system draws it. On Wear OS the shell draws it above the screen's list, and it moves up and fades out as the list scrolls under it; an open picker fills the screen without it.

```js
// run
import { defineApp, WScreen, WText } from '@wearjs/ui'

defineApp({
  state: {},
  screens: { home: () => WScreen({ title: 'Screen', body: [WText('A body of nodes')] }) },
}).start()
// expect: Screen
```

### text

`WText(value, { role, color })`. The value is the first argument. With a `key`, a text takes the motion hint `animate: 'value'` ([Motion](#motion)).

```js
// run
import { defineApp, WScreen, WText } from '@wearjs/ui'

defineApp({
  state: {},
  screens: {
    home: () =>
      WScreen({
        title: 'Text',
        body: [
          WText('Heading', { role: 'title' }),
          WText('Body text'),
          WText('A caption', { role: 'caption', color: 'muted' }),
        ],
      }),
  },
}).start()
// expect: Text
```

### metric

A labelled value. `value` takes a string or a number; the component converts a number to a string. With a `key`, a metric takes the motion hint `animate: 'value'` ([Motion](#motion)).

```js
// run
import { defineApp, WScreen, WMetric } from '@wearjs/ui'

defineApp({
  state: { heartRate: 72 },
  screens: {
    home: ({ state }) =>
      WScreen({
        title: 'Metric',
        body: [
          WMetric({ label: 'Heart rate', value: state.heartRate, unit: 'bpm', color: 'accent' }),
        ],
      }),
  },
}).start()
// expect: Metric
```

### list

Rows with an `id`, a `label`, an optional `detail`, and an optional `icon` drawn before the text (see [icon](#icon)). `onSelect` receives the id of the selected row. A list without `onSelect` is display only.

```js
// run
import { defineApp, WScreen, WList, WText } from '@wearjs/ui'

defineApp({
  state: { picked: 'none' },
  screens: {
    home: ({ state, set }) =>
      WScreen({
        title: 'List',
        body: [
          WList({
            items: [
              { id: 'run', label: 'Outdoor Run', detail: '5 km', icon: 'location' },
              { id: 'swim', label: 'Pool Swim' },
            ],
            onSelect: id => set({ picked: id }),
          }),
          WText(`Picked: ${state.picked}`),
        ],
      }),
  },
}).start()
// expect: List
```

### button

`label`, `onTap`, an optional `role`, and an optional `icon` drawn before the label (see [icon](#icon)).

```js
// run
import { defineApp, WScreen, WButton } from '@wearjs/ui'

defineApp({
  state: { taps: 0 },
  screens: {
    home: ({ state, set }) =>
      WScreen({
        title: 'Button',
        body: [
          WButton({
            label: `Tapped ${state.taps}`,
            role: 'primary',
            primaryAction: true,
            onTap: () => set({ taps: state.taps + 1 }),
          }),
          WButton({
            label: 'Reset',
            role: 'destructive',
            icon: 'refresh',
            onTap: () => set({ taps: 0 }),
          }),
        ],
      }),
  },
}).start()
// expect: Button
```

`primaryAction: true` makes a button the screen's primary action, which runs
without a touch:

| Platform                                                                           | Runs the primary action                                                                              |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| watchOS 11 and later, on Apple Watch Series 9, Ultra 2 and later                   | Double Tap                                                                                           |
| Wear OS, on a watch with multifunction buttons                                     | The first button (`KEYCODE_STEM_1`), unless a `press` listener of `@wearjs/plugin-buttons` is active |
| Wear OS 7 and later, on a watch with one-handed gestures (Pixel Watch 3 and later) | The gesture for the main action, a double pinch on a Pixel Watch                                     |

A screen has at most one; a second one fails the render. Choose the action
people use most on that screen. While the button is off the screen, Double Tap
and the one-handed gesture scroll until it is in view. Without a primary action they
scroll the screen, so leave it off screens whose content people scroll
through. On Wear OS 7 and later the button shows the gesture's hint, an
animation of the gesture in place of its label, when the system offers it; the
system decides how often, from the user's settings.

`iconOnly: true` draws the glyph of `icon` without the label; the label
stays the name VoiceOver and TalkBack read. It needs `icon`, and a renderer
that does not know the icon draws the label. A button is drawn this way only
with the prop, in a [row](#row) too. On Wear OS it is the round icon button
of Wear Material 3; on watchOS a bordered button with the glyph.

### progressRing

`value` is a number from 0 to 1; the component clamps values outside that range. `label` and `color` are optional.

```js
// run
import { defineApp, WScreen, WProgressRing } from '@wearjs/ui'

defineApp({
  state: { goal: 0.65 },
  screens: {
    home: ({ state }) =>
      WScreen({
        title: 'Ring',
        body: [WProgressRing({ value: state.goal, label: 'Daily goal', color: 'positive' })],
      }),
  },
}).start()
// expect: Ring
```

### spacer

Flexible empty space; it takes no arguments besides an optional `{ key }` (see [Keys](#keys)). In a [row](#row) it takes the width its neighbours leave.

```js
// run
import { defineApp, WScreen, WText, WSpacer } from '@wearjs/ui'

defineApp({
  state: {},
  screens: {
    home: () => WScreen({ title: 'Spacer', body: [WText('Above'), WSpacer(), WText('Below')] }),
  },
}).start()
// expect: Spacer
```

### toggle

An on/off row. `onChange` receives the new value as a boolean. The renderer sends it back as the string `true` or `false`, and the component converts it.

```js
// run
import { defineApp, WScreen, WToggle } from '@wearjs/ui'

defineApp({
  state: { notifications: true },
  screens: {
    home: ({ state, set }) =>
      WScreen({
        title: 'Toggle',
        body: [
          WToggle({
            label: 'Notifications',
            value: state.notifications,
            onChange: notifications => set({ notifications }),
          }),
        ],
      }),
  },
}).start()
// expect: Toggle
```

### card

A container that holds child nodes, including other cards. Handlers inside a card work like handlers anywhere else.

```js
// run
import { defineApp, WScreen, WCard, WMetric, WButton } from '@wearjs/ui'

defineApp({
  state: { laps: 3 },
  screens: {
    home: ({ state, set }) =>
      WScreen({
        title: 'Card',
        body: [
          WCard({
            body: [
              WMetric({ label: 'Laps', value: state.laps }),
              WButton({ label: 'Add lap', onTap: () => set({ laps: state.laps + 1 }) }),
            ],
          }),
        ],
      }),
  },
}).start()
// expect: Card
```

### stack

Nodes top to bottom as one group, without the surface of a card. `gap` is the space between them (`none`, `small`, `medium` or `large`; `medium` when omitted), and `align` places them across the width (`start`, `center` or `end`; `center` when omitted), the lines of its texts too. `start` and `end` follow the layout direction. A text of three lines or more whose words read the other way, such as an English paragraph on a right-to-left screen, is a paragraph: its lines align to the start of its own language, as Apple's right-to-left guidance asks. Each renderer maps the names to spacings of its own.

On watchOS, consecutive chips in a stack form a row that scrolls sideways from the leading edge, whatever `align` says; on Wear OS they wrap and follow it.

A stack at the top of a screen is one row of the screen's list, with one identity across renders (see [Keys](#keys)). It holds every node except a stack, a card and a list. Such a node is reported once per screen, as a duplicate key is, and the renderers draw it as an `unsupported` placeholder; the rest of the screen is drawn. A card can hold a stack.

```js
// run
import { defineApp, WScreen, WStack, WText } from '@wearjs/ui'

defineApp({
  state: { title: 'Night Drive', artist: 'The Lanterns' },
  screens: {
    home: ({ state }) =>
      WScreen({
        title: 'Stack',
        body: [
          WStack({
            gap: 'small',
            align: 'start',
            body: [
              WText(state.title, { role: 'title' }),
              WText(state.artist, { role: 'caption', color: 'muted' }),
            ],
          }),
        ],
      }),
  },
}).start()
// expect: Stack
```

### row

Nodes side by side. `gap` is the space between them (`none`, `small`, `medium` or `large`; `medium` when omitted), `align` places them across the row's height (`top`, `center` or `bottom`; `center` when omitted), and `arrange` gives out the width: `equal` (the default) gives each node an equal share and centres it in its share; `start`, `center` and `end` give each node its own width and place the group at the start, the centre or the end. A `WSpacer` in a row takes the width its neighbours leave and pushes them apart. `start` and `end`, and the order of the nodes, follow the layout direction.

A row whose nodes do not fit on one line is drawn top to bottom, in the same order and with the same gap, without its spacers. Each renderer decides that when it lays the screen out, from the width each node takes on one line, so the same row can fit on one watch and not on another, or stop fitting when the user chooses a larger text size. There is no width to give.

On a round Wear OS screen a row narrows toward the top and the bottom of the screen as the curve does, while the list scrolls: its nodes move toward the middle, the space a spacer or an equal share leaves shrinks first, and nodes that still reach the edge are drawn smaller. Whether the row fits on one line does not change with its place on the screen.

A row holds at most three nodes besides spacers: `text`, `metric`, `icon`, `image` with a `height`, `progressRing`, `button`, `spacer`, and a `stack` of `text`, `metric`, `icon`, `image` with a `height` and `progressRing`. Three buttons fit only when each has `iconOnly`; otherwise two. Inside a row a metric's value is drawn smaller, in the title2 style on watchOS and displaySmall on Wear OS, and an image is as wide as its picture at its height. A button in a row differs by platform: on watchOS it is a capsule that fills its share of the width when the row gives out equal shares; on Wear OS it keeps its own width, a compact button with its label or a round icon button when drawn as its glyph, at the small size in a row of three nodes. A node a row cannot hold is reported once per screen and drawn as an `unsupported` placeholder, and a row of more than three nodes besides spacers is reported the same way and draws its first three and one placeholder for the rest. A row at the top of a screen is one row of the screen's list, with one identity across renders; a card or a stack can hold a row, a row cannot hold one.

```js
// run
import { defineApp, WScreen, WRow, WButton, WMetric, WText, WSpacer } from '@wearjs/ui'

defineApp({
  state: { running: true },
  screens: {
    home: ({ state, set }) =>
      WScreen({
        title: 'Row',
        body: [
          WRow({
            body: [
              WMetric({ label: 'Pace', value: '5:26', unit: '/km' }),
              WMetric({ label: 'Heart', value: 148, unit: 'bpm', color: 'critical' }),
            ],
          }),
          WRow({
            arrange: 'start',
            body: [WText('Distance', { color: 'muted' }), WSpacer(), WText('5.2 km')],
          }),
          WRow({
            key: 'controls',
            body: [
              WButton({
                key: 'pause',
                label: state.running ? 'Pause' : 'Resume',
                icon: state.running ? 'pause' : 'play',
                iconOnly: true,
                onTap: () => set({ running: !state.running }),
              }),
              WButton({
                key: 'end',
                label: 'End',
                icon: 'stop',
                iconOnly: true,
                role: 'destructive',
                onTap: () => set({ running: false }),
              }),
            ],
          }),
        ],
      }),
  },
}).start()
// expect: Row
```

### sectionHeader

A group heading; the label is the first argument, and an optional `{ key }` the second (see [Keys](#keys)).

```js
// run
import { defineApp, WScreen, WSectionHeader, WText } from '@wearjs/ui'

defineApp({
  state: {},
  screens: {
    home: () =>
      WScreen({
        title: 'Section',
        body: [
          WSectionHeader('Today'),
          WText('Outdoor Run'),
          WSectionHeader('Yesterday'),
          WText('Yoga'),
        ],
      }),
  },
}).start()
// expect: Section
```

### divider

A hairline separator; it takes no arguments besides an optional `{ key }` (see [Keys](#keys)).

```js
// run
import { defineApp, WScreen, WText, WDivider } from '@wearjs/ui'

defineApp({
  state: {},
  screens: {
    home: () => WScreen({ title: 'Divider', body: [WText('One'), WDivider(), WText('Two')] }),
  },
}).start()
// expect: Divider
```

### icon

A glyph from a small cross-platform set, drawn with the platform's own symbols: SF Symbols on watchOS and, on Wear OS, the Material icons that ship with Compose (`material-icons-core`) or, where that set has no counterpart, a vector drawn for wear.js. `name` is required and `color` is a semantic color. `size` is `small`, `medium` (the default), or `large`, which the shells draw at 16, 24, and 36 points or dp. The same names work for the `icon` prop of a button and of a list row.

The names are `heart`, `heart-outline`, `play`, `check`, `check-circle`, `close`, `plus`, `settings`, `bell`, `location`, `star`, `star-outline`, `phone`, `mail`, `chevron-right`, `chevron-left`, `chevron-up`, `chevron-down`, `info`, `warning`, `refresh`, `share`, `search`, `person`, `home`, `calendar`, `lock`, `send`, `delete`, `edit`, `list`, `menu`, `cart`, `thumb-up`, `pause`, `stop`, `minus`, `timer`, `flame`, `bolt`, `walk`, `run`, `bike`, `moon`, `sun`, `cloud`, `drop`, `music`, `battery`, `clock`, and `message`. Every name has an SF Symbol and a Wear OS glyph. A name outside it is a validation error, and a shell that does not know a name (a newer app on an older shell) shows `unsupported: icon <name>` for an icon node and leaves the glyph out of a button or row.

`chevron-left`, `chevron-right`, `send`, and `list` are flipped in a right-to-left layout on watchOS and Wear OS; the other names keep their shape.

```js
// run
import { defineApp, WScreen, WIcon, WText } from '@wearjs/ui'

defineApp({
  state: {},
  screens: {
    home: () =>
      WScreen({
        title: 'Icon',
        body: [
          WIcon({ name: 'heart', color: 'critical', size: 'large' }),
          WText('Favorites', { role: 'caption', color: 'muted' }),
          WIcon({ name: 'check', color: 'positive' }),
        ],
      }),
  },
}).start()
// expect: Icon
```

### image

A picture that ships with the app, drawn by the platform's own image view: `UIImage` on watchOS and `BitmapFactory` on Wear OS. `src` is required. `alt` describes the picture for VoiceOver and TalkBack; without it the image is decorative and hidden from them. Without `height` the image takes the width of its row and its own aspect ratio. With `height` (16 to 200 points or dp), `fit` is `contain` (the whole picture, the default) or `cover` (the box is filled and the picture is cropped). `radius` rounds the corners (0 to 32, 0 by default).

Put the files in the `assets` folder of the app directory, for example `app/assets/route.png`, and name them by their path from the app directory: `src: 'assets/route.png'`.

- A `src` is `assets/` followed by one or more folders and a file name, each starting with a letter or digit and written with letters, digits, `.`, `_`, and `-`, and ending in `.png`, `.jpg`, or `.jpeg`. A name with a space, a `..` segment, a backslash, a URL, or any other extension is a validation error, and the shells check it again before they open a file.
- `wear sync` copies the files into each platform project (`platforms/watchos/app/assets/` and the Wear OS assets folder), keeps them in step with the folder (a removed file is removed from the project too), and prints how many images it copied and their size. A file whose name does not follow the rule, or whose content is not a PNG or a JPEG, is listed and left out.
- Limits, checked by `wear sync`: 1 MB (1,048,576 bytes) per file, 8 MB for all files together, and 1024 pixels on the longer side of a PNG or a JPEG (read from its start-of-frame segment). A file over a limit stops the sync with a message that names it.
- Images are bundled only. There is no loading from a URL.
- A file that is missing or cannot be decoded draws `unsupported: image <file name>` and, in debug builds, logs one error; it is not retried on every render. A release build logs nothing about the app's files. A JPEG whose size cannot be read is listed and left out.
- Each image is decoded at most as wide as the screen (ImageIO on watchOS, `BitmapFactory` sampling on Wear OS), and each renderer keeps the 16 most recently drawn decoded images. In `wear dev`, the browser preview shows the files of the folder as they are, and an image that has no file shows its alt text in a dashed box.

```js
// run
import { defineApp, WScreen, WImage, WText } from '@wearjs/ui'

defineApp({
  state: {},
  screens: {
    home: () =>
      WScreen({
        title: 'Image',
        body: [
          WImage({
            src: 'assets/route.png',
            alt: 'Route map',
            height: 80,
            fit: 'cover',
            radius: 12,
          }),
          WImage({ src: 'assets/badge.jpg', radius: 8 }),
          WText('Saturday ride', { role: 'caption', color: 'muted' }),
        ],
      }),
  },
}).start()
// expect: Image
```

### slider

Pick a number in a range. `value` is required and must lie between `min` (0 when omitted) and `max` (1 when omitted); a value outside the range is a validation error, not clamped. `step` is the distance between values, a tenth of the range when omitted. `label` is shown above the control and read by VoiceOver and TalkBack, and `color` is the semantic color of the filled part of the bar. `onChange` receives a number.

- The values are `min` plus whole multiples of `step`. If the step does not divide the range, the last value is the last one below `max`: 0 to 1 by 0.3 ends at 0.9, and `max` cannot be reached. The Wear OS slider ends the same way.
- The renderer sends the new value as decimal text (actions carry strings), computed from the step index and written with the decimals of `min` and `step`, so a step of 0.1 sends `0.3` and never `0.30000000000000004`. The app parses it strictly and snaps it to the grid before the handler runs. Text that is not a plain decimal (`NaN`, `1e3`, `0.5x`, an empty string) or a number outside the range is dropped, reported like any handler error, and the handler is not called.
- `step` must be at least 0.000001 and at most `max` minus `min`; `min` must be below `max`.
- On watchOS the control is the SwiftUI slider with its decrease and increase buttons; on Wear OS it is the Wear Material 3 slider with a decrease and an increase button. The app does not attach crown or rotary handling of its own; what the system does with the crown while a control is focused is up to the platform.
- On an Apple Watch, a slider that has been tapped keeps the Digital Crown: turning the crown then changes that slider and does not scroll the screen. A drag that starts on a slider does not scroll either; a drag that starts on a label or on other content does. On a screen with several sliders, leave something else to drag, or put a slider on a screen of its own.

```js
// run
import { defineApp, WScreen, WSlider, WText } from '@wearjs/ui'

defineApp({
  state: { volume: 0.3 },
  screens: {
    home: ({ state, set }) =>
      WScreen({
        title: 'Slider',
        body: [
          WSlider({
            label: 'Volume',
            value: state.volume,
            step: 0.1,
            color: 'accent',
            onChange: volume => set({ volume }),
          }),
          WText('Volume ' + state.volume, { role: 'caption', color: 'muted' }),
        ],
      }),
  },
}).start()
// expect: Slider
```

### stepper

Raise or lower a number one step at a time, showing the value. `min` and `max` are both optional; a side without a bound is open. `step` is 1 when omitted. `label` names the value, `unit` is shown after it, and `onChange` receives a number. With a `min` the values are `min` plus whole multiples of `step`; without one they are the current value plus or minus whole multiples of `step`. The buttons are disabled at a bound. The value travels as decimal text, and the app parses and snaps it the way it does for a slider.

On watchOS the row is the SwiftUI stepper (the Human Interface Guidelines list steppers as not supported in watchOS; the SwiftUI type is available from watchOS 9). The system draws it large — a labelled value with a button on each side can fill most of a small screen — so a screen holds one or two. On Wear OS the row is built from two buttons and the value, because the full-screen stepper of Wear Compose takes the whole screen.

```js
// run
import { defineApp, WScreen, WStepper } from '@wearjs/ui'

defineApp({
  state: { sets: 3, weight: 20 },
  screens: {
    home: ({ state, set }) =>
      WScreen({
        title: 'Stepper',
        body: [
          WStepper({
            label: 'Sets',
            value: state.sets,
            min: 1,
            max: 8,
            onChange: sets => set({ sets }),
          }),
          WStepper({
            label: 'Weight',
            value: state.weight,
            step: 2.5,
            unit: 'kg',
            onChange: weight => set({ weight }),
          }),
        ],
      }),
  },
}).start()
// expect: Stepper
```

### chip

A compact pill that is tapped. `label` and `onTap` are required, `selected` draws it as selected, and `icon` is a name from the icon set. Chips that follow each other form one row: on watchOS the row scrolls sideways, on Wear OS the chips wrap onto more lines. The app decides what selecting means; a chip does not deselect the others by itself.

```js
// run
import { defineApp, WScreen, WChip } from '@wearjs/ui'

const sports = ['Run', 'Swim', 'Row', 'Ride']

defineApp({
  state: { sport: 'Run' },
  screens: {
    home: ({ state, set }) =>
      WScreen({
        title: 'Chip',
        body: sports.map(sport =>
          WChip({
            label: sport,
            selected: state.sport === sport,
            onTap: () => set({ sport }),
          }),
        ),
      }),
  },
}).start()
// expect: Chip
```

### picker

One value chosen with the platform's picker. A picker takes one of these forms:

- **Options:** `options` is a list of `{ id, label }`, 1 to 100 of them. `value` is the id of the chosen option, and `onChange` receives the id the user chose.
- **Range:** `min` and `max` give the range, and `step` gives the distance between values (1 when omitted). The values are `min` plus whole steps, at most 1000 of them, and the last value is the last one at or below `max`. `value` is a number, and `onChange` receives a number. `minDigits` pads the whole part with zeros when it is shown (2 shows 5 as `05`), and `unit` is shown after the value. Neither changes the number the handler receives.

`label` is required: it names the value, and VoiceOver and TalkBack read it.

One action is sent per choice, not one per value the user passes. The screen shows a field with the label and the value, and a tap opens the picker over the screen with a confirm button. Confirm sends the action, or none when the picker rests on the value the app holds. Closing the picker sends no action, and the screen under it stays the same screen.

- **watchOS:** SwiftUI's wheel picker in a sheet, which its close button closes. The shell attaches no focus handling and no crown handler of its own to the wheel.
- **Wear OS:** the Wear Material 3 picker on a surface over the screen, which back or a swipe closes.

`wrap: true` says the values form a cycle, such as minutes or a compass. The Wear OS shell passes it to the picker as `repeatItems`, which repeats the values. The watchOS shell does not read it, and the node reference records the prop as Wear OS only.

A row cannot hold a picker. Hours, minutes and seconds go in a picker group.

Store the value in the handler: the field shows the value the app holds, so a handler that does not store it leaves the field on the old value. A handler that builds its update from the state of an older render can undo the change before it. Write one field per handler, as below.

```js
// run
import { defineApp, WScreen, WPicker, WText } from '@wearjs/ui'

const sports = [
  { id: 'run', label: 'Run' },
  { id: 'swim', label: 'Swim' },
  { id: 'row', label: 'Row' },
]

defineApp({
  state: { sport: 'run', minutes: 25 },
  screens: {
    home: ({ state, set }) =>
      WScreen({
        title: 'Picker',
        body: [
          WPicker({
            key: 'sport',
            label: 'Sport',
            options: sports,
            value: state.sport,
            onChange: sport => set({ sport }),
          }),
          WPicker({
            key: 'minutes',
            label: 'Minutes',
            min: 0,
            max: 59,
            minDigits: 2,
            wrap: true,
            value: state.minutes,
            onChange: minutes => set({ minutes }),
          }),
          WText(state.sport + ' for ' + state.minutes + ' min', { role: 'caption' }),
        ],
      }),
  },
}).start()
// expect: Picker
```

### pickerGroup

Pickers side by side that choose the parts of one value, such as hours, minutes and seconds. `label` names the value and is required, `separator` is drawn between each two pickers (1 to 3 characters, such as `:`), and `body` holds the pickers: at most three. Each picker keeps its own `value`, `onChange` and `label`, which VoiceOver and TalkBack read for its wheel. A group holds pickers only; any other node is reported and drawn as unsupported, and so are the pickers after the third.

The screen shows one field with the label and the values joined by the separator. A tap opens the pickers together, side by side, with a confirm button. Confirm sends one action for each picker whose value changed; closing the pickers sends none.

- **watchOS:** the wheels in a sheet, which its close button closes.
- **Wear OS:** the pickers on a surface, the row of pickers centred and the first one selected. The shell uses the library's `PickerGroup`: a tap on another picker selects it, and the selected picker takes the rotary input. Back or a swipe closes the surface.

Write one field per handler: confirm sends the actions of a group one after another, each to the handlers of the same render.

```js
// run
import { defineApp, WScreen, WPicker, WPickerGroup } from '@wearjs/ui'

defineApp({
  state: { hours: 0, minutes: 25, seconds: 0 },
  screens: {
    home: ({ state, set }) =>
      WScreen({
        title: 'Timer',
        body: [
          WPickerGroup({
            key: 'time',
            label: 'Duration',
            separator: ':',
            body: [
              WPicker({
                key: 'h',
                label: 'Hours',
                min: 0,
                max: 23,
                value: state.hours,
                onChange: hours => set({ hours }),
              }),
              WPicker({
                key: 'm',
                label: 'Minutes',
                min: 0,
                max: 59,
                minDigits: 2,
                wrap: true,
                value: state.minutes,
                onChange: minutes => set({ minutes }),
              }),
              WPicker({
                key: 's',
                label: 'Seconds',
                min: 0,
                max: 59,
                minDigits: 2,
                wrap: true,
                value: state.seconds,
                onChange: seconds => set({ seconds }),
              }),
            ],
          }),
        ],
      }),
  },
}).start()
// expect: Timer
```

### input

One line of text that the user enters with the system's own text input. `value` is the text the field holds, an empty string for none. `placeholder` is shown in place of an empty value, `label` names the value and is shown above it, and VoiceOver and TalkBack read the label, or the placeholder without one. `maxLength` limits the text to that many UTF-16 code units (JavaScript string length), 1 to 1000.

A tap on the field opens the system's text input, and `onChange` receives the text once the user confirms it, never per keystroke. Neither system input takes the current value as its starting text, so the confirmed text replaces the value; an empty confirm sends the empty string, and a cancelled input sends nothing. The field of the `wear dev` preview starts from the value, and Enter confirms it. The text arrives as one line: each line break becomes a space, and the text is cut to `maxLength`, never inside a character of two units. Neither platform limits the length of its own input, so the cut is made after the user confirms.

- **watchOS:** SwiftUI's `TextFieldLink`, which opens the system's text input: dictation, Scribble, or a keyboard where the watch has one. The placeholder is the prompt of the input.
- **Wear OS:** the system's remote input, through `RemoteInputIntentHelper` of `androidx.wear:wear-input`: voice, a keyboard or emoji. The label is the title of the input and the placeholder its hint. The system input runs in an activity of its own, and the app's activity can be recreated before the text comes back, after the system ended the app's process for memory, for example. The script then starts again, and the text goes to the field in the first render, when that render is at the same navigation level and still holds the field, found by its `key`, or by its place without one; otherwise it is dropped. With [`restore`](app-model.md) on, that render is the screen the user left; without it, only a field on `home` receives the text.

The node is not for credentials: there is no secure or password form, and no password is typed on the watch. A row cannot hold an input.

Store the text in the handler: the field shows the value the app holds.

```js
// run
import { defineApp, WScreen, WInput, WText } from '@wearjs/ui'

defineApp({
  state: { note: '' },
  screens: {
    home: ({ state, set }) =>
      WScreen({
        title: 'Input',
        body: [
          WInput({
            key: 'note',
            label: 'Note',
            placeholder: 'Add a note',
            maxLength: 80,
            value: state.note,
            onChange: note => set({ note }),
          }),
          WText(state.note === '' ? 'No note' : state.note, { role: 'caption' }),
        ],
      }),
  },
}).start()
// expect: Input
```

## Laying out a screen

Outside a layout node, each node takes the width of the screen, one under the other. A [row](#row) puts nodes side by side and a [stack](#stack) groups them top to bottom; both take names for their spacing and alignment and no sizes, so each renderer keeps its own type scale, spacing and scrolling.

A run in progress: pace beside heart rate, and the pause and end controls as glyphs.

```js
// run
import { defineApp, WScreen, WRow, WMetric, WProgressRing, WButton } from '@wearjs/ui'

defineApp({
  state: { pace: '5:26', bpm: 148, done: 0.4, clock: '12:30', running: true },
  screens: {
    home: ({ state, set }) =>
      WScreen({
        title: 'Run',
        body: [
          WRow({
            body: [
              WMetric({ label: 'Pace', value: state.pace, unit: '/km', color: 'accent' }),
              WMetric({ label: 'Heart', value: state.bpm, unit: 'bpm', color: 'critical' }),
            ],
          }),
          WProgressRing({ value: state.done, label: state.clock, color: 'accent' }),
          WRow({
            key: 'controls',
            body: [
              WButton({
                key: 'pause',
                label: state.running ? 'Pause' : 'Resume',
                icon: state.running ? 'pause' : 'play',
                iconOnly: true,
                onTap: () => set({ running: !state.running }),
              }),
              WButton({
                key: 'end',
                label: 'End',
                icon: 'stop',
                iconOnly: true,
                role: 'destructive',
                onTap: () => set({ running: false }),
              }),
            ],
          }),
        ],
      }),
  },
}).start()
// expect: Run
```

A summary: each label at the start of its line and its value at the end. The spacer takes the width between them.

```js
// run
import { defineApp, defineGlance, WScreen, WRow, WText, WSpacer } from '@wearjs/ui'

const Line = defineGlance({
  render: ({ label, value }) =>
    WRow({ arrange: 'start', body: [WText(label, { color: 'muted' }), WSpacer(), WText(value)] }),
})

defineApp({
  state: {},
  screens: {
    home: () =>
      WScreen({
        title: 'Summary',
        body: [
          Line({ key: 'distance', label: 'Distance', value: '5.2 km' }),
          Line({ key: 'time', label: 'Time', value: '28:14' }),
          Line({ key: 'pace', label: 'Pace', value: '5:26 /km' }),
        ],
      }),
  },
}).start()
// expect: Summary
```

Playback: a title and an artist as one group, and three transport buttons. Three buttons fit in a row only as glyphs.

```js
// run
import { defineApp, WScreen, WStack, WRow, WText, WButton } from '@wearjs/ui'

defineApp({
  state: { title: 'Night Drive', artist: 'The Lanterns', playing: false, track: 1 },
  screens: {
    home: ({ state, set }) =>
      WScreen({
        title: 'Now playing',
        body: [
          WStack({
            gap: 'small',
            body: [
              WText(state.title, { role: 'title' }),
              WText(state.artist, { role: 'caption', color: 'muted' }),
            ],
          }),
          WRow({
            key: 'transport',
            body: [
              WButton({
                key: 'previous',
                label: 'Previous',
                icon: 'chevron-left',
                iconOnly: true,
                onTap: () => set({ track: state.track - 1 }),
              }),
              WButton({
                key: 'play',
                label: state.playing ? 'Pause' : 'Play',
                icon: state.playing ? 'pause' : 'play',
                iconOnly: true,
                role: 'primary',
                primaryAction: true,
                onTap: () => set({ playing: !state.playing }),
              }),
              WButton({
                key: 'next',
                label: 'Next',
                icon: 'chevron-right',
                iconOnly: true,
                onTap: () => set({ track: state.track + 1 }),
              }),
            ],
          }),
        ],
      }),
  },
}).start()
// expect: Now playing
```

A goal: the ring at the start and its figures beside it, aligned to the start.

```js
// run
import { defineApp, WScreen, WRow, WStack, WProgressRing, WText } from '@wearjs/ui'

defineApp({
  state: { kcal: 420, goal: 650 },
  screens: {
    home: ({ state }) =>
      WScreen({
        title: 'Move',
        body: [
          WRow({
            arrange: 'start',
            gap: 'large',
            body: [
              WProgressRing({ value: state.kcal / state.goal, color: 'positive' }),
              WStack({
                align: 'start',
                gap: 'none',
                body: [
                  WText('Move', { role: 'caption', color: 'muted' }),
                  WText(`${state.kcal} / ${state.goal}`, { role: 'title' }),
                  WText('kcal', { role: 'caption', color: 'muted' }),
                ],
              }),
            ],
          }),
        ],
      }),
  },
}).start()
// expect: Move
```

A status line inside a card: a glyph and a text together, and a time at the far end.

```js
// run
import { defineApp, WScreen, WCard, WRow, WIcon, WText, WSpacer, WProgressRing } from '@wearjs/ui'

defineApp({
  state: { interval: 3, of: 8, left: '1:30', done: 0.4 },
  screens: {
    home: ({ state }) =>
      WScreen({
        title: 'Interval',
        body: [
          WCard({
            body: [
              WRow({
                arrange: 'start',
                gap: 'small',
                body: [
                  WIcon({ name: 'timer', size: 'small', color: 'accent' }),
                  WText(`Interval ${state.interval} of ${state.of}`),
                  WSpacer(),
                  WText(state.left, { color: 'muted' }),
                ],
              }),
              WProgressRing({ value: state.done }),
            ],
          }),
        ],
      }),
  },
}).start()
// expect: Interval
```

Each renderer measures a row when it lays the screen out, so the same row can fit on one watch and be drawn top to bottom on a smaller one, or when the user chooses a larger text size. Two buttons that show their labels suit a screen that does not scroll; on a screen that scrolls, give each its own line or draw them as glyphs.

## The render payload

What the host receives for a screen is plain JSON. A shell that gets a payload whose `version` is newer than it supports draws a message to run `wear sync` instead of a partial screen.

```json payload
{
  "version": 1,
  "screen": {
    "type": "screen",
    "title": "Counter",
    "body": [
      { "type": "metric", "label": "Taps", "value": "0" },
      { "type": "button", "label": "Add", "onTap": "h1", "role": "primary" }
    ]
  },
  "canGoBack": false,
  "renderId": 1,
  "depth": 0
}
```

`@wearjs/ui/schema` exports the specs and `validatePayload(payload)`, which returns a list of problems with paths; an empty list means the payload is valid. It is kept out of the main entry so it does not ship in an app bundle. The guide's own tests run every complete example through it.

## Keys

Every node of a body takes an optional `key`: a string of 1 to 64 characters that names the node among its siblings and stays the same from one render to the next. Give keys to the nodes of a body that grows, shrinks or changes order, such as rows built from app data, and to the controls below them:

```js
// run
import { defineApp, WScreen, WCard, WMetric, WButton } from '@wearjs/ui'

defineApp({
  state: { laps: [{ id: 'lap-1', time: '4:58' }] },
  screens: {
    home: ({ state, set }) =>
      WScreen({
        title: 'Laps',
        body: [
          ...state.laps.map((lap, i) =>
            WMetric({ key: lap.id, label: `Lap ${i + 1}`, value: lap.time }),
          ),
          WCard({
            key: 'controls',
            body: [
              WButton({
                key: 'add',
                label: 'Add lap',
                onTap: () =>
                  set({
                    laps: [...state.laps, { id: `lap-${state.laps.length + 1}`, time: '5:00' }],
                  }),
              }),
            ],
          }),
        ],
      }),
  },
}).start()
// expect: Laps
```

- A keyed button, toggle, slider, stepper, chip or list gets a handler id made from its key instead of a number counted from the top of the screen: `k:add#onTap` above becomes `k:controls/add#onTap` because its card is keyed too. A node inserted above it leaves its props unchanged, so the payload changes only where the screen did. Below a card, a stack or a row without a key, handler ids stay numbered; a keyed stack or row extends the path as a keyed card does.
- The inspector and the browser preview address a keyed node by its key (`body.k:controls.body.k:add`) instead of its position, so a selected node stays selected when nodes are inserted above it. The preview writes the key on the element as `data-wear-key`.
- A key is unique among the nodes of one body; the same key may appear in different cards, stacks and rows. A repeated key, an empty one or one longer than 64 characters is left out of the payload, the node keeps a numbered handler id, and the first such key of a render is reported:

```text message
duplicate key "<key>" in <screen>
```

```text message
key <key> in <screen> is not a string of 1 to 64 characters
```

- A component made with `defineGlance` takes a `key` as well and gives it to the node it returns (see [Reusable components with defineGlance](#reusable-components-with-defineglance)).
- A list row is identified by its `id`, which is unique within its list. `validatePayload` reports a repeated row id and a repeated key with the paths of both nodes.
- The watchOS and Wear OS renderers identify a node by its key and a list row by its `id`. A keyed row that is inserted, removed or moved is the same row to SwiftUI and Compose: it keeps its transient state, such as a slider being dragged, and the rows around it are not drawn again as new ones. A node without a key, or with a key a sibling already has, is identified by its position. The scroll position saved for a relaunch is a row index, so after a relaunch the list shows the row at that index.

## The dimmed screen

When the screen dims with the always-on display ([The dimmed screen](app-model.md#the-dimmed-screen)), the renderers draw the latest render in a dimmed form:

- list rows, cards, chips, buttons and toggles are drawn as outlines on black;
- accent colours are toned down;
- images are drawn at half opacity;
- nodes keep their place.

On Wear OS the fields of inputs, pickers and picker groups, the slider and the stepper's buttons are outlines on black as well, the slider's selected bar in the toned-down colour. The dimmed screen also has a black background, and the current time stays at the top wherever the list is scrolled, also over an open picker. With a low-bit display, colours become white. The renderers do not shift the content against burn-in.

Every node of a body takes an optional `dimmed` hint, applied in the same frame as the dimming, before the app's `onDim` renders:

| `dimmed`      | While dimmed                                                                  |
| ------------- | ----------------------------------------------------------------------------- |
| `hide`        | The node keeps its space and draws nothing there; the screen reader skips it. |
| `placeholder` | Text and metric only: `--` in place of the value.                             |

Give `placeholder` to values that change faster than the dimmed screen is drawn, such as a pace or a countdown, and to values the user would not show to others. Give `hide` to nodes that mean nothing while dimmed.

```js
// run
import { defineApp, WScreen, WMetric, WText, WButton } from '@wearjs/ui'

defineApp({
  screens: {
    home: () =>
      WScreen({
        title: 'Run',
        body: [
          WMetric({ label: 'Pace', value: '5:12', unit: '/km', dimmed: 'placeholder' }),
          WText('Balance 1200', { dimmed: 'hide' }),
          WButton({ label: 'Lap', onTap: () => {} }),
        ],
      }),
  },
}).start()
// expect: Run
```

`validatePayload` reports a placeholder on any other node, and the renderers ignore it there:

```text message
<path>.dimmed: placeholder only on text and metric
```

## Motion

A new value is drawn at once. A text or a metric with `animate: 'value'` draws a change of its value with motion instead:

- **watchOS:** a metric's value changes as numeric text (`contentTransition(.numericText())`), a text fades to the new one. The animation applies to the node alone, when its value changes.
- **Wear OS:** the old value crossfades to the new one, with the fast effects of the Material 3 motion scheme.
- **Preview:** the new value fades in.

A metric's value and its unit are one text on each platform, so the unit moves with the value. The progress ring moves to a new value without a hint, on watchOS and on Wear OS.

The hint needs a `key` on the node and on every card, stack and row above it: a renderer follows a node from one render to the next by these keys. Use it for a value that changes now and then, such as laps, a score or a distance. A value that changes every second, such as a pace or a heart rate, is easier to read without it.

```js
// run
import { defineApp, WScreen, WMetric, WButton } from '@wearjs/ui'

defineApp({
  state: { laps: 0 },
  screens: {
    home: ({ state, set }) =>
      WScreen({
        title: 'Laps',
        body: [
          WMetric({ key: 'laps', label: 'Laps', value: state.laps, animate: 'value' }),
          WButton({ key: 'lap', label: 'Lap', onTap: () => set({ laps: state.laps + 1 }) }),
        ],
      }),
  },
}).start()
// expect: Laps
```

A change is drawn at once, also with the hint:

- while the screen is dimmed, and in the frame where it dims or comes back on;
- with Reduce Motion on watchOS; on Wear OS with the reduce-motion setting, or with animations off (the animator duration scale at 0, or Battery Saver);
- on the first render of a screen, on a push, a pop and a return to a covered screen;
- in the render that follows a change made with a control (a slider, stepper, picker, picker group, input, toggle or chip), which already shows it;
- for a node of another type under the same key, which replaces the node.

What is compared is the value in the render, not the text drawn: the dimmed screen's `--` changing back to the value is not a change. A screen replaced by another screen at the same depth in one turn, such as a back and a navigate in one handler, is compared with the screen it replaces: a text or a metric there with the same key and type moves to its new value.

The serializer reports a hint without the keys once per screen, and the renderers draw the node without motion:

```text message
in <screen>, a <type> with animate needs a key, and a key on every container above it; it is drawn without motion
```

`validatePayload` reports it, and the hint on any other node, as:

```text message
<path>.animate: needs a key on the node and on every container above it
```

```text message
<path>.animate: only text and metric take it
```

## Reusable components with defineGlance

`defineGlance({ render })` returns a function from props to a node tree. A component has no state of its own: props in, tree out, composed by nesting. State belongs to the app (`state` and `set`) or to a wearx store.

```js
// run
import { defineApp, defineGlance, WScreen, WCard, WMetric, WProgressRing } from '@wearjs/ui'

const Stat = defineGlance({
  render: ({ label, value, unit }) => WMetric({ label, value, unit, color: 'accent' }),
})

const Goal = defineGlance({
  render: ({ done, target }) =>
    WCard({
      body: [
        Stat({ label: 'Done', value: done, unit: 'workouts' }),
        WProgressRing({ value: done / target }),
      ],
    }),
})

defineApp({
  state: { done: 2 },
  screens: {
    home: ({ state }) => WScreen({ title: 'Goal', body: [Goal({ done: state.done, target: 3 })] }),
  },
}).start()
// expect: Goal
```

A `key` given to a component names the node it returns among its siblings, as it would on a `W*` component. It replaces a key the render gave that node, because the call is where the siblings are known; `render` receives it among the props. A render that returns a screen or an array keeps its result as it is.

```js
// run
import { defineApp, defineGlance, WScreen, WMetric } from '@wearjs/ui'

const Lap = defineGlance({
  render: ({ number, time }) => WMetric({ label: `Lap ${number}`, value: time }),
})

defineApp({
  state: {
    laps: [
      { id: 'lap-1', time: '4:58' },
      { id: 'lap-2', time: '5:02' },
    ],
  },
  screens: {
    home: ({ state }) =>
      WScreen({
        title: 'Lap times',
        body: state.laps.map((lap, i) => Lap({ key: lap.id, number: i + 1, time: lap.time })),
      }),
  },
}).start()
// expect: Lap times
```

## Themes

`defineTheme` sets the semantic palette for the whole app: `accent`, `positive`, `warning`, `critical`, and `muted`. Colors are written as `#RRGGBB`, `RRGGBB`, or `#RGB`, and are normalized to lowercase `#rrggbb`. Anything else throws `defineTheme: "<key>" must be a hex color like #RRGGBB, RRGGBB or #RGB, got <value>`. The theme rides in every payload, names left unset keep each renderer's default, and a running app renders again when the theme changes. A type scale is not part of the theme.

```js
// run
import { defineApp, defineTheme, WScreen, WMetric } from '@wearjs/ui'

defineTheme({ accent: '#FF6B35', critical: 'C33' })

defineApp({
  state: {},
  screens: {
    home: () =>
      WScreen({
        title: 'Themed',
        body: [WMetric({ label: 'Pace', value: '5:30', unit: '/km', color: 'accent' })],
      }),
  },
}).start()
// expect: Themed
```

## Next

[State with wearx](state.md) covers state that several screens share.
