package wearjs.shell

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** What the notification of a workout shows, on the JVM: the active time, its pauses and the form by API level. */
class WearWorkoutNotificationTest {

  // One minute of active time, counted at 100 s; the device booted at 50 s.
  private val running = WorkoutClock(activeMs = 60_000, atMs = 100_000, paused = false)
  private val paused = running.copy(paused = true)

  @Test
  fun aLiveUpdateNeedsWearOs7AndThePermissionToPromote() {
    assertTrue(WorkoutNotification.usesLiveUpdate(37, true))
    assertTrue(WorkoutNotification.usesLiveUpdate(38, true))
    assertFalse(WorkoutNotification.usesLiveUpdate(37, false))
    assertFalse(WorkoutNotification.usesLiveUpdate(36, true))
    assertFalse(WorkoutNotification.usesLiveUpdate(30, true))
  }

  @Test
  fun aRunningWorkoutCountsFromWhereItsActiveTimeReadsZero() {
    val plan = WorkoutNotification.liveUpdate(running)
    assertEquals("Workout in progress", plan.text)
    assertTrue(plan.usesChronometer)
    assertEquals(40_000L, plan.whenMs)
    assertNull(plan.shortCriticalText)
  }

  @Test
  fun aPausedWorkoutShowsItsTimeAsTextAndCountsNothing() {
    val plan = WorkoutNotification.liveUpdate(paused)
    assertEquals("Workout paused \u00b7 1:00", plan.text)
    assertFalse(plan.usesChronometer)
    assertNull(plan.whenMs)
    assertEquals("1:00", plan.shortCriticalText)
  }

  @Test
  fun theStopwatchOfTheOngoingActivityStandsStillAtTheActiveTime() {
    // 10 s later: epoch 110 s, elapsedRealtime 60 s.
    assertEquals(-10_000L, running.zeroElapsed(110_000, 60_000))
    assertNull(running.pausedElapsed(110_000, 60_000))
    val zero = paused.zeroElapsed(110_000, 60_000)
    assertEquals(60_000L, paused.pausedElapsed(110_000, 60_000)!! - zero)
    // The same reading later: the time does not move.
    assertEquals(60_000L, paused.pausedElapsed(500_000, 450_000)!! - paused.zeroElapsed(500_000, 450_000))
  }

  @Test
  fun withoutACheckpointThePausedTimeIsLeftOut() {
    val stopped = running.turned(true, 130_000)
    assertEquals(WorkoutClock(90_000, 130_000, true), stopped)
    val resumed = stopped.turned(false, 200_000)
    assertEquals(110_000L, resumed.zeroMs)
    assertEquals(resumed, resumed.turned(false, 210_000))
  }

  @Test
  fun theNotificationIsPostedAgainForAPauseAResumeOrAWrongTimeOnly() {
    assertTrue(paused.differsFrom(running))
    assertTrue(running.differsFrom(paused))
    // A later checkpoint of the same count changes nothing.
    assertFalse(WorkoutClock(70_200, 110_000, false).differsFrom(running))
    assertTrue(WorkoutClock(70_000, 112_000, false).differsFrom(running))
    assertFalse(paused.copy(atMs = 300_000).differsFrom(paused))
    assertTrue(paused.copy(activeMs = 62_000).differsFrom(paused))
  }

  @Test
  fun durationsHaveHoursFromAnHourOn() {
    assertEquals("0:00", WorkoutNotification.duration(-5))
    assertEquals("0:09", WorkoutNotification.duration(9_999))
    assertEquals("12:05", WorkoutNotification.duration(725_000))
    assertEquals("1:02:05", WorkoutNotification.duration(3_725_000))
  }
}
