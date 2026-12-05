package wearjs.shell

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
 * thread, so the state needs no locks; answers go through the `complete`
 * closure of the call, once, and positions leave through `emit`. Location is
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

  private class Pending(val token: CancellationTokenSource, val complete: WearCompletion)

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

  fun handle(method: String, argsJson: String, complete: WearCompletion) {
    val args = try { JSONObject(argsJson) } catch (e: Exception) { JSONObject() }
    worker.post {
      if (stopped) {
        complete(WearResult.Failure(WearLocationModel.closing(method)))
        return@post
      }
      when (method) {
        "checkPermissions" -> complete(WearResult.json(permissionJson()))
        "requestPermissions" -> requestPermissions(complete)
        "getCurrentPosition" -> if (usable(method, complete)) getCurrentPosition(WearLocationModel.parseCurrent(args), complete)
        "startUpdates" -> if (usable(method, complete)) startUpdates(WearLocationModel.parseUpdates(args), complete)
        "stopUpdates" -> stopUpdates(complete)
        else -> complete(WearResult.fail(WearErrorCode.NOT_IMPLEMENTED, "Location.$method is not supported"))
      }
    }
  }

  // ---- permission ----

  private fun fineGranted(): Boolean =
    context.checkSelfPermission(FINE) == PackageManager.PERMISSION_GRANTED

  private fun coarseGranted(): Boolean =
    context.checkSelfPermission(COARSE) == PackageManager.PERMISSION_GRANTED

  private fun granted(): Boolean = fineGranted() || coarseGranted()

  /** `{"location": …, "precise": …}`: granted, denied, or prompt when the user was never asked. */
  private fun permissionJson(): String =
    WearLocationModel.permissionJson(fineGranted(), coarseGranted(), prefs.getBoolean(ASKED, false))

  private fun requestPermissions(complete: WearCompletion) {
    if (granted()) {
      complete(WearResult.json(permissionJson()))
      return
    }
    prefs.edit().putBoolean(ASKED, true).apply()
    // The launcher belongs to the activity and is used from the main thread.
    main.post {
      val asked = askPermissions(arrayOf(FINE, COARSE)) {
        worker.post { complete(WearResult.json(permissionJson())) }
      }
      if (!asked) worker.post { complete(WearResult.fail(WearErrorCode.NATIVE_ERROR, "Location.requestPermissions failed: the app has no screen to ask on")) }
    }
  }

  /** Location off is checked before the permission; false means the call was already rejected. */
  private fun usable(method: String, complete: WearCompletion): Boolean {
    if (!LocationManagerCompat.isLocationEnabled(locationManager)) {
      complete(WearResult.Failure(WearLocationModel.locationOff(method)))
      return false
    }
    if (!granted()) {
      complete(WearResult.Failure(WearLocationModel.needsPermission(method)))
      return false
    }
    return true
  }

  // ---- one position ----

  private fun priorityOf(high: Boolean): Int =
    if (high) Priority.PRIORITY_HIGH_ACCURACY else Priority.PRIORITY_BALANCED_POWER_ACCURACY

  private fun getCurrentPosition(args: CurrentArgs, complete: WearCompletion) {
    if (!inFront) {
      complete(WearResult.Failure(WearLocationModel.LEFT_FRONT))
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
          if (location == null) call.complete(WearResult.Failure(WearLocationModel.noPosition(args.timeoutMs)))
          else call.complete(WearResult.json(positionOf(location)))
        }
        .addOnFailureListener(executor) { error ->
          val call = pending.remove(id) ?: return@addOnFailureListener
          call.complete(
            WearResult.Failure(
              WearLocationModel.failed(
                "getCurrentPosition",
                error.message ?: error.toString(),
                wearErrorCodeOf(error),
              ),
            ),
          )
        }
    } catch (e: SecurityException) {
      pending.remove(id)
      complete(WearResult.Failure(WearLocationModel.needsPermission("getCurrentPosition")))
    }
  }

  private fun rejectPending(failure: WearFailure) {
    val calls = pending.values.toList()
    pending.clear()
    for (call in calls) {
      call.token.cancel()
      call.complete(WearResult.Failure(failure))
    }
  }

  // ---- updates ----

  private fun startUpdates(args: UpdatesArgs, complete: WearCompletion) {
    wanted = args
    availability.reset()
    requestWanted()
    complete(WearResult.ok)
  }

  private fun stopUpdates(complete: WearCompletion) {
    wanted = null
    removeUpdates()
    availability.reset()
    complete(WearResult.ok)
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
        .addOnFailureListener(executor) { error -> log("Location: updates failed: ${error.message}") }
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
