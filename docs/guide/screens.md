# Building screens

A screen function returns a tree of nodes. There are eleven node types; each has a builder (`screen`, `text`, `metric`, and so on) and a component with the same behavior under a `W` name (`WScreen`, `WText`, `WMetric`). The components are the same functions as the builders, exported under the names the guide uses:

```js
// run
import { defineApp, screen, WScreen, text, WText } from '@wearjs/ui'

console.log(WScreen === screen, WText === text)

defineApp({
  state: {},
  screens: { home: () => WScreen({ title: 'Same functions', body: [WText('ok')] }) },
}).start()
// expect: Same functions
```

The full property tables, the allowed values of roles and colors, and the payload envelope are in the [render-tree reference](../../packages/ui/README.md#render-tree-reference), which is generated from the schema that both native renderers implement. This page shows one example per node and describes what each builder does with its arguments.

Colors are names, never values: `default`, `accent`, `positive`, `warning`, `critical`, `muted`. Each renderer maps a name to its own palette, and an app theme can override every name except `default` (see [Themes](#themes)). Text roles are `title`, `body`, and `caption`; button roles are `primary` and `destructive`.

## Nodes

### screen

The root of every screen: an optional title and a body of nodes.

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

`WText(value, { role, color })`. The value is the first argument.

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

A labelled value. `value` takes a string or a number; the builder converts a number to a string.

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

### progressRing

`value` is a number from 0 to 1; the builder clamps values outside that range. `label` and `color` are optional.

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

Flexible empty space; it takes no arguments.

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

An on/off row. `onChange` receives the new value as a boolean. The renderer sends it back as the string `true` or `false`, and the builder converts it.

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

### sectionHeader

A group heading; the label is the only argument.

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

A hairline separator; it takes no arguments.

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

A glyph from a small cross-platform set, drawn with the platform's own symbols: SF Symbols on watchOS and the Material icons that ship with Compose (`material-icons-core`) on Wear OS. `name` is required and `color` is a semantic color. `size` is `small`, `medium` (the default), or `large`, which the shells draw at 16, 24, and 36 points or dp. The same names work for the `icon` prop of a button and of a list row.

The names are `heart`, `heart-outline`, `play`, `check`, `check-circle`, `close`, `plus`, `settings`, `bell`, `location`, `star`, `star-outline`, `phone`, `mail`, `chevron-right`, `chevron-left`, `chevron-up`, `chevron-down`, `info`, `warning`, `refresh`, `share`, `search`, `person`, `home`, `calendar`, `lock`, `send`, `delete`, `edit`, `list`, `menu`, `cart`, and `thumb-up`. Only glyphs that exist on both platforms are in the set. A name outside it is a validation error, and a shell that does not know a name (a newer app on an older shell) shows `unsupported: icon <name>` for an icon node and leaves the glyph out of a button or row.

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
- Limits, checked by `wear sync`: 1 MB (1,048,576 bytes) per file, 8 MB for all files together, and 1024 pixels on the longer side of a PNG. A file over a limit stops the sync with a message that names it.
- Images are bundled only. There is no loading from a URL.
- A file that is missing or cannot be decoded draws `unsupported: image <file name>` and logs one error; it is not retried on every render. In `wear dev`, the browser preview shows the files of the folder as they are, and an image that has no file shows its alt text in a dashed box.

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
