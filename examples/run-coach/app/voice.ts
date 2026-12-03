// The coach's voice and the vibrations that go with it. Nothing here may
// stop a run: every call is checked, caught, and never awaited by the run.
import { Speech, SPEECH_MESSAGES, type SpeechCue } from '@wearjs/plugin-speech'
import { Haptics, type HapticType } from '@wearjs/plugin-haptics'
import { settings } from './stores'
import { isDisabled, messageOf } from './errors'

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
  if (message === SPEECH_MESSAGES.noEngine || message.indexOf(SPEECH_MESSAGES.noVoice('')) === 0) {
    settings.actions.update({ speechAvailable: false })
  } else if (message === SPEECH_MESSAGES.noOutput || message === SPEECH_MESSAGES.cueNoOutput) {
    settings.actions.update({ speechAvailable: false, soundAvailable: false })
  } else if (message === SPEECH_MESSAGES.notReady) {
    // Wear OS: the engine took longer than 15 seconds to start. It stays
    // ready for the next call, so the voice is not turned off.
    console.warn(`speech: ${message}`)
  } else if (isDisabled(error)) {
    settings.actions.update({ speechAvailable: false, soundAvailable: false })
  } else {
    console.warn(`speech: ${message}`)
  }
}

/** Play a cue, then speak, each only when the settings and the watch allow it. */
export function announce(cue: SpeechCue | undefined, text: string): void {
  const state = settings.getState()
  if (!state.voice) return
  const played =
    cue && state.soundAvailable ? Speech.playCue({ cue }).catch(onSpeechError) : Promise.resolve()
  played.then(() => {
    if (settings.computed.speaks) {
      Speech.speak({ text }).catch(onSpeechError)
    }
  })
}

/** Stop whatever the coach is saying. */
export function hush(): void {
  Speech.stop().catch(() => undefined)
}

/** A vibration. A watch without one, or haptics turned off, changes nothing. */
export function buzz(type: HapticType): void {
  Haptics.play({ type }).catch(() => undefined)
}
