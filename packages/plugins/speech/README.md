# @wearjs/plugin-speech

Spoken text and short cue sounds:
[AVSpeechSynthesizer](https://developer.apple.com/documentation/avfaudio/avspeechsynthesizer)
and tones played through `AVAudioEngine` on watchOS,
[TextToSpeech](https://developer.android.com/reference/android/speech/tts/TextToSpeech)
and `AudioTrack` on Wear OS. Cues are sounds; vibrations belong to
`@wearjs/plugin-haptics`.

```ts
import { Speech } from '@wearjs/plugin-speech'

const { speech, sound } = await Speech.getAvailability()
if (sound) await Speech.playCue({ cue: 'start' })
if (speech) {
  const { completed } = await Speech.speak({ text: 'Lap one. Five minutes left.', rate: 1.1 })
  console.log(completed ? 'spoken' : 'interrupted')
}
```

## Speech

- `speak({ text, rate?, language? })` resolves `{ completed }` when the
  speech ends. `text` has 1 to 500 characters; `rate` goes from 0.5 to 2,
  and 1, the default, is the normal rate; `language` is a BCP 47 tag such
  as `en-US`, and the watch's language is used without one.
- A new `speak` interrupts the current one, whose promise resolves
  `{ completed: false }`. `stop()` does the same, and also stops a cue that
  is playing. Every promise settles once.
- `getAvailability()` resolves `{ speech, sound }`: `speech` is true when
  the watch can turn text into speech, `sound` when it has an audio output.

## Cues

`playCue({ cue })` plays one of five short patterns of synthesized tones
and resolves after it has played. No sound files are bundled.

| Cue         | Pattern            |
| ----------- | ------------------ |
| `start`     | two rising tones   |
| `stop`      | two falling tones  |
| `countdown` | one short tick     |
| `done`      | three rising tones |
| `alert`     | three high beeps   |

A new cue replaces the one playing; the earlier promise resolves. Cues
and speech can overlap; await a cue before speaking to play them in turn.

## Sound on the watch

While speech or a cue plays, the shell asks the system to lower other
audio (music, a podcast), and gives that request up shortly after the last
sound ends.

- watchOS: speech and cues play at the media volume, and Silent mode does
  not silence them. An app that should stay quiet decides that itself, for
  example with a setting of its own.
- watchOS: when the wrist goes down, the system suspends an app that runs
  no session, and its speech pauses until the app is back in front. A
  session from `@wearjs/plugin-sessions` (or a workout) keeps the app
  running, and the speech goes on with the wrist down.
- Wear OS: the shell sets the audio usage of navigation guidance for speech
  and of sonification for cues.

## Native handler contract

Each shell registers a `Speech` handler. A call made while the capability
is off fails with the "disabled" message (`code` `DISABLED`) that names `capabilities.speech`.

| Method            | Args                               | Result                     |
| ----------------- | ---------------------------------- | -------------------------- |
| `getAvailability` | —                                  | `{ "speech", "sound" }`    |
| `speak`           | `{ "text", "rate", "language"? }`  | `{ "completed" }`          |
| `stop`            | —                                  | —                          |
| `playTones`       | `{ "tones": [{ "hz", "ms" }, …] }` | — (after the tones played) |

`playTones` is what `playCue` sends: at most 16 tones, each 20 to 2000 ms,
`hz` 0 (a rest) or 100 to 4000. Each shell checks these limits again and
reject anything else with
`Speech.playTones takes 1 to 16 tones, each of 20 to 2000 ms at 0 or 100 to 4000 Hz`.
Each tone is a sine wave that fades in and out over 5 ms.

Rejections of `speak`:

- no speech engine on the watch: `Speech.speak failed: this watch has no text-to-speech engine`
- no voice for the language: `Speech.speak failed: no voice for <language>`
- the engine did not start within 15 seconds (Wear OS):
  `Speech.speak failed: the text-to-speech engine is not ready`
- no audio output: `Speech.speak failed: no audio output`

and of `playTones`: `Speech.playCue failed: no audio output`.

Each of these rejects with a `WearError` whose `code` is `UNAVAILABLE`;
`SPEECH_FAILURES` tells them apart. The tone limits and the argument checks
of the plugin reject with `INVALID_ARGUMENT`.

A development reload of the script stops the speech and the cue that are
playing.

### watchOS (AVFoundation)

- One audio session for speech and cues: category `.playback`, mode
  `.voicePrompt`, option `.duckOthers`; the synthesizer uses the app's
  session (`usesApplicationAudioSession`). The session is activated before
  a sound and deactivated with `.notifyOthersOnDeactivation` half a second
  after both speech and cues are idle, so a sound that follows at once does
  not let other audio come back up in between.
- `rate` → `AVSpeechUtteranceDefaultSpeechRate × rate`, kept between
  `AVSpeechUtteranceMinimumSpeechRate` and `AVSpeechUtteranceMaximumSpeechRate`.
- `language` → `AVSpeechSynthesisVoice(language:)`; nil means no voice.
  Without one, the voice of `AVSpeechSynthesisVoice.currentLanguageCode()`.
- A speech is settled by its utterance: `didFinish` → completed,
  `didCancel` → not completed. An interrupted speech settles when it is
  interrupted, and its later callbacks are ignored.
- No engine: `AVSpeechSynthesisVoice.speechVoices()` is empty. No audio
  output: the audio session or the tone engine cannot start. `sound` is
  always true.
- Tones: one 44.1 kHz mono buffer, played by an `AVAudioPlayerNode`; the
  call resolves on `.dataPlayedBack`.

### Wear OS (TextToSpeech)

- The engine is created at the first call and has 15 seconds to start;
  `getAvailability` waits as long and answers `speech: false` when it has
  not started. A start that ends later leaves the engine ready for the
  next call; a failed start is tried again by the next call.
- Manifest (generated with the capability): a `<queries>` entry for the
  `android.intent.action.TTS_SERVICE` intent, so the app can find the
  engine.
- Speech: `AudioAttributes` with `USAGE_ASSISTANCE_NAVIGATION_GUIDANCE`
  and `CONTENT_TYPE_SPEECH`; `setSpeechRate(rate)`; `language` →
  `isLanguageAvailable` (negative means no voice) and `setLanguage`.
  `QUEUE_FLUSH` with an utterance id per speech: `onDone` → completed,
  `onStop` → not completed, `onError` → `ERROR_OUTPUT` rejects with no
  audio output, `ERROR_NOT_INSTALLED_YET` and the network errors reject
  with no voice, and any other error ends the speech as not completed.
- Audio focus `AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK` while something plays,
  given back half a second after the last sound. A sound plays also when
  focus is not granted.
- `sound`: `FEATURE_AUDIO_OUTPUT` and an output device of type
  `TYPE_BUILTIN_SPEAKER`, `TYPE_BLUETOOTH_A2DP`, `TYPE_BLE_HEADSET`,
  `TYPE_BLE_SPEAKER` or `TYPE_BLE_BROADCAST`.
- Tones: a static `AudioTrack` (`USAGE_ASSISTANCE_SONIFICATION`) with
  22.05 kHz 16-bit mono PCM; the call resolves after the tones' length.
- The engine is shut down when the activity is destroyed.

## Opt-in

`"capabilities": { "speech": true }` in `wear.config.json`, then
`wear sync`. Off a watch, `DevSpeech` makes no sound: a speech ends by
itself after `msPerCharacter` (50 ms) per character divided by the rate,
or at once through `finish()`; `spoken` and `cues` record what was asked
for, and `availability` sets what `getAvailability` answers.

## Failure table

`SPEECH_FAILURES` holds every failure of the plugin, with its code and where it is raised. The
package exports it, and so does `@wearjs/plugin-speech/failures`, which holds the table and
nothing that registers the plugin. A scenario of `@wearjs/testing` answers a call with one of
its entries: `fail(SPEECH_FAILURES, id)`.

## License

MIT
