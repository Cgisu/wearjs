import { getPlatformDefinition } from './platforms'
import { workspacePlugins } from '../test/workspace-plugins'

const base = { appId: 'com.example.a', appName: 'A', appDir: 'app' }

type Files = ReturnType<ReturnType<typeof getPlatformDefinition>['generate']>

const generate = (platform: 'watchos' | 'wearos', capabilities?: object): Files =>
  getPlatformDefinition(platform).generate({
    plugins: workspacePlugins(),
    projectDir: '/p',
    platformDir: `/p/platforms/${platform}`,
    config: { ...base, ...(capabilities === undefined ? {} : { capabilities }) } as never,
  })

const text = (files: Files, suffix: string): string => {
  const file = files.find(f => f.path.endsWith(suffix))
  if (!file) throw new Error(`missing ${suffix}`)
  return file.content.toString()
}

const SRC = 'app/src/main/java/wearjs/shell/'
const TESTS = 'app/src/test/java/wearjs/shell/'

/** The rejections each shell sends, as the plugin's REFERENCE.md lists them. */
const MESSAGES = [
  'Speech.speak failed: this watch has no text-to-speech engine',
  'Speech.speak failed: no audio output',
  'Speech.playCue failed: no audio output',
  'Speech.speak text must be from 1 to 500 characters',
  'Speech.playTones takes 1 to 16 tones, each of 20 to 2000 ms at 0 or 100 to 4000 Hz',
]

/**
 * The entry of the generated table of plugins the project could enable
 * (`WearGenerated.disabledPlugins` on watchOS, `WearGenerated.DISABLED_PLUGINS`
 * on Wear OS): the plugin and the setting its DISABLED message quotes.
 */
const disabledEntry = (platform: 'watchos' | 'wearos', plugin: string, key: string): string =>
  `${JSON.stringify(plugin)}${platform === 'watchos' ? ':' : ' to'} ${JSON.stringify(`"capabilities": { "${key}": true }`)},`

/** The runtime line that answers a call to a plugin of that table with DISABLED. */
const DISABLED_LOOKUP = {
  watchos: 'if let setting = WearGenerated.disabledPlugins[plugin] {',
  wearos: 'val setting = WearGenerated.DISABLED_PLUGINS[plugin]',
} as const

describe('speech capability off', () => {
  it.each([[undefined], [{ speech: false }]])('generates nothing for it (%p)', caps => {
    const wearos = generate('wearos', caps)
    expect(wearos.filter(f => /WearSpeech/.test(f.path))).toEqual([])
    expect(text(wearos, 'AndroidManifest.xml')).not.toContain('TTS_SERVICE')
    const runtime = text(wearos, 'WearRuntime.kt')
    expect(runtime).not.toContain('Speech')
    expect(runtime).not.toContain('speechSource')
    expect(text(wearos, 'WearPlugins.kt')).not.toContain('Speech')
    expect(runtime).toContain(DISABLED_LOOKUP.wearos)
    expect(text(wearos, 'WearGenerated.kt')).toContain(disabledEntry('wearos', 'Speech', 'speech'))
    const watchos = generate('watchos', caps)
    expect(watchos.filter(f => /WearSpeech/.test(f.path))).toEqual([])
    const swift = text(watchos, 'WearRuntime.swift')
    expect(swift).not.toContain('Speech')
    expect(text(watchos, 'WearPlugins.swift')).not.toContain('Speech')
    expect(swift).toContain(DISABLED_LOOKUP.watchos)
    expect(text(watchos, 'WearGenerated.swift')).toContain(
      disabledEntry('watchos', 'Speech', 'speech'),
    )
    // The reset path exists with or without the capability.
    expect(swift).toContain('for hook in scriptResetHooks { hook() }')
  })
})

describe('speech capability on, watchOS', () => {
  const files = generate('watchos', { speech: true })
  const source = text(files, 'Sources/WearSpeech.swift')

  it('registers the handler from its own file and stops the sound when a reload replaces the script', () => {
    expect(text(files, 'WearPlugins.swift')).toContain('  WearSpeechPlugin.register(runtime)\n')
    const plugin = text(files, 'Sources/WearSpeechPlugin.swift')
    expect(plugin).toContain('runtime.onScriptReset { source.reset() }')
    expect(plugin).toContain(
      'runtime.registerPlugin("Speech") { method, argsJson, complete in\n      source.handle(method: method, argsJson: argsJson, complete: complete)',
    )
    const runtime = text(files, 'WearRuntime.swift')
    expect(runtime).not.toContain('Speech')
    // The hooks run inside the restart, after the timers of the old script.
    const restart = runtime.indexOf('func restartScript')
    expect(runtime.indexOf('for hook in scriptResetHooks { hook() }', restart)).toBeGreaterThan(
      runtime.indexOf('timers.removeAll()', restart),
    )
  })

  it('sets up the audio session in one place, for speech and cues', () => {
    expect(source.match(/setCategory\(/g)).toHaveLength(1)
    expect(source).toContain(
      'try session.setCategory(.playback, mode: .voicePrompt, options: [.duckOthers])',
    )
    expect(source).toContain('synth.usesApplicationAudioSession = true')
    expect(source).not.toContain('longFormAudio')
    expect(source).toContain(
      'try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)',
    )
    // Deactivation waits until speech and cues are both idle.
    expect(source).toContain('private var idle: Bool { speaking.isEmpty && cue == nil }')
    expect(source).toContain('guard sessionActive, idle else { return }')
  })

  it('keys speech by utterance and cues by token', () => {
    expect(source).toContain('private var speaking: [ObjectIdentifier: Speaking] = [:]')
    expect(source).toContain(
      'guard let call = speaking.removeValue(forKey: ObjectIdentifier(utterance)) else { return }',
    )
    expect(source).toContain('guard let current = cue, current.token == token else { return }')
    expect(source).toContain('AVSpeechUtteranceDefaultSpeechRate * rate')
    expect(source).toContain('completionCallbackType: .dataPlayedBack')
  })

  it('carries the documented messages', () => {
    for (const message of MESSAGES) expect(source).toContain(message)
    expect(source).toContain('Speech.speak failed: no voice for \\(language)')
  })
})

describe('speech capability on, Wear OS', () => {
  const files = generate('wearos', { speech: true })
  const source = text(files, 'WearSpeechSource.kt')
  const model = text(files, 'WearSpeechModel.kt')

  it('adds the sources, the JVM test and the engine query', () => {
    for (const name of ['WearSpeechPlugin.kt', 'WearSpeechModel.kt', 'WearSpeechSource.kt']) {
      expect(files.some(f => f.path === SRC + name)).toBe(true)
    }
    expect(files.some(f => f.path === `${TESTS}WearSpeechModelTest.kt`)).toBe(true)
    const manifest = text(files, 'AndroidManifest.xml')
    expect(manifest).toContain(
      '  <queries>\n    <intent>\n      <action android:name="android.intent.action.TTS_SERVICE" />\n    </intent>\n  </queries>\n',
    )
    expect(manifest.indexOf('<queries>')).toBeLessThan(manifest.indexOf('<application'))
  })

  it('registers the handler, stops the sound on reload and shuts the engine down', () => {
    expect(text(files, 'WearPlugins.kt')).toContain(
      '  wearjs.shell.WearSpeechPlugin.register(runtime)\n',
    )
    const plugin = text(files, 'WearSpeechPlugin.kt')
    expect(plugin).toContain('val source = WearSpeechSource(runtime.context, runtime::log)')
    expect(plugin).toContain('runtime.onScriptReset { source.reset() }')
    expect(plugin).toContain(
      'runtime.registerPlugin("Speech") { method, argsJson, complete -> source.handle(method, argsJson, complete) }',
    )
    expect(plugin).toContain('runtime.onShutdown(source::shutdown)')
    const runtime = text(files, 'WearRuntime.kt')
    expect(runtime).not.toContain('Speech')
    expect(runtime).not.toContain('speechSource')
    expect(text(files, 'WearDevChannel.kt')).toContain('scriptResetHooks.forEach { it() }')
    expect(source).toContain('tts?.shutdown()')
  })

  it('uses the speech attributes, transient focus that ducks, and static tone tracks', () => {
    expect(source).toContain('.setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)')
    expect(source).toContain('.setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)')
    expect(source).toContain('.setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)')
    expect(source).toContain(
      'AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)',
    )
    expect(source).toContain('audioManager.abandonAudioFocusRequest(focusRequest)')
    expect(source).toContain('.setTransferMode(AudioTrack.MODE_STATIC)')
    expect(source).toContain('.setEncoding(AudioFormat.ENCODING_PCM_16BIT)')
    expect(source).toContain('engine.setSpeechRate(args.rate)')
    expect(source).toContain('PackageManager.FEATURE_AUDIO_OUTPUT')
    expect(model).toContain('const val INIT_TIMEOUT_MS = 15_000L')
    expect(model).toContain('val OUTPUT_TYPES = setOf(2, 8, 26, 27, 30)')
  })

  it('routes every engine callback by utterance id', () => {
    for (const callback of [
      'override fun onDone(utteranceId: String)',
      'override fun onStop(utteranceId: String, interrupted: Boolean)',
      'override fun onError(utteranceId: String, errorCode: Int)',
      'override fun onError(utteranceId: String)',
    ]) {
      expect(source).toContain(callback)
    }
    expect(source).toContain('worker.post { finishSpeech(utteranceId,')
    expect(source).toContain('worker.post { failSpeech(utteranceId,')
    expect(source).toContain('TextToSpeech.QUEUE_FLUSH, Bundle(), id')
  })

  it('carries the same messages as the watchOS shell', () => {
    for (const message of MESSAGES) expect(model).toContain(message)
    // Only Wear OS waits for its engine to start.
    expect(model).toContain('Speech.speak failed: the text-to-speech engine is not ready')
    expect(model).toContain('"Speech.speak failed: no voice for $language"')
  })
})
