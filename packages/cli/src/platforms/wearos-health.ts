/**
 * Kotlin sources of the Health plugin on Wear OS, generated into the shell only
 * when `capabilities.health` is on: Health Services for a workout and for
 * heart-rate readings, the foreground service that owns a workout, the pure
 * model and its JVM tests.
 */

import { SHELL_PACKAGE } from './wearos-kotlin'

/** Names, permissions by API level, value shapes and the workout state machine; no Android classes beyond org.json. */
export const wearHealthModelKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import java.time.Instant
import java.time.ZoneId
import org.json.JSONArray
import org.json.JSONObject

/**
 * The decisions of the Health plugin that need no Health Services: names,
 * permissions, value shapes and the workout state machine. WearHealth.kt
 * calls them; WearHealthModelTest checks them on the JVM.
 */

enum class HealthMetric(val wire: String) {
  HEART_RATE("heartRate"),
  STEPS("steps"),
  ACTIVE_ENERGY("activeEnergy");

  companion object {
    fun parse(name: String?): HealthMetric? = values().firstOrNull { it.wire == name }

    /** The metric names of a request, in order, without repeats; unknown names are skipped. */
    fun parseAll(array: JSONArray?): List<HealthMetric> {
      val result = mutableListOf<HealthMetric>()
      if (array == null) return result
      for (index in 0 until array.length()) {
        val metric = parse(array.optString(index, ""))
        if (metric != null && metric !in result) result.add(metric)
      }
      return result
    }
  }
}

enum class HealthActivity(val wire: String) {
  RUNNING("running"),
  WALKING("walking"),
  CYCLING("cycling"),
  SWIMMING("swimming"),
  OTHER("other");

  companion object {
    /** A missing activity is \`other\`; a name the API does not know is null. */
    fun parse(name: String?, present: Boolean): HealthActivity? {
      if (!present) return OTHER
      return values().firstOrNull { it.wire == name }
    }
  }
}

/** The totals of the current day that \`getDailyTotals\` reports. */
enum class DailyMetric(val wire: String) {
  STEPS("steps"),
  DISTANCE("distance"),
  ENERGY("energy");

  companion object {
    fun parse(name: String?): DailyMetric? = values().firstOrNull { it.wire == name }

    /** The metric names of a request, in order, without repeats; unknown names are skipped. */
    fun parseAll(array: JSONArray?): List<DailyMetric> {
      val result = mutableListOf<DailyMetric>()
      if (array == null) return result
      for (index in 0 until array.length()) {
        val metric = parse(array.optString(index, ""))
        if (metric != null && metric !in result) result.add(metric)
      }
      return result
    }
  }
}

/** Runtime permissions of the metrics, by device and target API level. */
object HealthPermissionSet {
  const val BODY_SENSORS = "android.permission.BODY_SENSORS"
  const val READ_HEART_RATE = "android.permission.health.READ_HEART_RATE"
  const val ACTIVITY_RECOGNITION = "android.permission.ACTIVITY_RECOGNITION"

  /** READ_HEART_RATE exists from API 36, and an app targeting a lower level keeps BODY_SENSORS. */
  fun heartRate(deviceSdk: Int, targetSdk: Int): String =
    if (deviceSdk >= 36 && targetSdk >= 36) READ_HEART_RATE else BODY_SENSORS

  fun forMetric(metric: HealthMetric, deviceSdk: Int, targetSdk: Int): String = when (metric) {
    HealthMetric.HEART_RATE -> heartRate(deviceSdk, targetSdk)
    HealthMetric.STEPS, HealthMetric.ACTIVE_ENERGY -> ACTIVITY_RECOGNITION
  }

  /** The permissions to ask for a request, each once. */
  fun forRequest(metrics: List<HealthMetric>, deviceSdk: Int, targetSdk: Int): List<String> =
    metrics.map { forMetric(it, deviceSdk, targetSdk) }.distinct()

  /** The requested metrics whose permission was granted. */
  fun granted(
    metrics: List<HealthMetric>, held: Set<String>, deviceSdk: Int, targetSdk: Int,
  ): List<HealthMetric> = metrics.filter { forMetric(it, deviceSdk, targetSdk) in held }

  /** Every daily total needs the activity-recognition permission. */
  fun forDaily(metrics: List<DailyMetric>): List<String> =
    if (metrics.isEmpty()) emptyList() else listOf(ACTIVITY_RECOGNITION)

  /** The requested daily metrics whose permission is held. */
  fun grantedDaily(metrics: List<DailyMetric>, held: Set<String>): List<DailyMetric> =
    if (ACTIVITY_RECOGNITION in held) metrics else emptyList()

  /** The permissions to ask for a request of metrics and daily totals, each once. */
  fun forRequest(
    metrics: List<HealthMetric>, daily: List<DailyMetric>, deviceSdk: Int, targetSdk: Int,
  ): List<String> = (forRequest(metrics, deviceSdk, targetSdk) + forDaily(daily)).distinct()

  /**
   * checkPermissions: the state of every permission the plugin can ask for, by
   * the name the script uses (\`heartRate\`, \`dailySteps\`, …): granted when
   * held, denied when it was asked for and is not held, prompt otherwise.
   */
  fun states(held: Set<String>, asked: Set<String>, deviceSdk: Int, targetSdk: Int): Map<String, String> {
    fun state(permission: String): String = when (permission) {
      in held -> "granted"
      in asked -> "denied"
      else -> "prompt"
    }
    val out = linkedMapOf<String, String>()
    for (metric in HealthMetric.values()) out[metric.wire] = state(forMetric(metric, deviceSdk, targetSdk))
    for (daily in DailyMetric.values()) {
      out["daily" + daily.wire.replaceFirstChar { it.uppercase() }] = state(ACTIVITY_RECOGNITION)
    }
    return out
  }

  /** A foreground service of the health type may only start when one of its sensor permissions is held. */
  fun mayRunHealthService(held: Set<String>, deviceSdk: Int, targetSdk: Int): Boolean =
    heartRate(deviceSdk, targetSdk) in held || ACTIVITY_RECOGNITION in held
}

/**
 * The metrics a workout asks Health Services for: those the device supports
 * for the activity and whose permission is held, because Health Services
 * rejects a request for a data type without its permission.
 */
object HealthWorkoutPlan {
  fun metrics(
    supported: Set<HealthMetric>, held: Set<String>, deviceSdk: Int, targetSdk: Int,
  ): List<HealthMetric> = HealthMetric.values().filter {
    it in supported && HealthPermissionSet.forMetric(it, deviceSdk, targetSdk) in held
  }
}

/**
 * The phases of one workout. A call that does not fit the phase is refused
 * with a message, so a double start or an end without a workout is an error
 * to the app instead of a second session. \`log\` takes the notes about a
 * transition that did not apply (the shell passes its logger).
 */
class WorkoutState(private val log: (String) -> Unit = {}) {
  enum class Phase { IDLE, STARTING, ACTIVE, ENDING }

  var phase = Phase.IDLE
    private set
  var activity: HealthActivity? = null
    private set

  /** idle -> starting. Returns the refusal, or null when the start may go on. */
  fun requestStart(next: HealthActivity): String? {
    if (phase != Phase.IDLE) {
      return "a workout is already \${if (phase == Phase.ENDING) "ending" else "running"}"
    }
    phase = Phase.STARTING
    activity = next
    return null
  }

  /** starting -> active. */
  fun started(): Boolean {
    if (phase != Phase.STARTING) {
      log("started() in phase $phase ignored")
      return false
    }
    phase = Phase.ACTIVE
    return true
  }

  /** starting -> idle, after the exercise could not begin. */
  fun startFailed() {
    if (phase != Phase.STARTING) return
    phase = Phase.IDLE
    activity = null
  }

  /** active -> ending. Returns the refusal, or null when the end may go on. */
  fun requestEnd(): String? = when (phase) {
    Phase.ACTIVE -> { phase = Phase.ENDING; null }
    Phase.IDLE -> "no workout is running"
    Phase.STARTING -> "the workout is still starting"
    Phase.ENDING -> "the workout is already ending"
  }

  /**
   * Any phase -> idle. True when a workout was running or ending, which is
   * when the app must be told that it is over (once).
   */
  fun ended(): Boolean {
    val was = phase
    phase = Phase.IDLE
    activity = null
    return was == Phase.ACTIVE || was == Phase.ENDING
  }

  /** idle -> active, for an exercise this app still owns after its process restarted. */
  fun recovered(owned: HealthActivity): Boolean {
    if (phase != Phase.IDLE) return false
    phase = Phase.ACTIVE
    activity = owned
    return true
  }
}

/**
 * The last value the platform delivered for each daily metric, with the day
 * it belongs to. A data point is placed by the local day of its own end time,
 * so a value for an earlier day is never reported for today, and when the day
 * rolls over the older values drop. The zone is a parameter so tests can fix
 * it; the shell passes the device's.
 */
class DailyTotalsCache {
  private class Entry(val day: Long, val value: Double, val endMs: Long, val arrivedAt: Long)

  private val entries = mutableMapOf<DailyMetric, Entry>()

  companion object {
    /** Epoch ms of the local midnight that starts the day of \`epochMs\`. */
    fun dayStart(epochMs: Long, zone: ZoneId): Long =
      Instant.ofEpochMilli(epochMs).atZone(zone).toLocalDate().atStartOfDay(zone).toInstant().toEpochMilli()

    /**
     * The instant that decides the day of a data point. Its end time, except that
     * an end exactly at midnight closes the day before.
     */
    fun placedAt(startMs: Long, endMs: Long): Long = if (endMs > startMs) endMs - 1 else endMs

    fun round(metric: DailyMetric, value: Double): Double = when (metric) {
      DailyMetric.STEPS -> Math.round(value).toDouble()
      DailyMetric.DISTANCE, DailyMetric.ENERGY -> Math.round(value * 10.0) / 10.0
    }

    /** Restores what \`toJson\` wrote, keeping only today's values; anything unreadable gives an empty cache. */
    fun fromJson(text: String?, nowMs: Long, zone: ZoneId): DailyTotalsCache {
      val cache = DailyTotalsCache()
      try {
        val json = JSONObject(text ?: return cache)
        for (metric in DailyMetric.values()) {
          val item = json.optJSONObject(metric.wire) ?: continue
          cache.entries[metric] = Entry(
            item.getLong("day"), item.getDouble("value"), item.getLong("end"), item.getLong("at"),
          )
        }
      } catch (e: Exception) {
        cache.entries.clear()
      }
      cache.prune(nowMs, zone)
      return cache
    }
  }

  /** Drops the values of earlier days. True when something was dropped. */
  fun prune(nowMs: Long, zone: ZoneId): Boolean {
    val today = dayStart(nowMs, zone)
    return entries.entries.removeAll { it.value.day != today }
  }

  /**
   * Takes a delivered data point. True when the cache changed: a point of an
   * earlier day, or older than the one held for the same day, changes nothing.
   */
  fun record(
    metric: DailyMetric, value: Double, startMs: Long, endMs: Long, arrivedAt: Long, nowMs: Long, zone: ZoneId,
  ): Boolean {
    var changed = prune(nowMs, zone)
    val day = dayStart(placedAt(startMs, endMs), zone)
    if (day != dayStart(nowMs, zone)) return changed
    val rounded = round(metric, value)
    val held = entries[metric]
    if (held != null && (endMs < held.endMs || (held.value == rounded && held.day == day))) return changed
    entries[metric] = Entry(day, rounded, endMs, arrivedAt)
    changed = true
    return changed
  }

  /** The answer for \`getDailyTotals\` and the \`dailyTotals\` event: today's values of the metrics that have one. */
  fun totals(metrics: List<DailyMetric>, nowMs: Long, zone: ZoneId): String {
    val today = dayStart(nowMs, zone)
    val json = JSONObject()
    var updatedAt = 0L
    for (metric in metrics) {
      val entry = entries[metric]?.takeIf { it.day == today } ?: continue
      json.put(metric.wire, HealthJson.number(entry.value))
      updatedAt = Math.max(updatedAt, entry.arrivedAt)
    }
    json.put("from", today)
    json.put("updatedAt", if (updatedAt > 0L) updatedAt else nowMs)
    return json.toString()
  }

  fun toJson(): String {
    val json = JSONObject()
    for ((metric, entry) in entries) {
      json.put(
        metric.wire,
        JSONObject().put("day", entry.day).put("value", entry.value).put("end", entry.endMs).put("at", entry.arrivedAt),
      )
    }
    return json.toString()
  }
}

/** The JSON of answers and events, in the shapes and units of the README. */
object HealthJson {
  fun normalized(metric: HealthMetric, value: Double): Double = when (metric) {
    HealthMetric.HEART_RATE, HealthMetric.STEPS -> Math.round(value).toDouble()
    HealthMetric.ACTIVE_ENERGY -> Math.round(value * 10.0) / 10.0
  }

  fun sample(metric: HealthMetric, value: Double, timestampMs: Long): String {
    val shown = normalized(metric, value)
    return JSONObject()
      .put("metric", metric.wire)
      // A whole number is written without a fraction.
      .put("value", if (shown == Math.floor(shown) && !shown.isInfinite()) shown.toLong() else shown)
      .put("timestamp", timestampMs)
      .toString()
  }

  fun workout(active: Boolean, activity: HealthActivity?): String {
    val json = JSONObject().put("active", active)
    if (active) json.put("activity", (activity ?: HealthActivity.OTHER).wire)
    return json.toString()
  }

  fun granted(metrics: List<HealthMetric>, daily: List<DailyMetric> = emptyList()): String {
    val array = JSONArray()
    metrics.forEach { array.put(it.wire) }
    val dailyArray = JSONArray()
    daily.forEach { dailyArray.put(it.wire) }
    return JSONObject().put("granted", array).put("daily", dailyArray).toString()
  }

  /** A heart-rate reading answer: bpm rounded, the time the sensor gave it. */
  fun reading(bpm: Double, timestampMs: Long, source: String): String =
    JSONObject()
      .put(
        "reading",
        JSONObject()
          .put("bpm", Math.round(bpm))
          .put("timestamp", timestampMs)
          .put("source", source),
      )
      .toString()

  /** The answer when there is no reading. */
  fun noReading(): String = JSONObject().put("reading", JSONObject.NULL).toString()

  /** The \`maxAgeMs\` of a \`readHeartRate\` call, or null when absent or not positive. */
  fun maxAge(args: JSONObject): Long? {
    val value = args.optLong("maxAgeMs", 0L)
    return if (args.has("maxAgeMs") && value > 0L) value else null
  }

  /** Whether a reading taken at \`timestampMs\` is recent enough for \`maxAgeMs\` (null: any age). */
  fun fresh(timestampMs: Long, nowMs: Long, maxAgeMs: Long?): Boolean =
    maxAgeMs == null || nowMs - timestampMs <= maxAgeMs

  /** A whole number is written without a fraction. */
  fun number(value: Double): Any =
    if (value == Math.floor(value) && !value.isInfinite()) value.toLong() else value

  /** Whether \`endWorkout\` saves the workout: true unless \`save\` is false. Health Services keeps no workout, so Wear OS ignores it. */
  fun save(args: JSONObject): Boolean = args.optBoolean("save", true)
}
`

/** Health Services source and the workout foreground service. */
export const wearHealthKt = (packageName: string = SHELL_PACKAGE): string => `package ${packageName}

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.health.services.client.ExerciseUpdateCallback
import androidx.health.services.client.HealthServices
import androidx.health.services.client.MeasureCallback
import androidx.health.services.client.PassiveListenerCallback
import androidx.health.services.client.data.Availability
import androidx.health.services.client.data.DataTypeAvailability
import androidx.health.services.client.data.DataPointContainer
import androidx.health.services.client.data.DataType
import androidx.health.services.client.data.DeltaDataType
import androidx.health.services.client.data.ExerciseConfig
import androidx.health.services.client.data.ExerciseLapSummary
import androidx.health.services.client.data.ExerciseTrackedStatus
import androidx.health.services.client.data.ExerciseType
import androidx.health.services.client.data.ExerciseUpdate
import androidx.health.services.client.data.PassiveListenerConfig
import com.google.common.util.concurrent.ListenableFuture
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.time.Instant
import java.time.ZoneId
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executor
import org.json.JSONObject

/**
 * The native source of the Health plugin, on Health Services:
 * ExerciseClient for a workout, owned by a foreground service of the health
 * type, and MeasureClient for heart rate while the app is in front and no
 * workout runs. Everything here runs on the main thread; answers go through
 * the \`complete\` closure of the call (dropped by the runtime when the script
 * that asked has been replaced) and events through \`emit\`.
 */
class WearHealthSource(
  private val context: Context,
  private val emit: (event: String, dataJson: String) -> Unit,
  /** Asks the user for runtime permissions; the callback gets the outcome per permission. */
  private val askPermissions: (Array<String>, () -> Unit) -> Boolean,
  private val log: (String) -> Unit,
) {
  private val main = Handler(Looper.getMainLooper())
  private val executor: Executor = ContextCompat.getMainExecutor(context)
  private val client = HealthServices.getClient(context)
  private val deviceSdk = Build.VERSION.SDK_INT
  private val targetSdk = context.applicationInfo.targetSdkVersion
  private val state = WorkoutState(log)
  private val streaming = linkedSetOf<HealthMetric>()
  /** The metrics the running workout asks Health Services for. */
  private var workoutMetrics: List<HealthMetric> = emptyList()
  private var startAnswer: ((String?, String?) -> Unit)? = null
  private var startActivity: HealthActivity? = null
  private var endAnswer: ((String?, String?) -> Unit)? = null
  private var measuring = false
  private var inFront = true
  private var announcePending = false

  // Daily totals: Health Services delivers them to a passive listener, which is
  // registered only while the app is in front. The values are kept per local day.
  private val dailyFile = File(context.filesDir, "wearjs/daily-totals.json")
  private val dailyCache = loadDailyCache()
  /** Every daily metric the app has asked for; the listener covers all of them. */
  private val dailyWanted = linkedSetOf<DailyMetric>()
  /** The metrics of the latest \`getDailyTotals\` call: what a \`dailyTotals\` event carries. */
  private var dailyRequested: List<DailyMetric> = emptyList()
  /** What the registered listener covers; empty while none is registered. */
  private var dailyCovered: Set<DailyMetric> = emptySet()
  private var dailyListenerSet = false
  private var dailyPending = false

  // The latest heart rate of a running stream or workout, and the one-shot read.
  private var liveBpm = 0.0
  private var liveAt = 0L
  private var hasLive = false
  private var read: HeartRateRead? = null

  init {
    current = this
    main.post { recoverOwnedExercise() }
  }

  /** Stops listening for an activity that is going away; a running workout stays with its service. */
  fun detach() {
    if (current === this) current = null
    stopMeasuring()
    read?.finish(HealthJson.noReading(), null)
    clearDaily()
  }

  /** The app's phase from the activity: MeasureClient only reads while the app is in front. */
  fun onPhase(phase: String) {
    main.post {
      inFront = phase == "active"
      if (!inFront) {
        stopMeasuring()
        read?.finish(HealthJson.noReading(), null)
        clearDaily()
      } else {
        syncDaily()
        if (HealthMetric.HEART_RATE in streaming && state.phase == WorkoutState.Phase.IDLE) {
          startMeasuring { problem -> if (problem != null) log("heart rate cannot be measured: $problem") }
        }
      }
    }
  }

  fun handle(method: String, argsJson: String, complete: (String?, String?) -> Unit) {
    val args = try { JSONObject(argsJson) } catch (e: Exception) { JSONObject() }
    main.post {
      if (announcePending) {
        announcePending = false
        emit("workout", HealthJson.workout(true, state.activity))
      }
      when (method) {
        "requestPermissions" -> requestPermissions(args, complete)
        "checkPermissions" -> complete(checkPermissions(), null)
        "readHeartRate" -> readHeartRate(args, complete)
        "getDailyTotals" -> getDailyTotals(args, complete)
        "startUpdates" -> startUpdates(args, complete)
        "stopUpdates" -> stopUpdates(args, complete)
        "startWorkout" -> startWorkout(args, complete)
        "endWorkout" -> endWorkout(complete)
        else -> complete(null, "Health.$method is not supported")
      }
    }
  }

  // ---- permissions ----

  private fun held(): Set<String> =
    listOf(
      HealthPermissionSet.BODY_SENSORS,
      HealthPermissionSet.READ_HEART_RATE,
      HealthPermissionSet.ACTIVITY_RECOGNITION,
    ).filter { context.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }.toSet()

  private fun granted(metrics: List<HealthMetric>): List<HealthMetric> =
    HealthPermissionSet.granted(metrics, held(), deviceSdk, targetSdk)

  private fun answerGranted(metrics: List<HealthMetric>, daily: List<DailyMetric>): String =
    HealthJson.granted(granted(metrics), HealthPermissionSet.grantedDaily(daily, held()))

  /** The permissions asked for at least once, kept so a refused one reads as denied rather than prompt. */
  private val askedPrefs = context.getSharedPreferences("wearjs_health", Context.MODE_PRIVATE)

  private fun asked(): Set<String> = askedPrefs.getStringSet("asked", emptySet()) ?: emptySet()

  /** checkPermissions: \`{ "<permission>": "granted" | "denied" | "prompt" }\`, without asking. */
  private fun checkPermissions(): String =
    JSONObject(HealthPermissionSet.states(held(), asked(), deviceSdk, targetSdk)).toString()

  private fun requestPermissions(args: JSONObject, complete: (String?, String?) -> Unit) {
    val metrics = HealthMetric.parseAll(args.optJSONArray("read"))
    val daily = DailyMetric.parseAll(args.optJSONArray("daily"))
    val missing = HealthPermissionSet.forRequest(metrics, daily, deviceSdk, targetSdk).filter { it !in held() }
    if (missing.isEmpty()) {
      complete(answerGranted(metrics, daily), null)
      return
    }
    askedPrefs.edit().putStringSet("asked", asked() + missing).apply()
    val asked = askPermissions(missing.toTypedArray()) {
      main.post { complete(answerGranted(metrics, daily), null) }
    }
    if (!asked) complete(null, "Health.requestPermissions failed: the app has no screen to ask on")
  }

  // ---- updates ----

  private fun startUpdates(args: JSONObject, complete: (String?, String?) -> Unit) {
    val metric = HealthMetric.parse(args.optString("metric"))
    if (metric == null) {
      complete(null, "Health.startUpdates needs a metric: heartRate, steps or activeEnergy")
      return
    }
    if (granted(listOf(metric)).isEmpty()) {
      complete(null, "Health.startUpdates failed: the permission for \${metric.wire} is not granted; call requestPermissions first")
      return
    }
    if (state.phase != WorkoutState.Phase.IDLE) {
      if (metric !in workoutMetrics) {
        complete(null, "Health.startUpdates failed: \${metric.wire} is not available in this workout on this watch")
        return
      }
      streaming.add(metric)
      complete(null, null)
      return
    }
    if (metric != HealthMetric.HEART_RATE) {
      complete(null, "Health.startUpdates failed: \${metric.wire} is only available during a workout on Wear OS; call startWorkout first")
      return
    }
    streaming.add(metric)
    if (!inFront || measuring) {
      complete(null, null)
      return
    }
    startMeasuring { problem ->
      if (problem == null) {
        complete(null, null)
      } else {
        streaming.remove(metric)
        complete(null, "Health.startUpdates failed: $problem")
      }
    }
  }

  private fun stopUpdates(args: JSONObject, complete: (String?, String?) -> Unit) {
    val metric = HealthMetric.parse(args.optString("metric"))
    if (metric == null) {
      complete(null, "Health.stopUpdates needs a metric: heartRate, steps or activeEnergy")
      return
    }
    streaming.remove(metric)
    if (metric == HealthMetric.HEART_RATE) {
      stopMeasuring()
      if (state.phase == WorkoutState.Phase.IDLE) hasLive = false
    }
    complete(null, null)
  }

  private val measureCallback = object : MeasureCallback {
    override fun onAvailabilityChanged(dataType: DeltaDataType<*, *>, availability: Availability) {}

    override fun onDataReceived(data: DataPointContainer) {
      if (HealthMetric.HEART_RATE !in streaming) return
      val boot = bootInstant()
      for (point in data.getData(DataType.HEART_RATE_BPM)) {
        val at = point.getTimeInstant(boot).toEpochMilli()
        noteLive(point.value, at)
        emit("sample", HealthJson.sample(HealthMetric.HEART_RATE, point.value, at))
      }
    }
  }

  private fun noteLive(bpm: Double, at: Long) {
    liveBpm = bpm
    liveAt = at
    hasLive = true
  }

  /**
   * Registers the heart-rate callback after the capability check. \`done\` gets
   * null once the callback is registered, or the reason it could not be.
   */
  private fun startMeasuring(done: (String?) -> Unit) {
    if (measuring) {
      done(null)
      return
    }
    measuring = true
    val measure = client.measureClient
    measure.getCapabilitiesAsync().whenDone(executor, { capabilities ->
      if (!measuring) {
        done(null)
      } else if (DataType.HEART_RATE_BPM !in capabilities.supportedDataTypesMeasure) {
        measuring = false
        done("this watch cannot measure heart rate")
      } else {
        measure.registerMeasureCallback(DataType.HEART_RATE_BPM, measureCallback)
        done(null)
      }
    }, { error ->
      measuring = false
      done(error.message ?: error.javaClass.simpleName)
    })
  }

  private fun stopMeasuring() {
    if (!measuring) return
    measuring = false
    try {
      client.measureClient.unregisterMeasureCallbackAsync(DataType.HEART_RATE_BPM, measureCallback)
    } catch (e: Exception) {
      log("unregistering the heart-rate callback failed: \${e.message}")
    }
  }

  // ---- heart-rate reading ----

  /**
   * One sensor reading for \`readHeartRate\`: registers a MeasureCallback, takes the
   * first heart-rate point delivered while the sensor reports AVAILABLE, and
   * unregisters on every way out (a point, the 30 s timeout, an error, the app
   * leaving the front, a workout starting). Calls made meanwhile share it.
   */
  private inner class HeartRateRead {
    val waiters = mutableListOf<(String?, String?) -> Unit>()
    var done = false
    var registered = false
    private var available = false
    private val timeout = Runnable { finish(HealthJson.noReading(), null) }

    fun begin() {
      main.postDelayed(timeout, READ_TIMEOUT_MS)
    }

    fun finish(json: String?, error: String?) {
      if (done) return
      done = true
      main.removeCallbacks(timeout)
      if (read === this) read = null
      if (registered) {
        registered = false
        try {
          client.measureClient.unregisterMeasureCallbackAsync(DataType.HEART_RATE_BPM, callback)
        } catch (e: Exception) {
          log("unregistering the heart-rate read failed: \${e.message}")
        }
      }
      waiters.forEach { it(json, error) }
      waiters.clear()
    }

    val callback = object : MeasureCallback {
      override fun onAvailabilityChanged(dataType: DeltaDataType<*, *>, availability: Availability) {
        main.post { available = availability == DataTypeAvailability.AVAILABLE }
      }

      override fun onDataReceived(data: DataPointContainer) {
        val boot = bootInstant()
        main.post {
          if (done || !available) return@post
          val point = data.getData(DataType.HEART_RATE_BPM).firstOrNull() ?: return@post
          finish(HealthJson.reading(point.value, point.getTimeInstant(boot).toEpochMilli(), "measured"), null)
        }
      }

      override fun onRegistrationFailed(throwable: Throwable) {
        main.post { finish(null, failure("Health.readHeartRate failed", throwable)) }
      }
    }
  }

  private fun readHeartRate(args: JSONObject, complete: (String?, String?) -> Unit) {
    val maxAge = HealthJson.maxAge(args)
    val now = System.currentTimeMillis()
    val running = HealthMetric.HEART_RATE in streaming || state.phase != WorkoutState.Phase.IDLE
    if (running && hasLive && HealthJson.fresh(liveAt, now, maxAge)) {
      complete(HealthJson.reading(liveBpm, liveAt, "measured"), null)
      return
    }
    if (!inFront) {
      complete(null, "Health.readHeartRate failed: the app must be in front to read the sensor")
      return
    }
    if (HealthPermissionSet.heartRate(deviceSdk, targetSdk) !in held()) {
      complete(null, "Health.readHeartRate failed: the heart-rate permission is not granted; call requestPermissions first")
      return
    }
    if (state.phase != WorkoutState.Phase.IDLE) {
      // The workout owns the sensor and has not delivered a value (recent enough) yet.
      complete(HealthJson.noReading(), null)
      return
    }
    val pending = read
    if (pending != null) {
      pending.waiters.add(complete)
      return
    }
    val session = HeartRateRead()
    session.waiters.add(complete)
    read = session
    session.begin()
    val measure = client.measureClient
    measure.getCapabilitiesAsync().whenDone(executor, { capabilities ->
      if (session.done) return@whenDone
      if (DataType.HEART_RATE_BPM !in capabilities.supportedDataTypesMeasure) {
        session.finish(null, "Health.readHeartRate failed: this watch cannot measure heart rate")
        return@whenDone
      }
      try {
        measure.registerMeasureCallback(DataType.HEART_RATE_BPM, session.callback)
        session.registered = true
      } catch (e: Exception) {
        session.finish(null, failure("Health.readHeartRate failed", e))
      }
    }, { error ->
      session.finish(null, failure("Health.readHeartRate failed", error))
    })
  }

  // ---- daily totals ----

  private fun loadDailyCache(): DailyTotalsCache {
    val text = try { if (dailyFile.exists()) dailyFile.readText() else null } catch (e: Exception) { null }
    return DailyTotalsCache.fromJson(text, System.currentTimeMillis(), ZoneId.systemDefault())
  }

  /** Writes the cache to a temporary file and moves it over the old one, so a crash leaves one whole file. */
  private fun saveDailyCache() {
    try {
      val parent = dailyFile.parentFile ?: return
      parent.mkdirs()
      val temp = File(parent, dailyFile.name + ".tmp")
      temp.writeText(dailyCache.toJson())
      Files.move(temp.toPath(), dailyFile.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
    } catch (e: Exception) {
      log("saving the daily totals failed: \${e.message}")
    }
  }

  private fun dailyDataTypeOf(metric: DailyMetric): DataType<*, *> = when (metric) {
    DailyMetric.STEPS -> DataType.STEPS_DAILY
    DailyMetric.DISTANCE -> DataType.DISTANCE_DAILY
    DailyMetric.ENERGY -> DataType.CALORIES_DAILY
  }

  private fun getDailyTotals(args: JSONObject, complete: (String?, String?) -> Unit) {
    val metrics = DailyMetric.parseAll(args.optJSONArray("metrics"))
    if (metrics.isEmpty()) {
      complete(null, "Health.getDailyTotals needs metrics from steps, distance, energy, e.g. { metrics: ['steps'] }")
      return
    }
    if (HealthPermissionSet.grantedDaily(metrics, held()).isEmpty()) {
      complete(null, "Health.getDailyTotals failed: call requestPermissions with { daily: [...] } first")
      return
    }
    dailyRequested = metrics
    dailyWanted.addAll(metrics)
    syncDaily()
    complete(dailyCache.totals(metrics, System.currentTimeMillis(), ZoneId.systemDefault()), null)
  }

  /** Registers the passive listener for every metric asked for, when the app is in front and it is not yet covering them. */
  private fun syncDaily() {
    if (!inFront || dailyWanted.isEmpty() || dailyPending) return
    if (dailyCovered.containsAll(dailyWanted)) return
    if (HealthPermissionSet.ACTIVITY_RECOGNITION !in held()) return
    dailyPending = true
    val wanted = dailyWanted.toSet()
    val passive = client.passiveMonitoringClient
    passive.getCapabilitiesAsync().whenDone(executor, { capabilities ->
      dailyPending = false
      if (!inFront) return@whenDone
      val types = wanted.map { dailyDataTypeOf(it) }
        .filter { it in capabilities.supportedDataTypesPassiveMonitoring }
        .toSet()
      if (types.isNotEmpty()) {
        try {
          passive.setPassiveListenerCallback(
            PassiveListenerConfig.builder().setDataTypes(types).build(),
            dailyCallback,
          )
          dailyListenerSet = true
        } catch (e: Exception) {
          log("the daily totals listener was not registered: \${e.message}")
        }
      }
      dailyCovered = wanted
      syncDaily()
    }, { error ->
      dailyPending = false
      log("the passive capabilities could not be read: \${error.message}")
    })
  }

  /** Removes the passive listener when the app leaves the front; it is registered again on return. */
  private fun clearDaily() {
    dailyCovered = emptySet()
    if (!dailyListenerSet) return
    dailyListenerSet = false
    try {
      client.passiveMonitoringClient.clearPassiveListenerCallbackAsync()
    } catch (e: Exception) {
      log("clearing the daily totals listener failed: \${e.message}")
    }
  }

  private val dailyCallback = object : PassiveListenerCallback {
    override fun onNewDataPointsReceived(dataPoints: DataPointContainer) {
      val arrivedAt = System.currentTimeMillis()
      main.post { takeDailyPoints(dataPoints, arrivedAt) }
    }

    override fun onRegistrationFailed(throwable: Throwable) {
      log("the daily totals listener was refused: \${throwable.message}")
    }
  }

  private fun takeDailyPoints(dataPoints: DataPointContainer, arrivedAt: Long) {
    val zone = ZoneId.systemDefault()
    val boot = bootInstant()
    var changed = false
    // Each daily point spans from the local midnight to the time it was taken.
    for (point in dataPoints.getData(DataType.STEPS_DAILY)) {
      changed = dailyCache.record(
        DailyMetric.STEPS, point.value.toDouble(),
        point.getStartInstant(boot).toEpochMilli(), point.getEndInstant(boot).toEpochMilli(), arrivedAt, arrivedAt, zone,
      ) || changed
    }
    for (point in dataPoints.getData(DataType.DISTANCE_DAILY)) {
      changed = dailyCache.record(
        DailyMetric.DISTANCE, point.value,
        point.getStartInstant(boot).toEpochMilli(), point.getEndInstant(boot).toEpochMilli(), arrivedAt, arrivedAt, zone,
      ) || changed
    }
    for (point in dataPoints.getData(DataType.CALORIES_DAILY)) {
      changed = dailyCache.record(
        DailyMetric.ENERGY, point.value,
        point.getStartInstant(boot).toEpochMilli(), point.getEndInstant(boot).toEpochMilli(), arrivedAt, arrivedAt, zone,
      ) || changed
    }
    if (!changed) return
    saveDailyCache()
    if (inFront && dailyRequested.isNotEmpty()) {
      emit("dailyTotals", dailyCache.totals(dailyRequested, arrivedAt, zone))
    }
  }

  // ---- workout ----

  private fun exerciseTypeOf(activity: HealthActivity): ExerciseType = when (activity) {
    HealthActivity.RUNNING -> ExerciseType.RUNNING
    HealthActivity.WALKING -> ExerciseType.WALKING
    HealthActivity.CYCLING -> ExerciseType.BIKING
    HealthActivity.SWIMMING -> ExerciseType.SWIMMING_POOL
    HealthActivity.OTHER -> ExerciseType.WORKOUT
  }

  private fun activityOf(type: ExerciseType): HealthActivity = when (type) {
    ExerciseType.RUNNING -> HealthActivity.RUNNING
    ExerciseType.WALKING -> HealthActivity.WALKING
    ExerciseType.BIKING -> HealthActivity.CYCLING
    ExerciseType.SWIMMING_POOL -> HealthActivity.SWIMMING
    else -> HealthActivity.OTHER
  }

  private fun dataTypeOf(metric: HealthMetric): DataType<*, *> = when (metric) {
    HealthMetric.HEART_RATE -> DataType.HEART_RATE_BPM
    HealthMetric.STEPS -> DataType.STEPS_TOTAL
    HealthMetric.ACTIVE_ENERGY -> DataType.CALORIES_TOTAL
  }

  private fun startWorkout(args: JSONObject, complete: (String?, String?) -> Unit) {
    val activity = HealthActivity.parse(args.optString("activity"), args.has("activity"))
    if (activity == null) {
      complete(null, "Health.startWorkout needs an activity: running, walking, cycling, swimming or other")
      return
    }
    val refusal = state.requestStart(activity)
    if (refusal != null) {
      complete(null, "Health.startWorkout failed: $refusal")
      return
    }
    val permissions = held()
    if (!HealthPermissionSet.mayRunHealthService(permissions, deviceSdk, targetSdk)) {
      state.startFailed()
      complete(null, "Health.startWorkout failed: no sensor permission is granted; call requestPermissions first")
      return
    }
    val type = exerciseTypeOf(activity)
    client.exerciseClient.getCapabilitiesAsync().whenDone(executor, { capabilities ->
      if (type !in capabilities.supportedExerciseTypes) {
        state.startFailed()
        complete(null, "Health.startWorkout failed: this watch does not support the \${activity.wire} activity")
        return@whenDone
      }
      val offered = capabilities.getExerciseTypeCapabilities(type).supportedDataTypes
      val supported = HealthMetric.values().filter { dataTypeOf(it) in offered }.toSet()
      workoutMetrics = HealthWorkoutPlan.metrics(supported, permissions, deviceSdk, targetSdk)
      startAnswer = complete
      startActivity = activity
      stopMeasuring()
      read?.finish(HealthJson.noReading(), null)
      try {
        ContextCompat.startForegroundService(context, Intent(context, WearWorkoutService::class.java))
      } catch (e: Exception) {
        failStart("the workout service could not start: \${e.message}")
      }
    }, { error ->
      state.startFailed()
      complete(null, failure("Health.startWorkout failed", error))
    })
  }

  private fun failStart(problem: String) {
    val answer = startAnswer
    startAnswer = null
    state.startFailed()
    workoutMetrics = emptyList()
    WearWorkoutService.stop(context)
    // The system's text is not matched against the wording rules.
    answer?.invoke(null, WearError.message(WearErrorCode.NATIVE_ERROR, "Health.startWorkout failed: $problem"))
    resumeMeasuring()
  }

  /** Called by the service once it runs in the foreground: the exercise starts under it. */
  internal fun serviceStarted() {
    main.post {
      val activity = startActivity
      if (startAnswer == null || activity == null) {
        // No workout is waiting for the service (a restart of the process): nothing to own.
        if (state.phase == WorkoutState.Phase.IDLE) WearWorkoutService.stop(context)
        return@post
      }
      val config = ExerciseConfig(
        exerciseType = exerciseTypeOf(activity),
        dataTypes = workoutMetrics.map { dataTypeOf(it) }.toSet(),
        isAutoPauseAndResumeEnabled = false,
        isGpsEnabled = false,
      )
      val exercise = client.exerciseClient
      exercise.setUpdateCallback(updateCallback)
      // The future's result is Void, always null: the parameter is typed so,
      // or Kotlin's null check on it ends the process.
      exercise.startExerciseAsync(config).whenDone(executor, { _: Void? ->
        val answer = startAnswer
        startAnswer = null
        if (state.started()) emit("workout", HealthJson.workout(true, activity))
        answer?.invoke(null, null)
      }, { error ->
        exercise.clearUpdateCallbackAsync(updateCallback)
        failStart(error.message ?: error.javaClass.simpleName)
      })
    }
  }

  /** \`save\` is accepted and has no effect: Health Services keeps no workout of its own. */
  private fun endWorkout(complete: (String?, String?) -> Unit) {
    val refusal = state.requestEnd()
    if (refusal != null) {
      complete(null, "Health.endWorkout failed: $refusal")
      return
    }
    endAnswer = complete
    client.exerciseClient.endExerciseAsync().whenDone(executor, { _: Void? ->
      // The ended state arrives as an update; if it does not, end here.
      main.postDelayed({ if (state.phase == WorkoutState.Phase.ENDING) workoutEnded() }, 3000)
    }, { error ->
      val answer = endAnswer
      endAnswer = null
      answer?.invoke(null, failure("Health.endWorkout failed", error))
      workoutEnded()
    })
  }

  private fun workoutEnded() {
    if (state.phase == WorkoutState.Phase.ACTIVE) state.requestEnd()
    val wasRunning = state.ended()
    workoutMetrics = emptyList()
    if (HealthMetric.HEART_RATE !in streaming) hasLive = false
    try {
      client.exerciseClient.clearUpdateCallbackAsync(updateCallback)
    } catch (e: Exception) {
      log("clearing the exercise callback failed: \${e.message}")
    }
    WearWorkoutService.stop(context)
    if (wasRunning) emit("workout", HealthJson.workout(false, null))
    val answer = endAnswer
    endAnswer = null
    answer?.invoke(null, null)
    resumeMeasuring()
  }

  private fun resumeMeasuring() {
    if (inFront && HealthMetric.HEART_RATE in streaming && state.phase == WorkoutState.Phase.IDLE) {
      startMeasuring { problem -> if (problem != null) log("heart rate cannot be measured: $problem") }
    }
  }

  private val updateCallback = object : ExerciseUpdateCallback {
    override fun onExerciseUpdateReceived(update: ExerciseUpdate) {
      if (update.exerciseStateInfo.state.isEnded) {
        // Ended by endWorkout, by another app, or because a permission was revoked.
        workoutEnded()
        return
      }
      val metrics = update.latestMetrics
      val boot = bootInstant()
      for (point in metrics.getData(DataType.HEART_RATE_BPM)) {
        val at = point.getTimeInstant(boot).toEpochMilli()
        noteLive(point.value, at)
        if (HealthMetric.HEART_RATE in streaming) {
          emit("sample", HealthJson.sample(HealthMetric.HEART_RATE, point.value, at))
        }
      }
      if (HealthMetric.STEPS in streaming) {
        metrics.getData(DataType.STEPS_TOTAL)?.let {
          emit("sample", HealthJson.sample(HealthMetric.STEPS, it.total.toDouble(), it.end.toEpochMilli()))
        }
      }
      if (HealthMetric.ACTIVE_ENERGY in streaming) {
        metrics.getData(DataType.CALORIES_TOTAL)?.let {
          emit("sample", HealthJson.sample(HealthMetric.ACTIVE_ENERGY, it.total, it.end.toEpochMilli()))
        }
      }
    }

    override fun onLapSummaryReceived(lapSummary: ExerciseLapSummary) {}

    override fun onRegistered() {}

    override fun onRegistrationFailed(throwable: Throwable) {
      log("the exercise callback was not registered: \${throwable.message}")
    }

    override fun onAvailabilityChanged(dataType: DataType<*, *>, availability: Availability) {}
  }

  /**
   * An exercise this app started before its process or activity was recreated
   * is still running under its service: pick it up again. The script of the
   * new process asks for its metrics again.
   */
  private fun recoverOwnedExercise() {
    val exercise = client.exerciseClient
    exercise.getCurrentExerciseInfoAsync().whenDone(executor, { info ->
      if (info.exerciseTrackedStatus == ExerciseTrackedStatus.OWNED_EXERCISE_IN_PROGRESS) {
        if (state.recovered(activityOf(info.exerciseType))) {
          exercise.setUpdateCallback(updateCallback)
          workoutMetrics = HealthMetric.values().toList()
          announcePending = true
          emit("workout", HealthJson.workout(true, state.activity))
        }
      }
    }, { log("the current exercise could not be read: \${it.message}") })
  }

  private fun bootInstant(): Instant = Instant.ofEpochMilli(System.currentTimeMillis() - SystemClock.elapsedRealtime())

  companion object {
    private const val READ_TIMEOUT_MS = 30_000L

    /** [prefix], then the error's text, marked with the code it stands for (WearError in WearPolicy.kt). */
    fun failure(prefix: String, error: Throwable): String =
      WearError.message(WearError.code(error), "$prefix: \${error.message ?: error.javaClass.simpleName}")

    /** The source of the running activity; the service reaches it from here. */
    @Volatile var current: WearHealthSource? = null
      private set
  }
}

/** Completes a Health Services future on \`executor\` without a Guava or coroutines dependency. */
private fun <T> ListenableFuture<T>.whenDone(
  executor: Executor,
  onResult: (T) -> Unit,
  onFailure: (Throwable) -> Unit,
) {
  addListener({
    val outcome = try {
      Result.success(get())
    } catch (e: ExecutionException) {
      Result.failure(e.cause ?: e)
    } catch (e: Exception) {
      Result.failure(e)
    }
    outcome.fold(onResult, onFailure)
  }, executor)
}

/**
 * The foreground service that owns a workout. Health Services needs a service
 * of the health type for an exercise to keep running with the screen off, and
 * a foreground service needs a notification. There is no ongoing-activity
 * entry on the watch face; that belongs to the sessions plugin.
 */
class WearWorkoutService : Service() {

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val manager = getSystemService(NotificationManager::class.java)
    manager.createNotificationChannel(
      NotificationChannel(CHANNEL, "Workout", NotificationManager.IMPORTANCE_LOW),
    )
    val label = applicationInfo.loadLabel(packageManager).toString()
    val open = packageManager.getLaunchIntentForPackage(packageName)?.let {
      PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE)
    }
    val notification: Notification = NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(android.R.drawable.ic_menu_info_details)
      .setContentTitle(label)
      .setContentText("Workout in progress")
      .setOngoing(true)
      .setCategory(NotificationCompat.CATEGORY_WORKOUT)
      .setContentIntent(open)
      .build()
    val type = if (Build.VERSION.SDK_INT >= 34) {
      ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH
    } else {
      ServiceInfo.FOREGROUND_SERVICE_TYPE_MANIFEST
    }
    try {
      ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, type)
    } catch (e: Exception) {
      stopSelf()
      return START_NOT_STICKY
    }
    WearHealthSource.current?.serviceStarted() ?: stopSelf()
    return START_NOT_STICKY
  }

  companion object {
    private const val CHANNEL = "wear_workout"
    private const val NOTIFICATION_ID = 7101

    fun stop(context: Context) {
      context.stopService(Intent(context, WearWorkoutService::class.java))
    }
  }
}
`

/** JVM tests of the model. */
export const wearHealthModelTestKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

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
    assertFalse(JSONObject(HealthJson.workout(false, HealthActivity.RUNNING)).has("activity"))
    assertEquals("other", JSONObject(HealthJson.workout(true, null)).getString("activity"))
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
`
