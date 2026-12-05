package wearjs.shell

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

  private class Cue(val token: Int, val track: AudioTrack, val complete: WearCompletion)

  private var cue: Cue? = null
  private var nextToken = 0
  private var focused = false
  private var release: Runnable? = null
  private var stopped = false

  private val progress = object : UtteranceProgressListener() {
    override fun onStart(utteranceId: String) {}

    override fun onDone(utteranceId: String) {
      worker.post { finishSpeech(utteranceId, WearResult.json(WearSpeechModel.resultJson(true))) }
    }

    override fun onStop(utteranceId: String, interrupted: Boolean) {
      worker.post { finishSpeech(utteranceId, WearResult.json(WearSpeechModel.resultJson(false))) }
    }

    override fun onError(utteranceId: String, errorCode: Int) {
      worker.post { failSpeech(utteranceId, errorCode) }
    }

    @Deprecated("Deprecated in Java")
    override fun onError(utteranceId: String) {
      worker.post { failSpeech(utteranceId, TextToSpeech.ERROR) }
    }
  }

  fun handle(method: String, argsJson: String, complete: WearCompletion) {
    val args = try { JSONObject(argsJson) } catch (e: Exception) { JSONObject() }
    worker.post {
      if (stopped) {
        complete(WearResult.fail(WearErrorCode.NATIVE_ERROR, "Speech.$method failed: the app is closing"))
        return@post
      }
      when (method) {
        "getAvailability" -> withEngine { state ->
          complete(WearResult.json(WearSpeechModel.availabilityJson(state == SpeechEngineGate.State.READY, hasOutput())))
        }
        "speak" -> {
          val parsed = WearSpeechModel.parseSpeak(args)
          if (parsed == null) {
            complete(WearResult.Failure(WearSpeechModel.BAD_TEXT))
          } else {
            withEngine { state ->
              val rejection = WearSpeechModel.speakRejection(state)
              if (rejection == null) speak(parsed, complete) else complete(WearResult.Failure(rejection))
            }
          }
        }
        "stop" -> {
          stopAll()
          complete(WearResult.ok)
        }
        "playTones" -> playTones(args, complete)
        else -> complete(WearResult.fail(WearErrorCode.NOT_IMPLEMENTED, "Speech.$method is not supported"))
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
    speeches.settleAll(WearResult.json(WearSpeechModel.resultJson(false)))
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

  private fun speak(args: SpeakArgs, complete: WearCompletion) {
    val engine = tts
    if (engine == null) {
      complete(WearResult.Failure(WearSpeechModel.NOT_READY))
      return
    }
    if (!hasOutput()) {
      complete(WearResult.Failure(WearSpeechModel.NO_OUTPUT))
      return
    }
    // The engine is shared: language and rate are set for every speech.
    val language = args.language
    if (language != null) {
      val locale = Locale.forLanguageTag(language)
      if (!WearSpeechModel.voiceAvailable(engine.isLanguageAvailable(locale))) {
        complete(WearResult.Failure(WearSpeechModel.noVoice(language)))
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
    speeches.settleAll(WearResult.json(WearSpeechModel.resultJson(false)))
    gainFocus()
    val id = "wear-speech-${nextUtterance++}"
    speeches.add(id, complete)
    if (engine.speak(args.text, TextToSpeech.QUEUE_FLUSH, Bundle(), id) != TextToSpeech.SUCCESS) {
      speeches.settle(id, WearResult.Failure(WearSpeechModel.NOT_READY))
      releaseWhenIdle()
    }
  }

  private fun finishSpeech(id: String, result: WearResult) {
    if (speeches.settle(id, result)) releaseWhenIdle()
  }

  private fun failSpeech(id: String, code: Int) {
    val failure = WearSpeechModel.errorFailure(code, speechLanguage)
    if (failure == null) {
      log("Speech: the text-to-speech engine stopped with error $code")
      finishSpeech(id, WearResult.json(WearSpeechModel.resultJson(false)))
    } else {
      finishSpeech(id, WearResult.Failure(failure))
    }
  }

  // ---- cues ----

  private fun playTones(args: JSONObject, complete: WearCompletion) {
    val tones = WearSpeechModel.parseTones(args)
    if (tones == null) {
      complete(WearResult.Failure(WearSpeechModel.BAD_TONES))
      return
    }
    if (!hasOutput()) {
      complete(WearResult.Failure(WearSpeechModel.CUE_NO_OUTPUT))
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
      log("Speech: no tone track: ${e.message}")
      complete(WearResult.Failure(WearSpeechModel.CUE_NO_OUTPUT))
      releaseWhenIdle()
      return
    }
    if (track.write(pcm, 0, pcm.size) != pcm.size) {
      track.release()
      complete(WearResult.Failure(WearSpeechModel.CUE_NO_OUTPUT))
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
      complete(WearResult.Failure(WearSpeechModel.CUE_NO_OUTPUT))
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
    current.complete(WearResult.ok)
    releaseWhenIdle()
  }

  private fun stopCue() {
    val current = cue ?: return
    cue = null
    endTrack(current.track)
    current.complete(WearResult.ok)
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
