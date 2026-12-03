/**
 * Kotlin sources of the Motion plugin on Wear OS, generated into the shell
 * only when `capabilities.motion` is on: the pure model (batching, step and
 * altitude baselines, clock conversion, JSON shapes) with its JVM tests, and
 * the SensorManager source behind the `Motion` handler.
 */

import { SHELL_PACKAGE } from './wearos-kotlin'

/** The model: no Android classes, so it runs in plain JVM tests (org.json only). */
export const wearMotionModelKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import org.json.JSONArray
import org.json.JSONObject

/** The sensors of the Motion plugin, by their wire name. */
enum class MotionSensorKind(val wire: String) {
  ACCELEROMETER("accelerometer"),
  GYROSCOPE("gyroscope"),
  STEPS("steps"),
  ALTITUDE("altitude");

  val isAxis: Boolean get() = this == ACCELEROMETER || this == GYROSCOPE

  companion object {
    fun parse(wire: String?): MotionSensorKind? = values().firstOrNull { it.wire == wire }
  }
}

object WearMotionModel {
  /** Axis readings are sent in batches this far apart. */
  const val FLUSH_MS = 100L
  const val DEFAULT_HZ = 10.0
  const val MAX_HZ = 50.0

  /** The sampling period in microseconds that asks for \`hz\` readings a second. */
  fun periodUs(hz: Double): Int {
    val rate = if (hz.isNaN() || hz <= 0.0) DEFAULT_HZ else minOf(hz, MAX_HZ)
    return (1_000_000.0 / rate).toInt()
  }

  /**
   * Sensor event times count nanoseconds since boot; the script reads epoch
   * milliseconds. \`nowEpochMs\` and \`nowElapsedMs\` are the two clocks read together.
   */
  fun epochMs(eventNanos: Long, nowEpochMs: Long, nowElapsedMs: Long): Long =
    nowEpochMs - nowElapsedMs + eventNanos / 1_000_000L

  /** Hectopascals to kilopascals. */
  fun kilopascals(hectopascals: Float): Double = hectopascals / 10.0

  fun axisBatchJson(samples: List<AxisSample>): String {
    val list = JSONArray()
    for (sample in samples) {
      list.put(JSONObject().put("x", sample.x).put("y", sample.y).put("z", sample.z).put("t", sample.t))
    }
    return JSONObject().put("samples", list).toString()
  }

  fun stepsJson(steps: Long, t: Long): String = JSONObject().put("steps", steps).put("t", t).toString()

  fun altitudeJson(relativeAltitude: Double, pressureKpa: Double, t: Long): String =
    JSONObject().put("relativeAltitude", relativeAltitude).put("pressure", pressureKpa).put("t", t).toString()

  fun availabilityJson(available: Map<MotionSensorKind, Boolean>): String {
    val json = JSONObject()
    for (kind in MotionSensorKind.values()) json.put(kind.wire, available[kind] == true)
    return json.toString()
  }

  fun displayJson(display: String): String = JSONObject().put("display", display).toString()
}

/** One three-axis reading; \`t\` is epoch milliseconds. */
data class AxisSample(val x: Double, val y: Double, val z: Double, val t: Long)

/** Collects axis readings until the next flush. */
class AxisBatcher {
  private val pending = mutableListOf<AxisSample>()

  fun add(sample: AxisSample) { pending.add(sample) }

  val isEmpty: Boolean get() = pending.isEmpty()

  /** The readings since the last flush as the event data, or null when there are none. */
  fun flush(): String? {
    if (pending.isEmpty()) return null
    val json = WearMotionModel.axisBatchJson(pending.toList())
    pending.clear()
    return json
  }

  fun clear() { pending.clear() }
}

/**
 * Steps since the first counter value. The counter counts steps since boot, so
 * a lower value than the last one means a reboot: the steps counted so far are
 * kept and the new counter adds to them.
 */
class StepsTracker {
  private var base: Long? = null
  private var last = 0L
  private var carried = 0L

  fun update(counter: Long): Long {
    val first = base
    if (first == null) {
      base = counter
      last = counter
      return 0L
    }
    if (counter < last) {
      carried += last - first
      base = 0L
    }
    last = counter
    return carried + counter - (base ?: 0L)
  }

  fun reset() {
    base = null
    last = 0L
    carried = 0L
  }
}

/** Altitude relative to the first pressure reading; \`altitudeOf(p0, p)\` is SensorManager.getAltitude. */
class AltitudeTracker(private val altitudeOf: (Float, Float) -> Float) {
  private var first: Float? = null

  fun update(hectopascals: Float): Double {
    val p0 = first ?: hectopascals.also { first = it }
    return altitudeOf(p0, hectopascals).toDouble()
  }

  fun reset() { first = null }
}
`

export const wearMotionModelTestKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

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
`

/** The SensorManager source: availability, the permission, listeners that follow the app's phase. */
export const wearMotionKt = (packageName: string = SHELL_PACKAGE): string => `package ${packageName}

import android.content.Context
import android.content.pm.PackageManager
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.SystemClock
import org.json.JSONObject

/**
 * The Motion plugin on SensorManager. Sensor callbacks, the 100 ms flush and
 * every call run on one handler thread, so the state needs no locks; answers
 * go through the \`complete\` closure of the call, once, and readings leave
 * through \`emit\`. The system does not disable sensors when the screen turns
 * off, so the listeners are registered only while the app is in front and are
 * dropped when it leaves (continuous sensors get no events in the background
 * from API 28).
 */
class WearMotionSource(
  private val context: Context,
  private val emit: (event: String, dataJson: String) -> Unit,
  /** Asks the user for runtime permissions; the callback runs once the user has answered. */
  private val askPermissions: (Array<String>, () -> Unit) -> Boolean,
  private val log: (String) -> Unit,
) {
  private val thread = HandlerThread("wear-motion").also { it.start() }
  private val worker = Handler(thread.looper)
  private val main = Handler(Looper.getMainLooper())
  private val sensors = context.getSystemService(Context.SENSOR_SERVICE) as SensorManager
  private val prefs = context.getSharedPreferences("wearjs_motion", Context.MODE_PRIVATE)

  /** What the script asked for: the sensors to run, with the rate of the axis ones. */
  private val wanted = linkedMapOf<MotionSensorKind, Double>()
  private val registered = hashSetOf<MotionSensorKind>()
  private val batchers = mapOf(
    MotionSensorKind.ACCELEROMETER to AxisBatcher(),
    MotionSensorKind.GYROSCOPE to AxisBatcher(),
  )
  private val steps = StepsTracker()
  private val altitude = AltitudeTracker { p0, p -> SensorManager.getAltitude(p0, p) }
  private var inFront = true
  private var flushing = false
  private var stopped = false

  private val flush = object : Runnable {
    override fun run() {
      flushBatches()
      if (registered.any { it.isAxis }) worker.postDelayed(this, WearMotionModel.FLUSH_MS) else flushing = false
    }
  }

  private val listener = object : SensorEventListener {
    override fun onSensorChanged(event: SensorEvent) {
      val t = WearMotionModel.epochMs(event.timestamp, System.currentTimeMillis(), SystemClock.elapsedRealtime())
      when (event.sensor.type) {
        Sensor.TYPE_ACCELEROMETER ->
          batchers.getValue(MotionSensorKind.ACCELEROMETER)
            .add(AxisSample(event.values[0].toDouble(), event.values[1].toDouble(), event.values[2].toDouble(), t))
        Sensor.TYPE_GYROSCOPE ->
          batchers.getValue(MotionSensorKind.GYROSCOPE)
            .add(AxisSample(event.values[0].toDouble(), event.values[1].toDouble(), event.values[2].toDouble(), t))
        Sensor.TYPE_STEP_COUNTER ->
          emit("steps", WearMotionModel.stepsJson(steps.update(event.values[0].toLong()), t))
        Sensor.TYPE_PRESSURE -> {
          val hpa = event.values[0]
          emit("altitude", WearMotionModel.altitudeJson(altitude.update(hpa), WearMotionModel.kilopascals(hpa), t))
        }
      }
    }

    override fun onAccuracyChanged(sensor: Sensor, accuracy: Int) {}
  }

  /** Stops every listener and the thread; for an activity that is going away. */
  fun detach() {
    worker.post {
      stopped = true
      unregisterAll()
      wanted.clear()
      worker.removeCallbacks(flush)
      thread.quitSafely()
    }
  }

  /** The app's phase from the activity: sensors run only while it is in front. */
  fun onPhase(phase: String) {
    worker.post {
      if (stopped) return@post
      inFront = phase == "active"
      if (inFront) registerWanted() else unregisterAll()
    }
  }

  fun handle(method: String, argsJson: String, complete: (String?, String?) -> Unit) {
    val args = try { JSONObject(argsJson) } catch (e: Exception) { JSONObject() }
    worker.post {
      if (stopped) {
        complete(null, "Motion.$method failed: the app is closing")
        return@post
      }
      when (method) {
        "getAvailability" -> complete(availability(), null)
        "requestPermissions" -> requestPermissions(complete)
        "checkPermissions" -> complete(display(), null)
        "startUpdates" -> startUpdates(args, complete)
        "stopUpdates" -> stopUpdates(args, complete)
        else -> complete(null, "Motion.$method is not supported")
      }
    }
  }

  // ---- sensors ----

  private fun typeOf(kind: MotionSensorKind): Int = when (kind) {
    MotionSensorKind.ACCELEROMETER -> Sensor.TYPE_ACCELEROMETER
    MotionSensorKind.GYROSCOPE -> Sensor.TYPE_GYROSCOPE
    MotionSensorKind.STEPS -> Sensor.TYPE_STEP_COUNTER
    MotionSensorKind.ALTITUDE -> Sensor.TYPE_PRESSURE
  }

  private fun sensorOf(kind: MotionSensorKind): Sensor? = sensors.getDefaultSensor(typeOf(kind))

  private fun availability(): String =
    WearMotionModel.availabilityJson(MotionSensorKind.values().associateWith { sensorOf(it) != null })

  private fun registerWanted() {
    for ((kind, hz) in wanted) register(kind, hz)
  }

  private fun register(kind: MotionSensorKind, hz: Double) {
    if (!inFront) return
    val sensor = sensorOf(kind) ?: return
    if (kind in registered) sensors.unregisterListener(listener, sensor)
    // The period is a hint; 50 Hz is far under the 200 Hz limit that needs a permission.
    val period = if (kind.isAxis) WearMotionModel.periodUs(hz) else SensorManager.SENSOR_DELAY_NORMAL
    if (sensors.registerListener(listener, sensor, period, worker)) {
      registered.add(kind)
      if (kind.isAxis && !flushing) {
        flushing = true
        worker.postDelayed(flush, WearMotionModel.FLUSH_MS)
      }
    } else {
      log("Motion: the system refused a listener for \${kind.wire}")
    }
  }

  private fun unregister(kind: MotionSensorKind) {
    if (kind !in registered) return
    registered.remove(kind)
    sensorOf(kind)?.let { sensors.unregisterListener(listener, it) }
    batchers[kind]?.let { batcher ->
      batcher.flush()?.let { emit(kind.wire, it) }
    }
  }

  private fun unregisterAll() {
    for (kind in registered.toList()) unregister(kind)
  }

  private fun flushBatches() {
    for ((kind, batcher) in batchers) batcher.flush()?.let { emit(kind.wire, it) }
  }

  // ---- permission ----

  private fun needsPermission(): Boolean = Build.VERSION.SDK_INT >= 29

  private fun granted(): Boolean =
    !needsPermission() || context.checkSelfPermission(ACTIVITY_RECOGNITION) == PackageManager.PERMISSION_GRANTED

  /** \`{"display": …}\`: granted, denied, or prompt when the user was never asked. */
  private fun display(): String =
    WearMotionModel.displayJson(
      if (granted()) "granted" else if (prefs.getBoolean(ASKED, false)) "denied" else "prompt",
    )

  private fun requestPermissions(complete: (String?, String?) -> Unit) {
    if (granted()) {
      complete(display(), null)
      return
    }
    prefs.edit().putBoolean(ASKED, true).apply()
    // The launcher belongs to the activity and is used from the main thread.
    main.post {
      val asked = askPermissions(arrayOf(ACTIVITY_RECOGNITION)) {
        worker.post { complete(display(), null) }
      }
      if (!asked) worker.post { complete(null, "Motion.requestPermissions failed: the app has no screen to ask on") }
    }
  }

  // ---- updates ----

  private fun startUpdates(args: JSONObject, complete: (String?, String?) -> Unit) {
    val kind = MotionSensorKind.parse(args.optString("sensor"))
    if (kind == null) {
      complete(null, "Motion.startUpdates needs a sensor from accelerometer, gyroscope, steps, altitude")
      return
    }
    if (sensorOf(kind) == null) {
      complete(null, "Motion.startUpdates failed: this watch has no \${kind.wire} sensor")
      return
    }
    if (!kind.isAxis && !granted()) {
      complete(null, "Motion.startUpdates failed: call requestPermissions first")
      return
    }
    val hz = if (kind.isAxis) args.optDouble("hz", WearMotionModel.DEFAULT_HZ) else 0.0
    val running = kind in wanted
    wanted[kind] = hz
    // A second start of a running steps or altitude stream keeps its baseline.
    if (kind.isAxis || !running) register(kind, hz)
    complete(null, null)
  }

  private fun stopUpdates(args: JSONObject, complete: (String?, String?) -> Unit) {
    val kind = MotionSensorKind.parse(args.optString("sensor"))
    if (kind == null) {
      complete(null, "Motion.stopUpdates needs a sensor from accelerometer, gyroscope, steps, altitude")
      return
    }
    wanted.remove(kind)
    unregister(kind)
    batchers[kind]?.clear()
    if (kind == MotionSensorKind.STEPS) steps.reset()
    if (kind == MotionSensorKind.ALTITUDE) altitude.reset()
    complete(null, null)
  }

  private companion object {
    const val ACTIVITY_RECOGNITION = "android.permission.ACTIVITY_RECOGNITION"
    const val ASKED = "permission_asked"
  }
}
`
