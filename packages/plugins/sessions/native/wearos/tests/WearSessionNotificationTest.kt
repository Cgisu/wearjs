package wearjs.shell

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WearSessionNotificationTest {

  @Test
  fun wearOs6AndLowerKeepTheOngoingActivity() {
    assertFalse(WearSessionNotification.usesLiveUpdate(36, true))
    assertFalse(WearSessionNotification.usesLiveUpdate(36, false))
    assertFalse(WearSessionNotification.usesLiveUpdate(30, true))
  }

  @Test
  fun wearOs7WithThePermissionIsALiveUpdate() {
    assertTrue(WearSessionNotification.usesLiveUpdate(37, true))
    assertTrue(WearSessionNotification.usesLiveUpdate(38, true))
  }

  @Test
  fun wearOs7WithoutThePermissionKeepsTheOngoingActivity() {
    assertFalse(WearSessionNotification.usesLiveUpdate(37, false))
    assertFalse(WearSessionNotification.usesLiveUpdate(38, false))
  }

  @Test
  fun aLiveUpdateRequestsPromotionIsOngoingAndHasATitle() {
    val plan = WearSessionNotification.liveUpdate(WearSessionState("Breathe", 1_000, 61_000))
    assertTrue(plan.requestPromotedOngoing)
    assertTrue(plan.ongoing)
    assertEquals("Breathe", plan.title)
    assertFalse(plan.title.isBlank())
  }

  @Test
  fun aCountdownCountsDownToItsEnd() {
    val plan = WearSessionNotification.liveUpdate(WearSessionState("Breathe", 1_000, 61_000))
    assertTrue(plan.usesChronometer)
    assertTrue(plan.chronometerCountDown)
    assertEquals(61_000L, plan.whenMs)
  }

  @Test
  fun elapsedTimeCountsUpFromTheStart() {
    val plan = WearSessionNotification.liveUpdate(WearSessionState("Stretch", 1_000, null))
    assertTrue(plan.usesChronometer)
    assertFalse(plan.chronometerCountDown)
    assertEquals(1_000L, plan.whenMs)
  }

  @Test
  fun aLiveUpdateHasNoShortCriticalText() {
    assertNull(WearSessionNotification.liveUpdate(WearSessionState("Breathe", 1_000, 61_000)).shortCriticalText)
    assertNull(WearSessionNotification.liveUpdate(WearSessionState("Stretch", 1_000, null)).shortCriticalText)
  }
}
