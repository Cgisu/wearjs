# Widgets

`@wearjs/plugin-widgets` shows values of the app outside the app: on the watch face, in the Smart Stack of Apple Watch and as tiles on Wear OS. The app declares its widgets as data and publishes values to them; the watch draws them, also after the app has closed.

## Install

```sh
npm install @wearjs/plugin-widgets
```

Turn the capability on in `wear.config.json`:

```json wear.config.json fragment
{
  "capabilities": { "widgets": true }
}
```

## Declare the widgets

A project made with `npm create wear` and this plugin has a widgets file with one example in it.

The widgets stand in a file of their own, `widgets.ts` or `widgets.js` in the app folder, exported as `widgets`:

```ts app/widgets.ts
import { defineWidgets } from '@wearjs/plugin-widgets'

export const widgets = defineWidgets({
  water: {
    name: 'Water',
    template: 'progress',
    values: { cups: 0, goal: 8 },
    show: { value: 'cups', max: 'goal', text: '{cups} of {goal}', icon: 'drop' },
    tile: true,
    open: { route: 'home' },
  },
  tea: {
    name: 'Tea',
    template: 'countdown',
    values: { endsAt: 0 },
    show: { endsAt: 'endsAt', done: 'Ready', icon: 'timer' },
  },
})
```

Run `npx wear sync` after a change of this file: the widgets become part of the native projects, so the next build has them. `wear sync` reads the file and does not run it. A declaration therefore holds data only: texts, numbers, `true`, `false`, lists, objects, and constants of the same file.

The key of a widget, such as `water`, is its id: 1 to 32 letters and digits, the first one a lower-case letter.

| Property      | What it is                                                                                                                                                             |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`        | What people see when they choose a widget, at most 30 characters.                                                                                                      |
| `description` | One sentence for the same place, at most 80 characters. Without it, the name.                                                                                          |
| `template`    | `progress`, `value` or `countdown`.                                                                                                                                    |
| `values`      | The values and their types, numbers or texts. The widget shows these until the app publishes.                                                                          |
| `show`        | What the template shows of the values. In a text, `{cups}` stands for the value `cups`.                                                                                |
| `open`        | The screen a tap opens, `{ route, params? }`. Without it, a tap opens the app.                                                                                         |
| `tile`        | `true` makes a tile of the widget too, a full screen beside the watch face of Wear OS.                                                                                 |
| `tint`        | The colour of the ring, the bar or the number, such as `'#FFB340'`.                                                                                                    |
| `sensitive`   | `true` marks the values as private: an Apple Watch can hide them while it is locked or dimmed. Wear OS has no such setting; show nothing there that must stay private. |

What `show` holds depends on the template:

| Template    | For                          | `show`                                                                                   |
| ----------- | ---------------------------- | ---------------------------------------------------------------------------------------- |
| `progress`  | A value on its way to a goal | `value` and `max`, each the name of a number; `text`; optionally `label` and `icon`.     |
| `value`     | One number or short text     | `text`; optionally `unit`, `label` and `icon`.                                           |
| `countdown` | The time left until a moment | `endsAt`, the name of a number; `done`, the text at the end; optionally `label`, `icon`. |

`label` is the line above the text, where there is room; without it, the widget's name. The icons are `pause`, `stop`, `minus`, `timer`, `flame`, `bolt`, `walk`, `run`, `bike`, `moon`, `sun`, `cloud`, `drop`, `music`, `battery`, `clock` and `message`.

## Calls

The calls are on each declared widget, such as `widgets.water`:

| Call              | What it does                                                                                               |
| ----------------- | ---------------------------------------------------------------------------------------------------------- |
| `publish(values)` | Shows these values from now on. It takes every declared value and resolves when the watch has stored them. |
| `clear()`         | Shows the declared values again, for example after a sign-out.                                             |

## Publish values

Publish where the value changes:

```ts
import { widgets } from './widgets'

await widgets.water.publish({ cups: 4, goal: 8 })
```

A countdown takes the moment it ends, in milliseconds since 1970 as `Date.now()` counts them, and the watch counts without the app. When it ends, the widget shows the text of `done`, as it does for `0`:

```ts
await widgets.tea.publish({ endsAt: Date.now() + 3 * 60 * 1000 })
```

## Open a screen

A tap on a widget opens the app with an [open request](../guide/app-model.md#opening-the-app-at-a-screen) of the source `surface`. The screen that `open` names must declare `open` itself. `params` are fixed in the declaration; `request.detail.widget` is the id of the widget, for an app that chooses the screen in `onOpen`.

## See them in the browser

The page of `wear dev` draws the widgets under the watch: the round place of a watch face, with the card of the Smart Stack for watchOS and the tile for Wear OS. They show what the app published, a countdown runs, and a click opens the screen that a tap opens. Each watch face draws the round place in its own way, so check the look on a watch or a simulator.

## Things to know

- A widget shows what the app published last. The app's script does not run in a widget, and nothing updates one while the app is closed, apart from a countdown.
- A person adds a widget themselves: on the watch face by editing it, in the Smart Stack, or in the list of tiles.
- A watch face keeps a widget by its id. Once the app is published, keep the id; a renamed widget disappears from the faces that show it. An app has at most 8 widgets.
- A watch face gives a widget little room: on Wear OS the shortest form holds about seven characters. Keep `text` short.
- On Wear OS the system redraws a complication about every five minutes at most, on average. While the app is in front its widgets are not on the screen, so they are redrawn when it leaves the front.
- A countdown in a tile of Wear OS 3 shows whole minutes, such as `3 min`; its tiles cannot count seconds.
- On Apple Watch the app and the widgets share an app group, `group.` and the bundle id. A signed build needs the group registered for the team, which Xcode's automatic signing can do.
- The values are stored without encryption: in the app's private files on Wear OS, in the container of the app group on Apple Watch.
- In tests on Node, the fallback keeps what was published in `contents`.

## Reference

- [What the package exports](../api/plugin-widgets.md), with every type
- [Methods, results and failures of the native handler](../../packages/plugins/widgets/REFERENCE.md)
