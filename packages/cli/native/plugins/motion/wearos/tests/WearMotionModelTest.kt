package wearjs.shell

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WearMotionModelTest {

  @Test
  fun sensorNamesMatchTheWireNames() {
    assertEquals(MotionSensorKind.GYROSCOPE, MotionSensorKind.parse("gyroscope"))
    assertNull(MotionSensorKind.parse("compass"))
    assertNull(MotionSensorKind.parse(null))
    assertTrue(MotionSensorKind.ACCELEROMETER.isAxis)
    assertFalse(MotionSensorKind.STEPS.isAxis)
    assertFalse(MotionSensorKind.ALTITUDE.isAxis)
  }

  @Test
  fun thePeriodFollowsTheRateAndStaysUnderTheCap() {
    assertEquals(100_000, WearMotionModel.periodUs(10.0))
    assertEquals(20_000, WearMotionModel.periodUs(50.0))
    assertEquals(20_000, WearMotionModel.periodUs(400.0))
    assertEquals(100_000, WearMotionModel.periodUs(0.0))
    assertEquals(100_000, WearMotionModel.periodUs(Double.NaN))
  }

  @Test
  fun eventTimeBecomesEpochMilliseconds() {
    // Epoch 1_000_000 when elapsedRealtime reads 4_000: the boot was at 996_000.
    assertEquals(996_000L + 4_250L, WearMotionModel.epochMs(4_250_000_000L, 1_000_000L, 4_000L))
  }

  @Test
  fun pressureIsSentInKilopascals() {
    assertEquals(101.325, WearMotionModel.kilopascals(1013.25f), 1e-4)
  }

  @Test
  fun aBatchHoldsTheReadingsSinceTheLastFlush() {
    val batcher = AxisBatcher()
    assertNull(batcher.flush())
    batcher.add(AxisSample(1.0, 2.0, 3.0, 10L))
    batcher.add(AxisSample(4.0, 5.0, 6.0, 20L))
    val samples = JSONObject(batcher.flush()!!).getJSONArray("samples")
    assertEquals(2, samples.length())
    assertEquals(4.0, samples.getJSONObject(1).getDouble("x"), 0.0)
    assertEquals(20L, samples.getJSONObject(1).getLong("t"))
    assertTrue(batcher.isEmpty)
    assertNull(batcher.flush())
    batcher.add(AxisSample(0.0, 0.0, 0.0, 30L))
    batcher.clear()
    assertNull(batcher.flush())
  }

  @Test
  fun stepsCountFromTheFirstCounterValue() {
    val tracker = StepsTracker()
    assertEquals(0L, tracker.update(1_200L))
    assertEquals(5L, tracker.update(1_205L))
    assertEquals(30L, tracker.update(1_230L))
    tracker.reset()
    assertEquals(0L, tracker.update(1_300L))
  }

  @Test
  fun aCounterThatStartsOverKeepsTheStepsSoFar() {
    val tracker = StepsTracker()
    tracker.update(500L)
    assertEquals(40L, tracker.update(540L))
    // The watch rebooted: the counter is back near zero.
    assertEquals(42L, tracker.update(2L))
    assertEquals(50L, tracker.update(10L))
    // A second reboot.
    assertEquals(53L, tracker.update(3L))
  }

  @Test
  fun altitudeIsRelativeToTheFirstPressure() {
    val calls = mutableListOf<Pair<Float, Float>>()
    val tracker = AltitudeTracker { p0, p -> calls.add(Pair(p0, p)); (p0 - p) * 8f }
    assertEquals(0.0, tracker.update(1000f), 0.0)
    assertEquals(16.0, tracker.update(998f), 1e-6)
    assertEquals(listOf(Pair(1000f, 1000f), Pair(1000f, 998f)), calls)
    tracker.reset()
    assertEquals(0.0, tracker.update(990f), 0.0)
  }

  @Test
  fun theEventDataHasTheDocumentedShape() {
    val steps = JSONObject(WearMotionModel.stepsJson(12L, 99L))
    assertEquals(12L, steps.getLong("steps"))
    assertEquals(99L, steps.getLong("t"))
    val altitude = JSONObject(WearMotionModel.altitudeJson(1.5, 101.3, 7L))
    assertEquals(1.5, altitude.getDouble("relativeAltitude"), 0.0)
    assertEquals(101.3, altitude.getDouble("pressure"), 0.0)
    assertEquals(7L, altitude.getLong("t"))
    val available = JSONObject(
      WearMotionModel.availabilityJson(mapOf(MotionSensorKind.ACCELEROMETER to true, MotionSensorKind.STEPS to true)),
    )
    assertTrue(available.getBoolean("accelerometer"))
    assertFalse(available.getBoolean("gyroscope"))
    assertTrue(available.getBoolean("steps"))
    assertFalse(available.getBoolean("altitude"))
    assertEquals("granted", JSONObject(WearMotionModel.displayJson("granted")).getString("display"))
  }
}
