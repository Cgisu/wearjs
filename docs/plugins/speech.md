# Speech

`@wearjs/plugin-speech` speaks text with the watch's text-to-speech engine and plays short cue sounds. The cues are tones the shell synthesizes, separate from the vibrations of [haptics](haptics.md).

## Install

```sh
npm install @wearjs/plugin-speech@next
```

Turn the capability on in `wear.config.json`, then run `npx wear sync`:

```json wear.config.json fragment
{
  "capabilities": { "speech": true }
}
```

## Calls

| Call                                | What it does                                                                                                     |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `getAvailability()`                 | `{ speech, sound }`: whether the watch can turn text into speech, and whether it has an audio output.            |
| `speak({ text, rate?, language? })` | Speaks and resolves with `{ completed }` when the speech ends.                                                   |
| `stop()`                            | Stops the speech and the cue that are playing.                                                                   |
| `playCue({ cue })`                  | Plays `start`, `stop`, `countdown`, `done` or `alert` and resolves after it. A new cue replaces the one playing. |

## Example

```ts
import { Speech } from '@wearjs/plugin-speech'

await Speech.playCue({ cue: 'countdown' })
const { completed } = await Speech.speak({ text: 'Interval two. Run.', rate: 1.2 })
```

## Things to know

- `speak` resolves `{ completed }` when the speech ends. A new `speak` interrupts the current one, whose promise resolves `{ completed: false }`; `stop()` does the same and also stops a cue.
- `text` has 1 to 500 characters, `rate` goes from 0.5 to 2 (1 is normal), and `language` is a BCP 47 tag; without one the watch's language is used. A language the watch has no voice for rejects with `Speech.speak failed: no voice for <language>`.
- While speech or a cue plays, the shell asks the system to lower other audio. On watchOS they play at the media volume and Silent mode does not silence them, so an app that should stay quiet decides that itself, for example with a setting of its own.
- On watchOS, lowering the wrist suspends an app that runs no session, and its speech pauses until the app is back in front. Start a session from `@wearjs/plugin-sessions` (or a workout) to keep speaking with the wrist down.
- On Wear OS the text-to-speech engine starts at the first call, and a call waits up to 15 seconds for it; `getAvailability()` waits as well and answers `speech: false` when the engine has not started by then.

## Reference

- [What the package exports](../api/plugin-speech.md), with every type
- [Methods, results and failures of the native handler](../../packages/plugins/speech/REFERENCE.md)
