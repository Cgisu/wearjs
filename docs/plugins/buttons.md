# Buttons

`@wearjs/plugin-buttons` hands a watch's multifunction buttons to the script. Wear OS lets apps use the buttons besides power and launcher. watchOS gives apps no hardware buttons, so the list is empty there and Double Tap reaches a button through `primaryAction` instead.

## Install

```sh
npm install @wearjs/plugin-buttons@next
```

Turn the capability on in `wear.config.json`, then run `npx wear sync`:

```json wear.config.json fragment
{
  "capabilities": { "buttons": true }
}
```

## Calls

| Call           | What it does                                                                                                        |
| -------------- | ------------------------------------------------------------------------------------------------------------------- |
| `getButtons()` | `{ buttons }`: each with its `id`, `stem1` to `stem3`, and a `label` that says where it sits when the system knows. |

## Events

| Event   | What it carries                                                                               |
| ------- | --------------------------------------------------------------------------------------------- |
| `press` | `{ button }`: the `id` of the pressed button. Presses arrive while the script has a listener. |

`addListener(event, callback)` resolves with a handle; its `remove()` stops the events.

## Example

```ts
import { Buttons } from '@wearjs/plugin-buttons'

const { buttons } = await Buttons.getButtons()
if (buttons.length > 0) {
  await Buttons.addListener('press', ({ button }) => console.log('pressed', button))
}
```

## Things to know

- Without a listener, `stem1` runs the screen's primary action (a button with `primaryAction: true`) and the other buttons do what the system does with them.
- Only single presses reach the script; use the buttons for simple, reversible actions that the screen also offers, since many watches have no extra buttons.

## Reference

- [What the package exports](../api/plugin-buttons.md), with every type
- [Methods, results and failures of the native handler](../../packages/plugins/buttons/REFERENCE.md)
