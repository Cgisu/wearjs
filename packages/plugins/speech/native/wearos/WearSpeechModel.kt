package wearjs.shell

import org.json.JSONObject

/** The arguments of speak; `language` is null for the watch's language. */
data class SpeakArgs(val text: String, val rate: Float, val language: String?)

/** One sine tone of a cue; `hz` 0 is a rest. */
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

  val NO_ENGINE = WearFailure(WearErrorCode.UNAVAILABLE, "Speech.speak failed: this watch has no text-to-speech engine")
  val NOT_READY = WearFailure(WearErrorCode.UNAVAILABLE, "Speech.speak failed: the text-to-speech engine is not ready")
  val NO_OUTPUT = WearFailure(WearErrorCode.UNAVAILABLE, "Speech.speak failed: no audio output")
  val CUE_NO_OUTPUT = WearFailure(WearErrorCode.UNAVAILABLE, "Speech.playCue failed: no audio output")
  val BAD_TEXT = WearFailure(WearErrorCode.INVALID_ARGUMENT, "Speech.speak text must be from 1 to 500 characters")
  val BAD_TONES = WearFailure(
    WearErrorCode.INVALID_ARGUMENT,
    "Speech.playTones takes 1 to 16 tones, each of 20 to 2000 ms at 0 or 100 to 4000 Hz"
  )

  fun noVoice(language: String): WearFailure =
    WearFailure(WearErrorCode.UNAVAILABLE, "Speech.speak failed: no voice for $language")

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
  fun errorFailure(code: Int, language: String): WearFailure? = when (code) {
    ERROR_OUTPUT -> NO_OUTPUT
    ERROR_NOT_INSTALLED_YET, ERROR_NETWORK, ERROR_NETWORK_TIMEOUT -> noVoice(language)
    else -> null
  }

  /**
   * The rejection of a speak call from the engine's state after the wait:
   * null when ready, no engine after a failed start, not ready when the
   * start took longer than INIT_TIMEOUT_MS.
   */
  fun speakRejection(state: SpeechEngineGate.State): WearFailure? = when (state) {
    SpeechEngineGate.State.READY -> null
    SpeechEngineGate.State.FAILED -> NO_ENGINE
    else -> NOT_READY
  }

  /** isLanguageAvailable answers 0 to 2 when a voice exists, negative when not. */
  fun voiceAvailable(code: Int): Boolean = code >= 0
}

/** Calls that settle exactly once, by key; a key that already settled is ignored. */
class SpeechCalls<K> {
  private val calls = linkedMapOf<K, WearCompletion>()

  val isEmpty: Boolean get() = calls.isEmpty()

  fun add(key: K, complete: WearCompletion) {
    calls[key] = complete
  }

  /** True when the call was still pending and is now settled. */
  fun settle(key: K, result: WearResult): Boolean {
    val complete = calls.remove(key) ?: return false
    complete(result)
    return true
  }

  fun settleAll(result: WearResult) {
    val all = calls.values.toList()
    calls.clear()
    for (complete in all) complete(result)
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
