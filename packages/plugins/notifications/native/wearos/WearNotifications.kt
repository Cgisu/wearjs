package wearjs.shell

import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import java.io.File
import java.time.ZoneId
import org.json.JSONArray
import org.json.JSONObject
import wearjs.app.R

/** Posting, arming and cancelling; shared by the handler and the receivers. */
internal object WearNotificationSystem {
  const val POST_NOTIFICATIONS = "android.permission.POST_NOTIFICATIONS"

  fun storeFile(context: Context): File = File(context.filesDir, "wearjs/notifications.json")

  fun load(context: Context): WearNotificationsStore = WearNotificationsStore.load(storeFile(context))

  private fun idUri(id: String): Uri =
    Uri.Builder().scheme(WearNotificationKeys.SCHEME).authority(id).build()

  private fun alarmIntent(context: Context, id: String): Intent =
    Intent(context, WearNotificationReceiver::class.java).setData(idUri(id))

  private fun alarmPending(context: Context, id: String, create: Boolean): PendingIntent? =
    PendingIntent.getBroadcast(
      context,
      0,
      alarmIntent(context, id),
      PendingIntent.FLAG_IMMUTABLE or
        (if (create) PendingIntent.FLAG_UPDATE_CURRENT else PendingIntent.FLAG_NO_CREATE),
    )

  /** An inexact alarm that may fire in Doze: the kind that needs no special permission. */
  fun arm(context: Context, notification: WearNotification) {
    val alarms = context.getSystemService(AlarmManager::class.java)
    alarms.setAndAllowWhileIdle(
      AlarmManager.RTC_WAKEUP,
      notification.at,
      alarmPending(context, notification.id, true)!!,
    )
  }

  /**
   * Shows what is due and arms the rest. Alarms do not survive a restart or a
   * forced stop, and the alarm of a repeat is set for one moment, which is
   * another one in another time zone.
   */
  fun resume(context: Context) {
    val store = load(context)
    val due = store.resume(System.currentTimeMillis(), ZoneId.systemDefault())
    for (notification in store.pending) arm(context, notification)
    for (notification in due) post(context, notification)
    store.save()
  }

  fun disarm(context: Context, id: String) {
    val pending = alarmPending(context, id, false) ?: return
    context.getSystemService(AlarmManager::class.java).cancel(pending)
    pending.cancel()
  }

  fun cancelShown(context: Context, id: String) {
    NotificationManagerCompat.from(context).cancel(id, 0)
  }

  /** Creates the three channels; creating one that exists changes nothing. */
  fun ensureChannels(context: Context) {
    val manager = NotificationManagerCompat.from(context)
    manager.createNotificationChannel(
      NotificationChannelCompat.Builder(WearNotificationKeys.CHANNEL_LOW, NotificationManagerCompat.IMPORTANCE_LOW)
        .setName("Quiet notifications").build(),
    )
    manager.createNotificationChannel(
      NotificationChannelCompat.Builder(WearNotificationKeys.CHANNEL_DEFAULT, NotificationManagerCompat.IMPORTANCE_DEFAULT)
        .setName("Notifications").build(),
    )
    manager.createNotificationChannel(
      NotificationChannelCompat.Builder(WearNotificationKeys.CHANNEL_HIGH, NotificationManagerCompat.IMPORTANCE_HIGH)
        .setName("Important notifications").build(),
    )
  }

  /** Whether the app may show notifications now. */
  fun allowed(context: Context): Boolean {
    if (Build.VERSION.SDK_INT >= 33 &&
      context.checkSelfPermission(POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
    ) {
      return false
    }
    return NotificationManagerCompat.from(context).areNotificationsEnabled()
  }

  /**
   * This install's secret, which the shell keeps (WearOpen.secret): created on
   * first use, written with commit(), under the preference key the plugin used
   * before, so the notifications posted before an update keep matching.
   */
  fun secret(context: Context): String = WearOpen.secret(context)

  /**
   * The tap and each button open the activity (a notification action cannot
   * target a broadcast receiver). The data URI makes every PendingIntent its
   * own; the extras say what was chosen, and the secret that the shell made it.
   */
  private fun choice(context: Context, notification: WearNotification, actionId: String): PendingIntent {
    val intent = Intent(context, MainActivity::class.java)
      .setData(idUri(notification.id).buildUpon().appendPath(actionId).build())
      .putExtra(WearNotificationKeys.EXTRA_ID, notification.id)
      .putExtra(WearNotificationKeys.EXTRA_ACTION, actionId)
      .putExtra(WearNotificationKeys.EXTRA_DATA, notification.data.toString())
      .putExtra(WearNotificationKeys.EXTRA_SECRET, secret(context))
      // The open request of this choice, which the shell reads (WearOpen.read).
      .putExtra(WearOpen.EXTRA_REQUEST, openRequest(notification, actionId))
      .putExtra(WearOpen.EXTRA_SECRET, secret(context))
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    return PendingIntent.getActivity(
      context,
      0,
      intent,
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
  }

  /**
   * The open request of a choice: the screen of the chosen button, else of
   * the notification, or none; the detail says what was chosen.
   */
  internal fun openRequest(notification: WearNotification, actionId: String): String? {
    val place = notification.openFor(actionId)
    val detail = JSONObject().put("id", notification.id).put("actionId", actionId).put("data", notification.data)
    return WearOpen.request(
      "notification",
      place?.optString("route"),
      place?.optJSONObject("params") ?: JSONObject(),
      detail,
      null,
    )
  }

  /** Shows the notification, replacing one with the same id. Silent when notifications are off. */
  @SuppressLint("MissingPermission")
  fun post(context: Context, notification: WearNotification) {
    if (!allowed(context)) return
    ensureChannels(context)
    val builder = NotificationCompat.Builder(context, WearNotificationKeys.channelFor(notification.priority))
      .setSmallIcon(R.drawable.wearjs_notification)
      .setContentTitle(notification.title)
      .setAutoCancel(true)
      .setContentIntent(choice(context, notification, WearNotificationKeys.TAP))
    if (notification.body.isNotEmpty()) builder.setContentText(notification.body)
    for (action in notification.actions) {
      builder.addAction(0, action.title, choice(context, notification, action.id))
    }
    NotificationManagerCompat.from(context).notify(notification.id, 0, builder.build())
  }
}

/**
 * The bridge between a tapped notification and the script. The buffer is
 * process-wide, so a choice made while the script is not running waits for
 * the handler; `onArrive` is set by WearNotificationsPlugin when it registers.
 */
object WearNotificationActions {
  internal val buffer = NotificationChoiceBuffer()
  @Volatile internal var onArrive: (() -> Unit)? = null

  /**
   * Reads the notification an intent carries, if any. A button that was
   * chosen (not a tap) also removes its notification, which stays on screen
   * otherwise. Tells the handler a choice is waiting. An intent without this
   * install's secret did not come from one of the shell's notifications (the
   * activity is exported, so another app can start it) and is ignored. The
   * extras of a link's intent are not read at all: any app can send one.
   */
  fun record(context: Context, intent: Intent?) {
    if (intent == null || intent.action == Intent.ACTION_VIEW) return
    // Read once: the same intent is never recorded twice. An intent whose
    // extras cannot be read is ignored (WearOpen.takeStringExtras).
    val extras = WearOpen.takeStringExtras(
      intent,
      WearNotificationKeys.EXTRA_ID,
      WearNotificationKeys.EXTRA_ACTION,
      WearNotificationKeys.EXTRA_SECRET,
      WearNotificationKeys.EXTRA_DATA,
    ) ?: return
    val id = extras[0] ?: return
    val actionId = extras[1]
    val presented = extras[2]
    val rawData = extras[3]
    if (actionId == null) return
    if (!WearOpen.secretMatches(WearNotificationSystem.secret(context), presented)) {
      android.util.Log.w("wear", "ignored a notification choice that no notification of this app made")
      return
    }
    val data = try {
      JSONObject(rawData ?: "{}")
    } catch (error: Exception) {
      JSONObject()
    }
    buffer.add(NotificationChoice(id, actionId, data))
    if (actionId != WearNotificationKeys.TAP) WearNotificationSystem.cancelShown(context, id)
    onArrive?.invoke()
  }
}

/**
 * The calls of the Notifications plugin. Everything runs on the main thread;
 * each call completes exactly once.
 */
class WearNotificationsSource(
  private val context: Context,
  /** Asks the user for runtime permissions; the callback runs when the user has answered. */
  private val askPermissions: (Array<String>, () -> Unit) -> Boolean,
) {
  private val main = Handler(Looper.getMainLooper())
  private val prefs: SharedPreferences = context.getSharedPreferences("wearjs_notifications", Context.MODE_PRIVATE)

  fun handle(method: String, argsJson: String, complete: WearCompletion) {
    val args = try { JSONObject(argsJson) } catch (e: Exception) { JSONObject() }
    main.post {
      var answered = false
      val once: WearCompletion = { result ->
        if (!answered) {
          answered = true
          complete(result)
        }
      }
      try {
        when (method) {
          "checkPermissions" -> once(WearResult.json(display()))
          "requestPermissions" -> requestPermissions(once)
          "schedule" -> schedule(args, once)
          "cancel" -> cancel(args, once)
          "getPending" -> getPending(once)
          "takeActions" -> takeActions(once)
//#wear if push
          "registerForPush" -> WearPush.request(context, args, once)
//#wear else
          "registerForPush" -> once(
            WearResult.fail(
              WearErrorCode.DISABLED,
              "Notifications.registerForPush is disabled: set \"capabilities\": { \"push\": true } in wear.config.json and run wear sync"
            ),
          )
//#wear end
          else -> once(WearResult.fail(WearErrorCode.NOT_IMPLEMENTED, "Notifications.$method is not supported"))
        }
      } catch (error: Exception) {
        once(
          WearResult.fail(
            wearErrorCodeOf(error),
            "Notifications.$method failed: ${error.message ?: error.javaClass.simpleName}"
          ),
        )
      }
    }
  }

  // ---- permission ----

  /** `{"display": …}`: granted, denied, or prompt when the user was never asked. */
  private fun display(): String {
    val state = if (Build.VERSION.SDK_INT < 33) {
      if (WearNotificationSystem.allowed(context)) "granted" else "denied"
    } else if (context.checkSelfPermission(WearNotificationSystem.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
      if (WearNotificationSystem.allowed(context)) "granted" else "denied"
    } else if (prefs.getBoolean(ASKED, false)) {
      "denied"
    } else {
      "prompt"
    }
    return JSONObject().put("display", state).toString()
  }

  private fun requestPermissions(complete: WearCompletion) {
    if (Build.VERSION.SDK_INT < 33 ||
      context.checkSelfPermission(WearNotificationSystem.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
    ) {
      complete(WearResult.json(display()))
      return
    }
    prefs.edit().putBoolean(ASKED, true).apply()
    val asked = askPermissions(arrayOf(WearNotificationSystem.POST_NOTIFICATIONS)) {
      main.post { complete(WearResult.json(display())) }
    }
    if (!asked) {
      complete(
        WearResult.fail(
          WearErrorCode.NATIVE_ERROR,
          "Notifications.requestPermissions failed: the app has no screen to ask on"
        ),
      )
    }
  }

  // ---- scheduling ----

  private fun schedule(args: JSONObject, complete: WearCompletion) {
    val listed = args.optJSONArray("notifications") ?: JSONArray()
    val incoming = ArrayList<WearNotification>()
    for (i in 0 until listed.length()) {
      val parsed = WearNotification.fromJson(listed.optJSONObject(i))
      if (parsed == null) {
        complete(
          WearResult.fail(
            WearErrorCode.INVALID_ARGUMENT,
            "Notifications.schedule failed: each notification needs an id and a title"
          ),
        )
        return
      }
      incoming.add(parsed)
    }
    val now = System.currentTimeMillis()
    val store = WearNotificationSystem.load(context)
    if (store.exceedsLimit(incoming, now)) {
      complete(
        WearResult.fail(
          WearErrorCode.INVALID_ARGUMENT,
          "Notifications.schedule failed: at most 64 notifications can be pending"
        ),
      )
      return
    }
    for (notification in incoming) {
      WearNotificationSystem.cancelShown(context, notification.id)
      WearNotificationSystem.disarm(context, notification.id)
    }
    store.replace(incoming, now, ZoneId.systemDefault())
    store.save()
    for (notification in incoming) {
      val later = store.get(notification.id)
      if (later == null) WearNotificationSystem.post(context, notification)
      else WearNotificationSystem.arm(context, later)
    }
    val ids = JSONArray()
    for (notification in incoming) ids.put(notification.id)
    complete(WearResult.json(JSONObject().put("ids", ids).toString()))
  }

  private fun cancel(args: JSONObject, complete: WearCompletion) {
    val listed = args.optJSONArray("ids") ?: JSONArray()
    val ids = (0 until listed.length()).map { listed.optString(it) }
    val store = WearNotificationSystem.load(context)
    store.remove(ids)
    store.save()
    for (id in ids) {
      WearNotificationSystem.disarm(context, id)
      WearNotificationSystem.cancelShown(context, id)
    }
    complete(WearResult.ok)
  }

  private fun getPending(complete: WearCompletion) {
    val list = JSONArray()
    for (notification in WearNotificationSystem.load(context).pending) list.put(notification.toJson())
    complete(WearResult.json(JSONObject().put("notifications", list).toString()))
  }

  private fun takeActions(complete: WearCompletion) {
    val list = JSONArray()
    for (choice in WearNotificationActions.buffer.take()) list.put(choice.toJson())
    complete(WearResult.json(JSONObject().put("actions", list).toString()))
  }

  private companion object {
    // WearPermissions reads and sets it as well, for a workout or a session that asks first.
    const val ASKED = "asked"
  }
}

/** Posts a notification when its alarm fires, if it is still pending, and arms the next time of one that repeats. */
class WearNotificationReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val id = intent.data?.authority ?: return
    val store = WearNotificationSystem.load(context)
    val notification = store.fire(id, System.currentTimeMillis(), ZoneId.systemDefault())
    // Before the rest, so that no failure there ends the repeat.
    store.get(id)?.let { WearNotificationSystem.arm(context, it) }
    notification?.let { WearNotificationSystem.post(context, it) }
    store.save()
  }
}

/** After a restart and when the time zone changes: arms the stored notifications again and shows the ones that are due. */
class WearNotificationBootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_TIMEZONE_CHANGED) return
    WearNotificationSystem.resume(context)
  }
}
