package wearjs.shell

import android.content.Context
import android.content.Intent
import org.json.JSONObject
import java.security.MessageDigest
import java.security.SecureRandom

/**
 * Open requests: what reaches the app from outside its code and names, or may
 * name, a screen to open it at (a tap on a notification or on one of its
 * buttons, for one). One holder for the process, which outlives an activity;
 * [submit] is the one call of the shell and of every plugin.
 *
 * A request submitted before the script runs is offered to it through
 * `__wearOpen` (WearRuntime.offerOpen); one submitted later is held, the
 * runtime tells the script with the Ui event `open`, and the script takes it
 * with `Ui.takeOpen`. The holder keeps the newest request only: a person acts
 * on one place at a time. The script checks every request (its form, its
 * source, its route and the params the screen accepts), whoever submitted it.
 *
 * The raw request is JSON text:
 * `{"v":1,"source":"…","route":"…","params":{…},"detail":{…}}`. An intent
 * for the activity carries one in [EXTRA_REQUEST], with this install's secret
 * in [EXTRA_SECRET]: the activity is exported, so any app can start it, and
 * an intent without the secret did not come from this app.
 */
object WearOpen {
  /** The version of the raw request. */
  const val VERSION = 1
  /** The sources a native caller names. `script` is the app's own code and never comes from the shell. */
  val SOURCES = setOf("notification", "surface", "url", "session", "plugin", "devtools", "test")
  /** The extra of an intent that holds a raw request. */
  const val EXTRA_REQUEST = "wearjs.open.request"
  /** The extra of an intent that holds this install's secret. */
  const val EXTRA_SECRET = "wearjs.open.secret"
  /**
   * The app-private preferences and the key of this install's secret. They
   * are those of the notifications plugin's first version, so the intents of
   * notifications posted before an update keep matching.
   */
  const val SECRET_PREFERENCES = "wearjs.notifications"
  const val SECRET_KEY = "choiceSecret"

  private var held: String? = null
  private var signal: (() -> Unit)? = null
  private var owner: Any? = null

  /** Where the holder logs; the JVM tests replace it. */
  @Volatile internal var log: (String) -> Unit = { android.util.Log.w("wear", it) }

  /**
   * Submits a request from native code. [source] is one of [SOURCES]; for the
   * source `plugin`, [plugin] is the bridge name of the plugin that submits
   * it, which goes into `detail.plugin`. Without [route] the request opens
   * the app without naming a place. Returns false, with a log line, for a
   * request that is not one. Any thread.
   */
  fun submit(
    source: String,
    route: String? = null,
    params: JSONObject = JSONObject(),
    detail: JSONObject = JSONObject(),
    plugin: String? = null,
  ): Boolean {
    val text = request(source, route, params, detail, plugin)
    if (text == null) {
      log("open request not submitted: not a request of source ${if (source in SOURCES) source else "?"}")
      return false
    }
    hold(text)
    return true
  }

  /**
   * Submits a raw request as JSON text, as an intent or the development
   * channel hands one over. Returns false, with a log line, for text that is
   * not a JSON object of this version with a known source.
   */
  fun submitRaw(text: String): Boolean {
    val request = parse(text)
    if (request == null) {
      log("open request not submitted: not a request")
      return false
    }
    hold(request)
    return true
  }

  /**
   * The runtime, at the point where it offers the script about to run what
   * waits for it: the request held so far, taken, for `__wearOpen`; and from
   * now on [signal] runs for each request submitted later, until [detach]
   * with the same [runtime]. One step, so that no request falls between the two.
   */
  fun offer(runtime: Any, signal: () -> Unit): String? = synchronized(this) {
    owner = runtime
    this.signal = signal
    val text = held
    held = null
    text
  }

  /**
   * A new runtime, made in the activity's onCreate: until it takes its offer,
   * a request is held for it and signals no one, also not the runtime of an
   * activity that is still being destroyed.
   */
  fun claim(runtime: Any) = synchronized(this) {
    owner = runtime
    signal = null
  }

  /** The runtime ends: no signal for it any more. A newer runtime's stays. */
  fun detach(runtime: Any) = synchronized(this) {
    if (owner === runtime) {
      owner = null
      signal = null
    }
  }

  /** Ui.takeOpen: the held request, handed over once; null when none is held. */
  fun take(): String? = synchronized(this) {
    val text = held
    held = null
    text
  }

  /** Holds [text] in place of an older request, then tells the runtime that took the offer, if any. */
  private fun hold(text: String) {
    val (replaced, tell) = synchronized(this) {
      val replaced = held != null
      held = text
      Pair(replaced, signal)
    }
    if (replaced) log("an open request was replaced by a newer one")
    tell?.invoke()
  }

  /** The raw request as JSON text, or null: an unknown source or an empty route. */
  fun request(source: String, route: String?, params: JSONObject, detail: JSONObject, plugin: String?): String? {
    if (source !in SOURCES || route?.isEmpty() == true) return null
    val details = JSONObject(detail.toString())
    if (source == "plugin") details.put("plugin", plugin ?: "")
    val value = JSONObject()
      .put("v", VERSION)
      .put("source", source)
      .put("params", JSONObject(params.toString()))
      .put("detail", details)
    if (route != null) value.put("route", route)
    return value.toString()
  }

  /**
   * A raw request read from text: a JSON object of this version with a known
   * source, written again as JSON text; null otherwise. The script checks the rest.
   */
  fun parse(text: String): String? {
    val value = try {
      JSONObject(text)
    } catch (error: Exception) {
      return null
    }
    val version = value.opt("v")
    if (version !is Int || version != VERSION) return null
    val source = value.opt("source")
    if (source !is String || source !in SOURCES) return null
    return value.toString()
  }

  /**
   * The intent hook (WearRuntime registers it): reads the request an intent
   * for the activity carries, once, and submits it when the intent carries
   * this install's secret. An intent that is not fresh (an activity the
   * system restored, or brought back from recents) was read before.
   */
  fun read(context: Context, intent: Intent, fresh: Boolean) {
//#wear if links
    // A link of one of the app's schemes (wear.config.json links.schemes):
    // a VIEW intent, which an app sends. Only its URL is read (WearLinks);
    // the extras of such an intent never are.
    if (intent.action == Intent.ACTION_VIEW) {
      WearLinks.receive(intent.dataString, fresh)
      return
    }
//#wear end
    readRequest(intent::getStringExtra, intent::removeExtra, fresh) { secret(context) }
  }

  /**
   * The request extras of an intent, read through [get] and removed through
   * [remove]: submitted when the intent is [fresh] and carries this install's
   * [secret]. The JVM tests run it without an Intent.
   */
  internal fun readRequest(get: (String) -> String?, remove: (String) -> Unit, fresh: Boolean, secret: () -> String?) {
    // Read once: the same intent is never submitted twice.
    val extras = takeStringExtras(listOf(EXTRA_REQUEST, EXTRA_SECRET), get, remove) ?: return
    val text = extras[0] ?: return
    val presented = extras[1]
    if (!fresh) return
    if (!secretMatches(secret(), presented)) {
      log("ignored an open request that no part of this app made")
      return
    }
    submitRaw(text)
  }

  /** The string extras [names] of [intent], each removed once read; see the other overload. */
  fun takeStringExtras(intent: Intent, vararg names: String): List<String?>? =
    takeStringExtras(names.asList(), intent::getStringExtra, intent::removeExtra)

  /**
   * The values of the string extras [names], read through [get] and then
   * removed through [remove]; null when reading them throws. Such an intent
   * is ignored, and the log names the error's class, never what the intent
   * carried. A Parcelable of a class this app does not have can make the
   * read throw.
   */
  fun takeStringExtras(names: List<String>, get: (String) -> String?, remove: (String) -> Unit): List<String?>? {
    val values = try {
      names.map(get)
    } catch (error: RuntimeException) {
      log("ignored an intent whose extras could not be read (" + error.javaClass.simpleName + ")")
      return null
    }
    for (name in names) remove(name)
    return values
  }

  /**
   * This install's secret, which the app's own intents carry: made on first
   * use and kept in the app-private preferences.
   */
  fun secret(context: Context): String {
    synchronized(this) {
      val preferences = context.getSharedPreferences(SECRET_PREFERENCES, Context.MODE_PRIVATE)
      val kept = preferences.getString(SECRET_KEY, null)
      if (!kept.isNullOrEmpty()) return kept
      val created = createSecret()
      preferences.edit().putString(SECRET_KEY, created).commit()
      return created
    }
  }

  /** A new secret: 32 random bytes as hex. */
  fun createSecret(random: SecureRandom = SecureRandom()): String {
    val bytes = ByteArray(32)
    random.nextBytes(bytes)
    return bytes.joinToString("") { String.format("%02x", it.toInt() and 0xff) }
  }

  /** Whether [presented] is [expected], compared in constant time. Never true for a missing value. */
  fun secretMatches(expected: String?, presented: String?): Boolean {
    if (expected.isNullOrEmpty() || presented.isNullOrEmpty()) return false
    return MessageDigest.isEqual(expected.toByteArray(Charsets.UTF_8), presented.toByteArray(Charsets.UTF_8))
  }
}
