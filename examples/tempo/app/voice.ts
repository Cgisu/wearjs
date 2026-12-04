// The coach's voice and the vibrations that go with it. Nothing here may
// stop a run or a breathing session: every call is checked, caught, and
// never awaited by the caller.
import { Speech, SPEECH_FAILURES, type SpeechCue } from '@wearjs/plugin-speech'
import { Haptics, type HapticType } from '@wearjs/plugin-haptics'
import { settings } from './stores'
import { codeOf, isDisabled, messageOf } from './errors'

/**
 * Ask the watch what it can do: speak, play sounds, or neither. Asked at
 * start and again for each run, because a Wear OS speech engine that is slow
 * to start answers `speech: false` the first time.
 */
export async function checkVoice(): Promise<void> {
  try {
    const answer = await Speech.getAvailability()
    settings.actions.update({
      speechAvailable: Boolean(answer && answer.speech),
      soundAvailable: Boolean(answer && answer.sound),
    })
  } catch (error) {
    // Off in this build (capabilities.speech), or no handler on this watch.
    settings.actions.update({ speechAvailable: false, soundAvailable: false })
    if (!isDisabled(error)) console.warn(`speech: ${messageOf(error)}`)
  }
}

/** Turn off what the watch turned out not to have, by the plugin's own messages. */
function onSpeechError(error: unknown): void {
  const message = messageOf(error)
  const is = (id: 'noEngine' | 'noOutput' | 'cueNoOutput' | 'notReady') =>
    message === SPEECH_FAILURES.error(id).message
  const noVoice = SPEECH_FAILURES.error('noVoice', { language: '' }).message
  if (is('noEngine') || message.indexOf(noVoice) === 0) {
    settings.actions.update({ speechAvailable: false })
  } else if (is('noOutput') || is('cueNoOutput')) {
    settings.actions.update({ speechAvailable: false, soundAvailable: false })
  } else if (is('notReady')) {
    // Wear OS: the engine took longer than 15 seconds to start. It stays
    // ready for the next call, so the voice is not turned off.
    console.warn(`speech: ${message}`)
  } else if (isDisabled(error)) {
    settings.actions.update({ speechAvailable: false, soundAvailable: false })
  } else {
    console.warn(`speech: ${message}`)
  }
}

/**
 * Play a cue, then speak at the chosen voice speed, each only when the
 * settings and the watch allow it.
 */
export function announce(cue: SpeechCue | undefined, text: string): void {
  const state = settings.getState()
  if (!state.voice) return
  const played =
    cue && state.soundAvailable ? Speech.playCue({ cue }).catch(onSpeechError) : Promise.resolve()
  played.then(() => {
    if (settings.computed.speaks) {
      Speech.speak({ text, rate: settings.getState().voiceRate }).catch(onSpeechError)
    }
  })
}

/** Stop whatever the coach is saying. */
export function hush(): void {
  Speech.stop().catch(() => undefined)
}

/**
 * A vibration, when the Haptics setting is on. A build without haptics turns
 * the setting's note on; a watch without a vibration motor changes nothing.
 */
export function buzz(type: HapticType): void {
  const state = settings.getState()
  if (!state.haptics || !state.hapticsAvailable) return
  Haptics.play({ type }).catch(error => {
    if (codeOf(error) === 'DISABLED') settings.actions.update({ hapticsAvailable: false })
  })
}
