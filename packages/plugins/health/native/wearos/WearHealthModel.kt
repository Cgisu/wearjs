package wearjs.shell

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
    /** A missing activity is `other`; a name the API does not know is null. */
    fun parse(name: String?, present: Boolean): HealthActivity? {
      if (!present) return OTHER
      return values().firstOrNull { it.wire == name }
    }
  }
}

/** The totals of the current day that `getDailyTotals` reports. */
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
   * the name the script uses (`heartRate`, `dailySteps`, …): granted when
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
 * to the app instead of a second session. Paused is not a phase: an active
 * workout is paused or running, as the exercise updates last reported it.
 * `log` takes the notes about a transition that did not apply (the shell
 * passes its logger).
 */
class WorkoutState(private val log: (String) -> Unit = {}) {
  enum class Phase { IDLE, STARTING, ACTIVE, ENDING }

  /** What a pause or resume call does next. */
  sealed class Change {
    /** The workout is in that state already: the call resolves at once. */
    object Done : Change()

    /** Ask Health Services, then wait for an update with the state. */
    object Ask : Change()

    /** The same change is asked already: wait with it. */
    object Wait : Change()

    /** There is no workout. */
    object NoWorkout : Change()

    /** The call does not fit now; the reason is the message's end. */
    data class Refused(val reason: String) : Change()
  }

  var phase = Phase.IDLE
    private set
  var activity: HealthActivity? = null
    private set

  /** Whether the updates last reported the exercise paused; false outside an active workout. */
  var paused = false
    private set

  /** The paused state asked of Health Services and not reported yet. */
  var pending: Boolean? = null
    private set

  /**
   * True from a recovery until the recovered exercise reports a paused or
   * running state: until then the plugin does not know which it is.
   */
  var awaitingFirstReport = false
    private set

  /** idle -> starting. Returns the refusal, or null when the start may go on. */
  fun requestStart(next: HealthActivity): String? {
    if (phase != Phase.IDLE) {
      return "a workout is already ${if (phase == Phase.ENDING) "ending" else "running"}"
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
    paused = false
    pending = null
    awaitingFirstReport = false
    return was == Phase.ACTIVE || was == Phase.ENDING
  }

  /**
   * idle -> active, for an exercise this app still owns after its process
   * restarted. Whether it is paused comes with its first update.
   */
  fun recovered(owned: HealthActivity): Boolean {
    if (phase != Phase.IDLE) return false
    phase = Phase.ACTIVE
    activity = owned
    paused = false
    pending = null
    awaitingFirstReport = true
    return true
  }

  /**
   * A call to pause (`true`) or resume (`false`) the workout. Only an active
   * workout changes, one change at a time; a call for the state the updates
   * reported changes nothing. Before a recovered exercise has reported its
   * state, the change is asked: a pause of a paused exercise, and a resume of
   * a running one, have no effect (ExerciseClient), and the first update
   * answers the call.
   */
  fun requestPause(target: Boolean): Change {
    when (phase) {
      Phase.IDLE -> return Change.NoWorkout
      Phase.STARTING -> return Change.Refused("the workout is still starting")
      Phase.ENDING -> return Change.Refused("the workout is already ending")
      Phase.ACTIVE -> {}
    }
    val asked = pending
    if (asked != null) {
      return if (asked == target) Change.Wait
      else Change.Refused(if (asked) "the workout is pausing" else "the workout is resuming")
    }
    if (paused == target && !awaitingFirstReport) return Change.Done
    pending = target
    return Change.Ask
  }

  /**
   * An update reported the exercise paused or running. True when the app is
   * told: the state changed, or it is the first report of a recovered
   * exercise.
   */
  fun reported(paused: Boolean): Boolean {
    if (phase != Phase.ACTIVE) return false
    if (pending == paused) pending = null
    val first = awaitingFirstReport
    awaitingFirstReport = false
    if (!first && this.paused == paused) return false
    this.paused = paused
    return true
  }

  /** The change asked of Health Services was refused. */
  fun changeFailed() {
    pending = null
  }

  /** No update will report the state of a recovered exercise: it stays as it is known. */
  fun reportMissing() {
    awaitingFirstReport = false
    pending = null
  }
}

/**
 * The active time of a workout as its notification shows it: `activeMs` at the
 * epoch time `atMs`, counting on from there while the workout runs. Health
 * Services gives both in ExerciseUpdate.activeDurationCheckpoint
 * (developer.android.com/health-and-fitness/health-services/active-data).
 */
data class WorkoutClock(val activeMs: Long, val atMs: Long, val paused: Boolean) {

  /** The epoch time at which a stopwatch of the active time reads zero. */
  val zeroMs: Long get() = atMs - activeMs

  /** The same zero on the elapsedRealtime clock, which the ongoing activity counts on. */
  fun zeroElapsed(nowEpoch: Long, nowElapsed: Long): Long = nowElapsed - (nowEpoch - zeroMs)

  /** The elapsedRealtime value at which that stopwatch stands still; null while the workout runs. */
  fun pausedElapsed(nowEpoch: Long, nowElapsed: Long): Long? =
    if (paused) zeroElapsed(nowEpoch, nowElapsed) + activeMs else null

  /** This clock paused or running from `nowMs`, for an update that carries no checkpoint. */
  fun turned(paused: Boolean, nowMs: Long): WorkoutClock = when {
    paused == this.paused -> this
    paused -> WorkoutClock(maxOf(0L, nowMs - zeroMs), nowMs, true)
    else -> WorkoutClock(activeMs, nowMs, false)
  }

  /**
   * Whether the notification that shows `shown` has to be posted again: the
   * workout was paused or resumed, or the time is off by a second or more.
   * The system counts the time in between.
   */
  fun differsFrom(shown: WorkoutClock): Boolean {
    if (paused != shown.paused) return true
    val shift = if (paused) activeMs - shown.activeMs else zeroMs - shown.zeroMs
    return Math.abs(shift) >= 1000L
  }
}

/**
 * What a workout's Live Update carries, as plain values the JVM tests can
 * read; WearWorkoutService applies them to the builder.
 */
data class WorkoutLiveUpdatePlan(
  val text: String,
  /** The notification counts the time with the chronometer, without updates from the app. */
  val usesChronometer: Boolean,
  /** `when` in epoch milliseconds: where the active time reads zero; null for no time. */
  val whenMs: Long?,
  /** The text of the status chip; null leaves the chip to the chronometer. */
  val shortCriticalText: String?,
)

object WorkoutNotification {
  /** Wear OS 7 is Android 17, API level 37 (developer.android.com/training/wearables/versions/7/changes). */
  const val LIVE_UPDATE_SDK = 37

  /**
   * True when the notification is a Live Update: API 37 or higher and the app
   * may post promoted notifications. False means the Ongoing Activity. The
   * sessions plugin decides the same way; each plugin installs alone, so each
   * has the rule.
   */
  fun usesLiveUpdate(sdkInt: Int, canPostPromoted: Boolean): Boolean =
    sdkInt >= LIVE_UPDATE_SDK && canPostPromoted

  fun text(paused: Boolean): String = if (paused) "Workout paused" else "Workout in progress"

  /**
   * The Live Update of a workout. A chronometer cannot stand still, so a paused
   * workout shows its time as text, in the notification and in the chip.
   */
  fun liveUpdate(clock: WorkoutClock): WorkoutLiveUpdatePlan =
    if (clock.paused) {
      val time = duration(clock.activeMs)
      WorkoutLiveUpdatePlan("${text(true)} \u00b7 $time", usesChronometer = false, whenMs = null, shortCriticalText = time)
    } else {
      WorkoutLiveUpdatePlan(text(false), usesChronometer = true, whenMs = clock.zeroMs, shortCriticalText = null)
    }

  /** `12:05`, or `1:02:05` from an hour on. */
  fun duration(ms: Long): String {
    val seconds = maxOf(0L, ms) / 1000
    val two = { value: Long -> value.toString().padStart(2, '0') }
    val hours = seconds / 3600
    val minutes = seconds / 60 % 60
    return if (hours > 0) "$hours:${two(minutes)}:${two(seconds % 60)}" else "$minutes:${two(seconds % 60)}"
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
    /** Epoch ms of the local midnight that starts the day of `epochMs`. */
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

    /** Restores what `toJson` wrote, keeping only today's values; anything unreadable gives an empty cache. */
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

  /** The answer for `getDailyTotals` and the `dailyTotals` event: today's values of the metrics that have one. */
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

  /** The data of the `workout` event and the answer of `getWorkout`. */
  fun workout(active: Boolean, activity: HealthActivity?, paused: Boolean = false): String {
    val json = JSONObject().put("active", active)
    if (active) json.put("activity", (activity ?: HealthActivity.OTHER).wire).put("paused", paused)
    return json.toString()
  }

  /**
   * The workout as the app knows it: active from the start until it is
   * reported over, so a workout that is ending is still active.
   */
  fun workout(state: WorkoutState): String {
    val active = state.phase == WorkoutState.Phase.ACTIVE || state.phase == WorkoutState.Phase.ENDING
    return workout(active, state.activity, state.paused)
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

  /** The `maxAgeMs` of a `readHeartRate` call, or null when absent or not positive. */
  fun maxAge(args: JSONObject): Long? {
    val value = args.optLong("maxAgeMs", 0L)
    return if (args.has("maxAgeMs") && value > 0L) value else null
  }

  /** Whether a reading taken at `timestampMs` is recent enough for `maxAgeMs` (null: any age). */
  fun fresh(timestampMs: Long, nowMs: Long, maxAgeMs: Long?): Boolean =
    maxAgeMs == null || nowMs - timestampMs <= maxAgeMs

  /** A whole number is written without a fraction. */
  fun number(value: Double): Any =
    if (value == Math.floor(value) && !value.isInfinite()) value.toLong() else value

  /** Whether `endWorkout` saves the workout: true unless `save` is false. Health Services keeps no workout, so Wear OS ignores it. */
  fun save(args: JSONObject): Boolean = args.optBoolean("save", true)
}
