package wearjs.shell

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

/** The arguments of getCurrentPosition; `high` is accuracy "high", otherwise "balanced". */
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

  fun locationOff(method: String): WearFailure =
    WearFailure(WearErrorCode.UNAVAILABLE, "Location.$method failed: location is off")

  fun needsPermission(method: String): WearFailure =
    WearFailure(WearErrorCode.PERMISSION_DENIED, "Location.$method failed: call requestPermissions first")

  fun noPosition(timeoutMs: Long): WearFailure =
    WearFailure(WearErrorCode.TIMEOUT, "Location.getCurrentPosition failed: no position within $timeoutMs ms")

  val LEFT_FRONT: WearFailure =
    WearFailure(WearErrorCode.NATIVE_ERROR, "Location.getCurrentPosition failed: the app left the front")

  /** A failure of the location client; [code] is the code of its exception. */
  fun failed(method: String, reason: String?, code: WearErrorCode): WearFailure =
    WearFailure(code, "Location.$method failed: $reason")

  fun closing(method: String): WearFailure =
    WearFailure(WearErrorCode.NATIVE_ERROR, "Location.$method failed: the app is closing")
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
