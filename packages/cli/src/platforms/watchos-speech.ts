/**
 * Swift source of the Speech plugin on watchOS, generated into the shell only
 * when `capabilities.speech` is on: AVSpeechSynthesizer for speech and sine
 * tones synthesized into a PCM buffer and played through AVAudioEngine for
 * cues. Both use the app's audio session, set up in one function: category
 * playback, mode voicePrompt, ducking other audio.
 */

import { readRepoPluginFile } from './native-files'

export const wearSpeechSwift = readRepoPluginFile('speech', 'watchos/WearSpeech.swift')
