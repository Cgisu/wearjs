import type { WearPluginDescriptor } from '../descriptor'

export const SPEECH = {
  descriptor: 1,
  name: 'Speech',
  capabilities: [
    {
      key: 'speech',
      description:
        'Spoken text and short cue sounds through @wearjs/plugin-speech. On watchOS AVSpeechSynthesizer and synthesized tones; on Wear OS TextToSpeech, with the text-to-speech service query in the manifest, and synthesized tones.',
    },
  ],
  js: { api: 'Speech', dev: 'DevSpeech' },
  watchos: {
    plugin: 'WearSpeechPlugin',
    sources: [
      { from: 'native/watchos/WearSpeechPlugin.swift' },
      { from: 'native/watchos/WearSpeech.swift' },
    ],
  },
  wearos: {
    plugin: 'wearjs.shell.WearSpeechPlugin',
    sources: [
      { from: 'native/wearos/WearSpeechPlugin.kt' },
      { from: 'native/wearos/WearSpeechModel.kt' },
      { from: 'native/wearos/WearSpeechSource.kt' },
    ],
    tests: [{ from: 'native/wearos/tests/WearSpeechModelTest.kt' }],
    queries: [
      {
        intentAction: 'android.intent.action.TTS_SERVICE',
        comment: 'Speech plugin: lets the app find the text-to-speech engine (package visibility).',
      },
    ],
  },
} as const satisfies WearPluginDescriptor
