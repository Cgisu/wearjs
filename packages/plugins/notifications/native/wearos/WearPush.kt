package wearjs.shell

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import java.io.File
import org.json.JSONObject

/** The registration token of this process and the calls waiting for it. Its state lives on the main thread. */
internal object WearPush {
  /** Seconds a call waits for the push service. */
  const val TIMEOUT_SECONDS = 300

  private val main = Handler(Looper.getMainLooper())
  private var token: String? = null
  private val waiters = ArrayList<WearCompletion>()
  private var timeout: Runnable? = null

  fun tokenFile(context: Context): File = File(context.filesDir, "wearjs/push-token.json")

  /**
   * Main thread. Keeps the categories the call names, if any, then answers at
   * once when a token arrived in this process; otherwise asks and waits.
   */
  fun request(context: Context, args: JSONObject, complete: WearCompletion) {
    val categories = args.optJSONArray("categories")
    if (categories != null) {
      try {
        WearPushCategories.write(WearPushCategories.file(context.filesDir), categories)
      } catch (error: Exception) {
        complete(
          WearResult.fail(
            WearErrorCode.NATIVE_ERROR,
            "Notifications.registerForPush failed: ${error.message ?: error.javaClass.simpleName}"
          ),
        )
        return
      }
    }
    token?.let {
      complete(WearResult.json(WearPushToken.answer(it)))
      return
    }
    waiters.add(complete)
    if (waiters.size > 1) return
    val expire = Runnable {
      finish(
        WearResult.fail(
          WearErrorCode.TIMEOUT,
          "Notifications.registerForPush failed: no answer from the push service within $TIMEOUT_SECONDS seconds"
        ),
      )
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
      WearPushToken.write(tokenFile(context), value, context.packageName, System.currentTimeMillis())
    } catch (error: Exception) {
      Log.w("wear", "push token file: " + error.message)
    }
    main.post { accept(value) }
  }

  private fun accept(value: String) {
    token = value
    finish(WearResult.json(WearPushToken.answer(value)))
  }

  private fun fail(error: Exception) {
    finish(
      WearResult.fail(
        WearErrorCode.NATIVE_ERROR,
        "Notifications.registerForPush failed: ${error.message ?: error.javaClass.simpleName}"
      ),
    )
  }

  private fun finish(result: WearResult) {
    timeout?.let { main.removeCallbacks(it) }
    timeout = null
    val done = ArrayList(waiters)
    waiters.clear()
    for (waiter in done) waiter(result)
  }
}

/**
 * Receives Firebase Cloud Messaging data messages. `data["wearjs"]` carries
 * the notification, which is shown like a local one, with the buttons of the
 * category it names.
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
      val categories = WearPushCategories.read(WearPushCategories.file(applicationContext.filesDir))
      val notification = WearPushPayload.parse(message.data[WearPushPayload.KEY], categories) ?: return
      WearNotificationSystem.post(applicationContext, notification)
    } catch (error: Exception) {
      Log.w("wear", "push message: " + (error.message ?: error.javaClass.simpleName))
    }
  }
}
