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

  fun granted(metrics: List<HealthMetric>): String {
    val array = JSONArray()
    metrics.forEach { array.put(it.wire) }
    return JSONObject().put("granted", array).toString()
  }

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
import androidx.health.services.client.data.Availability
import androidx.health.services.client.data.DataPointContainer
import androidx.health.services.client.data.DataType
import androidx.health.services.client.data.DeltaDataType
import androidx.health.services.client.data.ExerciseConfig
import androidx.health.services.client.data.ExerciseLapSummary
import androidx.health.services.client.data.ExerciseTrackedStatus
import androidx.health.services.client.data.ExerciseType
import androidx.health.services.client.data.ExerciseUpdate
import com.google.common.util.concurrent.ListenableFuture
import java.time.Instant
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

  init {
    current = this
    main.post { recoverOwnedExercise() }
  }

  /** Stops listening for an activity that is going away; a running workout stays with its service. */
  fun detach() {
    if (current === this) current = null
    stopMeasuring()
  }

  /** The app's phase from the activity: MeasureClient only reads while the app is in front. */
  fun onPhase(phase: String) {
    main.post {
      inFront = phase == "active"
      if (!inFront) {
        stopMeasuring()
      } else if (HealthMetric.HEART_RATE in streaming && state.phase == WorkoutState.Phase.IDLE) {
        startMeasuring { problem -> if (problem != null) log("heart rate cannot be measured: $problem") }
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

  private fun requestPermissions(args: JSONObject, complete: (String?, String?) -> Unit) {
    val metrics = HealthMetric.parseAll(args.optJSONArray("read"))
    val missing = HealthPermissionSet.forRequest(metrics, deviceSdk, targetSdk).filter { it !in held() }
    if (missing.isEmpty()) {
      complete(HealthJson.granted(granted(metrics)), null)
      return
    }
    val asked = askPermissions(missing.toTypedArray()) {
      main.post { complete(HealthJson.granted(granted(metrics)), null) }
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
    if (metric == HealthMetric.HEART_RATE) stopMeasuring()
    complete(null, null)
  }

  private val measureCallback = object : MeasureCallback {
    override fun onAvailabilityChanged(dataType: DeltaDataType<*, *>, availability: Availability) {}

    override fun onDataReceived(data: DataPointContainer) {
      if (HealthMetric.HEART_RATE !in streaming) return
      val boot = bootInstant()
      for (point in data.getData(DataType.HEART_RATE_BPM)) {
        emit("sample", HealthJson.sample(HealthMetric.HEART_RATE, point.value, point.getTimeInstant(boot).toEpochMilli()))
      }
    }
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
      try {
        ContextCompat.startForegroundService(context, Intent(context, WearWorkoutService::class.java))
      } catch (e: Exception) {
        failStart("the workout service could not start: \${e.message}")
      }
    }, { error ->
      state.startFailed()
      complete(null, "Health.startWorkout failed: \${error.message ?: error.javaClass.simpleName}")
    })
  }

  private fun failStart(problem: String) {
    val answer = startAnswer
    startAnswer = null
    state.startFailed()
    workoutMetrics = emptyList()
    WearWorkoutService.stop(context)
    answer?.invoke(null, "Health.startWorkout failed: $problem")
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
      exercise.startExerciseAsync(config).whenDone(executor, {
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
    client.exerciseClient.endExerciseAsync().whenDone(executor, {
      // The ended state arrives as an update; if it does not, end here.
      main.postDelayed({ if (state.phase == WorkoutState.Phase.ENDING) workoutEnded() }, 3000)
    }, { error ->
      val answer = endAnswer
      endAnswer = null
      answer?.invoke(null, "Health.endWorkout failed: \${error.message ?: error.javaClass.simpleName}")
      workoutEnded()
    })
  }

  private fun workoutEnded() {
    if (state.phase == WorkoutState.Phase.ACTIVE) state.requestEnd()
    val wasRunning = state.ended()
    workoutMetrics = emptyList()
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
      if (HealthMetric.HEART_RATE in streaming) {
        for (point in metrics.getData(DataType.HEART_RATE_BPM)) {
          emit("sample", HealthJson.sample(HealthMetric.HEART_RATE, point.value, point.getTimeInstant(boot).toEpochMilli()))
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
}
`
