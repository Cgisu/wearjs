# @wearjs/plugin-speech

Spoken text and short cue sounds for [wear.js](https://github.com/Cgisu/wearjs), from
`AVSpeechSynthesizer` on watchOS and `TextToSpeech` on Wear OS.

## Install

```sh
npm install @wearjs/plugin-speech@next
```

Turn the capability on in `wear.config.json`, then run `npx wear sync`:

```json
{
  "capabilities": { "speech": true }
}
```

## Usage

```ts
import { Speech } from '@wearjs/plugin-speech'

const { speech, sound } = await Speech.getAvailability()

if (sound) await Speech.playCue({ cue: 'start' })
if (speech) await Speech.speak({ text: 'Lap one. Five minutes left.' })
```

## API

| Method            | Description                                               |
| ----------------- | --------------------------------------------------------- |
| `getAvailability` | Whether the watch can speak and play sound                |
| `speak`           | Speak up to 500 characters; resolves when the speech ends |
| `playCue`         | Play `start`, `stop`, `countdown`, `done` or `alert`      |
| `stop`            | Stop the speech and the cue                               |

## Platform notes

- On watchOS, Silent mode does not silence speech or cues.
- On watchOS, speech pauses when the wrist goes down, unless a workout or a session keeps the app
  running.

[REFERENCE.md](REFERENCE.md) covers rates, languages, failures and the audio behavior on each
platform.

## Documentation

- [Speech in the plugin guide](../../../docs/guide/plugins.md#speech)
- [API](../../../docs/api/plugin-speech.md)

## License

MIT
