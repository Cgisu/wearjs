/**
 * Kotlin sources of the Speech plugin on Wear OS, generated into the shell
 * only when `capabilities.speech` is on: the pure model (argument checks,
 * rate, tone limits, PCM synthesis, output devices, messages, the engine's
 * start and the calls that settle once) with its JVM tests, and the source
 * behind the `Speech` handler, on TextToSpeech for speech and AudioTrack for
 * cue tones.
 */

import { SHELL_PACKAGE } from './wearos-kotlin'
import { readRepoPluginFile, withKotlinPackage } from './native-files'

/** The model: no Android classes, so it runs in plain JVM tests (org.json only). */
export const wearSpeechModelKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readRepoPluginFile('speech', 'wearos/WearSpeechModel.kt'), packageName)

export const wearSpeechModelTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(
    readRepoPluginFile('speech', 'wearos/tests/WearSpeechModelTest.kt'),
    packageName,
  )

/** The source behind the `Speech` handler: TextToSpeech, AudioTrack tones and audio focus. */
export const wearSpeechKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readRepoPluginFile('speech', 'wearos/WearSpeechSource.kt'), packageName)
