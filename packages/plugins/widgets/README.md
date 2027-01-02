# @wearjs/plugin-widgets

Values of a [wear.js](https://github.com/Cgisu/wearjs) app outside the app: on the watch face, in the
Smart Stack of Apple Watch and as tiles on Wear OS.

## Install

```sh
npm install @wearjs/plugin-widgets
```

Turn the capability on in `wear.config.json`:

```json
{
  "capabilities": { "widgets": true }
}
```

## Usage

Declare the widgets in `widgets.ts` (or `widgets.js`) in the app folder, then run `npx wear sync`:

```ts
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
})
```

Publish the values when they change:

```ts
import { widgets } from './widgets'

await widgets.water.publish({ cups: 4, goal: 8 })
```

## API

| Call                           | Description                                                   |
| ------------------------------ | ------------------------------------------------------------- |
| `defineWidgets(widgets)`       | Declares the widgets; the key of each is its id               |
| `widgets.<id>.publish(values)` | Shows these values from now on, also after the app has closed |
| `widgets.<id>.clear()`         | Shows the declared values again                               |

The templates are `progress` (a ring or a bar), `value` (a number or a short text) and `countdown`
(the time left until a moment).

## Platform notes

- A widget shows what the app published last. It does not run the app.
- Each widget is a complication on watchOS and Wear OS. On Wear OS `tile: true` adds a tile.
- Once an app is published, the id of a widget stays.

[REFERENCE.md](REFERENCE.md) covers the native handler and the failure table.

## Documentation

- [Widgets in the plugin guide](../../../docs/plugins/widgets.md)
- [API](../../../docs/api/plugin-widgets.md)

## License

MIT
