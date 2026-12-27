package wearjs.shell

import java.io.File
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WearSessionModelTest {

  @Test
  fun aCountdownReportsTheTimeLeftAndWhenItIsOver() {
    val state = WearSessionState("Breathe", 1_000, 61_000)
    assertTrue(state.isCountdown)
    assertEquals(60_000L, state.remainingMs(1_000))
    assertEquals(0L, state.remainingMs(70_000))
    assertFalse(state.isOver(60_999))
    assertTrue(state.isOver(61_000))
  }

  @Test
  fun elapsedTimeHasNoEnd() {
    val state = WearSessionState("Stretch", 1_000, null)
    assertFalse(state.isCountdown)
    assertNull(state.remainingMs(5_000))
    assertFalse(state.isOver(Long.MAX_VALUE))
    assertNull(state.timerEnd(5_000, 9_000))
  }

  @Test
  fun theClockConversionsMapEpochTimeToElapsedRealtime() {
    // Now is 10_000 on the epoch clock and 500_000 on the elapsedRealtime clock.
    val state = WearSessionState("Breathe", 4_000, 16_000)
    assertEquals(494_000L, state.stopwatchBase(10_000, 500_000))
    assertEquals(506_000L, state.timerEnd(10_000, 500_000))
  }

  @Test
  fun updateKeepsWhatItDoesNotChange() {
    val state = WearSessionState("Breathe", 1_000, 61_000)
    assertEquals(WearSessionState("Rest", 1_000, 61_000), state.updated("Rest", null))
    assertEquals(WearSessionState("Breathe", 1_000, 90_000), state.updated(null, 90_000))
    assertEquals(WearSessionState("Rest", 1_000, null), WearSessionState("Rest", 1_000, null).updated(null, null))
  }

  @Test
  fun getStateJsonCarriesOnlyWhatIsSet() {
    val json = WearSessionState("Breathe", 1_000, null).toJson()
    assertTrue(json.getBoolean("active"))
    assertEquals("Breathe", json.getString("title"))
    assertEquals(1_000L, json.getLong("startedAt"))
    assertFalse(json.has("endsAt"))
    assertFalse(json.has("expiresAt"))
    assertEquals(61_000L, WearSessionState("Breathe", 1_000, 61_000).toJson().getLong("endsAt"))
    assertFalse(JSONObject(WearSessionState.INACTIVE_JSON).getBoolean("active"))
  }

  @Test
  fun startArgumentsNeedATitleAndAFutureEnd() {
    val ok = WearSessionState.fromStartArgs(JSONObject("""{"title":"Breathe","endsAt":70000}"""), 10_000)
    assertEquals(WearSessionState("Breathe", 10_000, 70_000), ok)
    assertEquals(WearSessionState("Breathe", 10_000, null), WearSessionState.fromStartArgs(JSONObject("""{"title":"Breathe"}"""), 10_000))
    assertNull(WearSessionState.fromStartArgs(JSONObject("""{"endsAt":70000}"""), 10_000))
    assertNull(WearSessionState.fromStartArgs(JSONObject("""{"title":" "}"""), 10_000))
    assertNull(WearSessionState.fromStartArgs(JSONObject("""{"title":"a","endsAt":9000}"""), 10_000))
    assertNull(WearSessionState.fromStartArgs(JSONObject("""{"title":"a","endsAt":"soon"}"""), 10_000))
  }

  @Test
  fun updateArgumentsMayBeEmptyButNotInvalid() {
    assertEquals(Pair(null, null), WearSessionState.fromUpdateArgs(JSONObject("{}"), 10_000))
    assertEquals(Pair("Rest", 70_000L), WearSessionState.fromUpdateArgs(JSONObject("""{"title":"Rest","endsAt":70000}"""), 10_000))
    assertNull(WearSessionState.fromUpdateArgs(JSONObject("""{"title":""}"""), 10_000))
    assertNull(WearSessionState.fromUpdateArgs(JSONObject("""{"endsAt":5}"""), 10_000))
  }

  @Test
  fun theProcessorStaysAwakeToTheEndAndAtMostAnHour() {
    val minute = 60_000L
    val margin = WearSessionState.AWAKE_AFTER_END_MS
    val countdown = WearSessionState("Breathe", 0, 5 * minute)
    assertEquals(5 * minute + margin, countdown.awakeMs(0))
    assertEquals(minute + margin, countdown.awakeMs(4 * minute))
    assertEquals(0L, countdown.awakeMs(6 * minute))
    // A later end is counted from the start of the session as well.
    assertEquals(20 * minute, countdown.updated(null, 90 * minute).awakeMs(40 * minute))
    val stopwatch = WearSessionState("Rest", 0, null)
    assertEquals(60 * minute, stopwatch.awakeMs(0))
    assertEquals(minute, stopwatch.awakeMs(59 * minute))
    assertEquals(0L, stopwatch.awakeMs(61 * minute))
    // A clock that was set back does not make the hour longer.
    assertEquals(60 * minute, stopwatch.awakeMs(-30 * minute))
  }

  @Test
  fun theStateFileRoundTripsAndIsRemoved() {
    val dir = File.createTempFile("wear-session", "").apply { delete(); mkdirs() }
    try {
      val file = WearSessionFile(File(dir, "wearjs/session.json"))
      assertNull(file.read())
      val state = WearSessionState("Breathe", 1_000, 61_000)
      file.write(state)
      assertEquals(state, file.read())
      file.write(state.updated("Rest", null))
      assertEquals("Rest", file.read()?.title)
      file.clear()
      assertNull(file.read())
    } finally {
      dir.deleteRecursively()
    }
  }

  @Test
  fun aDamagedStateFileReadsAsNoSession() {
    assertNull(WearSessionState.fromFileText("not json"))
    assertNull(WearSessionState.fromFileText("""{"active":false}"""))
    assertNull(WearSessionState.fromFileText("""{"active":true,"title":"a"}"""))
  }
}
