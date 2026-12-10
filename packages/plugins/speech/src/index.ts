import { createBridgePlugin, invalidArgument, describePlugin, registerPlugin } from '@wearjs/core'
import { SPEECH_FAILURES } from './failures'

/**
 * - `speech` — the watch can turn text into speech
 * - `sound` — the watch has an audio output for speech and cues
 */
export interface SpeechAvailability {
  speech: boolean
  sound: boolean
}

export interface SpeakOptions {
  /** 1 to {@link MAX_TEXT_LENGTH} characters. */
  text: string
  /** From {@link MIN_RATE} to {@link MAX_RATE}; 1, the default, is the normal rate. */
  rate?: number
  /** A BCP 47 language tag such as `en-US`. Default: the watch's language. */
  language?: string
}

/** `completed` is false when the speech was interrupted by another `speak` or by `stop`. */
export interface SpeakResult {
  completed: boolean
}

/**
 * - `start` — two rising tones
 * - `stop` — two falling tones
 * - `countdown` — one short tick
 * - `done` — three rising tones
 * - `alert` — three high beeps
 */
export type SpeechCue = 'start' | 'stop' | 'countdown' | 'done' | 'alert'

export const SPEECH_CUES: readonly SpeechCue[] = ['start', 'stop', 'countdown', 'done', 'alert']

/** One sine tone; `hz: 0` is a rest. */
export interface Tone {
  hz: number
  ms: number
}

export const MAX_TEXT_LENGTH = 500
/** The lowest `rate` of `speak`; a lower one is rejected with `INVALID_ARGUMENT`. */
export const MIN_RATE = 0.5
/** The highest `rate` of `speak`; a higher one is rejected with `INVALID_ARGUMENT`. */
export const MAX_RATE = 2

/** Limits of the native `playTones` call, which each shell checks as well. */
export const MAX_TONES = 16
export const MIN_TONE_MS = 20
export const MAX_TONE_MS = 2000
export const MIN_TONE_HZ = 100
export const MAX_TONE_HZ = 4000

/** The tones of each cue. Short and distinct, so a cue is recognized without looking. */
export const CUE_TONES: Readonly<Record<SpeechCue, readonly Tone[]>> = {
  start: [
    { hz: 660, ms: 120 },
    { hz: 0, ms: 60 },
    { hz: 990, ms: 180 },
  ],
  stop: [
    { hz: 990, ms: 120 },
    { hz: 0, ms: 60 },
    { hz: 660, ms: 180 },
  ],
  countdown: [{ hz: 880, ms: 100 }],
  done: [
    { hz: 660, ms: 120 },
    { hz: 0, ms: 40 },
    { hz: 880, ms: 120 },
    { hz: 0, ms: 40 },
    { hz: 1320, ms: 260 },
  ],
  alert: [
    { hz: 1760, ms: 150 },
    { hz: 0, ms: 80 },
    { hz: 1760, ms: 150 },
    { hz: 0, ms: 80 },
    { hz: 1760, ms: 150 },
  ],
}

/** Language tags of the form `en`, `en-US`, `zh-Hant-TW`. */
const LANGUAGE_TAG = /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/

interface SpeakArgs {
  text: string
  rate: number
  language?: string
}

const speakArgs = (options: SpeakOptions | undefined): SpeakArgs => {
  const text = options?.text
  if (typeof text !== 'string' || text.length < 1 || text.length > MAX_TEXT_LENGTH) {
    invalidArgument(`Speech.speak text must be from 1 to ${MAX_TEXT_LENGTH} characters`)
  }
  const rate = options?.rate === undefined ? 1 : options.rate
  if (typeof rate !== 'number' || !isFinite(rate) || rate < MIN_RATE || rate > MAX_RATE) {
    invalidArgument(`Speech.speak rate must be from ${MIN_RATE} to ${MAX_RATE}`)
  }
  const language = options?.language
  if (language === undefined) return { text, rate }
  if (typeof language !== 'string' || !LANGUAGE_TAG.test(language)) {
    invalidArgument('Speech.speak language must be a BCP 47 tag such as en-US')
  }
  return { text, rate, language }
}

/** The tones of a cue, copied so the caller cannot change the table. */
export const cueTones = (cue: unknown): Tone[] => {
  if (SPEECH_CUES.indexOf(cue as SpeechCue) < 0) {
    invalidArgument(`Speech.playCue cue must be one of ${SPEECH_CUES.join(', ')}`)
  }
  return CUE_TONES[cue as SpeechCue].map(tone => ({ hz: tone.hz, ms: tone.ms }))
}

/**
 * Spoken text and short cue sounds: AVSpeechSynthesizer and synthesized
 * tones through AVAudioEngine on watchOS, TextToSpeech and AudioTrack on
 * Wear OS. While they play, the shell asks the system to lower other
 * audio. Cues are sounds, separate from the vibrations of
 * `@wearjs/plugin-haptics`.
 */
export interface SpeechPlugin {
  getAvailability(): Promise<SpeechAvailability>
  /**
   * Speak `text` and resolve when the speech ends. A new `speak` interrupts
   * the current one, whose promise resolves `{ completed: false }`.
   */
  speak(options: SpeakOptions): Promise<SpeakResult>
  /** Stop the speech and the cue that are playing. */
  stop(): Promise<void>
  /** Play a cue and resolve after it has played. A new cue replaces the one playing. */
  playCue(options: { cue: SpeechCue }): Promise<void>
}

/** Watch implementation: bridge calls handled by the shell. */
class BridgeSpeech implements SpeechPlugin {
  private native = createBridgePlugin('Speech')

  getAvailability(): Promise<SpeechAvailability> {
    return this.native.call<SpeechAvailability>('getAvailability')
  }

  async speak(options: SpeakOptions): Promise<SpeakResult> {
    const args = speakArgs(options)
    return this.native.call<SpeakResult>('speak', args)
  }

  async stop(): Promise<void> {
    await this.native.call('stop')
  }

  async playCue(options: { cue: SpeechCue }): Promise<void> {
    const tones = cueTones(options?.cue)
    await this.native.call('playTones', { tones })
  }
}

/**
 * Dev fallback: no sound. A speech ends by itself after
 * {@link DevSpeech.msPerCharacter} per character (divided by the rate), or
 * at once through {@link DevSpeech.finish}; {@link DevSpeech.spoken} and
 * {@link DevSpeech.cues} record what was asked for.
 */
export class DevSpeech implements SpeechPlugin {
  availability: SpeechAvailability = { speech: true, sound: true }
  /** Simulated speaking time per character at rate 1. */
  msPerCharacter = 50
  spoken: SpeakArgs[] = []
  cues: SpeechCue[] = []
  private current: ((completed: boolean) => void) | undefined

  async getAvailability(): Promise<SpeechAvailability> {
    return { ...this.availability }
  }

  async speak(options: SpeakOptions): Promise<SpeakResult> {
    const args = speakArgs(options)
    if (!this.availability.speech) throw SPEECH_FAILURES.error('noEngine')
    if (!this.availability.sound) throw SPEECH_FAILURES.error('noOutput')
    this.interrupt()
    this.spoken.push(args)
    return new Promise<SpeakResult>(resolve => {
      let settled = false
      const settle = (completed: boolean): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (this.current === settle) this.current = undefined
        resolve({ completed })
      }
      const timer = setTimeout(
        () => settle(true),
        Math.round((args.text.length * this.msPerCharacter) / args.rate),
      )
      this.current = settle
    })
  }

  /** End the current speech now, as if it had been spoken to the end. */
  finish(): void {
    this.current?.(true)
  }

  async stop(): Promise<void> {
    this.interrupt()
  }

  async playCue(options: { cue: SpeechCue }): Promise<void> {
    cueTones(options?.cue)
    // A watch plays a cue as tones, so its failure names playTones.
    if (!this.availability.sound)
      throw SPEECH_FAILURES.error('cueNoOutput', { method: 'playTones' })
    this.cues.push(options.cue)
  }

  private interrupt(): void {
    this.current?.(false)
  }
}

export { BridgeSpeech }

/** Defined by the CLI: `true` in development bundles, `false` in release bundles. */
declare const __WEAR_DEV__: unknown

/** The `Speech` plugin: {@link BridgeSpeech} on watchOS and Wear OS, {@link DevSpeech} in development. */
export const Speech = registerPlugin<SpeechPlugin>('Speech', {
  watchos: () => new BridgeSpeech(),
  wearos: () => new BridgeSpeech(),
  // A release bundle defines `__WEAR_DEV__` false and leaves the fallback out.
  dev:
    typeof __WEAR_DEV__ === 'undefined' || __WEAR_DEV__ !== false
      ? () => new DevSpeech()
      : undefined,
})

// A development build describes the plugin to the developer tools, which can
// then answer its calls as a shell would; a release bundle leaves this out.
if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
  describePlugin({
    failures: SPEECH_FAILURES,
    capability: 'speech',
  })
}

export { SPEECH_FAILURES }
