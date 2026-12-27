package wearjs.shell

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
import android.os.PowerManager
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.wear.ongoing.OngoingActivity
import androidx.wear.ongoing.Status
import wearjs.app.R
import java.io.File
import org.json.JSONObject

/**
 * Holds the session for the whole process: the state, the state file and the
 * callback that carries `ended` to the script. The script's runtime is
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
 * specialUse type with an ongoing notification that is a Live Update on
 * Wear OS 7 and higher and an ongoing activity below that
 * (developer.android.com/training/wearables/notifications/live-updates,
 * developer.android.com/training/wearables/notifications/ongoing-activity).
 * The countdown's end is a handler on the main thread while the device is
 * awake and an inexact alarm (WearSessionAlarmReceiver) while it sleeps;
 * getState checks the end as well. specialUse has no
 * timeout callback; a stop the app did not ask for reaches onDestroy.
 * The service holds a partial wake lock for WearSessionState.awakeMs, because
 * the script's timers stand still while the processor sleeps
 * (developer.android.com/develop/background-work/background-tasks/awake).
 */
class WearSessionService : Service() {

  private val main = Handler(Looper.getMainLooper())
  private val endRunnable = Runnable {
    WearSessionHost.finish("ended")
    stopSelf()
  }
  private var generation = -1
  /** Not counted: a second acquire replaces the time of the first, and one release ends it. */
  private val awake by lazy {
    getSystemService(PowerManager::class.java)
      .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "wearjs:session")
      .apply { setReferenceCounted(false) }
  }
  /** Whether the user could see the notification when it was posted last. */
  private var allowed = false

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
      android.util.Log.w("wear", "the session service could not start in the foreground: ${e.message}")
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
    try { show(state) } catch (e: Exception) { android.util.Log.w("wear", "the session notification was not updated: ${e.message}") }
    schedule(state)
  }

  /**
   * The app is in front again: a notification posted while the app was not
   * allowed to show one is posted again once it is, after the permission
   * prompt or a change in the settings.
   */
  fun showOnceAllowed() {
    if (!allowed && NotificationManagerCompat.from(this).areNotificationsEnabled()) refresh()
  }

  private fun schedule(state: WearSessionState) {
    stayAwake(state.awakeMs(System.currentTimeMillis()))
    main.removeCallbacks(endRunnable)
    val endsAt = state.endsAt
    if (endsAt == null) {
      WearSessionHost.cancelAlarm(this)
      return
    }
    WearSessionHost.armAlarm(this, endsAt)
    main.postDelayed(endRunnable, maxOf(0L, endsAt - System.currentTimeMillis()))
  }

  /** Keeps the processor awake for `ms` from now, instead of for the time set before. */
  private fun stayAwake(ms: Long) {
    if (ms > 0) awake.acquire(ms) else if (awake.isHeld) awake.release()
  }

  private fun show(state: WearSessionState) {
    allowed = NotificationManagerCompat.from(this).areNotificationsEnabled()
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
    // developer.android.com/training/wearables/notifications/live-updates: the
    // watch takes the phone's Live Update API.
    val promoted = Build.VERSION.SDK_INT >= WearSessionNotification.LIVE_UPDATE_SDK &&
      NotificationManagerCompat.from(this).canPostPromotedNotifications()
    if (WearSessionNotification.usesLiveUpdate(Build.VERSION.SDK_INT, promoted)) {
      applyLiveUpdate(builder, WearSessionNotification.liveUpdate(state))
    } else {
      applyOngoingActivity(builder, state, open)
    }
    val notification: Notification = builder.build()
    val type = if (Build.VERSION.SDK_INT >= 34) {
      ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
    } else {
      ServiceInfo.FOREGROUND_SERVICE_TYPE_MANIFEST
    }
    ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, type)
  }

  /**
   * Wear OS 7 and higher: the notification requests promotion and counts with
   * the chronometer; there is no OngoingActivity. The system draws the timer
   * and sets Notification.FLAG_PROMOTED_ONGOING when it promotes the
   * notification (developer.android.com/develop/ui/compose/notifications/live-update).
   */
  private fun applyLiveUpdate(builder: NotificationCompat.Builder, plan: WearSessionNotificationPlan) {
    builder
      .setContentTitle(plan.title)
      .setOngoing(plan.ongoing)
      .setRequestPromotedOngoing(plan.requestPromotedOngoing)
      .setWhen(plan.whenMs)
      .setShowWhen(true)
      .setUsesChronometer(plan.usesChronometer)
      .setChronometerCountDown(plan.chronometerCountDown)
    // Set only when the plan carries one.
    plan.shortCriticalText?.let { builder.setShortCriticalText(it) }
  }

  /** Wear OS 6 and lower, or promotion not allowed: the ongoing activity on the watch face and in Recents. */
  private fun applyOngoingActivity(builder: NotificationCompat.Builder, state: WearSessionState, open: PendingIntent?) {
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
      android.util.Log.w("wear", "the ongoing activity was not set: ${e.message}")
    }
  }

  override fun onDestroy() {
    main.removeCallbacks(endRunnable)
    if (current === this) {
      current = null
      WearSessionHost.serviceRunning = false
    }
    // A stop the app asked for has finished the session already; this one is the system's.
    if (WearSessionHost.generation == generation) WearSessionHost.finish("system")
    stayAwake(WearSessionState.AWAKE_AFTER_END_MS)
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
 * thread; answers go through `complete` and events through the host.
 */
class WearSessionsSource(
  private val context: Context,
  private val emit: (event: String, dataJson: String) -> Unit,
  private val askForNotifications: () -> Unit,
) {
  private val main = Handler(Looper.getMainLooper())

  init {
    WearSessionHost.configure(context)
    WearSessionHost.emit = emit
  }

  /** The runtime ends: the host no longer carries `ended` to its script. */
  fun detach() {
    if (WearSessionHost.emit === emit) WearSessionHost.emit = null
    WearSessionHost.inFront = false
  }

  /** The activity's phase; a session starts only while it is "active". */
  fun onPhase(phase: String) {
    WearSessionHost.inFront = phase == "active"
    if (WearSessionHost.inFront) WearSessionService.current?.showOnceAllowed()
  }

  fun handle(method: String, argsJson: String, complete: WearCompletion) {
    val args = try { JSONObject(argsJson) } catch (e: Exception) { JSONObject() }
    main.post {
      when (method) {
        "start" -> start(args, complete)
        "update" -> update(args, complete)
        "end" -> {
          end()
          complete(WearResult.ok)
        }
        "getState" -> complete(WearResult.json(currentState()))
        else -> complete(WearResult.fail(WearErrorCode.NOT_IMPLEMENTED, "Sessions.$method is not supported"))
      }
    }
  }

  private fun start(args: JSONObject, complete: WearCompletion) {
    if (!WearSessionHost.inFront) {
      complete(WearResult.fail(WearErrorCode.NATIVE_ERROR, "Sessions.start failed: the app must be in front"))
      return
    }
    if (WearSessionHost.state != null) {
      complete(WearResult.fail(WearErrorCode.NATIVE_ERROR, "Sessions.start failed: a session is already running"))
      return
    }
    val state = WearSessionState.fromStartArgs(args, System.currentTimeMillis())
    if (state == null) {
      complete(
        WearResult.fail(
          WearErrorCode.INVALID_ARGUMENT,
          "Sessions.start failed: it needs a title and an endsAt in the future"
        ),
      )
      return
    }
    try {
      WearSessionHost.begin(state)
      WearSessionService.start(context)
    } catch (e: Exception) {
      WearSessionHost.state = null
      WearSessionHost.stateFile()?.clear()
      complete(WearResult.fail(wearErrorCodeOf(e), "Sessions.start failed: ${e.message ?: "the service could not start"}"))
      return
    }
    complete(WearResult.json(state.toJson().toString()))
    // The session runs whatever the user answers.
    askForNotifications()
  }

  private fun update(args: JSONObject, complete: WearCompletion) {
    val state = WearSessionHost.state
    if (state == null) {
      complete(WearResult.fail(WearErrorCode.NATIVE_ERROR, "Sessions.update failed: no session is running"))
      return
    }
    val change = WearSessionState.fromUpdateArgs(args, System.currentTimeMillis())
    if (change == null) {
      complete(WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "Sessions.update failed: the title or endsAt is not valid"))
      return
    }
    val changed = state.updated(change.first, change.second)
    WearSessionHost.change(changed)
    WearSessionService.current?.refresh()
    complete(WearResult.json(changed.toJson().toString()))
  }

  /** Ends the session: `ended` follows with reason "ended"; nothing happens without one. */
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
