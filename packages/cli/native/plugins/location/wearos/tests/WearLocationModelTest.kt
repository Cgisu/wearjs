package wearjs.shell

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WearLocationModelTest {

  @Test
  fun theIntervalFollowsTheAccuracy() {
    assertEquals(1_000L, WearLocationModel.intervalMs(true))
    assertEquals(60_000L, WearLocationModel.intervalMs(false))
  }

  @Test
  fun currentPositionArgumentsAreRead() {
    val args = WearLocationModel.parseCurrent(
      JSONObject("{\"accuracy\":\"high\",\"timeoutMs\":5000,\"maxAgeMs\":2000}"),
    )
    assertEquals(CurrentArgs(true, 5_000L, 2_000L), args)
    assertEquals(CurrentArgs(false, 30_000L, 0L), WearLocationModel.parseCurrent(JSONObject()))
    assertFalse(WearLocationModel.parseCurrent(JSONObject("{\"accuracy\":\"balanced\"}")).high)
  }

  @Test
  fun updateArgumentsAreRead() {
    assertEquals(
      UpdatesArgs(true, 10f),
      WearLocationModel.parseUpdates(JSONObject("{\"accuracy\":\"high\",\"distanceFilter\":10}")),
    )
    assertEquals(UpdatesArgs(false, 0f), WearLocationModel.parseUpdates(JSONObject()))
    assertEquals(0f, WearLocationModel.parseUpdates(JSONObject("{\"distanceFilter\":-4}")).distanceFilter, 0f)
  }

  @Test
  fun aFloatIsSentAsItsDecimal() {
    assertEquals(12.3, WearLocationModel.exact(12.3f), 0.0)
  }

  @Test
  fun aFullFixHasEveryField() {
    val json = JSONObject(
      WearLocationModel.positionJson(Fix(48.85, 2.35, 12.5, 1_700_000_000_000L, 35.0, 4.0, 1.5, 270.0)),
    )
    assertEquals(48.85, json.getDouble("latitude"), 0.0)
    assertEquals(2.35, json.getDouble("longitude"), 0.0)
    assertEquals(12.5, json.getDouble("accuracy"), 0.0)
    assertEquals(1_700_000_000_000L, json.getLong("timestamp"))
    assertEquals(35.0, json.getDouble("altitude"), 0.0)
    assertEquals(4.0, json.getDouble("altitudeAccuracy"), 0.0)
    assertEquals(1.5, json.getDouble("speed"), 0.0)
    assertEquals(270.0, json.getDouble("heading"), 0.0)
  }

  @Test
  fun fieldsWithoutAValueAreLeftOut() {
    val json = JSONObject(WearLocationModel.positionJson(Fix(1.0, 2.0, 30.0, 5L)))
    assertEquals(4, json.length())
    for (name in listOf("altitude", "altitudeAccuracy", "speed", "heading")) assertFalse(json.has(name))
    val onlySpeed = JSONObject(WearLocationModel.positionJson(Fix(1.0, 2.0, 30.0, 5L, speed = 0.0)))
    assertTrue(onlySpeed.has("speed"))
    assertFalse(onlySpeed.has("heading"))
  }

  @Test
  fun thePermissionStateFollowsWhatIsHeld() {
    fun state(fine: Boolean, coarse: Boolean, asked: Boolean) =
      JSONObject(WearLocationModel.permissionJson(fine, coarse, asked))
    assertEquals("granted", state(true, true, true).getString("location"))
    assertTrue(state(true, true, true).getBoolean("precise"))
    assertEquals("granted", state(false, true, true).getString("location"))
    assertFalse(state(false, true, true).getBoolean("precise"))
    assertEquals("denied", state(false, false, true).getString("location"))
    assertEquals("prompt", state(false, false, false).getString("location"))
    assertFalse(state(false, false, false).getBoolean("precise"))
  }

  @Test
  fun theFailuresAreTheDocumentedOnes() {
    assertEquals(
      WearFailure(WearErrorCode.UNAVAILABLE, "Location.startUpdates failed: location is off"),
      WearLocationModel.locationOff("startUpdates"),
    )
    assertEquals(
      WearFailure(WearErrorCode.PERMISSION_DENIED, "Location.getCurrentPosition failed: call requestPermissions first"),
      WearLocationModel.needsPermission("getCurrentPosition"),
    )
    assertEquals(
      WearFailure(WearErrorCode.TIMEOUT, "Location.getCurrentPosition failed: no position within 5000 ms"),
      WearLocationModel.noPosition(5_000L),
    )
    assertEquals(
      WearFailure(WearErrorCode.NATIVE_ERROR, "Location.getCurrentPosition failed: the app left the front"),
      WearLocationModel.LEFT_FRONT,
    )
    assertEquals(
      WearFailure(WearErrorCode.PERMISSION_DENIED, "Location.getCurrentPosition failed: boom"),
      WearLocationModel.failed("getCurrentPosition", "boom", WearErrorCode.PERMISSION_DENIED),
    )
    assertEquals(
      WearFailure(WearErrorCode.NATIVE_ERROR, "Location.stopUpdates failed: the app is closing"),
      WearLocationModel.closing("stopUpdates"),
    )
  }

  @Test
  fun availabilityIsReportedOnlyWhenItChanges() {
    val tracker = AvailabilityTracker()
    assertEquals(true, tracker.update(true))
    assertNull(tracker.update(true))
    assertEquals(false, tracker.update(false))
    assertNull(tracker.update(false))
    assertEquals(true, tracker.update(true))
    tracker.reset()
    assertEquals(true, tracker.update(true))
    assertTrue(JSONObject(WearLocationModel.availabilityJson(false)).has("available"))
  }
}
