package wearjs.shell

import android.os.Debug
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.os.SystemClock
import android.util.Log

/** What a sample reads from the process. */
/** One sample; [heapKilobytes] is null when the engine's heap could not be read. */
data class WearMeasureSample(val footprintKilobytes: Long, val heapKilobytes: Long?, val cpuMilliseconds: Long)

/**
 * Records the intervals of the start and of the round trips with a monotonic
 * clock, and writes one line per value:
 *
 *     [wear perf] start.cold_ms=812
 *     [wear perf] render.apply_ms p50=1.3 p95=2.8 n=120
 *
 * It takes no input and writes no text that comes from the script. The values
 * are the metrics of docs/guide/performance.md. The clock, the sink, the
 * scheduler, the sample and the collection are parameters so that the JVM tests
 * can drive it. [collect] frees the Java heap before the samples after render
 * 200 and render 600, which `mem.growth` compares. The first and the last
 * sample are taken as the process is.
 */
class WearMeasureRecorder(
  private val clock: () -> Long,
  private val processStart: Long,
  private val write: (String) -> Unit,
  private val schedule: (Long, () -> Unit) -> Unit,
  private val sample: () -> WearMeasureSample,
  private val collect: () -> Unit = {},
) {
  private var bootstrapAt = 0L
  private var bundleAt = 0L
  private var started = false
  private val renderApply = mutableListOf<Double>()
  private val actionRoundTrip = mutableListOf<Double>()
  private val pendingActions = mutableListOf<Long>()
  private var abandoned = 0
  private var renders = 0

  /** The script has reached [name]: "bootstrap" (bootstrap.js evaluated) or "bundle" (the app evaluated). */
  @Synchronized
  fun milestone(name: String) {
    val now = clock()
    when (name) {
      "bootstrap" -> {
        bootstrapAt = now
        write("start.engine_ms=${milliseconds(now - processStart)}")
      }
      "bundle" -> {
        bundleAt = now
        if (bootstrapAt != 0L) write("start.bundle_ms=${milliseconds(now - bootstrapAt)}")
        // The app renders while its bundle is evaluated: a render applied
        // before this point leaves nothing between the bundle and the first render.
        if (started) write("start.firstRender_ms=0")
      }
    }
  }

  /** The shell received a render; the value is given back to [renderApplied]. */
  fun renderReceived(): Long = clock()

  /** The render received at [received] has been applied (main thread). */
  @Synchronized
  fun renderApplied(received: Long) {
    val now = clock()
    renderApply.add(millisecondsOf(now - received))
    renders++
    if (renders == WARM_UP_RENDERS) report("render$WARM_UP_RENDERS")
    if (renders == GROWTH_RENDERS) report("render$GROWTH_RENDERS")
    if (!started) {
      started = true
      if (bundleAt != 0L) write("start.firstRender_ms=${milliseconds(now - bundleAt)}")
      write("start.cold_ms=${milliseconds(now - processStart)}")
      schedule(FIRST_SAMPLE_DELAY_MS) { report("first") }
    }
    for (sent in pendingActions) {
      if (now - sent > ACTION_WINDOW_NS) abandoned++ else actionRoundTrip.add(millisecondsOf(now - sent))
    }
    pendingActions.clear()
  }

  /** An action was sent to the script (main thread). */
  @Synchronized
  fun actionSent() {
    val now = clock()
    val stale = pendingActions.count { now - it > ACTION_WINDOW_NS }
    abandoned += stale
    pendingActions.removeAll { now - it > ACTION_WINDOW_NS }
    pendingActions.add(now)
  }

  /** The app went to the background: the summaries and the second sample. */
  @Synchronized
  fun background() {
    abandoned += pendingActions.size
    pendingActions.clear()
    if (renderApply.isNotEmpty()) write(summary("render.apply", renderApply))
    if (actionRoundTrip.isNotEmpty() || abandoned > 0) {
      write("${summary("action.roundTrip", actionRoundTrip)} none=$abandoned")
    }
    renderApply.clear()
    actionRoundTrip.clear()
    abandoned = 0
    report("end")
  }

  private fun report(point: String) {
    if (point == "render$WARM_UP_RENDERS" || point == "render$GROWTH_RENDERS") {
      val before = clock()
      collect()
      write("mem.collect_ms=${milliseconds(clock() - before)} at=$point")
    }
    val value = sample()
    write("mem.footprint_kb=${value.footprintKilobytes} at=$point")
    // Without a reading the line has no value, which the measure scripts read as none.
    write(if (value.heapKilobytes == null) "mem.engine_kb at=$point" else "mem.engine_kb=${value.heapKilobytes} at=$point")
    write("cpu.total_ms=${value.cpuMilliseconds} at=$point")
  }

  private fun millisecondsOf(nanoseconds: Long): Double = nanoseconds / 1_000_000.0

  private fun milliseconds(nanoseconds: Long): Long = Math.round(millisecondsOf(nanoseconds))

  companion object {
    /** The sampling point after the first render. */
    const val FIRST_SAMPLE_DELAY_MS = 5_000L

    /** The renders after which the warm-up sample is taken; `mem.growth` starts from it. */
    const val WARM_UP_RENDERS = 200

    /** The render after which the second sample for `mem.growth` is taken. */
    const val GROWTH_RENDERS = 600

    /** The longest an action waits for the render that answers it. */
    const val ACTION_WINDOW_NS = 500_000_000L

    /** `name_ms p50=… p95=… n=…`: nearest-rank percentiles with one decimal. */
    fun summary(name: String, values: List<Double>): String {
      val sorted = values.sorted()
      fun rank(fraction: Double): Double =
        if (sorted.isEmpty()) 0.0 else sorted[maxOf(0, Math.ceil(fraction * sorted.size).toInt() - 1)]
      return String.format(java.util.Locale.ROOT, "%s_ms p50=%.1f p95=%.1f n=%d", name, rank(0.5), rank(0.95), sorted.size)
    }
  }
}

/** The recorder of the measure build, on the clock and the logcat tag of the process. */
object WearMeasure {
  /** Whether the engine has a heap of its own (QuickJS); it stays so for the process. */
  @Volatile private var ownHeap = false

  /** Reads the bytes of the engine's own heap, or -1 without a reading; set by the running WearRuntime. */
  @Volatile private var engineBytes: (() -> Long)? = null

  private val recorder: WearMeasureRecorder by lazy {
    val main = Handler(Looper.getMainLooper())
    WearMeasureRecorder(
      clock = { SystemClock.elapsedRealtimeNanos() },
      processStart = Process.getStartElapsedRealtime() * 1_000_000L,
      write = { line -> Log.i("wear.perf", "[wear perf] $line") },
      schedule = { delay, task -> main.postDelayed(task, delay) },
      sample = {
        // QuickJS: the bytes of its own heap, as on watchOS, or no reading
        // (no runtime, or no answer in time); never the Java heap. Rhino has
        // no heap of its own: the Java heap after a collection, which holds
        // the whole app, Rhino included.
        val heap = if (ownHeap) {
          engineBytes?.invoke()?.takeIf { it >= 0 }
        } else {
          System.gc()
          val runtime = Runtime.getRuntime()
          runtime.totalMemory() - runtime.freeMemory()
        }
        WearMeasureSample(
          footprintKilobytes = Debug.getPss(),
          heapKilobytes = heap?.let { it / 1024 },
          cpuMilliseconds = Process.getElapsedCpuTime(),
        )
      },
      // The Java heap of the process, as `System.gc()` and finalizers leave it.
      collect = {
        Runtime.getRuntime().gc()
        System.runFinalization()
        Runtime.getRuntime().gc()
      },
    )
  }

  fun milestone(name: String) = recorder.milestone(name)

  fun renderReceived(): Long = recorder.renderReceived()

  fun renderApplied(received: Long) = recorder.renderApplied(received)

  fun actionSent() = recorder.actionSent()

  fun background() = recorder.background()

  /**
   * How a sample reads the engine's own heap: set by a runtime whose engine
   * has one when it starts, and cleared (null) when it shuts down.
   */
  fun engineMemory(read: (() -> Long)?) {
    if (read != null) ownHeap = true
    engineBytes = read
  }
}
