package wearjs.shell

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
import androidx.core.app.NotificationManagerCompat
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
import androidx.health.services.client.data.ExerciseState
import androidx.health.services.client.data.ExerciseTrackedStatus
import androidx.health.services.client.data.ExerciseType
import androidx.health.services.client.data.ExerciseUpdate
import androidx.health.services.client.data.PassiveListenerConfig
import androidx.wear.ongoing.OngoingActivity
import androidx.wear.ongoing.Status
import com.google.common.util.concurrent.ListenableFuture
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.time.Instant
import java.time.ZoneId
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executor
import org.json.JSONObject
import wearjs.app.R

/**
 * The native source of the Health plugin, on Health Services:
 * ExerciseClient for a workout, owned by a foreground service of the health
 * type, and MeasureClient for heart rate while the app is in front and no
 * workout runs. Everything here runs on the main thread; answers go through
 * the `complete` closure of the call (dropped by the runtime when the script
 * that asked has been replaced) and events through `emit`.
 */
class WearHealthSource(
  private val context: Context,
  private val emit: (event: String, dataJson: String) -> Unit,
  /** Asks the user for runtime permissions; the callback gets the outcome per permission. */
  private val askPermissions: (Array<String>, () -> Unit) -> Boolean,
  internal val log: (String) -> Unit,
  private val askForNotifications: () -> Unit,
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
  private var startAnswer: (WearCompletion)? = null
  private var startActivity: HealthActivity? = null
  private var endAnswer: (WearCompletion)? = null
  /** The pause and resume calls waiting for an update with the state. */
  private val pauseAnswers = mutableListOf<WearCompletion>()
  private val resumeAnswers = mutableListOf<WearCompletion>()
  /** True until the exercise this app may own after a restart has been looked up. */
  private var lookingUp = true
  /** The getWorkout calls waiting for that lookup and for the first update of a recovered exercise. */
  private val workoutQueries = mutableListOf<WearCompletion>()
  private var measuring = false
  private var inFront = true
  private var announcePending = false

  // Daily totals: Health Services delivers them to a passive listener, which is
  // registered only while the app is in front. The values are kept per local day.
  private val dailyFile = File(context.filesDir, "wearjs/daily-totals.json")
  private val dailyCache = loadDailyCache()
  /** Every daily metric the app has asked for; the listener covers all of them. */
  private val dailyWanted = linkedSetOf<DailyMetric>()
  /** The metrics of the latest `getDailyTotals` call: what a `dailyTotals` event carries. */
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
    read?.finish(WearResult.json(HealthJson.noReading()))
    clearDaily()
  }

  /** The app's phase from the activity: MeasureClient only reads while the app is in front. */
  fun onPhase(phase: String) {
    main.post {
      inFront = phase == "active"
      if (inFront) WearWorkoutService.showOnceAllowed()
      if (!inFront) {
        stopMeasuring()
        read?.finish(WearResult.json(HealthJson.noReading()))
        clearDaily()
      } else {
        syncDaily()
        if (HealthMetric.HEART_RATE in streaming && state.phase == WorkoutState.Phase.IDLE) {
          startMeasuring { problem -> if (problem != null) log("heart rate cannot be measured: $problem") }
        }
      }
    }
  }

  fun handle(method: String, argsJson: String, complete: WearCompletion) {
    val args = try { JSONObject(argsJson) } catch (e: Exception) { JSONObject() }
    main.post {
      if (announcePending) {
        announcePending = false
        if (state.phase == WorkoutState.Phase.ACTIVE) emit("workout", HealthJson.workout(state))
      }
      when (method) {
        "requestPermissions" -> requestPermissions(args, complete)
        "checkPermissions" -> complete(WearResult.json(checkPermissions()))
        "readHeartRate" -> readHeartRate(args, complete)
        "getDailyTotals" -> getDailyTotals(args, complete)
        "startUpdates" -> startUpdates(args, complete)
        "stopUpdates" -> stopUpdates(args, complete)
        "startWorkout" -> startWorkout(args, complete)
        "endWorkout" -> endWorkout(complete)
        "pauseWorkout" -> pauseWorkout(complete)
        "resumeWorkout" -> resumeWorkout(complete)
        "getWorkout" -> getWorkout(complete)
        else -> complete(WearResult.fail(WearErrorCode.NOT_IMPLEMENTED, "Health.$method is not supported"))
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

  /** checkPermissions: `{ "<permission>": "granted" | "denied" | "prompt" }`, without asking. */
  private fun checkPermissions(): String =
    JSONObject(HealthPermissionSet.states(held(), asked(), deviceSdk, targetSdk)).toString()

  private fun requestPermissions(args: JSONObject, complete: WearCompletion) {
    val metrics = HealthMetric.parseAll(args.optJSONArray("read"))
    val daily = DailyMetric.parseAll(args.optJSONArray("daily"))
    val missing = HealthPermissionSet.forRequest(metrics, daily, deviceSdk, targetSdk).filter { it !in held() }
    if (missing.isEmpty()) {
      complete(WearResult.json(answerGranted(metrics, daily)))
      return
    }
    askedPrefs.edit().putStringSet("asked", asked() + missing).apply()
    val asked = askPermissions(missing.toTypedArray()) {
      main.post { complete(WearResult.json(answerGranted(metrics, daily))) }
    }
    if (!asked) complete(WearResult.fail(WearErrorCode.NATIVE_ERROR, "Health.requestPermissions failed: the app has no screen to ask on"))
  }

  // ---- updates ----

  private fun startUpdates(args: JSONObject, complete: WearCompletion) {
    val metric = HealthMetric.parse(args.optString("metric"))
    if (metric == null) {
      complete(WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "Health.startUpdates needs a metric: heartRate, steps or activeEnergy"))
      return
    }
    if (granted(listOf(metric)).isEmpty()) {
      complete(WearResult.fail(WearErrorCode.PERMISSION_DENIED, "Health.startUpdates failed: the permission for ${metric.wire} is not granted; call requestPermissions first"))
      return
    }
    if (state.phase != WorkoutState.Phase.IDLE) {
      if (metric !in workoutMetrics) {
        complete(WearResult.fail(WearErrorCode.UNAVAILABLE, "Health.startUpdates failed: ${metric.wire} is not available in this workout on this watch"))
        return
      }
      streaming.add(metric)
      complete(WearResult.ok)
      return
    }
    if (metric != HealthMetric.HEART_RATE) {
      complete(WearResult.fail(WearErrorCode.NATIVE_ERROR, "Health.startUpdates failed: ${metric.wire} is only available during a workout on Wear OS; call startWorkout first"))
      return
    }
    streaming.add(metric)
    if (!inFront || measuring) {
      complete(WearResult.ok)
      return
    }
    startMeasuring { problem ->
      if (problem == null) {
        complete(WearResult.ok)
      } else {
        streaming.remove(metric)
        complete(WearResult.fail(WearErrorCode.NATIVE_ERROR, "Health.startUpdates failed: $problem"))
      }
    }
  }

  private fun stopUpdates(args: JSONObject, complete: WearCompletion) {
    val metric = HealthMetric.parse(args.optString("metric"))
    if (metric == null) {
      complete(WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "Health.stopUpdates needs a metric: heartRate, steps or activeEnergy"))
      return
    }
    streaming.remove(metric)
    if (metric == HealthMetric.HEART_RATE) {
      stopMeasuring()
      if (state.phase == WorkoutState.Phase.IDLE) hasLive = false
    }
    complete(WearResult.ok)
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
   * Registers the heart-rate callback after the capability check. `done` gets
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
      log("unregistering the heart-rate callback failed: ${e.message}")
    }
  }

  // ---- heart-rate reading ----

  /**
   * One sensor reading for `readHeartRate`: registers a MeasureCallback, takes the
   * first heart-rate point delivered while the sensor reports AVAILABLE, and
   * unregisters on every way out (a point, the 30 s timeout, an error, the app
   * leaving the front, a workout starting). Calls made meanwhile share it.
   */
  private inner class HeartRateRead {
    val waiters = mutableListOf<WearCompletion>()
    var done = false
    var registered = false
    private var available = false
    private val timeout = Runnable { finish(WearResult.json(HealthJson.noReading())) }

    fun begin() {
      main.postDelayed(timeout, READ_TIMEOUT_MS)
    }

    fun finish(result: WearResult) {
      if (done) return
      done = true
      main.removeCallbacks(timeout)
      if (read === this) read = null
      if (registered) {
        registered = false
        try {
          client.measureClient.unregisterMeasureCallbackAsync(DataType.HEART_RATE_BPM, callback)
        } catch (e: Exception) {
          log("unregistering the heart-rate read failed: ${e.message}")
        }
      }
      waiters.forEach { it(result) }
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
          finish(WearResult.json(HealthJson.reading(point.value, point.getTimeInstant(boot).toEpochMilli(), "measured")))
        }
      }

      override fun onRegistrationFailed(throwable: Throwable) {
        main.post {
          finish(WearResult.fail(wearErrorCodeOf(throwable), "Health.readHeartRate failed: ${reason(throwable)}"))
        }
      }
    }
  }

  private fun readHeartRate(args: JSONObject, complete: WearCompletion) {
    val maxAge = HealthJson.maxAge(args)
    val now = System.currentTimeMillis()
    val running = HealthMetric.HEART_RATE in streaming || state.phase != WorkoutState.Phase.IDLE
    if (running && hasLive && HealthJson.fresh(liveAt, now, maxAge)) {
      complete(WearResult.json(HealthJson.reading(liveBpm, liveAt, "measured")))
      return
    }
    if (!inFront) {
      complete(WearResult.fail(WearErrorCode.NATIVE_ERROR, "Health.readHeartRate failed: the app must be in front to read the sensor"))
      return
    }
    if (HealthPermissionSet.heartRate(deviceSdk, targetSdk) !in held()) {
      complete(WearResult.fail(WearErrorCode.PERMISSION_DENIED, "Health.readHeartRate failed: the heart-rate permission is not granted; call requestPermissions first"))
      return
    }
    if (state.phase != WorkoutState.Phase.IDLE) {
      // The workout owns the sensor and has not delivered a value (recent enough) yet.
      complete(WearResult.json(HealthJson.noReading()))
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
        session.finish(
          WearResult.fail(WearErrorCode.UNAVAILABLE, "Health.readHeartRate failed: this watch cannot measure heart rate"),
        )
        return@whenDone
      }
      try {
        measure.registerMeasureCallback(DataType.HEART_RATE_BPM, session.callback)
        session.registered = true
      } catch (e: Exception) {
        session.finish(WearResult.fail(wearErrorCodeOf(e), "Health.readHeartRate failed: ${reason(e)}"))
      }
    }, { error ->
      session.finish(WearResult.fail(wearErrorCodeOf(error), "Health.readHeartRate failed: ${reason(error)}"))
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
      log("saving the daily totals failed: ${e.message}")
    }
  }

  private fun dailyDataTypeOf(metric: DailyMetric): DataType<*, *> = when (metric) {
    DailyMetric.STEPS -> DataType.STEPS_DAILY
    DailyMetric.DISTANCE -> DataType.DISTANCE_DAILY
    DailyMetric.ENERGY -> DataType.CALORIES_DAILY
  }

  private fun getDailyTotals(args: JSONObject, complete: WearCompletion) {
    val metrics = DailyMetric.parseAll(args.optJSONArray("metrics"))
    if (metrics.isEmpty()) {
      complete(WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "Health.getDailyTotals needs metrics from steps, distance, energy, e.g. { metrics: ['steps'] }"))
      return
    }
    if (HealthPermissionSet.grantedDaily(metrics, held()).isEmpty()) {
      complete(WearResult.fail(WearErrorCode.PERMISSION_DENIED, "Health.getDailyTotals failed: call requestPermissions with { daily: [...] } first"))
      return
    }
    dailyRequested = metrics
    dailyWanted.addAll(metrics)
    syncDaily()
    complete(WearResult.json(dailyCache.totals(metrics, System.currentTimeMillis(), ZoneId.systemDefault())))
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
          log("the daily totals listener was not registered: ${e.message}")
        }
      }
      dailyCovered = wanted
      syncDaily()
    }, { error ->
      dailyPending = false
      log("the passive capabilities could not be read: ${error.message}")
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
      log("clearing the daily totals listener failed: ${e.message}")
    }
  }

  private val dailyCallback = object : PassiveListenerCallback {
    override fun onNewDataPointsReceived(dataPoints: DataPointContainer) {
      val arrivedAt = System.currentTimeMillis()
      main.post { takeDailyPoints(dataPoints, arrivedAt) }
    }

    override fun onRegistrationFailed(throwable: Throwable) {
      log("the daily totals listener was refused: ${throwable.message}")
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

  private fun startWorkout(args: JSONObject, complete: WearCompletion) {
    val activity = HealthActivity.parse(args.optString("activity"), args.has("activity"))
    if (activity == null) {
      complete(WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "Health.startWorkout needs an activity: running, walking, cycling, swimming or other"))
      return
    }
    val refusal = state.requestStart(activity)
    if (refusal != null) {
      complete(WearResult.fail(WearErrorCode.NATIVE_ERROR, "Health.startWorkout failed: $refusal"))
      return
    }
    val permissions = held()
    if (!HealthPermissionSet.mayRunHealthService(permissions, deviceSdk, targetSdk)) {
      state.startFailed()
      complete(WearResult.fail(WearErrorCode.PERMISSION_DENIED, "Health.startWorkout failed: no sensor permission is granted; call requestPermissions first"))
      return
    }
    val type = exerciseTypeOf(activity)
    client.exerciseClient.getCapabilitiesAsync().whenDone(executor, { capabilities ->
      if (type !in capabilities.supportedExerciseTypes) {
        state.startFailed()
        complete(WearResult.fail(WearErrorCode.UNAVAILABLE, "Health.startWorkout failed: this watch does not support the ${activity.wire} activity"))
        return@whenDone
      }
      val offered = capabilities.getExerciseTypeCapabilities(type).supportedDataTypes
      val supported = HealthMetric.values().filter { dataTypeOf(it) in offered }.toSet()
      workoutMetrics = HealthWorkoutPlan.metrics(supported, permissions, deviceSdk, targetSdk)
      startAnswer = complete
      startActivity = activity
      stopMeasuring()
      read?.finish(WearResult.json(HealthJson.noReading()))
      try {
        WearWorkoutService.start(context)
      } catch (e: Exception) {
        failStart("the workout service could not start: ${e.message}")
      }
    }, { error ->
      state.startFailed()
      complete(WearResult.fail(wearErrorCodeOf(error), "Health.startWorkout failed: ${reason(error)}"))
    })
  }

  private fun failStart(problem: String) {
    val answer = startAnswer
    startAnswer = null
    state.startFailed()
    workoutMetrics = emptyList()
    WearWorkoutService.stop(context)
    answer?.invoke(WearResult.fail(WearErrorCode.NATIVE_ERROR, "Health.startWorkout failed: $problem"))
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
        if (state.started()) emit("workout", HealthJson.workout(state))
        answer?.invoke(WearResult.ok)
        // The workout runs whatever the user answers.
        if (inFront) askForNotifications()
      }, { error ->
        exercise.clearUpdateCallbackAsync(updateCallback)
        failStart(error.message ?: error.javaClass.simpleName)
      })
    }
  }

  /** `save` is accepted and has no effect: Health Services keeps no workout of its own. */
  private fun endWorkout(complete: WearCompletion) {
    val refusal = state.requestEnd()
    if (refusal != null) {
      complete(WearResult.fail(WearErrorCode.NATIVE_ERROR, "Health.endWorkout failed: $refusal"))
      return
    }
    endAnswer = complete
    client.exerciseClient.endExerciseAsync().whenDone(executor, { _: Void? ->
      // The ended state arrives as an update; if it does not, end here.
      main.postDelayed({ if (state.phase == WorkoutState.Phase.ENDING) workoutEnded() }, 3000)
    }, { error ->
      val answer = endAnswer
      endAnswer = null
      answer?.invoke(WearResult.fail(wearErrorCodeOf(error), "Health.endWorkout failed: ${reason(error)}"))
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
      log("clearing the exercise callback failed: ${e.message}")
    }
    WearWorkoutService.stop(context)
    if (wasRunning) emit("workout", HealthJson.workout(false, null))
    failChanges("the workout ended")
    val answer = endAnswer
    endAnswer = null
    answer?.invoke(WearResult.ok)
    answerWorkoutQueries()
    resumeMeasuring()
  }

  // ---- pause and resume ----

  /**
   * Pauses the exercise. The call is answered by the update that reports the
   * exercise paused, not by the future (Health Services: "Use the state from
   * ExerciseUpdate as the source of truth"); a failed future answers it with
   * the failure.
   */
  private fun pauseWorkout(complete: WearCompletion) {
    when (val change = state.requestPause(true)) {
      WorkoutState.Change.NoWorkout ->
        complete(WearResult.fail(WearErrorCode.NATIVE_ERROR, "Health.pauseWorkout failed: no workout is running"))
      is WorkoutState.Change.Refused ->
        complete(WearResult.fail(WearErrorCode.NATIVE_ERROR, "Health.pauseWorkout failed: ${change.reason}"))
      WorkoutState.Change.Done -> complete(WearResult.ok)
      WorkoutState.Change.Wait -> pauseAnswers.add(complete)
      WorkoutState.Change.Ask -> {
        pauseAnswers.add(complete)
        client.exerciseClient.pauseExerciseAsync().whenDone(executor, { _: Void? ->
          // The paused state arrives as an update.
        }, { error ->
          state.changeFailed()
          val answers = pauseAnswers.toList()
          pauseAnswers.clear()
          answers.forEach {
            it(WearResult.fail(wearErrorCodeOf(error), "Health.pauseWorkout failed: ${reason(error)}"))
          }
        })
      }
    }
  }

  /** Resumes the exercise; an update with the running state answers the call. */
  private fun resumeWorkout(complete: WearCompletion) {
    when (val change = state.requestPause(false)) {
      WorkoutState.Change.NoWorkout ->
        complete(WearResult.fail(WearErrorCode.NATIVE_ERROR, "Health.resumeWorkout failed: no workout is running"))
      is WorkoutState.Change.Refused ->
        complete(WearResult.fail(WearErrorCode.NATIVE_ERROR, "Health.resumeWorkout failed: ${change.reason}"))
      WorkoutState.Change.Done -> complete(WearResult.ok)
      WorkoutState.Change.Wait -> resumeAnswers.add(complete)
      WorkoutState.Change.Ask -> {
        resumeAnswers.add(complete)
        client.exerciseClient.resumeExerciseAsync().whenDone(executor, { _: Void? ->
          // The running state arrives as an update.
        }, { error ->
          state.changeFailed()
          val answers = resumeAnswers.toList()
          resumeAnswers.clear()
          answers.forEach {
            it(WearResult.fail(wearErrorCodeOf(error), "Health.resumeWorkout failed: ${reason(error)}"))
          }
        })
      }
    }
  }

  /**
   * An update reported the exercise paused or running: the app is told of a
   * change (and of the state of a recovered exercise), then the calls waiting
   * for that state are answered.
   */
  private fun report(paused: Boolean) {
    val first = state.awaitingFirstReport
    if (state.reported(paused)) emit("workout", HealthJson.workout(state))
    if (first) announcePending = true
    val waiting = if (paused) pauseAnswers else resumeAnswers
    val answers = waiting.toList()
    waiting.clear()
    answers.forEach { it(WearResult.ok) }
    answerWorkoutQueries()
  }

  /** Fails the pause and resume calls still waiting. */
  private fun failChanges(reason: String) {
    val pauses = pauseAnswers.toList()
    val resumes = resumeAnswers.toList()
    pauseAnswers.clear()
    resumeAnswers.clear()
    pauses.forEach { it(WearResult.fail(WearErrorCode.NATIVE_ERROR, "Health.pauseWorkout failed: $reason")) }
    resumes.forEach { it(WearResult.fail(WearErrorCode.NATIVE_ERROR, "Health.resumeWorkout failed: $reason")) }
  }

  // ---- the current workout ----

  /**
   * The workout as the plugin knows it. After a restart the answer waits for
   * the lookup of an exercise this app owns and, when there is one, for its
   * first update, which tells whether it is paused.
   */
  private fun getWorkout(complete: WearCompletion) {
    if (lookingUp || state.awaitingFirstReport) {
      workoutQueries.add(complete)
    } else {
      complete(WearResult.json(HealthJson.workout(state)))
    }
  }

  private fun answerWorkoutQueries() {
    if (lookingUp || state.awaitingFirstReport || workoutQueries.isEmpty()) return
    val answer = HealthJson.workout(state)
    val queries = workoutQueries.toList()
    workoutQueries.clear()
    queries.forEach { it(WearResult.json(answer)) }
  }

  private fun resumeMeasuring() {
    if (inFront && HealthMetric.HEART_RATE in streaming && state.phase == WorkoutState.Phase.IDLE) {
      startMeasuring { problem -> if (problem != null) log("heart rate cannot be measured: $problem") }
    }
  }

  /**
   * Paused or running as an update reports it: a paused state (by the user,
   * or auto-pause, which the plugin leaves off), or the active one; null for
   * a state on the way (preparing, pausing, resuming, ending).
   */
  private fun settledPaused(exerciseState: ExerciseState): Boolean? = when {
    exerciseState.isPaused -> true
    exerciseState == ExerciseState.ACTIVE -> false
    else -> null
  }

  /** Hands the workout's active time to its notification, which counts on from it. */
  private fun showTime(update: ExerciseUpdate, paused: Boolean) {
    val checkpoint = update.activeDurationCheckpoint
    WearWorkoutService.showTime { shown ->
      if (checkpoint == null) {
        shown.turned(paused, System.currentTimeMillis())
      } else {
        WorkoutClock(checkpoint.activeDuration.toMillis(), checkpoint.time.toEpochMilli(), paused)
      }
    }
  }

  private val updateCallback = object : ExerciseUpdateCallback {
    override fun onExerciseUpdateReceived(update: ExerciseUpdate) {
      val exerciseState = update.exerciseStateInfo.state
      if (exerciseState.isEnded) {
        // Ended by endWorkout, by another app, or because a permission was revoked.
        workoutEnded()
        return
      }
      settledPaused(exerciseState)?.let { report(it) }
      settledPaused(exerciseState)?.let { showTime(update, it) }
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
      log("the exercise callback was not registered: ${throwable.message}")
      // No update will answer the calls waiting for one.
      failChanges(reason(throwable))
      if (state.awaitingFirstReport) {
        state.reportMissing()
        announcePending = true
        emit("workout", HealthJson.workout(state))
        answerWorkoutQueries()
      }
    }

    override fun onAvailabilityChanged(dataType: DataType<*, *>, availability: Availability) {}
  }

  /**
   * An exercise this app started before its process or activity was recreated
   * is still running under its service: pick it up again. The update callback
   * is called at once with the current update, which tells whether the
   * exercise is paused; the app is told then (report). The script of the new
   * process asks for its metrics again. The service ended with its process, so
   * a new process starts it again: the workout keeps its notification and runs
   * on with the screen off.
   */
  private fun recoverOwnedExercise() {
    val exercise = client.exerciseClient
    exercise.getCurrentExerciseInfoAsync().whenDone(executor, { info ->
      if (info.exerciseTrackedStatus == ExerciseTrackedStatus.OWNED_EXERCISE_IN_PROGRESS) {
        if (state.recovered(activityOf(info.exerciseType))) {
          if (!WearWorkoutService.running && HealthPermissionSet.mayRunHealthService(held(), deviceSdk, targetSdk)) {
            try {
              WearWorkoutService.start(context)
            } catch (e: Exception) {
              log("the service of the recovered workout could not start: ${e.message}")
            }
          }
          exercise.setUpdateCallback(updateCallback)
          workoutMetrics = HealthMetric.values().toList()
        }
      }
      lookingUp = false
      answerWorkoutQueries()
    }, {
      log("the current exercise could not be read: ${it.message}")
      lookingUp = false
      answerWorkoutQueries()
    })
  }

  private fun bootInstant(): Instant = Instant.ofEpochMilli(System.currentTimeMillis() - SystemClock.elapsedRealtime())

  companion object {
    private const val READ_TIMEOUT_MS = 30_000L

    /** The text of a failure of Health Services: its message, or its class when it has none. */
    fun reason(error: Throwable): String = error.message ?: error.javaClass.simpleName

    /** The source of the running activity; the service reaches it from here. */
    @Volatile var current: WearHealthSource? = null
      private set
  }
}

/** Completes a Health Services future on `executor` without a Guava or coroutines dependency. */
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
 * of the health type for an exercise to keep running with the screen off. Its
 * notification leads back to the app and shows the active time: a Live Update
 * on Wear OS 7 and higher and an ongoing activity below that
 * (developer.android.com/training/wearables/notifications/ongoing-activity),
 * as the Wear OS app quality guidelines require for a workout (WO-V4). The
 * system counts the time; the notification is posted again when the workout is
 * paused or resumed, or when the time shown is off. A session of the sessions
 * plugin that runs at the same time has a service and a notification of its own.
 */
class WearWorkoutService : Service() {

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    current = this
    val type = if (Build.VERSION.SDK_INT >= 34) {
      ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH
    } else {
      ServiceInfo.FOREGROUND_SERVICE_TYPE_MANIFEST
    }
    try {
      ServiceCompat.startForeground(this, NOTIFICATION_ID, notification(), type)
    } catch (e: Exception) {
      stopSelf()
      return START_NOT_STICKY
    }
    WearHealthSource.current?.serviceStarted() ?: stopSelf()
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    if (current === this) current = null
    super.onDestroy()
  }

  private fun notification(): Notification {
    allowed = NotificationManagerCompat.from(this).areNotificationsEnabled()
    val time = clock ?: WorkoutClock(0, System.currentTimeMillis(), false)
    // Creating a channel that exists changes nothing.
    getSystemService(NotificationManager::class.java).createNotificationChannel(
      NotificationChannel(CHANNEL, "Workout", NotificationManager.IMPORTANCE_LOW),
    )
    val open = packageManager.getLaunchIntentForPackage(packageName)?.let {
      PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE)
    }
    val builder = NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(R.drawable.wearjs_workout)
      .setContentTitle(applicationInfo.loadLabel(packageManager).toString())
      .setContentText(WorkoutNotification.text(time.paused))
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setCategory(NotificationCompat.CATEGORY_WORKOUT)
      .setContentIntent(open)
    val promoted = Build.VERSION.SDK_INT >= WorkoutNotification.LIVE_UPDATE_SDK &&
      NotificationManagerCompat.from(this).canPostPromotedNotifications()
    if (WorkoutNotification.usesLiveUpdate(Build.VERSION.SDK_INT, promoted)) {
      applyLiveUpdate(builder, WorkoutNotification.liveUpdate(time))
    } else {
      applyOngoingActivity(builder, time, open)
    }
    return builder.build()
  }

  /** Wear OS 7 and higher (developer.android.com/training/wearables/notifications/live-updates). */
  private fun applyLiveUpdate(builder: NotificationCompat.Builder, plan: WorkoutLiveUpdatePlan) {
    builder
      .setContentText(plan.text)
      .setRequestPromotedOngoing(true)
      .setShowWhen(plan.whenMs != null)
      .setUsesChronometer(plan.usesChronometer)
    plan.whenMs?.let { builder.setWhen(it) }
    plan.shortCriticalText?.let { builder.setShortCriticalText(it) }
  }

  /** Wear OS 6 and lower, or promotion not allowed: the ongoing activity on the watch face and in Recents. */
  private fun applyOngoingActivity(builder: NotificationCompat.Builder, time: WorkoutClock, open: PendingIntent?) {
    try {
      val epoch = System.currentTimeMillis()
      val elapsed = SystemClock.elapsedRealtime()
      val zero = time.zeroElapsed(epoch, elapsed)
      val paused = time.pausedElapsed(epoch, elapsed)
      val status = Status.Builder()
        .addTemplate("#state# #time#")
        .addPart("state", Status.TextPart(if (time.paused) "Paused" else "Workout"))
        .addPart("time", if (paused == null) Status.StopwatchPart(zero) else Status.StopwatchPart(zero, paused))
        .build()
      val ongoing = OngoingActivity.Builder(applicationContext, NOTIFICATION_ID, builder)
        .setStaticIcon(R.drawable.wearjs_workout)
        .setStatus(status)
      if (open != null) ongoing.setTouchIntent(open)
      ongoing.build().apply(applicationContext)
    } catch (e: Exception) {
      WearHealthSource.current?.log?.invoke("the ongoing activity of the workout was not set: ${e.message}")
    }
  }

  /** Posts the notification again under the service's id, with the time as it is now. */
  private fun post() {
    getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification())
  }

  companion object {
    private const val CHANNEL = "wear_workout"
    private const val NOTIFICATION_ID = 7101

    // On the main thread only. Both outlast the activity, whose source is made again with it.
    private var current: WearWorkoutService? = null
    /** Whether the user could see the notification when it was posted last. */
    private var allowed = false
    /** The workout's active time as the notification shows it; null while no workout has the service. */
    private var clock: WorkoutClock? = null

    /** Whether the service of a workout runs in this process. */
    val running: Boolean get() = current != null

    /** Starts the service; the time counts from now until an update tells the workout's own. */
    fun start(context: Context) {
      clock = WorkoutClock(0, System.currentTimeMillis(), false)
      ContextCompat.startForegroundService(context, Intent(context, WearWorkoutService::class.java))
    }

    /** Shows the time `next` makes of the one shown, when it differs; nothing after the workout ended. */
    fun showTime(next: (WorkoutClock) -> WorkoutClock) {
      val shown = clock ?: return
      val time = next(shown)
      if (!time.differsFrom(shown)) return
      clock = time
      current?.post()
    }

    /**
     * The app is in front again: a notification posted while the app was not
     * allowed to show one is posted again once it is, after the permission
     * prompt or a change in the settings.
     */
    fun showOnceAllowed() {
      val service = current ?: return
      if (clock != null && !allowed && NotificationManagerCompat.from(service).areNotificationsEnabled()) service.post()
    }

    fun stop(context: Context) {
      clock = null
      context.stopService(Intent(context, WearWorkoutService::class.java))
    }
  }
}
