package wearjs.shell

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
 * go through the `complete` closure of the call, once, and readings leave
 * through `emit`. The system does not disable sensors when the screen turns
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

  fun handle(method: String, argsJson: String, complete: WearCompletion) {
    val args = try { JSONObject(argsJson) } catch (e: Exception) { JSONObject() }
    worker.post {
      if (stopped) {
        complete(WearResult.fail(WearErrorCode.NATIVE_ERROR, "Motion.$method failed: the app is closing"))
        return@post
      }
      when (method) {
        "getAvailability" -> complete(WearResult.json(availability()))
        "requestPermissions" -> requestPermissions(complete)
        "checkPermissions" -> complete(WearResult.json(display()))
        "startUpdates" -> startUpdates(args, complete)
        "stopUpdates" -> stopUpdates(args, complete)
        else -> complete(WearResult.fail(WearErrorCode.NOT_IMPLEMENTED, "Motion.$method is not supported"))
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
      log("Motion: the system refused a listener for ${kind.wire}")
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

  /** `{"display": …}`: granted, denied, or prompt when the user was never asked. */
  private fun display(): String =
    WearMotionModel.displayJson(
      if (granted()) "granted" else if (prefs.getBoolean(ASKED, false)) "denied" else "prompt",
    )

  private fun requestPermissions(complete: WearCompletion) {
    if (granted()) {
      complete(WearResult.json(display()))
      return
    }
    prefs.edit().putBoolean(ASKED, true).apply()
    // The launcher belongs to the activity and is used from the main thread.
    main.post {
      val asked = askPermissions(arrayOf(ACTIVITY_RECOGNITION)) {
        worker.post { complete(WearResult.json(display())) }
      }
      if (!asked) worker.post { complete(WearResult.fail(WearErrorCode.NATIVE_ERROR, "Motion.requestPermissions failed: the app has no screen to ask on")) }
    }
  }

  // ---- updates ----

  private fun startUpdates(args: JSONObject, complete: WearCompletion) {
    val kind = MotionSensorKind.parse(args.optString("sensor"))
    if (kind == null) {
      complete(WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "Motion.startUpdates needs a sensor from accelerometer, gyroscope, steps, altitude"))
      return
    }
    if (sensorOf(kind) == null) {
      complete(WearResult.fail(WearErrorCode.UNAVAILABLE, "Motion.startUpdates failed: this watch has no ${kind.wire} sensor"))
      return
    }
    if (!kind.isAxis && !granted()) {
      complete(WearResult.fail(WearErrorCode.PERMISSION_DENIED, "Motion.startUpdates failed: call requestPermissions first"))
      return
    }
    val hz = if (kind.isAxis) args.optDouble("hz", WearMotionModel.DEFAULT_HZ) else 0.0
    val running = kind in wanted
    wanted[kind] = hz
    // A second start of a running steps or altitude stream keeps its baseline.
    if (kind.isAxis || !running) register(kind, hz)
    complete(WearResult.ok)
  }

  private fun stopUpdates(args: JSONObject, complete: WearCompletion) {
    val kind = MotionSensorKind.parse(args.optString("sensor"))
    if (kind == null) {
      complete(WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "Motion.stopUpdates needs a sensor from accelerometer, gyroscope, steps, altitude"))
      return
    }
    wanted.remove(kind)
    unregister(kind)
    batchers[kind]?.clear()
    if (kind == MotionSensorKind.STEPS) steps.reset()
    if (kind == MotionSensorKind.ALTITUDE) altitude.reset()
    complete(WearResult.ok)
  }

  private companion object {
    const val ACTIVITY_RECOGNITION = "android.permission.ACTIVITY_RECOGNITION"
    const val ASKED = "permission_asked"
  }
}
