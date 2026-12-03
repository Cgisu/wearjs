/**
 * Kotlin sources of the Location plugin on Wear OS, generated into the shell
 * only when `capabilities.location` is on: the pure model (argument parsing,
 * accuracy to interval, position JSON, permission state, messages) with its
 * JVM tests, and the fused location provider source behind the `Location`
 * handler.
 */

import { SHELL_PACKAGE } from './wearos-kotlin'

/** The model: no Android classes, so it runs in plain JVM tests (org.json only). */
export const wearLocationModelKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import org.json.JSONObject

/** One fix, with the optional fields already left out (null) when the fix has no valid value. */
data class Fix(
  val latitude: Double,
  val longitude: Double,
  val accuracy: Double,
  val timestamp: Long,
  val altitude: Double? = null,
  val altitudeAccuracy: Double? = null,
  val speed: Double? = null,
  val heading: Double? = null,
)

/** The arguments of getCurrentPosition; \`high\` is accuracy "high", otherwise "balanced". */
data class CurrentArgs(val high: Boolean, val timeoutMs: Long, val maxAgeMs: Long)

/** The arguments of startUpdates. */
data class UpdatesArgs(val high: Boolean, val distanceFilter: Float)

object WearLocationModel {
  const val HIGH_INTERVAL_MS = 1_000L
  const val BALANCED_INTERVAL_MS = 60_000L
  const val DEFAULT_TIMEOUT_MS = 30_000L

  /** Updates every second for "high", once a minute for "balanced". */
  fun intervalMs(high: Boolean): Long = if (high) HIGH_INTERVAL_MS else BALANCED_INTERVAL_MS

  fun parseCurrent(args: JSONObject): CurrentArgs = CurrentArgs(
    args.optString("accuracy") == "high",
    args.optLong("timeoutMs", DEFAULT_TIMEOUT_MS),
    args.optLong("maxAgeMs", 0L),
  )

  fun parseUpdates(args: JSONObject): UpdatesArgs = UpdatesArgs(
    args.optString("accuracy") == "high",
    args.optDouble("distanceFilter", 0.0).let { if (it.isNaN() || it < 0.0) 0f else it.toFloat() },
  )

  /** A Float from the platform as the decimal it shows, so 12.3f is sent as 12.3. */
  fun exact(value: Float): Double = value.toString().toDouble()

  fun positionJson(fix: Fix): String {
    val json = JSONObject()
      .put("latitude", fix.latitude)
      .put("longitude", fix.longitude)
      .put("accuracy", fix.accuracy)
      .put("timestamp", fix.timestamp)
    fix.altitude?.let { json.put("altitude", it) }
    fix.altitudeAccuracy?.let { json.put("altitudeAccuracy", it) }
    fix.speed?.let { json.put("speed", it) }
    fix.heading?.let { json.put("heading", it) }
    return json.toString()
  }

  /**
   * granted when the fine or the coarse permission is held, precise when the
   * fine one is; otherwise denied once the user was asked, prompt before.
   */
  fun permissionJson(fine: Boolean, coarse: Boolean, asked: Boolean): String {
    val state = if (fine || coarse) "granted" else if (asked) "denied" else "prompt"
    return JSONObject().put("location", state).put("precise", fine).toString()
  }

  fun availabilityJson(available: Boolean): String = JSONObject().put("available", available).toString()

  fun locationOff(method: String): String = "Location.$method failed: location is off"

  fun needsPermission(method: String): String = "Location.$method failed: call requestPermissions first"

  fun noPosition(timeoutMs: Long): String =
    "Location.getCurrentPosition failed: no position within $timeoutMs ms"

  const val LEFT_FRONT = "Location.getCurrentPosition failed: the app left the front"

  fun failed(method: String, reason: String?): String = "Location.$method failed: $reason"

  fun closing(method: String): String = "Location.$method failed: the app is closing"
}

/** Reports a value only when it differs from the last one. */
class AvailabilityTracker {
  private var last: Boolean? = null

  /** The value when it changed (or is the first), null when it did not. */
  fun update(available: Boolean): Boolean? {
    if (last == available) return null
    last = available
    return available
  }

  fun reset() { last = null }
}
`

export const wearLocationModelTestKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WearLocationModelTest {

  @Test
  fun theIntervalFollowsTheAccuracy() {
    assertEquals(1_000L, WearLocationModel.intervalMs(true))
    assertEquals(60_000L, WearLocationModel.intervalMs(false))
  }

  @Test
  fun currentPositionArgumentsAreRead() {
    val args = WearLocationModel.parseCurrent(
      JSONObject("{\\"accuracy\\":\\"high\\",\\"timeoutMs\\":5000,\\"maxAgeMs\\":2000}"),
    )
    assertEquals(CurrentArgs(true, 5_000L, 2_000L), args)
    assertEquals(CurrentArgs(false, 30_000L, 0L), WearLocationModel.parseCurrent(JSONObject()))
    assertFalse(WearLocationModel.parseCurrent(JSONObject("{\\"accuracy\\":\\"balanced\\"}")).high)
  }

  @Test
  fun updateArgumentsAreRead() {
    assertEquals(
      UpdatesArgs(true, 10f),
      WearLocationModel.parseUpdates(JSONObject("{\\"accuracy\\":\\"high\\",\\"distanceFilter\\":10}")),
    )
    assertEquals(UpdatesArgs(false, 0f), WearLocationModel.parseUpdates(JSONObject()))
    assertEquals(0f, WearLocationModel.parseUpdates(JSONObject("{\\"distanceFilter\\":-4}")).distanceFilter, 0f)
  }

  @Test
  fun aFloatIsSentAsItsDecimal() {
    assertEquals(12.3, WearLocationModel.exact(12.3f), 0.0)
  }

  @Test
  fun aFullFixHasEveryField() {
    val json = JSONObject(
      WearLocationModel.positionJson(Fix(48.85, 2.35, 12.5, 1_700_000_000_000L, 35.0, 4.0, 1.5, 270.0)),
    )
    assertEquals(48.85, json.getDouble("latitude"), 0.0)
    assertEquals(2.35, json.getDouble("longitude"), 0.0)
    assertEquals(12.5, json.getDouble("accuracy"), 0.0)
    assertEquals(1_700_000_000_000L, json.getLong("timestamp"))
    assertEquals(35.0, json.getDouble("altitude"), 0.0)
    assertEquals(4.0, json.getDouble("altitudeAccuracy"), 0.0)
    assertEquals(1.5, json.getDouble("speed"), 0.0)
    assertEquals(270.0, json.getDouble("heading"), 0.0)
  }

  @Test
  fun fieldsWithoutAValueAreLeftOut() {
    val json = JSONObject(WearLocationModel.positionJson(Fix(1.0, 2.0, 30.0, 5L)))
    assertEquals(4, json.length())
    for (name in listOf("altitude", "altitudeAccuracy", "speed", "heading")) assertFalse(json.has(name))
    val onlySpeed = JSONObject(WearLocationModel.positionJson(Fix(1.0, 2.0, 30.0, 5L, speed = 0.0)))
    assertTrue(onlySpeed.has("speed"))
    assertFalse(onlySpeed.has("heading"))
  }

  @Test
  fun thePermissionStateFollowsWhatIsHeld() {
    fun state(fine: Boolean, coarse: Boolean, asked: Boolean) =
      JSONObject(WearLocationModel.permissionJson(fine, coarse, asked))
    assertEquals("granted", state(true, true, true).getString("location"))
    assertTrue(state(true, true, true).getBoolean("precise"))
    assertEquals("granted", state(false, true, true).getString("location"))
    assertFalse(state(false, true, true).getBoolean("precise"))
    assertEquals("denied", state(false, false, true).getString("location"))
    assertEquals("prompt", state(false, false, false).getString("location"))
    assertFalse(state(false, false, false).getBoolean("precise"))
  }

  @Test
  fun theMessagesAreTheDocumentedOnes() {
    assertEquals("Location.startUpdates failed: location is off", WearLocationModel.locationOff("startUpdates"))
    assertEquals(
      "Location.getCurrentPosition failed: call requestPermissions first",
      WearLocationModel.needsPermission("getCurrentPosition"),
    )
    assertEquals(
      "Location.getCurrentPosition failed: no position within 5000 ms",
      WearLocationModel.noPosition(5_000L),
    )
    assertEquals("Location.getCurrentPosition failed: the app left the front", WearLocationModel.LEFT_FRONT)
    assertEquals("Location.getCurrentPosition failed: boom", WearLocationModel.failed("getCurrentPosition", "boom"))
    assertEquals("Location.stopUpdates failed: the app is closing", WearLocationModel.closing("stopUpdates"))
  }

  @Test
  fun availabilityIsReportedOnlyWhenItChanges() {
    val tracker = AvailabilityTracker()
    assertEquals(true, tracker.update(true))
    assertNull(tracker.update(true))
    assertEquals(false, tracker.update(false))
    assertNull(tracker.update(false))
    assertEquals(true, tracker.update(true))
    tracker.reset()
    assertEquals(true, tracker.update(true))
    assertTrue(JSONObject(WearLocationModel.availabilityJson(false)).has("available"))
  }
}
`

/** The fused location provider source: permission, one-shot fixes, updates that follow the app's phase. */
export const wearLocationKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import androidx.core.location.LocationManagerCompat
import com.google.android.gms.location.CurrentLocationRequest
import com.google.android.gms.location.LocationAvailability
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource
import java.util.concurrent.Executor
import org.json.JSONObject

/**
 * The Location plugin on the fused location provider. Every call, every
 * callback of the provider and the permission answers run on one handler
 * thread, so the state needs no locks; answers go through the \`complete\`
 * closure of the call, once, and positions leave through \`emit\`. Location is
 * for the app in front: updates are removed when the app leaves the front and
 * requested again when it returns, and a getCurrentPosition still waiting is
 * rejected.
 */
class WearLocationSource(
  private val context: Context,
  private val emit: (event: String, dataJson: String) -> Unit,
  /** Asks the user for runtime permissions; the callback runs once the user has answered. */
  private val askPermissions: (Array<String>, () -> Unit) -> Boolean,
  private val log: (String) -> Unit,
) {
  private val thread = HandlerThread("wear-location").also { it.start() }
  private val worker = Handler(thread.looper)
  private val main = Handler(Looper.getMainLooper())
  private val executor = Executor { command -> worker.post(command) }
  private val client = LocationServices.getFusedLocationProviderClient(context)
  private val locationManager = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
  private val prefs = context.getSharedPreferences("wearjs_location", Context.MODE_PRIVATE)

  private class Pending(val token: CancellationTokenSource, val complete: (String?, String?) -> Unit)

  private val pending = linkedMapOf<Int, Pending>()
  private var nextId = 0

  /** The updates the script asked for; kept while the app is away so they can resume. */
  private var wanted: UpdatesArgs? = null
  private var requested = false
  private val availability = AvailabilityTracker()
  private var inFront = true
  private var stopped = false

  private val callback = object : LocationCallback() {
    override fun onLocationResult(result: LocationResult) {
      for (location in result.locations) emit("position", positionOf(location))
    }

    override fun onLocationAvailability(state: LocationAvailability) {
      availability.update(state.isLocationAvailable)?.let { emit("availability", WearLocationModel.availabilityJson(it)) }
    }
  }

  /** Removes the updates and the thread; for an activity that is going away. */
  fun detach() {
    worker.post {
      stopped = true
      removeUpdates()
      wanted = null
      rejectPending(WearLocationModel.closing("getCurrentPosition"))
      thread.quitSafely()
    }
  }

  /** The app's phase from the activity: updates run only while it is in front. */
  fun onPhase(phase: String) {
    worker.post {
      if (stopped) return@post
      inFront = phase == "active"
      if (inFront) {
        requestWanted()
      } else {
        removeUpdates()
        rejectPending(WearLocationModel.LEFT_FRONT)
      }
    }
  }

  fun handle(method: String, argsJson: String, complete: (String?, String?) -> Unit) {
    val args = try { JSONObject(argsJson) } catch (e: Exception) { JSONObject() }
    worker.post {
      if (stopped) {
        complete(null, WearLocationModel.closing(method))
        return@post
      }
      when (method) {
        "checkPermissions" -> complete(permissionJson(), null)
        "requestPermissions" -> requestPermissions(complete)
        "getCurrentPosition" -> if (usable(method, complete)) getCurrentPosition(WearLocationModel.parseCurrent(args), complete)
        "startUpdates" -> if (usable(method, complete)) startUpdates(WearLocationModel.parseUpdates(args), complete)
        "stopUpdates" -> stopUpdates(complete)
        else -> complete(null, "Location.$method is not supported")
      }
    }
  }

  // ---- permission ----

  private fun fineGranted(): Boolean =
    context.checkSelfPermission(FINE) == PackageManager.PERMISSION_GRANTED

  private fun coarseGranted(): Boolean =
    context.checkSelfPermission(COARSE) == PackageManager.PERMISSION_GRANTED

  private fun granted(): Boolean = fineGranted() || coarseGranted()

  /** \`{"location": …, "precise": …}\`: granted, denied, or prompt when the user was never asked. */
  private fun permissionJson(): String =
    WearLocationModel.permissionJson(fineGranted(), coarseGranted(), prefs.getBoolean(ASKED, false))

  private fun requestPermissions(complete: (String?, String?) -> Unit) {
    if (granted()) {
      complete(permissionJson(), null)
      return
    }
    prefs.edit().putBoolean(ASKED, true).apply()
    // The launcher belongs to the activity and is used from the main thread.
    main.post {
      val asked = askPermissions(arrayOf(FINE, COARSE)) {
        worker.post { complete(permissionJson(), null) }
      }
      if (!asked) worker.post { complete(null, "Location.requestPermissions failed: the app has no screen to ask on") }
    }
  }

  /** Location off is checked before the permission; false means the call was already rejected. */
  private fun usable(method: String, complete: (String?, String?) -> Unit): Boolean {
    if (!LocationManagerCompat.isLocationEnabled(locationManager)) {
      complete(null, WearLocationModel.locationOff(method))
      return false
    }
    if (!granted()) {
      complete(null, WearLocationModel.needsPermission(method))
      return false
    }
    return true
  }

  // ---- one position ----

  private fun priorityOf(high: Boolean): Int =
    if (high) Priority.PRIORITY_HIGH_ACCURACY else Priority.PRIORITY_BALANCED_POWER_ACCURACY

  private fun getCurrentPosition(args: CurrentArgs, complete: (String?, String?) -> Unit) {
    if (!inFront) {
      complete(null, WearLocationModel.LEFT_FRONT)
      return
    }
    val id = nextId++
    val token = CancellationTokenSource()
    pending[id] = Pending(token, complete)
    val request = CurrentLocationRequest.Builder()
      .setPriority(priorityOf(args.high))
      .setDurationMillis(args.timeoutMs)
      .setMaxUpdateAgeMillis(args.maxAgeMs)
      .build()
    try {
      client.getCurrentLocation(request, token.token)
        .addOnSuccessListener(executor) { location ->
          val call = pending.remove(id) ?: return@addOnSuccessListener
          if (location == null) call.complete(null, WearLocationModel.noPosition(args.timeoutMs))
          else call.complete(positionOf(location), null)
        }
        .addOnFailureListener(executor) { error ->
          val call = pending.remove(id) ?: return@addOnFailureListener
          call.complete(
            null,
            WearError.message(
              WearError.code(error),
              WearLocationModel.failed("getCurrentPosition", error.message ?: error.toString()),
            ),
          )
        }
    } catch (e: SecurityException) {
      pending.remove(id)
      complete(null, WearLocationModel.needsPermission("getCurrentPosition"))
    }
  }

  private fun rejectPending(message: String) {
    val calls = pending.values.toList()
    pending.clear()
    for (call in calls) {
      call.token.cancel()
      call.complete(null, message)
    }
  }

  // ---- updates ----

  private fun startUpdates(args: UpdatesArgs, complete: (String?, String?) -> Unit) {
    wanted = args
    availability.reset()
    requestWanted()
    complete(null, null)
  }

  private fun stopUpdates(complete: (String?, String?) -> Unit) {
    wanted = null
    removeUpdates()
    availability.reset()
    complete(null, null)
  }

  /** Requests the wanted updates; asking again with the same callback replaces the earlier request. */
  private fun requestWanted() {
    val args = wanted ?: return
    if (!inFront || !granted()) return
    val request = LocationRequest.Builder(priorityOf(args.high), WearLocationModel.intervalMs(args.high))
      .setMinUpdateDistanceMeters(args.distanceFilter)
      .build()
    try {
      client.requestLocationUpdates(request, callback, thread.looper)
        .addOnFailureListener(executor) { error -> log("Location: updates failed: \${error.message}") }
      requested = true
    } catch (e: SecurityException) {
      log("Location: the permission was withdrawn")
    }
  }

  private fun removeUpdates() {
    if (!requested) return
    requested = false
    client.removeLocationUpdates(callback)
  }

  private fun positionOf(location: Location): String = WearLocationModel.positionJson(
    Fix(
      latitude = location.latitude,
      longitude = location.longitude,
      accuracy = WearLocationModel.exact(location.accuracy),
      timestamp = location.time,
      altitude = if (location.hasAltitude()) location.altitude else null,
      altitudeAccuracy = if (location.hasVerticalAccuracy()) WearLocationModel.exact(location.verticalAccuracyMeters) else null,
      speed = if (location.hasSpeed()) WearLocationModel.exact(location.speed) else null,
      heading = if (location.hasBearing()) WearLocationModel.exact(location.bearing) else null,
    ),
  )

  private companion object {
    const val FINE = "android.permission.ACCESS_FINE_LOCATION"
    const val COARSE = "android.permission.ACCESS_COARSE_LOCATION"
    const val ASKED = "permission_asked"
  }
}
`
