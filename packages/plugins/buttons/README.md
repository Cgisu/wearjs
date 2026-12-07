# @wearjs/plugin-buttons

Presses of a watch's multifunction buttons. Wear OS lets apps use the
[buttons besides power and launcher](https://developer.android.com/training/wearables/user-input/physical-buttons);
watchOS gives apps no hardware buttons, so the list is empty there.

```ts
import { Buttons } from '@wearjs/plugin-buttons'

const { buttons } = await Buttons.getButtons()
if (buttons.length > 0) {
  await Buttons.addListener('press', ({ button }) => console.log('pressed', button))
}
```

- `getButtons()` resolves `{ buttons: [{ id, label? }] }`: `id` is `stem1`,
  `stem2` or `stem3`, and `label` says where the button sits, as the system
  describes it (for example "Top right"), when known.
- `addListener` takes the event `press` only; another name rejects with
  `INVALID_ARGUMENT`.
- Presses reach the script while it has at least one `press` listener.
  Without one, `stem1` runs the screen's primary action (a button with
  `primaryAction: true`) and the other buttons go to the system.
- Only presses: a long press stays with the system. Use the buttons for
  simple, reversible actions that the screen also offers, since many
  watches have no extra buttons.

## Native handler contract

Each shell registers a `Buttons` handler. A call made while the capability
is off fails with the "disabled" message (`code` `DISABLED`) that names `capabilities.buttons`.

| Method       | Args            | Result                                |
| ------------ | --------------- | ------------------------------------- |
| `getButtons` | —               | `{ "buttons": [{ "id", "label"? }] }` |
| `setCapture` | `{ "capture" }` | —                                     |

Event: `press` (`{ "button": "stem1" | "stem2" | "stem3" }`), sent only
while capture is on. The plugin turns capture on with the first listener
and off when the last one is removed. When `setCapture` fails, the failure
is reported as `[wear] Buttons capture: ...`, `addListener` rejects with its
error and the listener is not kept, so the next `addListener` asks for
capture again.

### watchOS

- `getButtons` resolves an empty list; `setCapture` is accepted and does
  nothing.

### Wear OS

- `getButtons` → `WearableButtons.getButtonInfo` for `KEYCODE_STEM_1`,
  `KEYCODE_STEM_2` and `KEYCODE_STEM_3` (`androidx.wear:wear-input`), with
  `WearableButtons.getButtonLabel` as the label.
- The activity's `onKeyDown` hands a press with `repeatCount == 0` to the
  plugin while capture is on and the key is one of the three; otherwise
  `KEYCODE_STEM_1` runs the primary action, and every other key goes to the
  system.

## Opt-in

`"capabilities": { "buttons": true }` in `wear.config.json`, then
`wear sync`. Off a watch, `DevButtons` lists the buttons set in `buttons`
and `press` delivers a press.

## Failure table

`BUTTONS_FAILURES` holds every failure of the plugin, with its code and where it is raised. The
package exports it, and so does `@wearjs/plugin-buttons/failures`, which holds the table and
nothing that registers the plugin. A scenario of `@wearjs/testing` answers a call with one of
its entries: `fail(BUTTONS_FAILURES, id)`.

## License

MIT
