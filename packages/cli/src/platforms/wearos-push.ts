/**
 * Kotlin sources of push on Wear OS, generated into the shell only when
 * `capabilities.push` is on: the pure parts (the notification a push message
 * carries, the token file) with their JVM tests, and the Firebase Cloud
 * Messaging service with the token handover to `Notifications.registerForPush`.
 */

import { SHELL_PACKAGE } from './wearos-kotlin'

/** The service the manifest declares for MESSAGING_EVENT. */
export const PUSH_SERVICE = `${SHELL_PACKAGE}.WearPushService`

/** The Gradle plugin that reads google-services.json (maven.google.com, com.google.gms:google-services). */
export const GOOGLE_SERVICES_PLUGIN_VERSION = '4.6.0'

/** The Firebase BoM; it pins firebase-messaging 26.0.2. */
export const FIREBASE_BOM_VERSION = '35.2.0'

/** Where the shell keeps the Firebase client configuration, inside the app module. */
export const GOOGLE_SERVICES_TARGET = 'app/google-services.json'

/** The exact rejection of registerForPush when the capability is off (the same text as watchOS). */
export const PUSH_DISABLED_MESSAGE =
  'Notifications.registerForPush is disabled: set "capabilities": { "push": true } in wear.config.json and run wear sync'

/** Pure: org.json and java.io only, so JVM tests cover it. */
export const wearPushModelKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import java.io.File
import java.io.IOException
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import org.json.JSONObject

/** The notification a push data message carries, in \`data["wearjs"]\`. */
object WearPushPayload {
  const val KEY = "wearjs"

  /**
   * \`{ id, title, body?, priority?, data? }\` as a notification to show now:
   * no time and no buttons. Null for anything else, including damaged JSON.
   */
  fun parse(raw: String?): WearNotification? {
    if (raw == null) return null
    return try {
      val json = JSONObject(raw)
      val shown = JSONObject()
        .put("id", json.optString("id", ""))
        .put("title", json.optString("title", ""))
        .put("body", json.optString("body", ""))
        .put("priority", json.optString("priority", "default"))
      json.optJSONObject("data")?.let { shown.put("data", it) }
      WearNotification.fromJson(shown)
    } catch (error: Exception) {
      null
    }
  }
}

/** \`files/wearjs/push-token.json\`, rewritten at every registration. */
object WearPushToken {
  const val ENVIRONMENT = "production"

  fun toJson(token: String, topic: String, updated: Long): String =
    JSONObject()
      .put("token", token)
      .put("environment", ENVIRONMENT)
      .put("topic", topic)
      .put("updated", updated)
      .toString()

  /** The answer of \`registerForPush\`. */
  fun answer(token: String): String =
    JSONObject().put("token", token).put("platform", "fcm").put("environment", ENVIRONMENT).toString()

  /** Writes to a temporary file in the same directory, then renames it over the real one. */
  @Throws(IOException::class)
  fun write(file: File, token: String, topic: String, updated: Long) {
    val directory = file.absoluteFile.parentFile
    if (directory != null && !directory.isDirectory && !directory.mkdirs()) {
      throw IOException("cannot create " + directory)
    }
    val temporary = File(directory, file.name + ".tmp")
    temporary.writeText(toJson(token, topic, updated), Charsets.UTF_8)
    try {
      Files.move(temporary.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE)
    } catch (error: AtomicMoveNotSupportedException) {
      Files.move(temporary.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING)
    }
  }
}
`

export const wearPushModelTestKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import java.nio.file.Files
import java.io.File
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WearPushModelTest {

  @Test
  fun readsTheNotificationOfAPushMessage() {
    val parsed = WearPushPayload.parse(
      """{"id":"msg-1","title":"Goal","body":"Ten thousand steps","priority":"high","data":{"screen":"goal"}}""",
    )!!
    assertEquals("msg-1", parsed.id)
    assertEquals("Goal", parsed.title)
    assertEquals("Ten thousand steps", parsed.body)
    assertEquals("high", parsed.priority)
    assertEquals("goal", parsed.data.getString("screen"))
    assertEquals(0L, parsed.at)
    assertTrue(parsed.actions.isEmpty())
  }

  @Test
  fun fillsDefaultsAndIgnoresTimeAndButtons() {
    val parsed = WearPushPayload.parse(
      """{"id":"a","title":"A","at":99,"actions":[{"id":"x","title":"X"}],"data":"not an object"}""",
    )!!
    assertEquals("", parsed.body)
    assertEquals("default", parsed.priority)
    assertEquals(0L, parsed.at)
    assertTrue(parsed.actions.isEmpty())
    assertEquals(0, parsed.data.length())
  }

  @Test
  fun ignoresWhatIsNotANotification() {
    assertNull(WearPushPayload.parse(null))
    assertNull(WearPushPayload.parse(""))
    assertNull(WearPushPayload.parse("{not json"))
    assertNull(WearPushPayload.parse("[]"))
    assertNull(WearPushPayload.parse("""{"title":"no id"}"""))
    assertNull(WearPushPayload.parse("""{"id":"no title"}"""))
  }

  @Test
  fun writesTheTokenFileAtomically() {
    val file = File(Files.createTempDirectory("wear-push").toFile(), "wearjs/push-token.json")
    WearPushToken.write(file, "token-1", "com.example.watch", 1_700_000_000_000L)
    WearPushToken.write(file, "token-2", "com.example.watch", 1_700_000_000_500L)
    assertFalse(File(file.parentFile, "push-token.json.tmp").exists())
    val json = JSONObject(file.readText())
    assertEquals("token-2", json.getString("token"))
    assertEquals("production", json.getString("environment"))
    assertEquals("com.example.watch", json.getString("topic"))
    assertEquals(1_700_000_000_500L, json.getLong("updated"))
    assertEquals(4, json.length())
  }

  @Test
  fun answersWithTheTokenAndPlatform() {
    val json = JSONObject(WearPushToken.answer("abc"))
    assertEquals("abc", json.getString("token"))
    assertEquals("fcm", json.getString("platform"))
    assertEquals("production", json.getString("environment"))
  }
}
`

/**
 * The Firebase Cloud Messaging service and the token handover. The token is
 * kept for this process; a call of registerForPush that arrives before it
 * waits, and every call completes once.
 */
export const wearPushKt = (
  applicationId: string,
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import java.io.File

/** The registration token of this process and the calls waiting for it. Its state lives on the main thread. */
internal object WearPush {
  /** Seconds a call waits for the push service. */
  const val TIMEOUT_SECONDS = 300

  private val main = Handler(Looper.getMainLooper())
  private var token: String? = null
  private val waiters = ArrayList<(String?, String?) -> Unit>()
  private var timeout: Runnable? = null

  fun tokenFile(context: Context): File = File(context.filesDir, "wearjs/push-token.json")

  /** Main thread. Answers at once when a token arrived in this process; otherwise asks and waits. */
  fun request(complete: (String?, String?) -> Unit) {
    token?.let {
      complete(WearPushToken.answer(it), null)
      return
    }
    waiters.add(complete)
    if (waiters.size > 1) return
    val expire = Runnable {
      finish(null, "Notifications.registerForPush failed: no answer from the push service within $TIMEOUT_SECONDS seconds")
    }
    timeout = expire
    main.postDelayed(expire, TIMEOUT_SECONDS * 1000L)
    try {
      val messaging = FirebaseMessaging.getInstance()
      messaging.register()
        .addOnSuccessListener {
          // The service delivers the token with onRegistered; when this process
          // had it before, read it from the client.
          main.post { if (token == null) readToken(messaging) }
        }
        .addOnFailureListener { error -> main.post { fail(error) } }
    } catch (error: Exception) {
      fail(error)
    }
  }

  @Suppress("DEPRECATION")
  private fun readToken(messaging: FirebaseMessaging) {
    messaging.token.addOnSuccessListener { value ->
      if (!value.isNullOrEmpty()) main.post { if (token == null) accept(value) }
    }
  }

  /** Any thread: the push service issued a token. Written for tools, then handed to the waiting calls. */
  fun registered(context: Context, value: String) {
    if (value.isEmpty()) return
    try {
      WearPushToken.write(tokenFile(context), value, "${applicationId}", System.currentTimeMillis())
    } catch (error: Exception) {
      Log.w("wear", "push token file: " + error.message)
    }
    main.post { accept(value) }
  }

  private fun accept(value: String) {
    token = value
    finish(WearPushToken.answer(value), null)
  }

  private fun fail(error: Exception) {
    finish(null, "Notifications.registerForPush failed: " + (error.message ?: error.javaClass.simpleName))
  }

  private fun finish(data: String?, error: String?) {
    timeout?.let { main.removeCallbacks(it) }
    timeout = null
    val done = ArrayList(waiters)
    waiters.clear()
    for (waiter in done) waiter(data, error)
  }
}

/**
 * Receives Firebase Cloud Messaging data messages. \`data["wearjs"]\` carries
 * the notification, which is shown like a local one.
 */
class WearPushService : FirebaseMessagingService() {

  override fun onRegistered(token: String) {
    WearPush.registered(applicationContext, token)
  }

  @Suppress("OVERRIDE_DEPRECATION")
  override fun onNewToken(token: String) {
    WearPush.registered(applicationContext, token)
  }

  override fun onMessageReceived(message: RemoteMessage) {
    try {
      val notification = WearPushPayload.parse(message.data[WearPushPayload.KEY]) ?: return
      WearNotificationSystem.post(applicationContext, notification)
    } catch (error: Exception) {
      Log.w("wear", "push message: " + (error.message ?: error.javaClass.simpleName))
    }
  }
}
`
