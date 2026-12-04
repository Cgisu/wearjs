import { BridgeGlobals, resetBridge, resetPlatform, setPlatform } from '@wearjs/core'
import { fakeHost } from '../../../../test-support/fake-host'
import {
  BridgeSpeech,
  CUE_TONES,
  DevSpeech,
  MAX_TEXT_LENGTH,
  MAX_TONE_HZ,
  MAX_TONE_MS,
  MAX_TONES,
  MIN_TONE_HZ,
  MIN_TONE_MS,
  SPEECH_CUES,
  SPEECH_FAILURES,
  Speech,
  cueTones,
} from './index'

afterEach(() => {
  resetPlatform()
  resetBridge()
  delete (globalThis as BridgeGlobals).WearAndroidBridge
  delete (globalThis as BridgeGlobals).WearWatchosBridge
})

const fakeShell = (platform: 'watchos' | 'wearos', results: Record<string, unknown> = {}) => {
  const calls: { method: string; args: unknown }[] = []
  const bridge = fakeHost(request => {
    calls.push({ method: request.method, args: request.args })
    const result = results[request.method]
    setTimeout(() =>
      (globalThis as BridgeGlobals).__wearNativeResponse?.(
        request.callbackId,
        result === undefined ? undefined : JSON.stringify(result),
      ),
    )
  })
  if (platform === 'watchos') (globalThis as BridgeGlobals).WearWatchosBridge = bridge
  else (globalThis as BridgeGlobals).WearAndroidBridge = bridge
  setPlatform(platform)
  return calls
}

describe('BridgeSpeech', () => {
  // registerPlugin resolves once and caches, so the singleton is exercised here only.
  it('routes the singleton through the native bridge on a watch', async () => {
    const calls = fakeShell('watchos', { getAvailability: { speech: true, sound: true } })
    await expect(Speech.getAvailability()).resolves.toEqual({ speech: true, sound: true })
    expect(calls).toEqual([{ method: 'getAvailability', args: {} }])
  })

  it('sends checked speech arguments with the rate filled in', async () => {
    const calls = fakeShell('wearos', { speak: { completed: true } })
    const plugin = new BridgeSpeech()
    await expect(plugin.speak({ text: 'Lap one' })).resolves.toEqual({ completed: true })
    await plugin.speak({ text: 'Lap two', rate: 1.5, language: 'de-DE' })
    await plugin.stop()
    expect(calls).toEqual([
      { method: 'speak', args: { text: 'Lap one', rate: 1 } },
      { method: 'speak', args: { text: 'Lap two', rate: 1.5, language: 'de-DE' } },
      { method: 'stop', args: {} },
    ])
  })

  it('rejects text, rate and language outside the limits before calling the watch', async () => {
    const calls = fakeShell('watchos')
    const plugin = new BridgeSpeech()
    const text = `Speech.speak text must be from 1 to ${MAX_TEXT_LENGTH} characters`
    await expect(plugin.speak({ text: '' })).rejects.toThrow(text)
    await expect(plugin.speak({ text: 'x'.repeat(MAX_TEXT_LENGTH + 1) })).rejects.toThrow(text)
    await expect(plugin.speak({ text: 42 } as never)).rejects.toThrow(text)
    await expect(plugin.speak(undefined as never)).rejects.toThrow(text)
    const rate = 'Speech.speak rate must be from 0.5 to 2'
    await expect(plugin.speak({ text: 'a', rate: 0.4 })).rejects.toThrow(rate)
    await expect(plugin.speak({ text: 'a', rate: 2.1 })).rejects.toThrow(rate)
    await expect(plugin.speak({ text: 'a', rate: NaN })).rejects.toThrow(rate)
    const language = 'Speech.speak language must be a BCP 47 tag such as en-US'
    await expect(plugin.speak({ text: 'a', language: 'english please' })).rejects.toThrow(language)
    await expect(plugin.speak({ text: 'a', language: '' })).rejects.toThrow(language)
    await expect(plugin.speak({ text: 'a', language: 7 } as never)).rejects.toThrow(language)
    expect(calls).toEqual([])
    await plugin.speak({ text: 'x'.repeat(MAX_TEXT_LENGTH), rate: 0.5, language: 'zh-Hant-TW' })
    expect(calls).toHaveLength(1)
  })

  it('turns a cue into tones and rejects an unknown cue', async () => {
    const calls = fakeShell('wearos')
    const plugin = new BridgeSpeech()
    await plugin.playCue({ cue: 'done' })
    expect(calls).toEqual([{ method: 'playTones', args: { tones: CUE_TONES.done } }])
    await expect(plugin.playCue({ cue: 'bell' as never })).rejects.toThrow(
      'Speech.playCue cue must be one of start, stop, countdown, done, alert',
    )
    expect(calls).toHaveLength(1)
  })
})

describe('cues', () => {
  it('stay within the limits the shells check', () => {
    for (const cue of SPEECH_CUES) {
      const tones = cueTones(cue)
      expect(tones.length).toBeGreaterThan(0)
      expect(tones.length).toBeLessThanOrEqual(MAX_TONES)
      for (const { hz, ms } of tones) {
        expect(ms).toBeGreaterThanOrEqual(MIN_TONE_MS)
        expect(ms).toBeLessThanOrEqual(MAX_TONE_MS)
        expect(hz === 0 || (hz >= MIN_TONE_HZ && hz <= MAX_TONE_HZ)).toBe(true)
      }
      // Short enough not to hold up what follows.
      expect(tones.reduce((sum, tone) => sum + tone.ms, 0)).toBeLessThanOrEqual(1000)
      // A cue starts and ends with a sound, not a rest.
      expect(tones[0].hz).toBeGreaterThan(0)
      expect(tones[tones.length - 1].hz).toBeGreaterThan(0)
    }
  })

  it('are distinct from each other', () => {
    const patterns = SPEECH_CUES.map(cue => JSON.stringify(cueTones(cue)))
    expect(new Set(patterns).size).toBe(SPEECH_CUES.length)
  })

  it('are copies, so the table cannot be changed through them', () => {
    cueTones('start')[0].hz = 1
    expect(CUE_TONES.start[0].hz).toBe(660)
  })
})

describe('DevSpeech', () => {
  it('reports availability and records what it was asked', async () => {
    const dev = new DevSpeech()
    dev.msPerCharacter = 0
    await expect(dev.getAvailability()).resolves.toEqual({ speech: true, sound: true })
    await expect(dev.speak({ text: 'Go', language: 'en-GB' })).resolves.toEqual({
      completed: true,
    })
    await dev.playCue({ cue: 'start' })
    expect(dev.spoken).toEqual([{ text: 'Go', rate: 1, language: 'en-GB' }])
    expect(dev.cues).toEqual(['start'])
  })

  it('ends a speech by itself after a time that follows the length and the rate', async () => {
    jest.useFakeTimers()
    try {
      const dev = new DevSpeech()
      let result: unknown
      const settled = async () => {
        for (let i = 0; i < 5; i++) await Promise.resolve()
      }
      void dev.speak({ text: 'abcd', rate: 2 }).then(r => (result = r))
      await settled()
      jest.advanceTimersByTime(99)
      await settled()
      expect(result).toBeUndefined()
      jest.advanceTimersByTime(1)
      await settled()
      expect(result).toEqual({ completed: true })
    } finally {
      jest.useRealTimers()
    }
  })

  it('settles an interrupted speech once, as not completed', async () => {
    const dev = new DevSpeech()
    const first = dev.speak({ text: 'one' })
    const second = dev.speak({ text: 'two' })
    dev.finish()
    dev.finish()
    await expect(first).resolves.toEqual({ completed: false })
    await expect(second).resolves.toEqual({ completed: true })
    const third = dev.speak({ text: 'three' })
    await dev.stop()
    dev.finish()
    await expect(third).resolves.toEqual({ completed: false })
  })

  it('rejects with the native messages when the watch cannot speak or sound', async () => {
    const dev = new DevSpeech()
    dev.availability = { speech: false, sound: true }
    await expect(dev.speak({ text: 'a' })).rejects.toThrow(
      SPEECH_FAILURES.error('noEngine').message,
    )
    dev.availability = { speech: true, sound: false }
    await expect(dev.speak({ text: 'a' })).rejects.toThrow('Speech.speak failed: no audio output')
    await expect(dev.playCue({ cue: 'alert' })).rejects.toThrow(
      'Speech.playCue failed: no audio output',
    )
    expect(SPEECH_FAILURES.error('noVoice', { language: 'fr-CA' }).message).toBe(
      'Speech.speak failed: no voice for fr-CA',
    )
    expect(SPEECH_FAILURES.error('notReady').message).toBe(
      'Speech.speak failed: the text-to-speech engine is not ready',
    )
  })

  it('checks its arguments like the bridge', async () => {
    const dev = new DevSpeech()
    await expect(dev.speak({ text: 'a', rate: 3 })).rejects.toThrow(
      'Speech.speak rate must be from 0.5 to 2',
    )
    await expect(dev.playCue({ cue: 'ring' as never })).rejects.toThrow(
      'Speech.playCue cue must be one of',
    )
    expect(dev.spoken).toEqual([])
  })
})
