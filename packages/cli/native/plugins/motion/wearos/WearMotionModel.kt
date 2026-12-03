package wearjs.shell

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

  /** The sampling period in microseconds that asks for `hz` readings a second. */
  fun periodUs(hz: Double): Int {
    val rate = if (hz.isNaN() || hz <= 0.0) DEFAULT_HZ else minOf(hz, MAX_HZ)
    return (1_000_000.0 / rate).toInt()
  }

  /**
   * Sensor event times count nanoseconds since boot; the script reads epoch
   * milliseconds. `nowEpochMs` and `nowElapsedMs` are the two clocks read together.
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

/** One three-axis reading; `t` is epoch milliseconds. */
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

/** Altitude relative to the first pressure reading; `altitudeOf(p0, p)` is SensorManager.getAltitude. */
class AltitudeTracker(private val altitudeOf: (Float, Float) -> Float) {
  private var first: Float? = null

  fun update(hectopascals: Float): Double {
    val p0 = first ?: hectopascals.also { first = it }
    return altitudeOf(p0, hectopascals).toDouble()
  }

  fun reset() { first = null }
}
