package wearjs.shell

import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import org.json.JSONObject

/**
 * The running session. Times are epoch milliseconds, as the script sees them;
 * the ongoing activity counts on the elapsedRealtime clock, which the two
 * conversion functions map to.
 */
data class WearSessionState(val title: String, val startedAt: Long, val endsAt: Long?) {

  val isCountdown: Boolean get() = endsAt != null

  /** Milliseconds left of a countdown, never negative; null for elapsed time. */
  fun remainingMs(now: Long): Long? = endsAt?.let { maxOf(0L, it - now) }

  fun isOver(now: Long): Boolean = endsAt != null && now >= endsAt

  /** The elapsedRealtime value at which a stopwatch of this session reads zero. */
  fun stopwatchBase(nowEpoch: Long, nowElapsed: Long): Long = nowElapsed - (nowEpoch - startedAt)

  /** The elapsedRealtime value at which a countdown reaches zero; null for elapsed time. */
  fun timerEnd(nowEpoch: Long, nowElapsed: Long): Long? = endsAt?.let { nowElapsed + (it - nowEpoch) }

  /**
   * How long from `now` the processor stays awake for the script's timers: past
   * the end of a countdown, and at most an hour from the start. A sleeping
   * processor stops them, and a foreground service does not keep it awake. The
   * hour is the longest session watchOS allows, and half of the two hours a
   * day from which Android vitals counts a wake lock as excessive
   * (developer.android.com/topic/performance/vitals/excessive-wakelock).
   */
  fun awakeMs(now: Long): Long =
    (minOf(endsAt?.plus(AWAKE_AFTER_END_MS) ?: Long.MAX_VALUE, startedAt + AWAKE_LIMIT_MS) - now).coerceIn(0L, AWAKE_LIMIT_MS)

  /** A new title and/or a new end; a missing value keeps the old one. */
  fun updated(title: String?, endsAt: Long?): WearSessionState =
    copy(title = title ?: this.title, endsAt = endsAt ?: this.endsAt)

  /** The state as getState returns it. */
  fun toJson(): JSONObject {
    val json = JSONObject().put("active", true).put("title", title).put("startedAt", startedAt)
    if (endsAt != null) json.put("endsAt", endsAt)
    return json
  }

  companion object {
    const val INACTIVE_JSON = """{"active":false}"""

    const val AWAKE_LIMIT_MS = 60 * 60 * 1000L

    /** The time the script gets to handle `ended` before the processor may sleep. */
    const val AWAKE_AFTER_END_MS = 5_000L

    /** The state file's text. */
    fun toFileText(state: WearSessionState): String = state.toJson().toString()

    fun fromFileText(text: String): WearSessionState? = try {
      val json = JSONObject(text)
      val title = json.optString("title", "")
      if (!json.optBoolean("active", false) || title.isEmpty() || !json.has("startedAt")) {
        null
      } else {
        WearSessionState(title, json.getLong("startedAt"), if (json.has("endsAt")) json.getLong("endsAt") else null)
      }
    } catch (e: Exception) {
      null
    }

    /** The arguments of start; null when the title is missing or endsAt is not a time after now. */
    fun fromStartArgs(args: JSONObject, now: Long): WearSessionState? {
      val title = args.optString("title", "")
      if (title.isBlank()) return null
      val endsAt = endsAtOf(args, now)
      if (endsAt == INVALID) return null
      return WearSessionState(title, now, endsAt)
    }

    /** The arguments of update as (title, endsAt); null when one is present and invalid. */
    fun fromUpdateArgs(args: JSONObject, now: Long): Pair<String?, Long?>? {
      val title = if (args.has("title")) args.optString("title", "") else null
      if (title != null && title.isBlank()) return null
      val endsAt = endsAtOf(args, now)
      if (endsAt == INVALID) return null
      return Pair(title, endsAt)
    }

    private const val INVALID = Long.MIN_VALUE

    private fun endsAtOf(args: JSONObject, now: Long): Long? {
      if (!args.has("endsAt") || args.isNull("endsAt")) return null
      val value = args.optDouble("endsAt", Double.NaN)
      if (value.isNaN() || value.isInfinite() || value <= now) return INVALID
      return value.toLong()
    }
  }
}

/**
 * What the session's notification carries, as plain values the JVM tests can
 * read; WearSessionService applies them to the builder. On Wear OS 7 and
 * higher a Live Update takes the place of the Ongoing Activity
 * (developer.android.com/training/wearables/always-on: "on Wear OS 7 and
 * higher, you can use a Live Update in place of an Ongoing Activity. For
 * backward compatibility, continue to support Ongoing Activity on devices
 * that run Wear OS 6 or lower."). The API of a Live Update on the watch is
 * the phone's (developer.android.com/training/wearables/notifications/live-updates).
 */
data class WearSessionNotificationPlan(
  val title: String,
  val ongoing: Boolean,
  /** NotificationCompat.Builder#setRequestPromotedOngoing; the system decides whether to promote. */
  val requestPromotedOngoing: Boolean,
  /** The notification counts the time with the chronometer, without updates from the app. */
  val usesChronometer: Boolean,
  val chronometerCountDown: Boolean,
  /** `when` in epoch milliseconds: the end of a countdown, the start of elapsed time. */
  val whenMs: Long,
  /** Null for a session: no short critical text is set. */
  val shortCriticalText: String?,
)

object WearSessionNotification {
  /** Wear OS 7 is Android 17, API level 37 (developer.android.com/training/wearables/versions/7/changes). */
  const val LIVE_UPDATE_SDK = 37

  /**
   * True when the notification is a Live Update: API 37 or higher and the app
   * may post promoted notifications (NotificationManagerCompat.canPostPromotedNotifications,
   * developer.android.com/develop/ui/compose/notifications/live-update).
   * False means the Ongoing Activity.
   */
  fun usesLiveUpdate(sdkInt: Int, canPostPromoted: Boolean): Boolean =
    sdkInt >= LIVE_UPDATE_SDK && canPostPromoted

  /**
   * The Live Update of a session: ongoing with a title (required), not
   * colorized and without a custom view, and the chronometer counting up from
   * the start or down to the end, with no short critical text
   * (developer.android.com/develop/ui/compose/notifications/live-update).
   */
  fun liveUpdate(state: WearSessionState): WearSessionNotificationPlan = WearSessionNotificationPlan(
    title = state.title,
    ongoing = true,
    requestPromotedOngoing = true,
    usesChronometer = true,
    chronometerCountDown = state.isCountdown,
    whenMs = state.endsAt ?: state.startedAt,
    shortCriticalText = null,
  )
}

/** The state file of the running session (files/wearjs/session.json); written when a session starts or changes, removed when it ends. */
class WearSessionFile(private val file: File) {

  fun read(): WearSessionState? = try {
    if (file.exists()) WearSessionState.fromFileText(file.readText()) else null
  } catch (e: Exception) {
    null
  }

  fun write(state: WearSessionState) {
    file.parentFile?.mkdirs()
    val temp = File(file.path + ".tmp")
    temp.writeText(WearSessionState.toFileText(state))
    Files.move(temp.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING)
  }

  fun clear() {
    file.delete()
  }
}
