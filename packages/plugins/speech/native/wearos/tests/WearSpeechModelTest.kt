package wearjs.shell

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
    assertEquals(SpeakArgs("Go", 1f, null), WearSpeechModel.parseSpeak(json("{\"text\":\"Go\"}")))
    assertEquals(
      SpeakArgs("Go", 1.5f, "de-DE"),
      WearSpeechModel.parseSpeak(json("{\"text\":\"Go\",\"rate\":1.5,\"language\":\"de-DE\"}")),
    )
    assertEquals(0.5f, WearSpeechModel.rate(0.1), 0f)
    assertEquals(2f, WearSpeechModel.rate(9.0), 0f)
    assertEquals(1f, WearSpeechModel.rate(Double.NaN), 0f)
    assertNull(WearSpeechModel.parseSpeak(json("{\"text\":\"\"}")))
    assertNull(WearSpeechModel.parseSpeak(json("{\"text\":3}")))
    assertNull(WearSpeechModel.parseSpeak(JSONObject().put("text", "x".repeat(501))))
    assertEquals(500, WearSpeechModel.parseSpeak(JSONObject().put("text", "x".repeat(500)))!!.text.length)
  }

  @Test
  fun tonesAreCheckedAgainstTheLimits() {
    val tones = WearSpeechModel.parseTones(json("{\"tones\":[{\"hz\":880,\"ms\":100},{\"hz\":0,\"ms\":20}]}"))
    assertEquals(listOf(SpeechTone(880.0, 100), SpeechTone(0.0, 20)), tones)
    fun rejected(list: String) = assertNull(WearSpeechModel.parseTones(json("{\"tones\":$list}")))
    rejected("[]")
    rejected("[" + List(17) { "{\"hz\":440,\"ms\":20}" }.joinToString(",") + "]")
    rejected("[{\"hz\":440,\"ms\":19}]")
    rejected("[{\"hz\":440,\"ms\":2001}]")
    rejected("[{\"hz\":99,\"ms\":100}]")
    rejected("[{\"hz\":4001,\"ms\":100}]")
    rejected("[{\"hz\":440}]")
    rejected("[3]")
    assertNull(WearSpeechModel.parseTones(JSONObject()))
    assertEquals(16, WearSpeechModel.parseTones(json("{\"tones\":[" + List(16) { "{\"hz\":4000,\"ms\":2000}" }.joinToString(",") + "]}"))!!.size)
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
    val unavailable = WearErrorCode.UNAVAILABLE
    assertEquals(
      WearFailure(unavailable, "Speech.speak failed: this watch has no text-to-speech engine"),
      WearSpeechModel.NO_ENGINE,
    )
    assertEquals(WearFailure(unavailable, "Speech.speak failed: no voice for fr-CA"), WearSpeechModel.noVoice("fr-CA"))
    assertEquals(
      WearFailure(unavailable, "Speech.speak failed: the text-to-speech engine is not ready"),
      WearSpeechModel.NOT_READY,
    )
    assertEquals(WearFailure(unavailable, "Speech.speak failed: no audio output"), WearSpeechModel.NO_OUTPUT)
    assertEquals(WearFailure(unavailable, "Speech.playCue failed: no audio output"), WearSpeechModel.CUE_NO_OUTPUT)
    assertEquals(
      WearFailure(WearErrorCode.INVALID_ARGUMENT, "Speech.speak text must be from 1 to 500 characters"),
      WearSpeechModel.BAD_TEXT,
    )
    assertEquals(WearErrorCode.INVALID_ARGUMENT, WearSpeechModel.BAD_TONES.code)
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
    assertEquals(WearSpeechModel.NO_OUTPUT, WearSpeechModel.errorFailure(-5, "en-US"))
    assertEquals(
      WearFailure(WearErrorCode.UNAVAILABLE, "Speech.speak failed: no voice for en-US"),
      WearSpeechModel.errorFailure(-9, "en-US"),
    )
    assertNull(WearSpeechModel.errorFailure(android.speech.tts.TextToSpeech.ERROR_SYNTHESIS, "en-US"))
    assertTrue(WearSpeechModel.voiceAvailable(android.speech.tts.TextToSpeech.LANG_COUNTRY_AVAILABLE))
    assertFalse(WearSpeechModel.voiceAvailable(android.speech.tts.TextToSpeech.LANG_MISSING_DATA))
    assertFalse(WearSpeechModel.voiceAvailable(android.speech.tts.TextToSpeech.LANG_NOT_SUPPORTED))
  }

  @Test
  fun everyCallSettlesOnceByItsUtteranceId() {
    val calls = SpeechCalls<String>()
    val answers = mutableListOf<String>()
    val text = { result: WearResult -> (result as WearResult.Success).json }
    calls.add("u1") { result -> answers.add("u1 ${text(result)}") }
    // A new speech interrupts the first, which settles at once as not completed.
    calls.settleAll(WearResult.json(WearSpeechModel.resultJson(false)))
    calls.add("u2") { result -> answers.add("u2 ${text(result)}") }
    // The engine's late onStop for u1 finds nothing; u2 is untouched.
    assertFalse(calls.settle("u1", WearResult.json(WearSpeechModel.resultJson(false))))
    assertFalse(calls.isEmpty)
    assertTrue(calls.settle("u2", WearResult.json(WearSpeechModel.resultJson(true))))
    assertFalse(calls.settle("u2", WearResult.json(WearSpeechModel.resultJson(true))))
    assertTrue(calls.isEmpty)
    assertEquals(listOf("u1 {\"completed\":false}", "u2 {\"completed\":true}"), answers)
  }

  @Test
  fun aCallThatWaitsTooLongForTheEngineHearsNotReady() {
    val gate = SpeechEngineGate()
    assertTrue(gate.needsStart())
    assertFalse(gate.needsStart())
    val heard = mutableListOf<WearFailure?>()
    val token = gate.await { heard.add(WearSpeechModel.speakRejection(it)) }!!
    gate.timeout(token)
    assertEquals(listOf(WearSpeechModel.NOT_READY), heard)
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
