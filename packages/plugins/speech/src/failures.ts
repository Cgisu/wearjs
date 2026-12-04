import { defineFailures } from '@wearjs/core'

/**
 * The failures of the `Speech` plugin, with the code each one has on every
 * platform. Apps tell the reasons one code covers apart by comparing
 * `error.message` with `SPEECH_FAILURES.error(id, params).message`.
 */
export const SPEECH_FAILURES = defineFailures('Speech', {
  unsupportedMethod: {
    code: 'NOT_IMPLEMENTED',
    message: 'Speech.{method} is not supported',
    sites: ['watchos', 'wearos'],
  },
  noEngine: {
    code: 'UNAVAILABLE',
    message: 'Speech.speak failed: this watch has no text-to-speech engine',
    sites: ['watchos', 'wearos', 'dev'],
  },
  noVoice: {
    code: 'UNAVAILABLE',
    message: 'Speech.speak failed: no voice for {language}',
    sites: ['watchos', 'wearos'],
  },
  notReady: {
    code: 'UNAVAILABLE',
    message: 'Speech.speak failed: the text-to-speech engine is not ready',
    sites: ['wearos'],
  },
  noOutput: {
    code: 'UNAVAILABLE',
    message: 'Speech.speak failed: no audio output',
    sites: ['watchos', 'wearos', 'dev'],
  },
  cueNoOutput: {
    code: 'UNAVAILABLE',
    message: 'Speech.playCue failed: no audio output',
    sites: ['watchos', 'wearos', 'dev'],
  },
  badText: {
    code: 'INVALID_ARGUMENT',
    message: 'Speech.speak text must be from 1 to 500 characters',
    sites: ['watchos', 'wearos'],
  },
  badTones: {
    code: 'INVALID_ARGUMENT',
    message: 'Speech.playTones takes 1 to 16 tones, each of 20 to 2000 ms at 0 or 100 to 4000 Hz',
    sites: ['watchos', 'wearos'],
  },
  closing: {
    code: 'NATIVE_ERROR',
    message: 'Speech.{method} failed: the app is closing',
    sites: ['wearos'],
  },
})
