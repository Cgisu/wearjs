package wearjs.shell

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class WearMeasureTest {

  private val ms = 1_000_000L

  private class Rig {
    var now = 0L
    val lines = mutableListOf<String>()
    val scheduled = mutableListOf<Pair<Long, () -> Unit>>()
    var sample = WearMeasureSample(footprintKilobytes = 40_000, heapKilobytes = 6_000, cpuMilliseconds = 900)
    val events = mutableListOf<String>()
    var collectTime = 0L
    val recorder = WearMeasureRecorder(
      clock = { now },
      processStart = 0L,
      write = { lines.add(it) },
      schedule = { delay, task -> scheduled.add(delay to task) },
      sample = {
        events.add("sample")
        sample
      },
      collect = {
        events.add("collect")
        now += collectTime
      },
    )
  }

  @Test
  fun theStartIsReportedFromTheStartOfTheProcessAndBetweenItsMilestones() {
    val rig = Rig()
    rig.now = 300 * ms
    rig.recorder.milestone("bootstrap")
    rig.now = 450 * ms
    rig.recorder.milestone("bundle")
    rig.now = 500 * ms
    val received = rig.recorder.renderReceived()
    rig.now = 520 * ms
    rig.recorder.renderApplied(received)
    assertEquals(
      listOf("start.engine_ms=300", "start.bundle_ms=150", "start.firstRender_ms=70", "start.cold_ms=520"),
      rig.lines,
    )
  }

  @Test
  fun aRenderBeforeTheBundleIsEvaluatedLeavesTheLastPartOfTheStartEmpty() {
    val rig = Rig()
    rig.now = 300 * ms
    rig.recorder.milestone("bootstrap")
    rig.now = 400 * ms
    rig.recorder.renderApplied(rig.recorder.renderReceived())
    rig.now = 450 * ms
    rig.recorder.milestone("bundle")
    assertEquals(
      listOf("start.engine_ms=300", "start.cold_ms=400", "start.bundle_ms=150", "start.firstRender_ms=0"),
      rig.lines,
    )
  }

  @Test
  fun onlyTheFirstRenderEndsTheStartAndSchedulesTheFirstSample() {
    val rig = Rig()
    rig.recorder.milestone("bootstrap")
    rig.recorder.milestone("bundle")
    rig.recorder.renderApplied(rig.recorder.renderReceived())
    rig.recorder.renderApplied(rig.recorder.renderReceived())
    assertEquals(1, rig.lines.count { it.startsWith("start.cold_ms=") })
    assertEquals(listOf(WearMeasureRecorder.FIRST_SAMPLE_DELAY_MS), rig.scheduled.map { it.first })
    rig.scheduled.single().second()
    assertEquals(
      listOf("mem.footprint_kb=40000 at=first", "mem.engine_kb=6000 at=first", "cpu.total_ms=900 at=first"),
      rig.lines.takeLast(3),
    )
  }

  @Test
  fun aSampleWithoutAReadingOfTheEngineHeapWritesTheLineWithoutAValue() {
    val rig = Rig()
    rig.sample = rig.sample.copy(heapKilobytes = null)
    rig.recorder.milestone("bootstrap")
    rig.recorder.milestone("bundle")
    rig.recorder.renderApplied(rig.recorder.renderReceived())
    rig.scheduled.single().second()
    assertEquals(
      listOf("mem.footprint_kb=40000 at=first", "mem.engine_kb at=first", "cpu.total_ms=900 at=first"),
      rig.lines.takeLast(3),
    )
  }

  @Test
  fun theGrowthSamplesAreTakenAfterRender200AndRender600() {
    val rig = Rig()
    for (count in 1..650) rig.recorder.renderApplied(rig.recorder.renderReceived())
    val lines = rig.lines.filter { it.startsWith("mem.footprint_kb=") }
    assertEquals(listOf("mem.footprint_kb=40000 at=render200", "mem.footprint_kb=40000 at=render600"), lines)
  }

  @Test
  fun theGrowthSamplesFollowACollectionAndTheOthersDoNot() {
    val rig = Rig()
    rig.collectTime = 23 * ms
    rig.recorder.milestone("bootstrap")
    rig.recorder.milestone("bundle")
    for (count in 1..650) rig.recorder.renderApplied(rig.recorder.renderReceived())
    // The first sample comes five seconds after the first render, on the scheduler.
    rig.scheduled.single().second()
    rig.recorder.background()
    assertEquals(
      listOf("collect", "sample", "collect", "sample", "sample", "sample"),
      rig.events,
    )
    assertEquals(
      listOf("mem.collect_ms=23 at=render200", "mem.collect_ms=23 at=render600"),
      rig.lines.filter { it.startsWith("mem.collect_ms=") },
    )
    val order = rig.lines.filter { it.startsWith("mem.collect_ms=") || it.startsWith("mem.footprint_kb=") }
    assertEquals(
      listOf(
        "mem.collect_ms=23 at=render200",
        "mem.footprint_kb=40000 at=render200",
        "mem.collect_ms=23 at=render600",
        "mem.footprint_kb=40000 at=render600",
        "mem.footprint_kb=40000 at=first",
        "mem.footprint_kb=40000 at=end",
      ),
      order,
    )
  }

  @Test
  fun theSummariesComeWhenTheAppGoesToTheBackgroundAndStartOver() {
    val rig = Rig()
    for (duration in 1..10) {
      val received = rig.recorder.renderReceived()
      rig.now += duration * ms
      rig.recorder.renderApplied(received)
    }
    rig.lines.clear()
    rig.recorder.background()
    assertEquals(
      listOf(
        "render.apply_ms p50=5.0 p95=10.0 n=10",
        "mem.footprint_kb=40000 at=end",
        "mem.engine_kb=6000 at=end",
        "cpu.total_ms=900 at=end",
      ),
      rig.lines,
    )
    rig.lines.clear()
    rig.recorder.background()
    assertEquals(3, rig.lines.size)
  }

  @Test
  fun anActionIsTimedToTheNextRenderAndOneWithoutARenderIsCountedAsNone() {
    val rig = Rig()
    rig.recorder.actionSent()
    rig.now += 40 * ms
    rig.recorder.renderApplied(rig.recorder.renderReceived())
    rig.recorder.actionSent()
    rig.now += 700 * ms
    rig.recorder.renderApplied(rig.recorder.renderReceived())
    rig.recorder.actionSent()
    rig.lines.clear()
    rig.recorder.background()
    assertEquals("action.roundTrip_ms p50=40.0 p95=40.0 n=1 none=2", rig.lines.first { it.startsWith("action.") })
  }

  @Test
  fun theLinesCarryNamesAndNumbersOnly() {
    val rig = Rig()
    rig.recorder.milestone("bootstrap")
    rig.recorder.milestone("bundle")
    rig.recorder.actionSent()
    rig.recorder.renderApplied(rig.recorder.renderReceived())
    rig.recorder.background()
    val shape = Regex("[a-zA-Z.]+_(ms|kb)(=[0-9]+)?( at=\\w+)?( p50=[0-9.]+ p95=[0-9.]+ n=[0-9]+( none=[0-9]+)?)?")
    assertTrue(rig.lines.toString(), rig.lines.all { shape.matches(it) })
  }
}
