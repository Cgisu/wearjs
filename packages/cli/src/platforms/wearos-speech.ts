/**
 * Kotlin sources of the Speech plugin on Wear OS, generated into the shell
 * only when `capabilities.speech` is on: the pure model (argument checks,
 * rate, tone limits, PCM synthesis, output devices, messages, the engine's
 * start and the calls that settle once) with its JVM tests, and the source
 * behind the `Speech` handler, on TextToSpeech for speech and AudioTrack for
 * cue tones.
 */

import { SHELL_PACKAGE } from './wearos-kotlin'

/** The model: no Android classes, so it runs in plain JVM tests (org.json only). */
export const wearSpeechModelKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import org.json.JSONObject

/** The arguments of speak; \`language\` is null for the watch's language. */
data class SpeakArgs(val text: String, val rate: Float, val language: String?)

/** One sine tone of a cue; \`hz\` 0 is a rest. */
data class SpeechTone(val hz: Double, val ms: Int)

object WearSpeechModel {
  const val MAX_TEXT_LENGTH = 500
  const val MIN_RATE = 0.5f
  const val MAX_RATE = 2f
  const val MAX_TONES = 16
  const val MIN_TONE_MS = 20
  const val MAX_TONE_MS = 2000
  const val MIN_TONE_HZ = 100.0
  const val MAX_TONE_HZ = 4000.0
  /** Cue tones go up to 4000 Hz, well below half of this rate. */
  const val SAMPLE_RATE = 22050
  const val FADE_MS = 5
  const val AMPLITUDE = 0.6
  /** How long a call waits for the text-to-speech engine to start. */
  const val INIT_TIMEOUT_MS = 15_000L
  /**
   * How long audio focus is kept after the last sound, so a sound that
   * follows at once (a cue and then a speech) does not let other audio come
   * back up in between.
   */
  const val IDLE_RELEASE_MS = 500L
  /** Time after a cue's own length before it counts as played. */
  const val CUE_MARGIN_MS = 150L

  /**
   * AudioDeviceInfo types that play sound to the wearer: TYPE_BUILTIN_SPEAKER
   * (2), TYPE_BLUETOOTH_A2DP (8), TYPE_BLE_HEADSET (26), TYPE_BLE_SPEAKER (27)
   * and TYPE_BLE_BROADCAST (30).
   */
  val OUTPUT_TYPES = setOf(2, 8, 26, 27, 30)

  /** TextToSpeech error codes that decide a rejection; the others end the speech as not completed. */
  const val ERROR_OUTPUT = -5
  const val ERROR_NETWORK = -6
  const val ERROR_NETWORK_TIMEOUT = -7
  const val ERROR_NOT_INSTALLED_YET = -9

  const val NO_ENGINE = "Speech.speak failed: this watch has no text-to-speech engine"
  const val NOT_READY = "Speech.speak failed: the text-to-speech engine is not ready"
  const val NO_OUTPUT = "Speech.speak failed: no audio output"
  const val CUE_NO_OUTPUT = "Speech.playCue failed: no audio output"
  const val BAD_TEXT = "Speech.speak text must be from 1 to 500 characters"
  const val BAD_TONES = "Speech.playTones takes 1 to 16 tones, each of 20 to 2000 ms at 0 or 100 to 4000 Hz"

  fun noVoice(language: String): String = "Speech.speak failed: no voice for $language"

  fun resultJson(completed: Boolean): String = JSONObject().put("completed", completed).toString()

  fun availabilityJson(speech: Boolean, sound: Boolean): String =
    JSONObject().put("speech", speech).put("sound", sound).toString()

  /** The rate for setSpeechRate: 1 is normal, kept from 0.5 to 2. */
  fun rate(value: Double): Float =
    if (value.isNaN()) 1f else value.toFloat().coerceIn(MIN_RATE, MAX_RATE)

  /** null when the text is missing, empty or longer than MAX_TEXT_LENGTH. */
  fun parseSpeak(args: JSONObject): SpeakArgs? {
    val text = args.opt("text") as? String ?: return null
    if (text.isEmpty() || text.length > MAX_TEXT_LENGTH) return null
    val language = (args.opt("language") as? String)?.takeIf { it.isNotBlank() }
    return SpeakArgs(text, rate(args.optDouble("rate", 1.0)), language)
  }

  /** The tones of a playTones call, or null when they break the limits. */
  fun parseTones(args: JSONObject): List<SpeechTone>? {
    val list = args.optJSONArray("tones") ?: return null
    if (list.length() < 1 || list.length() > MAX_TONES) return null
    val tones = mutableListOf<SpeechTone>()
    for (index in 0 until list.length()) {
      val tone = list.optJSONObject(index) ?: return null
      val hz = tone.optDouble("hz", Double.NaN)
      val msValue = tone.optDouble("ms", Double.NaN)
      if (hz.isNaN() || msValue.isNaN() || hz.isInfinite() || msValue.isInfinite()) return null
      val ms = Math.round(msValue).toInt()
      if (ms < MIN_TONE_MS || ms > MAX_TONE_MS) return null
      if (hz != 0.0 && (hz < MIN_TONE_HZ || hz > MAX_TONE_HZ)) return null
      tones.add(SpeechTone(hz, ms))
    }
    return tones
  }

  fun framesOf(tone: SpeechTone, sampleRate: Int = SAMPLE_RATE): Int = (sampleRate.toLong() * tone.ms / 1000).toInt()

  fun durationMs(tones: List<SpeechTone>): Long = tones.sumOf { it.ms.toLong() }

  /**
   * 16-bit mono PCM with every tone in turn. Each tone fades in and out over
   * FADE_MS so it starts and ends without a click; a rest is silence.
   */
  fun pcm(tones: List<SpeechTone>, sampleRate: Int = SAMPLE_RATE): ShortArray {
    val out = ShortArray(tones.sumOf { framesOf(it, sampleRate) })
    val fade = maxOf(1, sampleRate * FADE_MS / 1000)
    var offset = 0
    for (tone in tones) {
      val count = framesOf(tone, sampleRate)
      if (tone.hz != 0.0) {
        for (i in 0 until count) {
          val edge = minOf(1.0, minOf(i, count - 1 - i).toDouble() / fade)
          val sample = Math.sin(2 * Math.PI * tone.hz * i / sampleRate) * AMPLITUDE * edge
          out[offset + i] = (sample * Short.MAX_VALUE).toInt().toShort()
        }
      }
      offset += count
    }
    return out
  }

  /** Sound needs the audio output feature and a device that reaches the wearer. */
  fun hasOutput(feature: Boolean, deviceTypes: List<Int>): Boolean =
    feature && deviceTypes.any { it in OUTPUT_TYPES }

  /** The rejection for an engine error, or null when the speech ends as not completed. */
  fun errorMessage(code: Int, language: String): String? = when (code) {
    ERROR_OUTPUT -> NO_OUTPUT
    ERROR_NOT_INSTALLED_YET, ERROR_NETWORK, ERROR_NETWORK_TIMEOUT -> noVoice(language)
    else -> null
  }

  /**
   * The rejection of a speak call from the engine's state after the wait:
   * null when ready, no engine after a failed start, not ready when the
   * start took longer than INIT_TIMEOUT_MS.
   */
  fun speakRejection(state: SpeechEngineGate.State): String? = when (state) {
    SpeechEngineGate.State.READY -> null
    SpeechEngineGate.State.FAILED -> NO_ENGINE
    else -> NOT_READY
  }

  /** isLanguageAvailable answers 0 to 2 when a voice exists, negative when not. */
  fun voiceAvailable(code: Int): Boolean = code >= 0
}

/** Calls that settle exactly once, by key; a key that already settled is ignored. */
class SpeechCalls<K> {
  private val calls = linkedMapOf<K, (String?, String?) -> Unit>()

  val isEmpty: Boolean get() = calls.isEmpty()

  fun add(key: K, complete: (String?, String?) -> Unit) {
    calls[key] = complete
  }

  /** True when the call was still pending and is now settled. */
  fun settle(key: K, result: String?, error: String?): Boolean {
    val complete = calls.remove(key) ?: return false
    complete(result, error)
    return true
  }

  fun settleAll(result: String?, error: String?) {
    val all = calls.values.toList()
    calls.clear()
    for (complete in all) complete(result, error)
  }
}

/**
 * The start of the text-to-speech engine and the calls that wait for it. A
 * waiter whose time runs out hears STARTING; the start goes on, so a late
 * success leaves the engine ready for the next call. After a failure the
 * next call starts the engine again.
 */
class SpeechEngineGate {
  enum class State { IDLE, STARTING, READY, FAILED }

  var state = State.IDLE
    private set
  private val waiters = linkedMapOf<Int, (State) -> Unit>()
  private var nextToken = 0

  /** True when the caller must create the engine now; the state is then STARTING. */
  fun needsStart(): Boolean {
    if (state != State.IDLE && state != State.FAILED) return false
    state = State.STARTING
    return true
  }

  /**
   * Calls [waiter] at once when the engine is ready or failed; otherwise keeps
   * it and returns the token to pass to [timeout].
   */
  fun await(waiter: (State) -> Unit): Int? {
    if (state == State.READY || state == State.FAILED) {
      waiter(state)
      return null
    }
    val token = nextToken++
    waiters[token] = waiter
    return token
  }

  fun onInit(success: Boolean) {
    state = if (success) State.READY else State.FAILED
    val all = waiters.values.toList()
    waiters.clear()
    for (waiter in all) waiter(state)
  }

  fun timeout(token: Int) {
    waiters.remove(token)?.invoke(State.STARTING)
  }

  /** Forgets the waiters without calling them: their script is gone. */
  fun dropWaiters() {
    waiters.clear()
  }

  /** The engine was shut down; the next call starts it again. */
  fun reset() {
    waiters.clear()
    state = State.IDLE
  }
}
`

export const wearSpeechModelTestKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WearSpeechModelTest {

  private fun json(text: String) = JSONObject(text)

  @Test
  fun speechArgumentsAreReadWithTheRateKeptInRange() {
    assertEquals(SpeakArgs("Go", 1f, null), WearSpeechModel.parseSpeak(json("{\\"text\\":\\"Go\\"}")))
    assertEquals(
      SpeakArgs("Go", 1.5f, "de-DE"),
      WearSpeechModel.parseSpeak(json("{\\"text\\":\\"Go\\",\\"rate\\":1.5,\\"language\\":\\"de-DE\\"}")),
    )
    assertEquals(0.5f, WearSpeechModel.rate(0.1), 0f)
    assertEquals(2f, WearSpeechModel.rate(9.0), 0f)
    assertEquals(1f, WearSpeechModel.rate(Double.NaN), 0f)
    assertNull(WearSpeechModel.parseSpeak(json("{\\"text\\":\\"\\"}")))
    assertNull(WearSpeechModel.parseSpeak(json("{\\"text\\":3}")))
    assertNull(WearSpeechModel.parseSpeak(JSONObject().put("text", "x".repeat(501))))
    assertEquals(500, WearSpeechModel.parseSpeak(JSONObject().put("text", "x".repeat(500)))!!.text.length)
  }

  @Test
  fun tonesAreCheckedAgainstTheLimits() {
    val tones = WearSpeechModel.parseTones(json("{\\"tones\\":[{\\"hz\\":880,\\"ms\\":100},{\\"hz\\":0,\\"ms\\":20}]}"))
    assertEquals(listOf(SpeechTone(880.0, 100), SpeechTone(0.0, 20)), tones)
    fun rejected(list: String) = assertNull(WearSpeechModel.parseTones(json("{\\"tones\\":$list}")))
    rejected("[]")
    rejected("[" + List(17) { "{\\"hz\\":440,\\"ms\\":20}" }.joinToString(",") + "]")
    rejected("[{\\"hz\\":440,\\"ms\\":19}]")
    rejected("[{\\"hz\\":440,\\"ms\\":2001}]")
    rejected("[{\\"hz\\":99,\\"ms\\":100}]")
    rejected("[{\\"hz\\":4001,\\"ms\\":100}]")
    rejected("[{\\"hz\\":440}]")
    rejected("[3]")
    assertNull(WearSpeechModel.parseTones(JSONObject()))
    assertEquals(16, WearSpeechModel.parseTones(json("{\\"tones\\":[" + List(16) { "{\\"hz\\":4000,\\"ms\\":2000}" }.joinToString(",") + "]}"))!!.size)
  }

  @Test
  fun thePcmHasOneSamplePerFrameAndFadesAtTheEdges() {
    val tones = listOf(SpeechTone(880.0, 100), SpeechTone(0.0, 40), SpeechTone(1320.0, 260))
    val pcm = WearSpeechModel.pcm(tones)
    assertEquals(2205 + 882 + 5733, pcm.size)
    assertEquals(400L, WearSpeechModel.durationMs(tones))
    // Each tone starts and ends at zero, and a rest is silence.
    assertEquals(0, pcm[0].toInt())
    assertEquals(0, pcm[2204].toInt())
    assertArrayEquals(ShortArray(882), pcm.copyOfRange(2205, 2205 + 882))
    val peak = pcm.maxOf { Math.abs(it.toInt()) }
    assertTrue(peak > 15000)
    assertTrue(peak <= (0.6 * Short.MAX_VALUE).toInt())
    assertEquals(441, WearSpeechModel.pcm(listOf(SpeechTone(440.0, 10)), 44100).size)
  }

  @Test
  fun soundNeedsTheFeatureAndAnOutputThatReachesTheWearer() {
    assertEquals(android.media.AudioDeviceInfo.TYPE_BUILTIN_SPEAKER, 2)
    assertEquals(android.media.AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, 8)
    assertEquals(android.media.AudioDeviceInfo.TYPE_BLE_HEADSET, 26)
    assertEquals(android.media.AudioDeviceInfo.TYPE_BLE_SPEAKER, 27)
    assertEquals(android.media.AudioDeviceInfo.TYPE_BLE_BROADCAST, 30)
    assertTrue(WearSpeechModel.hasOutput(true, listOf(2)))
    assertTrue(WearSpeechModel.hasOutput(true, listOf(15, 26)))
    assertFalse(WearSpeechModel.hasOutput(false, listOf(2)))
    // A telephony or USB device does not reach the wearer.
    assertFalse(WearSpeechModel.hasOutput(true, listOf(18, 22)))
    assertFalse(WearSpeechModel.hasOutput(true, emptyList()))
  }

  @Test
  fun theMessagesAreTheDocumentedOnes() {
    assertEquals("Speech.speak failed: this watch has no text-to-speech engine", WearSpeechModel.NO_ENGINE)
    assertEquals("Speech.speak failed: no voice for fr-CA", WearSpeechModel.noVoice("fr-CA"))
    assertEquals("Speech.speak failed: the text-to-speech engine is not ready", WearSpeechModel.NOT_READY)
    assertEquals("Speech.speak failed: no audio output", WearSpeechModel.NO_OUTPUT)
    assertEquals("Speech.playCue failed: no audio output", WearSpeechModel.CUE_NO_OUTPUT)
    assertTrue(JSONObject(WearSpeechModel.resultJson(true)).getBoolean("completed"))
    assertFalse(JSONObject(WearSpeechModel.resultJson(false)).getBoolean("completed"))
    val availability = JSONObject(WearSpeechModel.availabilityJson(true, false))
    assertTrue(availability.getBoolean("speech"))
    assertFalse(availability.getBoolean("sound"))
  }

  @Test
  fun engineErrorsMapToTheirRejections() {
    assertEquals(android.speech.tts.TextToSpeech.ERROR_OUTPUT, WearSpeechModel.ERROR_OUTPUT)
    assertEquals(android.speech.tts.TextToSpeech.ERROR_NETWORK, WearSpeechModel.ERROR_NETWORK)
    assertEquals(android.speech.tts.TextToSpeech.ERROR_NETWORK_TIMEOUT, WearSpeechModel.ERROR_NETWORK_TIMEOUT)
    assertEquals(android.speech.tts.TextToSpeech.ERROR_NOT_INSTALLED_YET, WearSpeechModel.ERROR_NOT_INSTALLED_YET)
    assertEquals(WearSpeechModel.NO_OUTPUT, WearSpeechModel.errorMessage(-5, "en-US"))
    assertEquals("Speech.speak failed: no voice for en-US", WearSpeechModel.errorMessage(-9, "en-US"))
    assertNull(WearSpeechModel.errorMessage(android.speech.tts.TextToSpeech.ERROR_SYNTHESIS, "en-US"))
    assertTrue(WearSpeechModel.voiceAvailable(android.speech.tts.TextToSpeech.LANG_COUNTRY_AVAILABLE))
    assertFalse(WearSpeechModel.voiceAvailable(android.speech.tts.TextToSpeech.LANG_MISSING_DATA))
    assertFalse(WearSpeechModel.voiceAvailable(android.speech.tts.TextToSpeech.LANG_NOT_SUPPORTED))
  }

  @Test
  fun everyCallSettlesOnceByItsUtteranceId() {
    val calls = SpeechCalls<String>()
    val answers = mutableListOf<String>()
    calls.add("u1") { result, _ -> answers.add("u1 $result") }
    // A new speech interrupts the first, which settles at once as not completed.
    calls.settleAll(WearSpeechModel.resultJson(false), null)
    calls.add("u2") { result, _ -> answers.add("u2 $result") }
    // The engine's late onStop for u1 finds nothing; u2 is untouched.
    assertFalse(calls.settle("u1", WearSpeechModel.resultJson(false), null))
    assertFalse(calls.isEmpty)
    assertTrue(calls.settle("u2", WearSpeechModel.resultJson(true), null))
    assertFalse(calls.settle("u2", WearSpeechModel.resultJson(true), null))
    assertTrue(calls.isEmpty)
    assertEquals(listOf("u1 {\\"completed\\":false}", "u2 {\\"completed\\":true}"), answers)
  }

  @Test
  fun aCallThatWaitsTooLongForTheEngineHearsNotReady() {
    val gate = SpeechEngineGate()
    assertTrue(gate.needsStart())
    assertFalse(gate.needsStart())
    val heard = mutableListOf<String?>()
    val token = gate.await { heard.add(WearSpeechModel.speakRejection(it)) }!!
    gate.timeout(token)
    assertEquals(listOf("Speech.speak failed: the text-to-speech engine is not ready"), heard)
    // A second timeout of the same call does nothing.
    gate.timeout(token)
    assertEquals(1, heard.size)
  }

  @Test
  fun aLateStartLeavesTheEngineReady() {
    val gate = SpeechEngineGate()
    gate.needsStart()
    val first = gate.await {}!!
    gate.timeout(first)
    val heard = mutableListOf<SpeechEngineGate.State>()
    gate.await { heard.add(it) }
    gate.onInit(true)
    assertEquals(listOf(SpeechEngineGate.State.READY), heard)
    assertFalse(gate.needsStart())
    assertNull(gate.await { heard.add(it) })
    assertEquals(SpeechEngineGate.State.READY, heard.last())
  }

  @Test
  fun aFailedStartIsTriedAgainByTheNextCall() {
    val gate = SpeechEngineGate()
    gate.needsStart()
    val heard = mutableListOf<SpeechEngineGate.State>()
    gate.await { heard.add(it) }
    gate.onInit(false)
    assertEquals(listOf(SpeechEngineGate.State.FAILED), heard)
    assertEquals(WearSpeechModel.NO_ENGINE, WearSpeechModel.speakRejection(heard[0]))
    assertNull(WearSpeechModel.speakRejection(SpeechEngineGate.State.READY))
    assertTrue(gate.needsStart())
    assertEquals(SpeechEngineGate.State.STARTING, gate.state)
  }

  @Test
  fun waitersOfAReplacedScriptAreDropped() {
    val gate = SpeechEngineGate()
    gate.needsStart()
    val heard = mutableListOf<SpeechEngineGate.State>()
    gate.await { heard.add(it) }
    gate.dropWaiters()
    gate.onInit(true)
    assertTrue(heard.isEmpty())
    gate.reset()
    assertEquals(SpeechEngineGate.State.IDLE, gate.state)
  }
}
`

/** The source behind the `Speech` handler: TextToSpeech, AudioTrack tones and audio focus. */
export const wearSpeechKt = (packageName: string = SHELL_PACKAGE): string => `package ${packageName}

import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import java.util.Locale
import org.json.JSONObject

/**
 * The Speech plugin: TextToSpeech for speech and AudioTrack for cue tones.
 * Every call and every callback of the engine runs on one handler thread, so
 * the state needs no locks. A speech is keyed by its utterance id: a new
 * speech or stop settles the earlier one at once as not completed, and the
 * engine's late onStop, onDone or onError for it finds nothing to settle. A
 * cue is keyed by a token in the same way. Audio focus (transient, letting
 * other audio duck) is held while something plays and given back shortly
 * after the last sound ends.
 */
class WearSpeechSource(
  private val context: Context,
  private val log: (String) -> Unit,
) {
  private val thread = HandlerThread("wear-speech").also { it.start() }
  private val worker = Handler(thread.looper)
  private val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager

  private val speechAttributes = AudioAttributes.Builder()
    .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
    .build()
  private val toneAttributes = AudioAttributes.Builder()
    .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
    .build()
  private val focusRequest = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
    .setAudioAttributes(speechAttributes)
    .build()

  private var tts: TextToSpeech? = null
  private val gate = SpeechEngineGate()
  private val speeches = SpeechCalls<String>()
  /** The language tag of the speech in progress, for the message of an engine error. */
  private var speechLanguage = ""
  private var nextUtterance = 0

  private class Cue(val token: Int, val track: AudioTrack, val complete: (String?, String?) -> Unit)

  private var cue: Cue? = null
  private var nextToken = 0
  private var focused = false
  private var release: Runnable? = null
  private var stopped = false

  private val progress = object : UtteranceProgressListener() {
    override fun onStart(utteranceId: String) {}

    override fun onDone(utteranceId: String) {
      worker.post { finishSpeech(utteranceId, WearSpeechModel.resultJson(true), null) }
    }

    override fun onStop(utteranceId: String, interrupted: Boolean) {
      worker.post { finishSpeech(utteranceId, WearSpeechModel.resultJson(false), null) }
    }

    override fun onError(utteranceId: String, errorCode: Int) {
      worker.post { failSpeech(utteranceId, errorCode) }
    }

    @Deprecated("Deprecated in Java")
    override fun onError(utteranceId: String) {
      worker.post { failSpeech(utteranceId, TextToSpeech.ERROR) }
    }
  }

  fun handle(method: String, argsJson: String, complete: (String?, String?) -> Unit) {
    val args = try { JSONObject(argsJson) } catch (e: Exception) { JSONObject() }
    worker.post {
      if (stopped) {
        complete(null, "Speech.$method failed: the app is closing")
        return@post
      }
      when (method) {
        "getAvailability" -> withEngine { state ->
          complete(WearSpeechModel.availabilityJson(state == SpeechEngineGate.State.READY, hasOutput()), null)
        }
        "speak" -> {
          val parsed = WearSpeechModel.parseSpeak(args)
          if (parsed == null) {
            complete(null, WearSpeechModel.BAD_TEXT)
          } else {
            withEngine { state ->
              val rejection = WearSpeechModel.speakRejection(state)
              if (rejection == null) speak(parsed, complete) else complete(null, rejection)
            }
          }
        }
        "stop" -> {
          stopAll()
          complete(null, null)
        }
        "playTones" -> playTones(args, complete)
        else -> complete(null, "Speech.$method is not supported")
      }
    }
  }

  /** A development reload replaced the script: what the old one started stops. */
  fun reset() {
    worker.post {
      // Calls still waiting for the engine belong to the old script.
      gate.dropWaiters()
      stopAll()
    }
  }

  /** Releases the engine, the track and the thread; for an activity that is going away. */
  fun shutdown() {
    worker.post {
      stopped = true
      gate.reset()
      stopAll()
      tts?.shutdown()
      tts = null
      release?.let { worker.removeCallbacks(it) }
      release = null
      if (focused) {
        audioManager.abandonAudioFocusRequest(focusRequest)
        focused = false
      }
      thread.quitSafely()
    }
  }

  private fun stopAll() {
    tts?.stop()
    speeches.settleAll(WearSpeechModel.resultJson(false), null)
    stopCue()
    releaseWhenIdle()
  }

  // ---- engine ----

  /** Runs [then] once the engine has started or failed, or with STARTING after INIT_TIMEOUT_MS. */
  private fun withEngine(then: (SpeechEngineGate.State) -> Unit) {
    if (gate.needsStart()) {
      tts?.shutdown()
      // onInit arrives on the main thread, possibly before the constructor returns.
      tts = TextToSpeech(context) { status -> worker.post { onInit(status) } }
    }
    val token = gate.await(then) ?: return
    worker.postDelayed({ gate.timeout(token) }, WearSpeechModel.INIT_TIMEOUT_MS)
  }

  private fun onInit(status: Int) {
    val engine = tts
    if (status == TextToSpeech.SUCCESS && engine != null) {
      engine.setAudioAttributes(speechAttributes)
      engine.setOnUtteranceProgressListener(progress)
      gate.onInit(true)
    } else {
      log("Speech: the text-to-speech engine did not start ($status)")
      gate.onInit(false)
    }
  }

  // ---- output and focus ----

  private fun hasOutput(): Boolean {
    val feature = context.packageManager.hasSystemFeature(PackageManager.FEATURE_AUDIO_OUTPUT)
    val types = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS).map { it.type }
    return WearSpeechModel.hasOutput(feature, types)
  }

  private val idle: Boolean get() = speeches.isEmpty && cue == null

  private fun gainFocus() {
    release?.let { worker.removeCallbacks(it) }
    release = null
    if (focused) return
    focused = audioManager.requestAudioFocus(focusRequest) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
    // Without focus the sound still plays; other audio is then not lowered.
    if (!focused) log("Speech: audio focus was not granted")
  }

  /** Gives focus back a moment after the last sound, unless another one starts first. */
  private fun releaseWhenIdle() {
    if (!focused || !idle) return
    release?.let { worker.removeCallbacks(it) }
    val work = Runnable {
      release = null
      if (focused && idle) {
        audioManager.abandonAudioFocusRequest(focusRequest)
        focused = false
      }
    }
    release = work
    worker.postDelayed(work, WearSpeechModel.IDLE_RELEASE_MS)
  }

  // ---- speech ----

  private fun speak(args: SpeakArgs, complete: (String?, String?) -> Unit) {
    val engine = tts
    if (engine == null) {
      complete(null, WearSpeechModel.NOT_READY)
      return
    }
    if (!hasOutput()) {
      complete(null, WearSpeechModel.NO_OUTPUT)
      return
    }
    // The engine is shared: language and rate are set for every speech.
    val language = args.language
    if (language != null) {
      val locale = Locale.forLanguageTag(language)
      if (!WearSpeechModel.voiceAvailable(engine.isLanguageAvailable(locale))) {
        complete(null, WearSpeechModel.noVoice(language))
        return
      }
      engine.setLanguage(locale)
      speechLanguage = language
    } else {
      val locale = Locale.getDefault()
      if (!WearSpeechModel.voiceAvailable(engine.setLanguage(locale))) {
        engine.defaultVoice?.let { engine.setVoice(it) }
      }
      speechLanguage = locale.toLanguageTag()
    }
    engine.setSpeechRate(args.rate)
    // The speech it replaces settles now; QUEUE_FLUSH stops it, and focus stays held between them.
    speeches.settleAll(WearSpeechModel.resultJson(false), null)
    gainFocus()
    val id = "wear-speech-\${nextUtterance++}"
    speeches.add(id, complete)
    if (engine.speak(args.text, TextToSpeech.QUEUE_FLUSH, Bundle(), id) != TextToSpeech.SUCCESS) {
      speeches.settle(id, null, WearSpeechModel.NOT_READY)
      releaseWhenIdle()
    }
  }

  private fun finishSpeech(id: String, result: String?, error: String?) {
    if (speeches.settle(id, result, error)) releaseWhenIdle()
  }

  private fun failSpeech(id: String, code: Int) {
    val message = WearSpeechModel.errorMessage(code, speechLanguage)
    if (message == null) {
      log("Speech: the text-to-speech engine stopped with error $code")
      finishSpeech(id, WearSpeechModel.resultJson(false), null)
    } else {
      finishSpeech(id, null, message)
    }
  }

  // ---- cues ----

  private fun playTones(args: JSONObject, complete: (String?, String?) -> Unit) {
    val tones = WearSpeechModel.parseTones(args)
    if (tones == null) {
      complete(null, WearSpeechModel.BAD_TONES)
      return
    }
    if (!hasOutput()) {
      complete(null, WearSpeechModel.CUE_NO_OUTPUT)
      return
    }
    // A new cue replaces the one playing, which settles now.
    stopCue()
    val pcm = WearSpeechModel.pcm(tones)
    val track = try {
      AudioTrack.Builder()
        .setAudioAttributes(toneAttributes)
        .setAudioFormat(
          AudioFormat.Builder()
            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setSampleRate(WearSpeechModel.SAMPLE_RATE)
            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
            .build(),
        )
        .setTransferMode(AudioTrack.MODE_STATIC)
        .setBufferSizeInBytes(pcm.size * 2)
        .build()
    } catch (e: Exception) {
      log("Speech: no tone track: \${e.message}")
      complete(null, WearSpeechModel.CUE_NO_OUTPUT)
      releaseWhenIdle()
      return
    }
    if (track.write(pcm, 0, pcm.size) != pcm.size) {
      track.release()
      complete(null, WearSpeechModel.CUE_NO_OUTPUT)
      releaseWhenIdle()
      return
    }
    gainFocus()
    val token = nextToken++
    cue = Cue(token, track, complete)
    try {
      track.play()
    } catch (e: IllegalStateException) {
      cue = null
      track.release()
      complete(null, WearSpeechModel.CUE_NO_OUTPUT)
      releaseWhenIdle()
      return
    }
    // A static track plays its buffer once; the cue has played after its length.
    worker.postDelayed(
      { finishCue(token) },
      WearSpeechModel.durationMs(tones) + WearSpeechModel.CUE_MARGIN_MS,
    )
  }

  private fun finishCue(token: Int) {
    val current = cue ?: return
    if (current.token != token) return
    cue = null
    endTrack(current.track)
    current.complete(null, null)
    releaseWhenIdle()
  }

  private fun stopCue() {
    val current = cue ?: return
    cue = null
    endTrack(current.track)
    current.complete(null, null)
  }

  private fun endTrack(track: AudioTrack) {
    try {
      track.stop()
    } catch (e: IllegalStateException) {
      // Already stopped.
    }
    track.release()
  }
}
`
