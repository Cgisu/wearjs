package wearjs.shell

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WearHealthModelTest {

  @Test
  fun checkPermissionsReportsEveryPermissionByItsScriptName() {
    val held = setOf(HealthPermissionSet.BODY_SENSORS)
    val asked = setOf(HealthPermissionSet.BODY_SENSORS, HealthPermissionSet.ACTIVITY_RECOGNITION)
    assertEquals(
      mapOf(
        "heartRate" to "granted",
        "steps" to "denied",
        "activeEnergy" to "denied",
        "dailySteps" to "denied",
        "dailyDistance" to "denied",
        "dailyEnergy" to "denied",
      ),
      HealthPermissionSet.states(held, asked, 35, 35),
    )
    assertEquals("prompt", HealthPermissionSet.states(emptySet(), emptySet(), 36, 36)["heartRate"])
    // An app that targets API 36 on an API 36 watch reads heart rate under READ_HEART_RATE.
    assertEquals("prompt", HealthPermissionSet.states(held, asked, 36, 36)["heartRate"])
  }

  @Test
  fun parsesMetricsInOrderWithoutRepeatsAndSkipsUnknownNames() {
    val parsed = HealthMetric.parseAll(JSONArray("""["steps","heartRate","steps","distance",7]"""))
    assertEquals(listOf(HealthMetric.STEPS, HealthMetric.HEART_RATE), parsed)
    assertEquals(emptyList<HealthMetric>(), HealthMetric.parseAll(null))
  }

  @Test
  fun aMissingActivityIsOtherAndAnUnknownOneIsRefused() {
    assertEquals(HealthActivity.OTHER, HealthActivity.parse(null, present = false))
    assertEquals(HealthActivity.CYCLING, HealthActivity.parse("cycling", present = true))
    assertNull(HealthActivity.parse("surfing", present = true))
  }

  @Test
  fun heartRateUsesTheLegacyPermissionUnlessDeviceAndTargetAreApi36() {
    assertEquals(HealthPermissionSet.BODY_SENSORS, HealthPermissionSet.heartRate(35, 35))
    assertEquals(HealthPermissionSet.BODY_SENSORS, HealthPermissionSet.heartRate(36, 35))
    assertEquals(HealthPermissionSet.BODY_SENSORS, HealthPermissionSet.heartRate(34, 36))
    assertEquals(HealthPermissionSet.READ_HEART_RATE, HealthPermissionSet.heartRate(36, 36))
  }

  @Test
  fun stepsAndEnergyNeedActivityRecognition() {
    for (metric in listOf(HealthMetric.STEPS, HealthMetric.ACTIVE_ENERGY)) {
      assertEquals(HealthPermissionSet.ACTIVITY_RECOGNITION, HealthPermissionSet.forMetric(metric, 36, 36))
    }
  }

  @Test
  fun asksOncePerPermissionAndReportsTheGrantedMetrics() {
    val all = listOf(HealthMetric.HEART_RATE, HealthMetric.STEPS, HealthMetric.ACTIVE_ENERGY)
    assertEquals(
      listOf(HealthPermissionSet.BODY_SENSORS, HealthPermissionSet.ACTIVITY_RECOGNITION),
      HealthPermissionSet.forRequest(all, 34, 35),
    )
    val held = setOf(HealthPermissionSet.ACTIVITY_RECOGNITION)
    assertEquals(
      listOf(HealthMetric.STEPS, HealthMetric.ACTIVE_ENERGY),
      HealthPermissionSet.granted(all, held, 34, 35),
    )
    assertEquals(emptyList<HealthMetric>(), HealthPermissionSet.granted(all, emptySet(), 34, 35))
  }

  @Test
  fun theHealthServiceNeedsASensorPermission() {
    assertFalse(HealthPermissionSet.mayRunHealthService(emptySet(), 34, 35))
    assertTrue(HealthPermissionSet.mayRunHealthService(setOf(HealthPermissionSet.BODY_SENSORS), 34, 35))
    assertTrue(HealthPermissionSet.mayRunHealthService(setOf(HealthPermissionSet.ACTIVITY_RECOGNITION), 34, 35))
    // On API 36 with a target of 36 the legacy permission no longer counts for heart rate.
    assertFalse(HealthPermissionSet.mayRunHealthService(setOf(HealthPermissionSet.BODY_SENSORS), 36, 36))
  }

  @Test
  fun aWorkoutRequestsOnlyWhatTheDeviceSupportsAndThePermissionsCover() {
    val supported = setOf(HealthMetric.HEART_RATE, HealthMetric.STEPS)
    val held = setOf(HealthPermissionSet.BODY_SENSORS, HealthPermissionSet.ACTIVITY_RECOGNITION)
    assertEquals(
      listOf(HealthMetric.HEART_RATE, HealthMetric.STEPS),
      HealthWorkoutPlan.metrics(supported, held, 34, 35),
    )
    assertEquals(
      listOf(HealthMetric.STEPS),
      HealthWorkoutPlan.metrics(supported, setOf(HealthPermissionSet.ACTIVITY_RECOGNITION), 34, 35),
    )
  }

  @Test
  fun workoutRunsThroughItsPhases() {
    val state = WorkoutState()
    assertNull(state.requestStart(HealthActivity.RUNNING))
    assertEquals(WorkoutState.Phase.STARTING, state.phase)
    assertEquals("a workout is already running", state.requestStart(HealthActivity.WALKING))
    assertEquals("the workout is still starting", state.requestEnd())
    assertTrue(state.started())
    assertEquals(HealthActivity.RUNNING, state.activity)
    assertNull(state.requestEnd())
    assertEquals("a workout is already ending", state.requestStart(HealthActivity.RUNNING))
    assertEquals("the workout is already ending", state.requestEnd())
    assertTrue(state.ended())
    assertEquals(WorkoutState.Phase.IDLE, state.phase)
    assertNull(state.activity)
    assertFalse("the end is reported once", state.ended())
  }

  @Test
  fun aFailedStartReturnsToIdleWithoutAnEndEvent() {
    val state = WorkoutState()
    assertNull(state.requestStart(HealthActivity.OTHER))
    state.startFailed()
    assertEquals(WorkoutState.Phase.IDLE, state.phase)
    assertFalse(state.ended())
    assertEquals("no workout is running", state.requestEnd())
  }

  @Test
  fun anEndFromOutsideReportsOnceAndAStaleStartIsLogged() {
    val notes = mutableListOf<String>()
    val state = WorkoutState { notes.add(it) }
    assertFalse(state.started())
    assertEquals(1, notes.size)
    assertNull(state.requestStart(HealthActivity.SWIMMING))
    assertTrue(state.started())
    assertTrue(state.ended())
    assertTrue(state.recovered(HealthActivity.SWIMMING))
    assertFalse(state.recovered(HealthActivity.RUNNING))
    assertEquals(HealthActivity.SWIMMING, state.activity)
  }

  private fun activeWorkout(): WorkoutState {
    val state = WorkoutState()
    assertNull(state.requestStart(HealthActivity.RUNNING))
    assertTrue(state.started())
    return state
  }

  @Test
  fun pausedIsAStateOfAnActiveWorkoutOnly() {
    val state = WorkoutState()
    assertEquals(WorkoutState.Change.NoWorkout, state.requestPause(true))
    assertEquals(WorkoutState.Change.NoWorkout, state.requestPause(false))
    assertNull(state.requestStart(HealthActivity.RUNNING))
    assertEquals(WorkoutState.Change.Refused("the workout is still starting"), state.requestPause(true))
    assertFalse("a report before the start is not told", state.reported(true))
    assertFalse(state.paused)
    assertTrue(state.started())
    assertNull(state.requestEnd())
    assertEquals(WorkoutState.Change.Refused("the workout is already ending"), state.requestPause(true))
    assertEquals(WorkoutState.Change.Refused("the workout is already ending"), state.requestPause(false))
    assertTrue(state.ended())
    assertEquals(WorkoutState.Change.NoWorkout, state.requestPause(true))
  }

  @Test
  fun aPauseIsAskedOnceAndAnsweredByTheReportOfThePausedState() {
    val state = activeWorkout()
    assertEquals(WorkoutState.Change.Ask, state.requestPause(true))
    assertEquals(true, state.pending)
    assertEquals(WorkoutState.Change.Wait, state.requestPause(true))
    assertEquals(WorkoutState.Change.Refused("the workout is pausing"), state.requestPause(false))
    // An update on the way (still running) changes nothing.
    assertFalse(state.reported(false))
    assertEquals(true, state.pending)
    assertTrue(state.reported(true))
    assertTrue(state.paused)
    assertNull(state.pending)
    assertFalse("the same state again is not told", state.reported(true))
    assertEquals(WorkoutState.Change.Done, state.requestPause(true))
    assertEquals(WorkoutState.Change.Ask, state.requestPause(false))
    assertEquals(WorkoutState.Change.Refused("the workout is resuming"), state.requestPause(true))
    assertTrue(state.reported(false))
    assertFalse(state.paused)
    assertEquals(WorkoutState.Change.Done, state.requestPause(false))
  }

  @Test
  fun aRefusedChangeCanBeAskedAgainAndTheEndClearsThePause() {
    val state = activeWorkout()
    assertEquals(WorkoutState.Change.Ask, state.requestPause(true))
    state.changeFailed()
    assertNull(state.pending)
    assertEquals(WorkoutState.Change.Ask, state.requestPause(true))
    assertTrue(state.reported(true))
    assertNull(state.requestEnd())
    assertFalse("a report while ending is not told", state.reported(false))
    assertTrue(state.paused)
    assertTrue(state.ended())
    assertFalse(state.paused)
    assertNull(state.pending)
  }

  @Test
  fun aRecoveredExerciseIsToldWithItsFirstReport() {
    val state = WorkoutState()
    assertTrue(state.recovered(HealthActivity.WALKING))
    assertTrue(state.awaitingFirstReport)
    // Before the first update the state is not known: a change is asked.
    assertEquals(WorkoutState.Change.Ask, state.requestPause(false))
    assertTrue("the first report is told", state.reported(true))
    assertTrue(state.paused)
    assertFalse(state.awaitingFirstReport)
    assertEquals("the resume still waits for its state", false, state.pending)
    assertTrue(state.reported(false))
    assertNull(state.pending)

    val running = WorkoutState()
    assertTrue(running.recovered(HealthActivity.RUNNING))
    assertTrue("a first report of the running state is told as well", running.reported(false))
    assertFalse(running.paused)
    assertFalse(running.reported(false))

    val silent = WorkoutState()
    assertTrue(silent.recovered(HealthActivity.OTHER))
    silent.reportMissing()
    assertFalse(silent.awaitingFirstReport)
    assertEquals(WorkoutState.Change.Done, silent.requestPause(false))
  }

  @Test
  fun samplesCarryTheUnitOfTheirMetric() {
    val heart = JSONObject(HealthJson.sample(HealthMetric.HEART_RATE, 71.6, 1_700_000_000_123L))
    assertEquals("heartRate", heart.getString("metric"))
    assertEquals(72, heart.getInt("value"))
    assertEquals(1_700_000_000_123L, heart.getLong("timestamp"))
    assertEquals(1204, JSONObject(HealthJson.sample(HealthMetric.STEPS, 1203.9, 0L)).getInt("value"))
    assertEquals(
      32.4, JSONObject(HealthJson.sample(HealthMetric.ACTIVE_ENERGY, 32.4449, 0L)).getDouble("value"), 0.0,
    )
    assertFalse(HealthJson.sample(HealthMetric.STEPS, 10.0, 5L).contains("10.0"))
  }

  @Test
  fun workoutEventsAndAnswersHaveTheDocumentedShape() {
    val running = JSONObject(HealthJson.workout(true, HealthActivity.RUNNING))
    assertTrue(running.getBoolean("active"))
    assertEquals("running", running.getString("activity"))
    assertFalse(running.getBoolean("paused"))
    val stopped = JSONObject(HealthJson.workout(false, HealthActivity.RUNNING))
    assertFalse(stopped.has("activity"))
    assertFalse(stopped.has("paused"))
    assertEquals("other", JSONObject(HealthJson.workout(true, null)).getString("activity"))
    val state = activeWorkout()
    assertEquals(WorkoutState.Change.Ask, state.requestPause(true))
    state.reported(true)
    val paused = JSONObject(HealthJson.workout(state))
    assertTrue(paused.getBoolean("active"))
    assertEquals("running", paused.getString("activity"))
    assertTrue(paused.getBoolean("paused"))
    assertNull(state.requestEnd())
    assertTrue("a workout that is ending is still active", JSONObject(HealthJson.workout(state)).getBoolean("active"))
    state.ended()
    assertEquals("""{"active":false}""", HealthJson.workout(state))
    val granted = JSONObject(HealthJson.granted(listOf(HealthMetric.STEPS))).getJSONArray("granted")
    assertEquals("steps", granted.getString(0))
  }

  @Test
  fun endWorkoutSavesUnlessToldOtherwise() {
    assertTrue(HealthJson.save(JSONObject()))
    assertTrue(HealthJson.save(JSONObject("""{"save":true}""")))
    assertFalse(HealthJson.save(JSONObject("""{"save":false}""")))
  }

  private val utc = java.time.ZoneId.of("UTC")
  private val tokyo = java.time.ZoneId.of("Asia/Tokyo")
  private val day1 = 1_767_225_600_000L // 2026-01-01T00:00:00Z
  private val hour = 3_600_000L
  private val dayMs = 24 * hour

  private fun record(
    cache: DailyTotalsCache, metric: DailyMetric, value: Double, end: Long, now: Long,
    zone: java.time.ZoneId = utc, start: Long = end - hour,
  ) = cache.record(metric, value, start, end, now, now, zone)

  @Test
  fun dailyMetricsNeedActivityRecognitionAndAreAskedOnceWithTheReadOnes() {
    assertEquals(
      listOf(DailyMetric.STEPS, DailyMetric.ENERGY),
      DailyMetric.parseAll(JSONArray("""["steps","energy","steps","heartRate"]""")),
    )
    assertEquals(emptyList<String>(), HealthPermissionSet.forDaily(emptyList()))
    assertEquals(
      listOf(HealthPermissionSet.BODY_SENSORS, HealthPermissionSet.ACTIVITY_RECOGNITION),
      HealthPermissionSet.forRequest(
        listOf(HealthMetric.HEART_RATE, HealthMetric.STEPS), DailyMetric.values().toList(), 34, 35,
      ),
    )
    val held = setOf(HealthPermissionSet.ACTIVITY_RECOGNITION)
    assertEquals(listOf(DailyMetric.DISTANCE), HealthPermissionSet.grantedDaily(listOf(DailyMetric.DISTANCE), held))
    assertEquals(emptyList<DailyMetric>(), HealthPermissionSet.grantedDaily(listOf(DailyMetric.STEPS), emptySet()))
    val answer = JSONObject(HealthJson.granted(listOf(HealthMetric.STEPS), listOf(DailyMetric.ENERGY)))
    assertEquals("energy", answer.getJSONArray("daily").getString(0))
    assertEquals(0, JSONObject(HealthJson.granted(emptyList())).getJSONArray("daily").length())
  }

  @Test
  fun todaysTotalsHaveRoundedValuesAndLeaveOutMetricsWithoutOne() {
    val cache = DailyTotalsCache()
    val now = day1 + 10 * hour
    assertTrue(record(cache, DailyMetric.STEPS, 4210.6, now, now))
    assertTrue(record(cache, DailyMetric.DISTANCE, 3120.449, now, now))
    val totals = JSONObject(cache.totals(DailyMetric.values().toList(), now + 1000, utc))
    assertEquals(4211, totals.getInt("steps"))
    assertFalse(totals.get("steps").toString().contains("."))
    assertEquals(3120.4, totals.getDouble("distance"), 0.0)
    assertFalse(totals.has("energy"))
    assertEquals(day1, totals.getLong("from"))
    assertEquals(now, totals.getLong("updatedAt"))
  }

  @Test
  fun withoutValuesTheAnswerHasOnlyTheDayAndTheCurrentTime() {
    val now = day1 + 5 * hour
    val totals = JSONObject(DailyTotalsCache().totals(listOf(DailyMetric.STEPS), now, utc))
    assertFalse(totals.has("steps"))
    assertEquals(day1, totals.getLong("from"))
    assertEquals(now, totals.getLong("updatedAt"))
  }

  @Test
  fun aValueForYesterdayIsNeverReportedAsTodays() {
    val cache = DailyTotalsCache()
    val today = day1 + dayMs
    // A point that ended yesterday, delivered late.
    assertFalse(record(cache, DailyMetric.STEPS, 9000.0, today - hour, today + hour))
    assertFalse(JSONObject(cache.totals(listOf(DailyMetric.STEPS), today + hour, utc)).has("steps"))
    // A point that ends exactly at midnight closes the day before.
    assertFalse(cache.record(DailyMetric.STEPS, 9500.0, day1, today, today + 1, today + 1, utc))
    assertFalse(JSONObject(cache.totals(listOf(DailyMetric.STEPS), today + 1, utc)).has("steps"))
  }

  @Test
  fun whenTheDayRollsOverTheOldValuesDrop() {
    val cache = DailyTotalsCache()
    val evening = day1 + 22 * hour
    assertTrue(record(cache, DailyMetric.STEPS, 8000.0, evening, evening))
    assertEquals(8000, JSONObject(cache.totals(listOf(DailyMetric.STEPS), evening + hour, utc)).getInt("steps"))
    val morning = day1 + dayMs + hour
    val next = JSONObject(cache.totals(listOf(DailyMetric.STEPS), morning, utc))
    assertFalse(next.has("steps"))
    assertEquals(day1 + dayMs, next.getLong("from"))
    assertTrue(record(cache, DailyMetric.STEPS, 120.0, morning, morning))
    assertEquals(120, JSONObject(cache.totals(listOf(DailyMetric.STEPS), morning, utc)).getInt("steps"))
    assertTrue(JSONObject(cache.toJson()).getJSONObject("steps").getLong("day") == day1 + dayMs)
  }

  @Test
  fun theDayIsTheLocalOneNotTheUtcOne() {
    val cache = DailyTotalsCache()
    // 2026-01-01T16:00:00Z is 2026-01-02 01:00 in Tokyo.
    val now = day1 + 16 * hour
    assertTrue(record(cache, DailyMetric.STEPS, 300.0, now, now, tokyo, start = now - 30 * 60_000L))
    val totals = JSONObject(cache.totals(listOf(DailyMetric.STEPS), now, tokyo))
    assertEquals(300, totals.getInt("steps"))
    assertEquals(day1 + 15 * hour, totals.getLong("from"))
    assertFalse(JSONObject(cache.totals(listOf(DailyMetric.STEPS), now, utc)).has("steps"))
  }

  @Test
  fun anOlderPointOfTheSameDayDoesNotReplaceANewerOne() {
    val cache = DailyTotalsCache()
    val now = day1 + 12 * hour
    assertTrue(record(cache, DailyMetric.ENERGY, 800.04, now, now))
    assertFalse("an older point is ignored", record(cache, DailyMetric.ENERGY, 500.0, now - hour, now + 1000))
    assertFalse("the same value is not a change", record(cache, DailyMetric.ENERGY, 800.04, now, now + 2000))
    assertEquals(800.0, JSONObject(cache.totals(listOf(DailyMetric.ENERGY), now, utc)).getDouble("energy"), 0.0)
    assertTrue(record(cache, DailyMetric.ENERGY, 810.0, now + hour, now + hour))
    assertEquals(810, JSONObject(cache.totals(listOf(DailyMetric.ENERGY), now + hour, utc)).getInt("energy"))
  }

  @Test
  fun theCacheSurvivesARestartOnlyForTheSameDay() {
    val cache = DailyTotalsCache()
    val now = day1 + 9 * hour
    record(cache, DailyMetric.STEPS, 2500.0, now, now)
    record(cache, DailyMetric.DISTANCE, 1800.5, now, now)
    val text = cache.toJson()
    val sameDay = DailyTotalsCache.fromJson(text, now + hour, utc)
    val restored = JSONObject(sameDay.totals(DailyMetric.values().toList(), now + hour, utc))
    assertEquals(2500, restored.getInt("steps"))
    assertEquals(1800.5, restored.getDouble("distance"), 0.0)
    assertEquals(now, restored.getLong("updatedAt"))
    val later = DailyTotalsCache.fromJson(text, now + dayMs, utc)
    assertFalse(JSONObject(later.totals(listOf(DailyMetric.STEPS), now + dayMs, utc)).has("steps"))
    assertFalse(JSONObject(DailyTotalsCache.fromJson("not json", now, utc).totals(listOf(DailyMetric.STEPS), now, utc)).has("steps"))
    assertFalse(JSONObject(DailyTotalsCache.fromJson(null, now, utc).totals(listOf(DailyMetric.STEPS), now, utc)).has("steps"))
  }

  @Test
  fun heartRateReadingsAreRoundedAndOldOnesAreRefusedByMaxAge() {
    val reading = JSONObject(HealthJson.reading(71.6, 1_700_000_000_123L, "measured")).getJSONObject("reading")
    assertEquals(72, reading.getInt("bpm"))
    assertEquals(1_700_000_000_123L, reading.getLong("timestamp"))
    assertEquals("measured", reading.getString("source"))
    assertTrue(JSONObject(HealthJson.noReading()).isNull("reading"))
    assertNull(HealthJson.maxAge(JSONObject()))
    assertNull(HealthJson.maxAge(JSONObject("""{"maxAgeMs":0}""")))
    assertEquals(5000L, HealthJson.maxAge(JSONObject("""{"maxAgeMs":5000}""")))
    assertTrue(HealthJson.fresh(1000L, 6000L, 5000L))
    assertFalse(HealthJson.fresh(999L, 6000L, 5000L))
    assertTrue(HealthJson.fresh(0L, 1_000_000L, null))
  }
}
