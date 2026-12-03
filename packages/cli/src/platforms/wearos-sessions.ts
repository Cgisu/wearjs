/**
 * Kotlin sources of the Sessions plugin on Wear OS, generated into the shell
 * only when `capabilities.sessions` is on: the pure session model and its JVM
 * tests, the foreground service (type `specialUse`) with its ongoing
 * notification and ongoing activity, and the plugin handler.
 */

import { SHELL_PACKAGE } from './wearos-kotlin'

/** The service that keeps a session alive (a foreground service of the specialUse type). */
export const SESSION_SERVICE = `${SHELL_PACKAGE}.WearSessionService`

/** Receives the alarm that ends a countdown while the watch sleeps. */
export const SESSION_ALARM_RECEIVER = `${SHELL_PACKAGE}.WearSessionAlarmReceiver`

/** Monochrome icon of the session notification and its ongoing activity (a timer). */
export const sessionIconXml = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
  <path
      android:fillColor="#FFFFFFFF"
      android:pathData="M15,1L9,1v2h6L15,1zM11,14h2L13,8h-2v6zM19.03,7.39l1.42,-1.42c-0.43,-0.51 -0.9,-0.99 -1.41,-1.41l-1.42,1.42C16.07,4.74 14.12,4 12,4c-4.97,0 -9,4.03 -9,9s4.02,9 9,9 9,-4.03 9,-9c0,-2.12 -0.74,-4.07 -1.97,-5.61zM12,20c-3.87,0 -7,-3.13 -7,-7s3.13,-7 7,-7 7,3.13 7,7 -3.13,7 -7,7z" />
</vector>
`

/** The session state, its JSON shapes, the clock conversions and the state file; org.json and java.io only. */
export const wearSessionModelKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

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
`

/** JVM tests of the model. */
export const wearSessionModelTestKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import java.io.File
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WearSessionModelTest {

  @Test
  fun aCountdownReportsTheTimeLeftAndWhenItIsOver() {
    val state = WearSessionState("Breathe", 1_000, 61_000)
    assertTrue(state.isCountdown)
    assertEquals(60_000L, state.remainingMs(1_000))
    assertEquals(0L, state.remainingMs(70_000))
    assertFalse(state.isOver(60_999))
    assertTrue(state.isOver(61_000))
  }

  @Test
  fun elapsedTimeHasNoEnd() {
    val state = WearSessionState("Stretch", 1_000, null)
    assertFalse(state.isCountdown)
    assertNull(state.remainingMs(5_000))
    assertFalse(state.isOver(Long.MAX_VALUE))
    assertNull(state.timerEnd(5_000, 9_000))
  }

  @Test
  fun theClockConversionsMapEpochTimeToElapsedRealtime() {
    // Now is 10_000 on the epoch clock and 500_000 on the elapsedRealtime clock.
    val state = WearSessionState("Breathe", 4_000, 16_000)
    assertEquals(494_000L, state.stopwatchBase(10_000, 500_000))
    assertEquals(506_000L, state.timerEnd(10_000, 500_000))
  }

  @Test
  fun updateKeepsWhatItDoesNotChange() {
    val state = WearSessionState("Breathe", 1_000, 61_000)
    assertEquals(WearSessionState("Rest", 1_000, 61_000), state.updated("Rest", null))
    assertEquals(WearSessionState("Breathe", 1_000, 90_000), state.updated(null, 90_000))
    assertEquals(WearSessionState("Rest", 1_000, null), WearSessionState("Rest", 1_000, null).updated(null, null))
  }

  @Test
  fun getStateJsonCarriesOnlyWhatIsSet() {
    val json = WearSessionState("Breathe", 1_000, null).toJson()
    assertTrue(json.getBoolean("active"))
    assertEquals("Breathe", json.getString("title"))
    assertEquals(1_000L, json.getLong("startedAt"))
    assertFalse(json.has("endsAt"))
    assertFalse(json.has("expiresAt"))
    assertEquals(61_000L, WearSessionState("Breathe", 1_000, 61_000).toJson().getLong("endsAt"))
    assertFalse(JSONObject(WearSessionState.INACTIVE_JSON).getBoolean("active"))
  }

  @Test
  fun startArgumentsNeedATitleAndAFutureEnd() {
    val ok = WearSessionState.fromStartArgs(JSONObject("""{"title":"Breathe","endsAt":70000}"""), 10_000)
    assertEquals(WearSessionState("Breathe", 10_000, 70_000), ok)
    assertEquals(WearSessionState("Breathe", 10_000, null), WearSessionState.fromStartArgs(JSONObject("""{"title":"Breathe"}"""), 10_000))
    assertNull(WearSessionState.fromStartArgs(JSONObject("""{"endsAt":70000}"""), 10_000))
    assertNull(WearSessionState.fromStartArgs(JSONObject("""{"title":" "}"""), 10_000))
    assertNull(WearSessionState.fromStartArgs(JSONObject("""{"title":"a","endsAt":9000}"""), 10_000))
    assertNull(WearSessionState.fromStartArgs(JSONObject("""{"title":"a","endsAt":"soon"}"""), 10_000))
  }

  @Test
  fun updateArgumentsMayBeEmptyButNotInvalid() {
    assertEquals(Pair(null, null), WearSessionState.fromUpdateArgs(JSONObject("{}"), 10_000))
    assertEquals(Pair("Rest", 70_000L), WearSessionState.fromUpdateArgs(JSONObject("""{"title":"Rest","endsAt":70000}"""), 10_000))
    assertNull(WearSessionState.fromUpdateArgs(JSONObject("""{"title":""}"""), 10_000))
    assertNull(WearSessionState.fromUpdateArgs(JSONObject("""{"endsAt":5}"""), 10_000))
  }

  @Test
  fun theStateFileRoundTripsAndIsRemoved() {
    val dir = File.createTempFile("wear-session", "").apply { delete(); mkdirs() }
    try {
      val file = WearSessionFile(File(dir, "wearjs/session.json"))
      assertNull(file.read())
      val state = WearSessionState("Breathe", 1_000, 61_000)
      file.write(state)
      assertEquals(state, file.read())
      file.write(state.updated("Rest", null))
      assertEquals("Rest", file.read()?.title)
      file.clear()
      assertNull(file.read())
    } finally {
      dir.deleteRecursively()
    }
  }

  @Test
  fun aDamagedStateFileReadsAsNoSession() {
    assertNull(WearSessionState.fromFileText("not json"))
    assertNull(WearSessionState.fromFileText("""{"active":false}"""))
    assertNull(WearSessionState.fromFileText("""{"active":true,"title":"a"}"""))
  }
}
`

/**
 * The process-wide host, the foreground service and the plugin handler. The
 * state lives in the host, outside the script's runtime; the runtime only
 * sets the callback that carries events to the script.
 */
export const wearSessionsKt = (
  applicationId: string,
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.app.AlarmManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.wear.ongoing.OngoingActivity
import androidx.wear.ongoing.Status
import ${applicationId}.R
import java.io.File
import org.json.JSONObject

/**
 * Holds the session for the whole process: the state, the state file and the
 * callback that carries \`ended\` to the script. The script's runtime is
 * replaced when the activity is recreated; the host is not. Everything here
 * runs on the main thread.
 */
object WearSessionHost {
  /** Set by the runtime: (event, dataJson) to the script. */
  @Volatile var emit: ((String, String) -> Unit)? = null
  /** True while the activity is resumed; start needs it. */
  @Volatile var inFront = false

  var state: WearSessionState? = null
  /** Counts the sessions; a service ends its own session only. */
  var generation = 0
  var serviceRunning = false
  private var file: WearSessionFile? = null
  private var appContext: Context? = null

  fun configure(context: Context) {
    appContext = context.applicationContext
    if (file == null) {
      file = WearSessionFile(File(context.applicationContext.filesDir, "wearjs/session.json"))
    }
  }

  fun stateFile(): WearSessionFile? = file

  /** The session of a service the system restarted after the process died; null when there is none. */
  fun restore(): WearSessionState? {
    val restored = file?.read() ?: return null
    if (restored.isOver(System.currentTimeMillis())) {
      file?.clear()
      return null
    }
    state = restored
    return restored
  }

  fun begin(newState: WearSessionState) {
    generation++
    state = newState
    file?.write(newState)
  }

  fun change(newState: WearSessionState) {
    state = newState
    file?.write(newState)
  }

  private fun alarmIntent(context: Context): PendingIntent = PendingIntent.getBroadcast(
    context,
    7202,
    Intent(context, WearSessionAlarmReceiver::class.java).setData(android.net.Uri.parse("wearjs-session://end")),
    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
  )

  /**
   * Arms an inexact alarm that wakes the device at endsAt (no permission
   * needed); it replaces an earlier one. The service's handler follows
   * uptime, which stops while the CPU sleeps, so the alarm is what ends a
   * countdown on a sleeping watch, possibly after endsAt.
   */
  fun armAlarm(context: Context, endsAt: Long) {
    val manager = context.getSystemService(AlarmManager::class.java)
    manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, endsAt, alarmIntent(context))
  }

  fun cancelAlarm(context: Context) {
    context.getSystemService(AlarmManager::class.java).cancel(alarmIntent(context))
  }

  /** Ends the session once: clears the state and tells the script. */
  fun finish(reason: String) {
    if (state == null) return
    state = null
    file?.clear()
    appContext?.let { cancelAlarm(it) }
    emit?.invoke("ended", JSONObject().put("reason", reason).toString())
  }
}

/**
 * Keeps the process alive while a session runs: a foreground service of the
 * specialUse type with an ongoing notification and an ongoing activity
 * (developer.android.com/training/wearables/notifications/ongoing-activity).
 * The countdown's end is a handler on the main thread while the device is
 * awake and an inexact alarm (WearSessionAlarmReceiver) while it sleeps;
 * getState checks the end as well. specialUse has no
 * timeout callback; a stop the app did not ask for reaches onDestroy.
 */
class WearSessionService : Service() {

  private val main = Handler(Looper.getMainLooper())
  private val endRunnable = Runnable {
    WearSessionHost.finish("ended")
    stopSelf()
  }
  private var generation = -1

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    WearSessionHost.configure(this)
    current = this
    WearSessionHost.serviceRunning = true
    // A restart by the system after the process died has no intent; the state file has the session.
    val state = WearSessionHost.state ?: WearSessionHost.restore()
    generation = WearSessionHost.generation
    if (state == null) {
      // startForegroundService promises a notification; show one, then stop.
      try { show(WearSessionState(applicationInfo.loadLabel(packageManager).toString(), System.currentTimeMillis(), null)) } catch (e: Exception) {}
      stopSelf()
      return START_NOT_STICKY
    }
    try {
      show(state)
    } catch (e: Exception) {
      android.util.Log.w("wear", "the session service could not start in the foreground: \${e.message}")
      WearSessionHost.finish("system")
      stopSelf()
      return START_NOT_STICKY
    }
    schedule(state)
    return START_STICKY
  }

  /** Shows the changed title or end. */
  fun refresh() {
    val state = WearSessionHost.state ?: return
    try { show(state) } catch (e: Exception) { android.util.Log.w("wear", "the session notification was not updated: \${e.message}") }
    schedule(state)
  }

  private fun schedule(state: WearSessionState) {
    main.removeCallbacks(endRunnable)
    val endsAt = state.endsAt
    if (endsAt == null) {
      WearSessionHost.cancelAlarm(this)
      return
    }
    WearSessionHost.armAlarm(this, endsAt)
    main.postDelayed(endRunnable, maxOf(0L, endsAt - System.currentTimeMillis()))
  }

  private fun show(state: WearSessionState) {
    val manager = getSystemService(NotificationManager::class.java)
    // Creating a channel that exists changes nothing.
    manager.createNotificationChannel(
      NotificationChannel(CHANNEL, "Session", NotificationManager.IMPORTANCE_LOW),
    )
    val open = packageManager.getLaunchIntentForPackage(packageName)?.let {
      PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE)
    }
    val builder = NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(R.drawable.wearjs_session)
      .setContentTitle(state.title)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setCategory(if (state.isCountdown) NotificationCompat.CATEGORY_ALARM else NotificationCompat.CATEGORY_STOPWATCH)
      .setContentIntent(open)
    try {
      val epoch = System.currentTimeMillis()
      val elapsed = SystemClock.elapsedRealtime()
      val timerEnd = state.timerEnd(epoch, elapsed)
      val time = if (timerEnd != null) Status.TimerPart(timerEnd) else Status.StopwatchPart(state.stopwatchBase(epoch, elapsed))
      val status = Status.Builder()
        .addTemplate("#title# #time#")
        .addPart("title", Status.TextPart(state.title))
        .addPart("time", time)
        .build()
      val ongoing = OngoingActivity.Builder(applicationContext, NOTIFICATION_ID, builder)
        .setStaticIcon(R.drawable.wearjs_session)
        .setStatus(status)
      if (open != null) ongoing.setTouchIntent(open)
      ongoing.build().apply(applicationContext)
    } catch (e: Exception) {
      android.util.Log.w("wear", "the ongoing activity was not set: \${e.message}")
    }
    val notification: Notification = builder.build()
    val type = if (Build.VERSION.SDK_INT >= 34) {
      ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
    } else {
      ServiceInfo.FOREGROUND_SERVICE_TYPE_MANIFEST
    }
    ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, type)
  }

  override fun onDestroy() {
    main.removeCallbacks(endRunnable)
    if (current === this) {
      current = null
      WearSessionHost.serviceRunning = false
    }
    // A stop the app asked for has finished the session already; this one is the system's.
    if (WearSessionHost.generation == generation) WearSessionHost.finish("system")
    super.onDestroy()
  }

  companion object {
    private const val CHANNEL = "wearjs_session"
    private const val NOTIFICATION_ID = 7201

    @Volatile var current: WearSessionService? = null

    fun start(context: Context) {
      androidx.core.content.ContextCompat.startForegroundService(context, Intent(context, WearSessionService::class.java))
    }

    fun stop(context: Context) {
      context.stopService(Intent(context, WearSessionService::class.java))
    }
  }
}

/** The alarm of a countdown: ends the session when endsAt has passed. Not exported. */
class WearSessionAlarmReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    val state = WearSessionHost.state ?: return
    if (!state.isOver(System.currentTimeMillis())) return
    WearSessionHost.finish("ended")
    WearSessionService.stop(context)
  }
}

/**
 * The native source of the Sessions plugin. The calls run on the main
 * thread; answers go through \`complete\` and events through the host.
 */
class WearSessionsSource(
  private val context: Context,
  private val emit: (event: String, dataJson: String) -> Unit,
) {
  private val main = Handler(Looper.getMainLooper())

  init {
    WearSessionHost.configure(context)
    WearSessionHost.emit = emit
  }

  /** The runtime ends: the host no longer carries \`ended\` to its script. */
  fun detach() {
    if (WearSessionHost.emit === emit) WearSessionHost.emit = null
    WearSessionHost.inFront = false
  }

  /** The activity's phase; a session starts only while it is "active". */
  fun onPhase(phase: String) {
    WearSessionHost.inFront = phase == "active"
  }

  fun handle(method: String, argsJson: String, complete: (String?, String?) -> Unit) {
    val args = try { JSONObject(argsJson) } catch (e: Exception) { JSONObject() }
    main.post {
      when (method) {
        "start" -> start(args, complete)
        "update" -> update(args, complete)
        "end" -> {
          end()
          complete(null, null)
        }
        "getState" -> complete(currentState(), null)
        else -> complete(null, "Sessions.$method is not supported")
      }
    }
  }

  private fun start(args: JSONObject, complete: (String?, String?) -> Unit) {
    if (!WearSessionHost.inFront) {
      complete(null, "Sessions.start failed: the app must be in front")
      return
    }
    if (WearSessionHost.state != null) {
      complete(null, "Sessions.start failed: a session is already running")
      return
    }
    val state = WearSessionState.fromStartArgs(args, System.currentTimeMillis())
    if (state == null) {
      complete(null, "Sessions.start failed: it needs a title and an endsAt in the future")
      return
    }
    try {
      WearSessionHost.begin(state)
      WearSessionService.start(context)
    } catch (e: Exception) {
      WearSessionHost.state = null
      WearSessionHost.stateFile()?.clear()
      complete(
        null,
        WearError.message(WearError.code(e), "Sessions.start failed: \${e.message ?: "the service could not start"}"),
      )
      return
    }
    complete(state.toJson().toString(), null)
  }

  private fun update(args: JSONObject, complete: (String?, String?) -> Unit) {
    val state = WearSessionHost.state
    if (state == null) {
      complete(null, "Sessions.update failed: no session is running")
      return
    }
    val change = WearSessionState.fromUpdateArgs(args, System.currentTimeMillis())
    if (change == null) {
      complete(null, "Sessions.update failed: the title or endsAt is not valid")
      return
    }
    val changed = state.updated(change.first, change.second)
    WearSessionHost.change(changed)
    WearSessionService.current?.refresh()
    complete(changed.toJson().toString(), null)
  }

  /** Ends the session: \`ended\` follows with reason "ended"; nothing happens without one. */
  private fun end() {
    if (WearSessionHost.state == null) return
    WearSessionHost.finish("ended")
    WearSessionService.stop(context)
  }

  private fun currentState(): String {
    val state = WearSessionHost.state
    if (state == null) {
      if (!WearSessionHost.serviceRunning) WearSessionHost.stateFile()?.clear()
      return WearSessionState.INACTIVE_JSON
    }
    if (state.isOver(System.currentTimeMillis())) {
      end()
      return WearSessionState.INACTIVE_JSON
    }
    return state.toJson().toString()
  }
}
`
