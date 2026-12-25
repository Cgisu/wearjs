# @wearjs/plugin-buttons

Presses of a watch's multifunction buttons for [wear.js](https://github.com/Cgisu/wearjs) on Wear
OS. watchOS gives apps no hardware buttons.

## Install

```sh
npm install @wearjs/plugin-buttons@next
```

Turn the capability on in `wear.config.json`, then run `npx wear sync`:

```json
{
  "capabilities": { "buttons": true }
}
```

## Usage

```ts
import { Buttons } from '@wearjs/plugin-buttons'

const { buttons } = await Buttons.getButtons()

if (buttons.length > 0) {
  await Buttons.addListener('press', ({ button }) => console.log(button)) // 'stem1'
}
```

## API

| Method        | Description                                               |
| ------------- | --------------------------------------------------------- |
| `getButtons`  | The buttons of this watch, with their position when known |
| `addListener` | `press`                                                   |

## Platform notes

- On watchOS, `getButtons` resolves an empty list.
- Without a `press` listener, the first button runs the screen's primary action.

[REFERENCE.md](REFERENCE.md) covers the native handler and the failure table.

## Documentation

- [Buttons in the plugin guide](../../../docs/guide/plugins.md#buttons)
- [API](../../../docs/api/plugin-buttons.md)

## License

MIT
