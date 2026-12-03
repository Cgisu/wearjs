/**
 * Kotlin sources of the Notifications plugin on Wear OS, generated into the
 * shell only when `capabilities.notifications` is on: the pure store of
 * pending notifications and chosen actions with its JVM tests, the handler on
 * NotificationManager and AlarmManager, the alarm and boot receivers, and the
 * monochrome notification icon.
 */

import { SHELL_PACKAGE } from './wearos-kotlin'
import { PUSH_DISABLED_MESSAGE } from './wearos-push'

/** The receiver an alarm starts; the manifest declares it. */
export const NOTIFICATION_RECEIVER = `${SHELL_PACKAGE}.WearNotificationReceiver`

/** The receiver of BOOT_COMPLETED that arms the stored notifications again. */
export const NOTIFICATION_BOOT_RECEIVER = `${SHELL_PACKAGE}.WearNotificationBootReceiver`

/** The status-bar glyph of every notification: white on transparent, as the platform expects. */
export const notificationIconXml = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
  <path
      android:fillColor="#FFFFFFFF"
      android:pathData="M12,22c1.1,0 2,-0.9 2,-2h-4c0,1.1 0.89,2 2,2zM18,16v-5c0,-3.07 -1.64,-5.64 -4.5,-6.32V4c0,-0.83 -0.67,-1.5 -1.5,-1.5s-1.5,0.67 -1.5,1.5v0.68C7.63,5.36 6,7.92 6,11v5l-2,2v1h16v-1l-2,-2z" />
</vector>
`

/**
 * The pending list, the notification JSON and the buffer of chosen actions.
 * Pure: org.json and java.io only, so JVM tests cover it.
 */
export const wearNotificationsStoreKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import java.io.File
import java.io.IOException
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest
import java.security.SecureRandom
import org.json.JSONArray
import org.json.JSONObject

/** Names shared by the handler, the receivers and the activity. */
object WearNotificationKeys {
  const val SCHEME = "wearjs-notification"
  const val EXTRA_ID = "wearjs.notification.id"
  const val EXTRA_ACTION = "wearjs.notification.action"
  const val EXTRA_DATA = "wearjs.notification.data"
  const val EXTRA_SECRET = "wearjs.notification.secret"
  /** App-private preferences that hold the per-install secret. */
  const val PREFERENCES = "wearjs.notifications"
  const val SECRET = "choiceSecret"
  const val TAP = "tap"
  const val CHANNEL_LOW = "wearjs_low"
  const val CHANNEL_DEFAULT = "wearjs_default"
  const val CHANNEL_HIGH = "wearjs_high"

  /** The channel of a priority: low, default or high. */
  fun channelFor(priority: String): String =
    when (priority) {
      "low" -> CHANNEL_LOW
      "high" -> CHANNEL_HIGH
      else -> CHANNEL_DEFAULT
    }
}

class NotificationButton(val id: String, val title: String)

/** A notification in the complete shape the JS plugin sends. */
class WearNotification(
  val id: String,
  val title: String,
  val body: String,
  /** Epoch milliseconds; 0 for "now". */
  val at: Long,
  val priority: String,
  val actions: List<NotificationButton>,
  val data: JSONObject,
) {
  fun toJson(): JSONObject {
    val buttons = JSONArray()
    for (action in actions) buttons.put(JSONObject().put("id", action.id).put("title", action.title))
    return JSONObject()
      .put("id", id)
      .put("title", title)
      .put("body", body)
      .put("at", at)
      .put("priority", priority)
      .put("actions", buttons)
      .put("data", data)
  }

  companion object {
    private val PRIORITIES = setOf("low", "default", "high")

    /** Null when the value is not a notification (no id or no title). */
    fun fromJson(json: JSONObject?): WearNotification? {
      if (json == null) return null
      val id = json.optString("id", "")
      val title = json.optString("title", "")
      if (id.isEmpty() || title.isEmpty()) return null
      val priority = json.optString("priority", "default")
      val buttons = ArrayList<NotificationButton>()
      val listed = json.optJSONArray("actions")
      if (listed != null) {
        for (i in 0 until listed.length()) {
          val action = listed.optJSONObject(i) ?: return null
          val actionId = action.optString("id", "")
          val actionTitle = action.optString("title", "")
          if (actionId.isEmpty() || actionTitle.isEmpty()) return null
          buttons.add(NotificationButton(actionId, actionTitle))
        }
      }
      return WearNotification(
        id,
        title,
        json.optString("body", ""),
        json.optLong("at", 0L),
        if (priority in PRIORITIES) priority else "default",
        buttons,
        json.optJSONObject("data") ?: JSONObject(),
      )
    }
  }
}

/** The notifications scheduled for later, kept in a file so they outlive the process. */
class WearNotificationsStore(private val file: File?, initial: List<WearNotification> = emptyList()) {
  private val items = ArrayList<WearNotification>(initial)

  /** Scheduled and not yet shown, earliest first (ties by id). */
  val pending: List<WearNotification>
    get() = items.sortedWith(compareBy<WearNotification>({ it.at }, { it.id }))

  fun get(id: String): WearNotification? = items.firstOrNull { it.id == id }

  /** The pending notifications whose time has come. */
  fun due(now: Long): List<WearNotification> = pending.filter { it.at <= now }

  /**
   * Whether scheduling \`incoming\` would leave more than the limit pending:
   * the pending ones that are not replaced, plus the incoming ones that are
   * for later. Notifications shown now do not count.
   */
  fun exceedsLimit(incoming: List<WearNotification>, now: Long): Boolean {
    val ids = incoming.map { it.id }.toSet()
    val kept = items.count { it.id !in ids }
    return kept + incoming.count { it.at > now } > MAX_PENDING
  }

  /** Replaces the notifications with the same ids; only the ones for later are kept. */
  fun replace(incoming: List<WearNotification>, now: Long) {
    val ids = incoming.map { it.id }.toSet()
    items.removeAll { it.id in ids }
    items.addAll(incoming.filter { it.at > now })
  }

  /** Removes the ids; returns what was removed. */
  fun remove(ids: Collection<String>): List<WearNotification> {
    val removed = items.filter { it.id in ids }
    items.removeAll { it.id in ids }
    return removed
  }

  /** Removes one notification and returns it, or null when it is not pending. */
  fun take(id: String): WearNotification? = remove(listOf(id)).firstOrNull()

  fun serialize(): String {
    val list = JSONArray()
    for (notification in pending) list.put(notification.toJson())
    return JSONObject().put("notifications", list).toString()
  }

  /** Writes to a temporary file in the same directory, then renames it over the real one. */
  @Throws(IOException::class)
  fun save() {
    val target = file ?: return
    val directory = target.absoluteFile.parentFile
    if (directory != null && !directory.isDirectory && !directory.mkdirs()) {
      throw IOException("cannot create " + directory)
    }
    val temporary = File(directory, target.name + ".tmp")
    temporary.writeText(serialize(), Charsets.UTF_8)
    try {
      Files.move(temporary.toPath(), target.toPath(), StandardCopyOption.ATOMIC_MOVE)
    } catch (error: AtomicMoveNotSupportedException) {
      Files.move(temporary.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING)
    }
  }

  companion object {
    const val MAX_PENDING = 64
    const val PENDING_LIMIT_MESSAGE = "Notifications.schedule failed: at most 64 notifications can be pending"

    /** Reads the file; a missing or damaged file is an empty list. */
    fun load(file: File): WearNotificationsStore {
      val list = ArrayList<WearNotification>()
      try {
        if (file.isFile) {
          val array = JSONObject(file.readText(Charsets.UTF_8)).optJSONArray("notifications")
          if (array != null) {
            for (i in 0 until array.length()) {
              WearNotification.fromJson(array.optJSONObject(i))?.let { list.add(it) }
            }
          }
        }
      } catch (error: Exception) {
        list.clear()
      }
      return WearNotificationsStore(file, list)
    }
  }
}

/**
 * Tells the intents of the shell's own notifications from others. The launcher
 * activity is exported, so any app on the watch can start it with extras that
 * look like a notification choice; only the PendingIntents the shell creates
 * carry this install's random secret, and a choice without it is ignored.
 */
object WearNotificationSecret {
  /** A new secret: 32 random bytes as hex. */
  fun create(random: SecureRandom = SecureRandom()): String {
    val bytes = ByteArray(32)
    random.nextBytes(bytes)
    return bytes.joinToString("") { String.format("%02x", it.toInt() and 0xff) }
  }

  /** Whether [presented] is [expected], compared in constant time. Never true for a missing value. */
  fun matches(expected: String?, presented: String?): Boolean {
    if (expected.isNullOrEmpty() || presented.isNullOrEmpty()) return false
    return MessageDigest.isEqual(expected.toByteArray(Charsets.UTF_8), presented.toByteArray(Charsets.UTF_8))
  }
}

/** What the user chose on a notification: the id, \`tap\` or an action id, and the data. */
class NotificationChoice(val id: String, val actionId: String, val data: JSONObject) {
  fun toJson(): JSONObject = JSONObject().put("id", id).put("actionId", actionId).put("data", data)
}

/** The chosen actions waiting for the script: at most \`limit\`, the oldest dropped. */
class NotificationChoiceBuffer(private val limit: Int = 20) {
  private val items = ArrayList<NotificationChoice>()

  @Synchronized
  fun add(choice: NotificationChoice) {
    items.add(choice)
    while (items.size > limit) items.removeAt(0)
  }

  /** Oldest first; the buffer is empty afterwards. */
  @Synchronized
  fun take(): List<NotificationChoice> {
    val taken = ArrayList(items)
    items.clear()
    return taken
  }
}
`

/** JVM tests of the store and the buffer. */
export const wearNotificationsStoreTestKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import java.io.File
import java.nio.file.Files
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WearNotificationsStoreTest {

  private fun notification(id: String, at: Long = 1_000, priority: String = "default") =
    WearNotification(id, "Title " + id, "", at, priority, emptyList(), JSONObject())

  private fun tempFile(): File =
    File(Files.createTempDirectory("wear-notifications").toFile(), "wearjs/notifications.json")

  @Test
  fun parsesTheCompleteShapeTheScriptSends() {
    val json = JSONObject(
      """{"id":"stretch","title":"Time","body":"Two minutes","at":1700000000000,"priority":"high",
      "actions":[{"id":"snooze","title":"Snooze"}],"data":{"minutes":10}}""",
    )
    val parsed = WearNotification.fromJson(json)!!
    assertEquals("stretch", parsed.id)
    assertEquals("Two minutes", parsed.body)
    assertEquals(1_700_000_000_000L, parsed.at)
    assertEquals("high", parsed.priority)
    assertEquals(1, parsed.actions.size)
    assertEquals("snooze", parsed.actions[0].id)
    assertEquals("Snooze", parsed.actions[0].title)
    assertEquals(10, parsed.data.getInt("minutes"))
    val back = parsed.toJson()
    assertEquals("stretch", back.getString("id"))
    assertEquals(1_700_000_000_000L, back.getLong("at"))
    assertEquals("snooze", back.getJSONArray("actions").getJSONObject(0).getString("id"))
    assertEquals(10, back.getJSONObject("data").getInt("minutes"))
  }

  @Test
  fun fillsDefaultsAndRejectsWhatIsNotANotification() {
    val minimal = WearNotification.fromJson(JSONObject("""{"id":"a","title":"A","priority":"loud"}"""))!!
    assertEquals("", minimal.body)
    assertEquals(0L, minimal.at)
    assertEquals("default", minimal.priority)
    assertTrue(minimal.actions.isEmpty())
    assertEquals(0, minimal.data.length())
    assertNull(WearNotification.fromJson(null))
    assertNull(WearNotification.fromJson(JSONObject("""{"title":"A"}""")))
    assertNull(WearNotification.fromJson(JSONObject("""{"id":"a"}""")))
    assertNull(WearNotification.fromJson(JSONObject("""{"id":"a","title":"A","actions":[{"id":"x"}]}""")))
  }

  @Test
  fun choosesTheChannelOfAPriority() {
    assertEquals("wearjs_low", WearNotificationKeys.channelFor("low"))
    assertEquals("wearjs_default", WearNotificationKeys.channelFor("default"))
    assertEquals("wearjs_high", WearNotificationKeys.channelFor("high"))
  }

  @Test
  fun keepsOnlyLaterNotificationsAndReplacesById() {
    val store = WearNotificationsStore(null)
    store.replace(listOf(notification("a", 5_000), notification("b", 2_000), notification("c", 100)), 1_000)
    assertEquals(listOf("b", "a"), store.pending.map { it.id })
    store.replace(listOf(notification("a", 1_500)), 1_000)
    assertEquals(listOf("a", "b"), store.pending.map { it.id })
    assertEquals(1_500L, store.get("a")!!.at)
    // Scheduling an id for now replaces the pending one and shows it.
    store.replace(listOf(notification("a", 0)), 1_000)
    assertNull(store.get("a"))
  }

  @Test
  fun sortsEarliestFirstAndBreaksTiesById() {
    val store = WearNotificationsStore(null, listOf(notification("z", 3_000), notification("b", 2_000), notification("a", 2_000)))
    assertEquals(listOf("a", "b", "z"), store.pending.map { it.id })
  }

  @Test
  fun reportsWhatIsDue() {
    val store = WearNotificationsStore(null, listOf(notification("a", 2_000), notification("b", 3_000), notification("c", 4_000)))
    assertEquals(listOf("a", "b"), store.due(3_000).map { it.id })
    assertTrue(store.due(1_999).isEmpty())
  }

  @Test
  fun removesAndTakes() {
    val store = WearNotificationsStore(null, listOf(notification("a", 2_000), notification("b", 3_000), notification("c", 4_000)))
    assertEquals(listOf("a", "c"), store.remove(listOf("a", "c", "missing")).map { it.id })
    assertEquals(listOf("b"), store.pending.map { it.id })
    assertNull(store.take("a"))
    assertEquals("b", store.take("b")!!.id)
    assertTrue(store.pending.isEmpty())
  }

  @Test
  fun limitsPendingNotificationsToSixtyFour() {
    val full = (1..64).map { notification("n" + it, 10_000L + it) }
    val store = WearNotificationsStore(null, full)
    assertFalse(store.exceedsLimit(listOf(notification("n1", 20_000)), 1_000))
    assertTrue(store.exceedsLimit(listOf(notification("extra", 20_000)), 1_000))
    // A notification shown now does not count.
    assertFalse(store.exceedsLimit(listOf(notification("extra", 0)), 1_000))
    assertFalse(store.exceedsLimit(listOf(notification("extra", 1_000)), 1_000))
    // Replacing a pending one with a notification for now frees a slot.
    assertFalse(store.exceedsLimit(listOf(notification("n1", 0), notification("extra", 20_000)), 1_000))
    assertEquals(
      "Notifications.schedule failed: at most 64 notifications can be pending",
      WearNotificationsStore.PENDING_LIMIT_MESSAGE,
    )
  }

  @Test
  fun savesAtomicallyAndLoadsAgain() {
    val file = tempFile()
    val store = WearNotificationsStore(file)
    store.replace(listOf(notification("b", 3_000), notification("a", 2_000, "low")), 1_000)
    store.save()
    assertTrue(file.isFile)
    assertFalse(File(file.parentFile, "notifications.json.tmp").exists())
    val loaded = WearNotificationsStore.load(file)
    assertEquals(listOf("a", "b"), loaded.pending.map { it.id })
    assertEquals("low", loaded.get("a")!!.priority)
    loaded.remove(listOf("a"))
    loaded.save()
    assertEquals(listOf("b"), WearNotificationsStore.load(file).pending.map { it.id })
  }

  @Test
  fun aMissingOrDamagedFileIsEmpty() {
    val file = tempFile()
    assertTrue(WearNotificationsStore.load(file).pending.isEmpty())
    file.parentFile!!.mkdirs()
    file.writeText("{not json")
    assertTrue(WearNotificationsStore.load(file).pending.isEmpty())
    file.writeText("""{"notifications":[{"id":"ok","title":"T","at":5},{"title":"no id"}]}""")
    assertEquals(listOf("ok"), WearNotificationsStore.load(file).pending.map { it.id })
  }

  @Test
  fun bufferHoldsTwentyChoicesAndDropsTheOldest() {
    val buffer = NotificationChoiceBuffer()
    for (i in 1..25) buffer.add(NotificationChoice("n" + i, "tap", JSONObject()))
    val taken = buffer.take()
    assertEquals(20, taken.size)
    assertEquals("n6", taken.first().id)
    assertEquals("n25", taken.last().id)
    assertTrue(buffer.take().isEmpty())
  }

  @Test
  fun aChoiceCarriesItsIdActionAndData() {
    val json = NotificationChoice("stretch", "snooze", JSONObject().put("minutes", 10)).toJson()
    assertEquals("stretch", json.getString("id"))
    assertEquals("snooze", json.getString("actionId"))
    assertEquals(10, json.getJSONObject("data").getInt("minutes"))
    assertNotNull(json.optJSONObject("data"))
  }

  @Test
  fun aChoiceIsTakenOnlyWithThisInstallsSecret() {
    val secret = WearNotificationSecret.create()
    assertEquals(64, secret.length)
    assertTrue(secret.all { it in '0'..'9' || it in 'a'..'f' })
    assertTrue(WearNotificationSecret.matches(secret, secret))
    assertTrue(WearNotificationSecret.matches(secret, String(secret.toCharArray())))
    assertFalse(WearNotificationSecret.matches(secret, null))
    assertFalse(WearNotificationSecret.matches(secret, ""))
    assertFalse(WearNotificationSecret.matches(secret, secret.dropLast(1)))
    assertFalse(WearNotificationSecret.matches(secret, secret.dropLast(1) + (if (secret.last() == 'a') "b" else "a")))
    assertFalse(WearNotificationSecret.matches(null, secret))
    assertFalse(WearNotificationSecret.matches("", ""))
    // Every install has its own.
    assertFalse(WearNotificationSecret.matches(secret, WearNotificationSecret.create()))
  }
}
`

/**
 * The handler, the helpers that post and arm, the two receivers and the
 * bridge between a tapped notification and the script.
 */
export const wearNotificationsKt = (
  applicationId: string,
  packageName: string = SHELL_PACKAGE,
  push = false,
): string => `package ${packageName}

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
import org.json.JSONArray
import org.json.JSONObject
import ${applicationId}.R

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
   * This install's secret (WearNotificationSecret), created on first use and
   * kept in app-private preferences. Written with commit(), so a notification
   * is never posted with a secret that a restart could lose.
   */
  @Synchronized
  fun secret(context: Context): String {
    val preferences = context.getSharedPreferences(WearNotificationKeys.PREFERENCES, Context.MODE_PRIVATE)
    val kept = preferences.getString(WearNotificationKeys.SECRET, null)
    if (!kept.isNullOrEmpty()) return kept
    val created = WearNotificationSecret.create()
    preferences.edit().putString(WearNotificationKeys.SECRET, created).commit()
    return created
  }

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
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    return PendingIntent.getActivity(
      context,
      0,
      intent,
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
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
 * the handler; \`onArrive\` is set by the runtime that registered it.
 */
object WearNotificationActions {
  internal val buffer = NotificationChoiceBuffer()
  @Volatile internal var onArrive: (() -> Unit)? = null

  /**
   * Reads the notification an intent carries, if any. A button that was
   * chosen (not a tap) also removes its notification, which stays on screen
   * otherwise. Tells the handler a choice is waiting. An intent without this
   * install's secret did not come from one of the shell's notifications (the
   * activity is exported, so another app can start it) and is ignored.
   */
  fun record(context: Context, intent: Intent?) {
    val id = intent?.getStringExtra(WearNotificationKeys.EXTRA_ID) ?: return
    val actionId = intent.getStringExtra(WearNotificationKeys.EXTRA_ACTION)
    val presented = intent.getStringExtra(WearNotificationKeys.EXTRA_SECRET)
    val rawData = intent.getStringExtra(WearNotificationKeys.EXTRA_DATA)
    // Read once: the same intent is never recorded twice.
    intent.removeExtra(WearNotificationKeys.EXTRA_ID)
    intent.removeExtra(WearNotificationKeys.EXTRA_ACTION)
    intent.removeExtra(WearNotificationKeys.EXTRA_DATA)
    intent.removeExtra(WearNotificationKeys.EXTRA_SECRET)
    if (actionId == null) return
    if (!WearNotificationSecret.matches(WearNotificationSystem.secret(context), presented)) {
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

  fun handle(method: String, argsJson: String, complete: (String?, String?) -> Unit) {
    val args = try { JSONObject(argsJson) } catch (e: Exception) { JSONObject() }
    main.post {
      var answered = false
      val once: (String?, String?) -> Unit = { data, error ->
        if (!answered) {
          answered = true
          complete(data, error)
        }
      }
      try {
        when (method) {
          "checkPermissions" -> once(display(), null)
          "requestPermissions" -> requestPermissions(once)
          "schedule" -> schedule(args, once)
          "cancel" -> cancel(args, once)
          "getPending" -> getPending(once)
          "takeActions" -> takeActions(once)
${
  push
    ? '          "registerForPush" -> WearPush.request(once)'
    : `          "registerForPush" -> once(null, "${PUSH_DISABLED_MESSAGE.replace(/"/g, '\\"')}")`
}
          else -> once(null, "Notifications.$method is not supported")
        }
      } catch (error: Exception) {
        once(
          null,
          WearError.message(
            WearError.code(error),
            "Notifications.$method failed: " + (error.message ?: error.javaClass.simpleName),
          ),
        )
      }
    }
  }

  // ---- permission ----

  /** \`{"display": …}\`: granted, denied, or prompt when the user was never asked. */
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

  private fun requestPermissions(complete: (String?, String?) -> Unit) {
    if (Build.VERSION.SDK_INT < 33 ||
      context.checkSelfPermission(WearNotificationSystem.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
    ) {
      complete(display(), null)
      return
    }
    prefs.edit().putBoolean(ASKED, true).apply()
    val asked = askPermissions(arrayOf(WearNotificationSystem.POST_NOTIFICATIONS)) {
      main.post { complete(display(), null) }
    }
    if (!asked) complete(null, "Notifications.requestPermissions failed: the app has no screen to ask on")
  }

  // ---- scheduling ----

  private fun schedule(args: JSONObject, complete: (String?, String?) -> Unit) {
    val listed = args.optJSONArray("notifications") ?: JSONArray()
    val incoming = ArrayList<WearNotification>()
    for (i in 0 until listed.length()) {
      val parsed = WearNotification.fromJson(listed.optJSONObject(i))
      if (parsed == null) {
        complete(null, "Notifications.schedule failed: each notification needs an id and a title")
        return
      }
      incoming.add(parsed)
    }
    val now = System.currentTimeMillis()
    val store = WearNotificationSystem.load(context)
    if (store.exceedsLimit(incoming, now)) {
      complete(null, WearNotificationsStore.PENDING_LIMIT_MESSAGE)
      return
    }
    for (notification in incoming) {
      WearNotificationSystem.cancelShown(context, notification.id)
      WearNotificationSystem.disarm(context, notification.id)
    }
    store.replace(incoming, now)
    store.save()
    for (notification in incoming) {
      if (notification.at <= now) WearNotificationSystem.post(context, notification)
      else WearNotificationSystem.arm(context, notification)
    }
    val ids = JSONArray()
    for (notification in incoming) ids.put(notification.id)
    complete(JSONObject().put("ids", ids).toString(), null)
  }

  private fun cancel(args: JSONObject, complete: (String?, String?) -> Unit) {
    val listed = args.optJSONArray("ids") ?: JSONArray()
    val ids = (0 until listed.length()).map { listed.optString(it) }
    val store = WearNotificationSystem.load(context)
    store.remove(ids)
    store.save()
    for (id in ids) {
      WearNotificationSystem.disarm(context, id)
      WearNotificationSystem.cancelShown(context, id)
    }
    complete(null, null)
  }

  private fun getPending(complete: (String?, String?) -> Unit) {
    val list = JSONArray()
    for (notification in WearNotificationSystem.load(context).pending) list.put(notification.toJson())
    complete(JSONObject().put("notifications", list).toString(), null)
  }

  private fun takeActions(complete: (String?, String?) -> Unit) {
    val list = JSONArray()
    for (choice in WearNotificationActions.buffer.take()) list.put(choice.toJson())
    complete(JSONObject().put("actions", list).toString(), null)
  }

  private companion object {
    const val ASKED = "asked"
  }
}

/** Posts a notification when its alarm fires, if it is still pending. */
class WearNotificationReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val id = intent.data?.authority ?: return
    val store = WearNotificationSystem.load(context)
    val notification = store.take(id) ?: return
    WearNotificationSystem.post(context, notification)
    store.save()
  }
}

/** Alarms do not survive a restart: arm the stored notifications again and show the ones that are due. */
class WearNotificationBootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != Intent.ACTION_BOOT_COMPLETED) return
    val store = WearNotificationSystem.load(context)
    val now = System.currentTimeMillis()
    val due = store.due(now)
    store.remove(due.map { it.id })
    for (notification in due) WearNotificationSystem.post(context, notification)
    store.save()
    for (notification in store.pending) WearNotificationSystem.arm(context, notification)
  }
}
`
