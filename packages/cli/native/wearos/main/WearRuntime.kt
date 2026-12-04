package wearjs.shell

import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import androidx.core.content.pm.PackageInfoCompat
import org.json.JSONObject
import org.mozilla.javascript.BaseFunction
import org.mozilla.javascript.Scriptable
import org.mozilla.javascript.ScriptableObject
import java.net.HttpURLConnection
import java.net.URL
import org.mozilla.javascript.Context as RhinoContext
import org.mozilla.javascript.Undefined as RhinoUndefined

/** The platform name a NOT_IMPLEMENTED answer of this shell gives. */
private const val WEAR_PLATFORM = "wearos"

/** Redirect statuses followed manually so every hop is checked against the network policy. */
private val REDIRECT_STATUSES = setOf(301, 302, 303, 307, 308)
private const val MAX_REDIRECTS = 5

/** Why [host] must not be reached under network.allow, or null. Sign-in checks its provider with it. */
internal fun wearAllowListViolation(host: String): String? =
  if (wearHostAllowed(host, WearGenerated.NETWORK_ALLOW)) null else "host ${host.lowercase()} is not in network.allow"

/**
 * The JavaScript runtime for the wear.js Wear OS shell. All JS runs on one
 * dedicated thread (Rhino contexts are thread-bound); host operations are
 * multiplexed through the single __wearHost(op, payloads…) funnel that
 * bootstrap.js uses, mirroring the watchOS shell. The shell enters the
 * script only to evaluate a whole script file (bootstrap.js, the transport
 * script, the app bundle) or to call one of its global functions with
 * argument values; no script text is built from data.
 */
class WearRuntime(private val appContext: Context, internal val model: RenderModel) {

  private val jsThread = HandlerThread("wear-js").apply { start() }
  // Internal, not private: the debug source set restarts the script from outside this file.
  internal val jsHandler = Handler(jsThread.looper)
  internal val mainHandler = Handler(Looper.getMainLooper())
  private val contextFactory = WearContextFactory()
  /** A debuggable (debug) build: script console output and error text reach logcat only then. */
  private val debuggable =
    (appContext.applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0
  private lateinit var rhino: RhinoContext
  private lateinit var scope: ScriptableObject
  internal val timers = mutableMapOf<Int, Runnable>()
  private val plugins = mutableMapOf<String, WearPluginHandler>()
  /** Engine thread only: an entry into the engine is running (see [enter]). */
  private var entering = false
  /** Engine thread only: entries asked for while another one ran, in arrival order. */
  private val waitingEntries = ArrayDeque<() -> Unit>()
  /**
   * Engine thread only: the script reported that it speaks another protocol
   * version than this shell; its bridge requests are dropped from then on.
   */
  private var incompatible = false
  /**
   * Identifies the running script; written on the engine thread only. A timer,
   * a fetch or a plugin call remembers the value it was started under, and its
   * answer is dropped when the value has moved on, because ids such as timer 1
   * or callback 1 are reused by a replacement script.
   */
  @Volatile internal var generation = 0
  /**
   * Plugin state that belongs to one script, reset when a development reload
   * replaces it. Most native state stays across that;
   * these hooks clear what would otherwise act for a script that is gone.
   */
  internal val scriptResetHooks = mutableListOf<() -> Unit>()
  // The other hooks of the plugins. They are declared before the init block:
  // a plugin adds its hooks while it registers there, and a property written
  // after that block is not yet initialised when the block runs.
  private val phaseHooks = mutableListOf<(String) -> Unit>()
  private val shutdownHooks = mutableListOf<() -> Unit>()
  private val keyHooks = mutableListOf<(Int, android.view.KeyEvent) -> Boolean>()
  private val intentHooks = mutableListOf<(androidx.activity.ComponentActivity, Intent, Boolean) -> Unit>()
  /** The snapshot a JS app saved for a relaunch; in the directory that is not backed up. */
  internal val snapshots = WearSnapshotFile(
    java.io.File(appContext.noBackupFilesDir, "wear/snapshot.json"),
    { System.currentTimeMillis() },
    { message -> android.util.Log.w("wear", message) },
  )
  /** The link to the dev server; only ever set in a debug build that was launched with one. */
  @Volatile private var devChannel: WearDevChannel? = null

  init {
    // Compose click handlers reach JS through model.send → runtime.sendAction.
    model.runtime = this
    contextFactory.onUnhandledRejection = { report -> reportUnhandledRejection(report) }
    registerPlugin("Ui") { method, argsJson, complete ->
      when (method) {
        "render" -> {
          val payload = RenderPayload.parse(argsJson)
          if (payload != null && !payload.matchesSchema) {
            // A payload of another schema version is a protocol mismatch,
            // handled as the one the script reports: the mismatch screen, one
            // log line, and no later bridge request of this script is served.
            handleIncompatible("schema", payload.version.toString())
            complete(WearResult.ok)
          } else if (payload != null) {
            // A render of a script that has been replaced is not drawn.
            val renderer = generation
            mainHandler.post {
              if (renderer == generation) {
                model.update(payload)
                logFirstRender()
              }
            }
            complete(WearResult.ok)
          } else {
            complete(WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "invalid render payload"))
          }
        }
        "saveSnapshot" -> saveSnapshot(argsJson, complete)
        "seedLevels" -> seedLevels(argsJson, complete)
        else -> complete(WearResult.fail(WearErrorCode.NOT_IMPLEMENTED, "Ui.$method is not supported"))
      }
    }
//#wear if haptics
    registerHapticsPlugin()
//#wear else
    // haptics capability off (wear.config.json capabilities.haptics)
//#wear end
//#wear if storage
    registerStoragePlugin()
//#wear else
    // storage capability off (wear.config.json capabilities.storage)
//#wear end
//#wear if health
    registerHealthPlugin()
//#wear else
    // health capability off (wear.config.json capabilities.health)
//#wear end
//#wear if secureStorage
    registerSecureStoragePlugin()
//#wear else
    // secureStorage capability off (wear.config.json capabilities.secureStorage)
//#wear end
//#wear if phoneLink
    registerPhoneLinkPlugin()
//#wear end
//#wear if notifications
    registerNotificationsPlugin()
//#wear end
//#wear if sessions
    registerSessionsPlugin()
//#wear end
//#wear if motion
    registerMotionPlugin()
//#wear end
//#wear if location
    registerLocationPlugin()
//#wear end
//#wear if buttons
    registerButtonsPlugin()
//#wear end
//#wear if speech
    registerSpeechPlugin()
//#wear end
//#wear if signIn
    registerSignInPlugin()
//#wear end
//#wear if attestation
    registerAttestationPlugin()
//#wear end
    // The plugins with a registration file of their own (WearPlugins.kt).
    registerWearPlugins(this)
    // App-owned handlers (app/src/main/java/wearjs/app/AppPlugins.kt).
    wearjs.app.registerAppPlugins(this)
  }

  // ---- the API of native plugins (built-in ones and wearjs/app/AppPlugins.kt) ----

  /** The application context; a plugin keeps this one, never the activity. */
  val context: Context get() = appContext

  /**
   * The activity while it exists, set by MainActivity and cleared in
   * [shutdown]. A plugin reads it at the moment it needs it (a sheet to show,
   * a lifecycle scope) and does not keep it.
   */
  @Volatile var activity: androidx.activity.ComponentActivity? = null

  /** Set by MainActivity: asks for runtime permissions and calls back when the user has answered. */
  @Volatile internal var permissionPrompt: ((Array<String>, () -> Unit) -> Boolean)? = null

  /**
   * Asks the user for the runtime permissions [names] through the activity's
   * launcher; [done] runs once the user has answered. False, and [done] never
   * runs, when there is no activity to ask on.
   */
  fun requestPermissions(names: Array<String>, done: () -> Unit): Boolean =
    permissionPrompt?.invoke(names, done) ?: false

  /**
   * Runs [hook] on the engine thread each time a development reload replaces
   * the script, before the new one starts: a plugin drops there what belongs
   * to the old script. Call it while registering.
   */
  fun onScriptReset(hook: () -> Unit) {
    scriptResetHooks.add(hook)
  }

  /**
   * Runs [hook] with the activity's phase ("active", "inactive" or
   * "background") each time it changes, on the main thread: a plugin runs its
   * listeners while the activity is in front. Call it while registering.
   */
  fun onPhase(hook: (String) -> Unit) {
    phaseHooks.add(hook)
  }

  /**
   * Runs [hook] on the main thread when the activity is destroyed: a plugin
   * stops its listeners and clears every process-wide hook it set, so nothing
   * outside keeps the runtime alive. Call it while registering.
   */
  fun onShutdown(hook: () -> Unit) {
    shutdownHooks.add(hook)
  }

  /**
   * Runs [hook] for each key press the activity receives, before the shell's
   * own handling; a hook that returns true takes the press. Call it while
   * registering.
   */
  fun onKeyDown(hook: (Int, android.view.KeyEvent) -> Boolean) {
    keyHooks.add(hook)
  }

  /**
   * Runs [hook] with each intent the activity receives: the one that started
   * it, and each later one. `fresh` is false for the intent of an activity the
   * system restored or brought back from recents, which was handled before.
   * Call it while registering.
   */
  fun onIntent(hook: (activity: androidx.activity.ComponentActivity, intent: Intent, fresh: Boolean) -> Unit) {
    intentHooks.add(hook)
  }

  /** Why [host] is outside a non-empty network.allow, or null; a plugin checks its own connections with it. */
  fun networkViolation(host: String): String? = wearAllowListViolation(host)

  /** A warning in the log, under the shell's tag. */
  fun log(message: String) {
    android.util.Log.w("wear", message)
  }

  /** From MainActivity: a key press; true when a plugin took it. */
  internal fun keyDown(keyCode: Int, event: android.view.KeyEvent): Boolean =
    keyHooks.any { it(keyCode, event) }

  /** From MainActivity: an intent the activity received. */
  internal fun deliverIntent(activity: androidx.activity.ComponentActivity, intent: Intent, fresh: Boolean) {
    for (hook in intentHooks) hook(activity, intent, fresh)
  }


//#wear if haptics
  // ---- built-in Haptics plugin (@wearjs/plugin-haptics) ----

  private fun registerHapticsPlugin() {
    registerPlugin("Haptics") { method, argsJson, complete ->
      if (method != "play") {
        complete(WearResult.fail(WearErrorCode.NOT_IMPLEMENTED, "Haptics.$method is not supported"))
        return@registerPlugin
      }
      val type = try { JSONObject(argsJson).optString("type", "click") } catch (e: Exception) { "click" }
      val vibrator = appContext.getSystemService(Context.VIBRATOR_SERVICE) as android.os.Vibrator
      val effect = when (type) {
        "success", "start" -> android.os.VibrationEffect.createPredefined(
          android.os.VibrationEffect.EFFECT_CLICK
        )
        "warning", "failure" -> android.os.VibrationEffect.createPredefined(
          android.os.VibrationEffect.EFFECT_DOUBLE_CLICK
        )
        "stop" -> android.os.VibrationEffect.createPredefined(
          android.os.VibrationEffect.EFFECT_HEAVY_CLICK
        )
        else -> android.os.VibrationEffect.createPredefined(
          android.os.VibrationEffect.EFFECT_TICK
        )
      }
      vibrator.vibrate(effect)
      complete(WearResult.ok)
    }
  }


//#wear end
//#wear if storage
  // ---- built-in Storage plugin (@wearjs/plugin-storage) ----

  private fun registerStoragePlugin() {
    val prefs = appContext.getSharedPreferences("wear", Context.MODE_PRIVATE)
    registerPlugin("Storage") { method, argsJson, complete ->
      val args = try { JSONObject(argsJson) } catch (e: Exception) { JSONObject() }
      // A key and a value are strings, as on watchOS: anything else is refused, not coerced.
      val key = args.opt("key") as? String
      when (method) {
        "get" -> {
          if (key == null) {
            complete(WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "Storage.get needs a key"))
            return@registerPlugin
          }
          val value = prefs.getString(key, null)
          val result = JSONObject()
          result.put("value", value ?: JSONObject.NULL)
          complete(WearResult.json(result.toString()))
        }
        "set" -> {
          val value = args.opt("value") as? String
          if (key == null || value == null) {
            complete(WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "Storage.set needs key and value"))
            return@registerPlugin
          }
          prefs.edit().putString(key, value).apply()
          complete(WearResult.ok)
        }
        "remove" -> {
          if (key == null) {
            complete(WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "Storage.remove needs a key"))
            return@registerPlugin
          }
          prefs.edit().remove(key).apply()
          complete(WearResult.ok)
        }
        "clear" -> {
          prefs.edit().clear().apply()
          complete(WearResult.ok)
        }
        else -> complete(WearResult.fail(WearErrorCode.NOT_IMPLEMENTED, "Storage.$method is not supported"))
      }
    }
  }

//#wear end
//#wear if secureStorage
  // ---- built-in SecureStorage plugin (@wearjs/plugin-secure-storage), opt-in ----

  private fun registerSecureStoragePlugin() {
    // Values are sealed with an AES-256-GCM key held in the Android Keystore
    // (see KeystoreCipher.kt); the file is excluded from backup by the rules
    // in res/xml (wear_backup_rules.xml, wear_data_extraction_rules.xml).
    val prefs = appContext.getSharedPreferences("wear_secure_storage", Context.MODE_PRIVATE)
    val cipher = KeystoreCipher()
    registerPlugin("SecureStorage") { method, argsJson, complete ->
      // One result per call, so complete runs exactly once on every path.
      val result: WearResult = try {
        secureStorageCall(prefs, cipher, method, argsJson)
      } catch (e: SecureEnvelopeException) {
        WearResult.fail(WearErrorCode.NATIVE_ERROR, "SecureStorage.$method failed: ${e.message}")
      } catch (e: Exception) {
        WearResult.fail(wearErrorCodeOf(e), "SecureStorage.$method failed: ${e.javaClass.simpleName}: ${e.message}")
      }
      complete(result)
    }
  }

  private fun secureStorageCall(
    prefs: android.content.SharedPreferences,
    cipher: SecureCipher,
    method: String,
    argsJson: String,
  ): WearResult {
    val args = try { JSONObject(argsJson) } catch (e: Exception) { JSONObject() }
    val key = args.optString("key", "")
    return when (method) {
      "get" -> {
        if (key.isEmpty()) return WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "SecureStorage.get needs a key")
        val stored = prefs.getString(key, null)
        val result = JSONObject()
        if (stored == null) {
          result.put("value", JSONObject.NULL)
        } else {
          val value = try {
            SecureEnvelope.open(cipher, key, stored)
          } catch (e: SecureEnvelopeException) {
            return WearResult.fail(
              WearErrorCode.NATIVE_ERROR,
              "SecureStorage.get: the stored value for key \"$key\" could not be read: ${e.message}"
            )
          }
          result.put("value", value)
        }
        WearResult.json(result.toString())
      }
      "set" -> {
        if (key.isEmpty() || !args.has("value") || args.get("value") !is String) {
          return WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "SecureStorage.set needs key and value")
        }
        val sealed = SecureEnvelope.seal(cipher, key, args.getString("value"))
        if (!prefs.edit().putString(key, sealed).commit()) {
          return WearResult.fail(WearErrorCode.NATIVE_ERROR, "SecureStorage.set: the value for key \"$key\" could not be written")
        }
        WearResult.ok
      }
      "remove" -> {
        if (key.isEmpty()) return WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "SecureStorage.remove needs a key")
        if (!prefs.edit().remove(key).commit()) {
          return WearResult.fail(WearErrorCode.NATIVE_ERROR, "SecureStorage.remove: key \"$key\" could not be removed")
        }
        WearResult.ok
      }
      "clear" -> {
        if (!prefs.edit().clear().commit()) {
          return WearResult.fail(WearErrorCode.NATIVE_ERROR, "SecureStorage.clear could not write")
        }
        WearResult.ok
      }
      "keys" -> {
        val list = org.json.JSONArray()
        for (stored in prefs.all.keys.sorted()) list.put(stored)
        WearResult.json(JSONObject().put("keys", list).toString())
      }
      else -> WearResult.fail(WearErrorCode.NOT_IMPLEMENTED, "SecureStorage.$method is not supported")
    }
  }

//#wear end
//#wear if health
  // ---- built-in Health plugin (@wearjs/plugin-health), opt-in ----

  private lateinit var healthSource: WearHealthSource

  /**
   * The calls go to WearHealthSource (WearHealth.kt), which owns Health
   * Services. Its answers go through `complete`, so the runtime drops one
   * whose script has been replaced; events leave through emitPluginEvent.
   */
  private fun registerHealthPlugin() {
    val source = WearHealthSource(
      appContext,
      { event, dataJson -> emitPluginEvent("Health", event, dataJson) },
      { names, done -> permissionPrompt?.invoke(names, done) ?: false },
      { message -> android.util.Log.w("wear", message) },
    )
    healthSource = source
    registerPlugin("Health") { method, argsJson, complete -> source.handle(method, argsJson, complete) }
  }

//#wear end
//#wear if notifications
  // ---- built-in Notifications plugin (@wearjs/plugin-notifications), opt-in ----

  /**
   * The calls go to WearNotificationsSource (WearNotifications.kt). A tap or
   * button that opened the app waits in a process-wide buffer; this runtime
   * announces it to the script with the internal event `actions`.
   */
  /** This runtime's hook in WearNotificationActions; shutdown removes it. */
  private lateinit var notificationsArrive: () -> Unit

  private fun registerNotificationsPlugin() {
    val source = WearNotificationsSource(
      appContext,
      { names, done -> permissionPrompt?.invoke(names, done) ?: false },
    )
    notificationsArrive = { emitPluginEvent("Notifications", "actions", "{}") }
    WearNotificationActions.onArrive = notificationsArrive
    // A notification's tap or button opened the app, or reached it while it ran:
    // the choice waits for the script.
    onIntent { activity, intent, fresh -> if (fresh) WearNotificationActions.record(activity, intent) }
    registerPlugin("Notifications") { method, argsJson, complete -> source.handle(method, argsJson, complete) }
  }

//#wear end
//#wear if phoneLink
  // ---- built-in PhoneLink plugin (@wearjs/plugin-phone-link), opt-in ----

  private lateinit var phoneLinkSource: WearPhoneLinkSource

  /**
   * The calls go to WearPhoneLinkSource (WearPhoneLink.kt), which owns the
   * Data Layer clients. Its listeners run while the activity is resumed,
   * which reportPhase tells it.
   */
  private fun registerPhoneLinkPlugin() {
    val source = WearPhoneLinkSource(
      appContext,
      { event, dataJson -> emitPluginEvent("PhoneLink", event, dataJson) },
      { message -> android.util.Log.w("wear", message) },
    )
    phoneLinkSource = source
    registerPlugin("PhoneLink") { method, argsJson, complete -> source.handle(method, argsJson, complete) }
  }

//#wear end
//#wear if sessions
  // ---- built-in Sessions plugin (@wearjs/plugin-sessions), opt-in ----

  private lateinit var sessionsSource: WearSessionsSource

  /**
   * The calls go to WearSessionsSource (WearSessions.kt). The session lives in
   * a process-wide host, outside this runtime; the runtime gives it the
   * callback for `ended` and tells the source the activity's phase.
   */
  private fun registerSessionsPlugin() {
    val source = WearSessionsSource(
      appContext,
      { event, dataJson -> emitPluginEvent("Sessions", event, dataJson) },
    )
    sessionsSource = source
    registerPlugin("Sessions") { method, argsJson, complete -> source.handle(method, argsJson, complete) }
  }

//#wear end
//#wear if buttons
  // ---- built-in Buttons plugin (@wearjs/plugin-buttons), opt-in ----

  private lateinit var buttonsSource: WearButtonsSource

  /**
   * The calls go to WearButtonsSource (WearButtonsSource.kt). Presses come from
   * the activity's key presses (onKeyDown) and leave through emitPluginEvent.
   */
  private fun registerButtonsPlugin() {
    val source = WearButtonsSource(appContext) { event, dataJson ->
      emitPluginEvent("Buttons", event, dataJson)
    }
    buttonsSource = source
    // A reloaded script captures the buttons only once it listens again.
    scriptResetHooks.add { source.detach() }
    // While the script listens, the multifunction buttons are its own.
    onKeyDown { keyCode, event -> source.onKey(keyCode, event) }
    registerPlugin("Buttons") { method, argsJson, complete -> source.handle(method, argsJson, complete) }
  }

//#wear end
//#wear if speech
  // ---- built-in Speech plugin (@wearjs/plugin-speech), opt-in ----

  private lateinit var speechSource: WearSpeechSource

  /**
   * The calls go to WearSpeechSource (WearSpeechSource.kt), which owns the
   * text-to-speech engine, the tone tracks and audio focus.
   */
  private fun registerSpeechPlugin() {
    val source = WearSpeechSource(appContext) { message -> android.util.Log.w("wear", message) }
    speechSource = source
    // A reloaded script starts in silence: what the old one was saying stops.
    scriptResetHooks.add { source.reset() }
    registerPlugin("Speech") { method, argsJson, complete -> source.handle(method, argsJson, complete) }
  }

//#wear end
//#wear if signIn
  // ---- built-in SignIn plugin (@wearjs/plugin-sign-in), opt-in ----

  private lateinit var signInSource: WearSignInSource

  /**
   * The calls go to WearSignInSource (WearSignInSource.kt): Credential Manager
   * and RemoteAuthClient. Its results carry credentials and are never logged.
   * Credential Manager shows its sheet from the activity, and the sign-in
   * calls run in the activity's lifecycle scope.
   */
  private fun registerSignInPlugin() {
    val source = WearSignInSource(appContext) { activity }
    signInSource = source
    // A sign-in the old script started is dropped when a reload replaces it.
    scriptResetHooks.add { source.reset() }
    registerPlugin("SignIn") { method, argsJson, complete -> source.handle(method, argsJson, complete) }
  }

//#wear end
//#wear if attestation
  // ---- built-in Attestation plugin (@wearjs/plugin-attestation), opt-in ----

  private lateinit var attestationSource: WearAttestationSource

  /**
   * The calls go to WearAttestationSource (WearAttestationSource.kt): Play
   * Integrity standard requests. Its results carry integrity tokens and are
   * never logged.
   */
  private fun registerAttestationPlugin() {
    val source = WearAttestationSource(appContext)
    attestationSource = source
    // The token provider and the calls the old script waits for are dropped
    // when a reload replaces it.
    scriptResetHooks.add { source.reset() }
    registerPlugin("Attestation") { method, argsJson, complete -> source.handle(method, argsJson, complete) }
  }

//#wear end
//#wear if motion
  // ---- built-in Motion plugin (@wearjs/plugin-motion), opt-in ----

  private lateinit var motionSource: WearMotionSource

  /**
   * The calls go to WearMotionSource (WearMotion.kt), which owns the sensor
   * listeners. They run while the activity is in front, which reportPhase
   * tells it; readings leave through emitPluginEvent.
   */
  private fun registerMotionPlugin() {
    val source = WearMotionSource(
      appContext,
      { event, dataJson -> emitPluginEvent("Motion", event, dataJson) },
      { names, done -> permissionPrompt?.invoke(names, done) ?: false },
      { message -> android.util.Log.w("wear", message) },
    )
    motionSource = source
    registerPlugin("Motion") { method, argsJson, complete -> source.handle(method, argsJson, complete) }
  }

//#wear end
//#wear if location
  // ---- built-in Location plugin (@wearjs/plugin-location), opt-in ----

  private lateinit var locationSource: WearLocationSource

  /**
   * The calls go to WearLocationSource (WearLocation.kt), which owns the fused
   * location client. Updates run while the activity is in front, which
   * reportPhase tells it; positions leave through emitPluginEvent.
   */
  private fun registerLocationPlugin() {
    val source = WearLocationSource(
      appContext,
      { event, dataJson -> emitPluginEvent("Location", event, dataJson) },
      { names, done -> permissionPrompt?.invoke(names, done) ?: false },
      { message -> android.util.Log.w("wear", message) },
    )
    locationSource = source
    registerPlugin("Location") { method, argsJson, complete -> source.handle(method, argsJson, complete) }
  }

//#wear end
  /** Ui.saveSnapshot: keep the app's snapshot for a relaunch. Runs on the engine thread. */
  private fun saveSnapshot(argsJson: String, complete: WearCompletion) {
    val saved = try {
      val args = JSONObject(argsJson)
      val (version, build) = appVersionAndBuild()
      snapshots.save(
        args.getString("snapshot"), args.getDouble("maxAgeSeconds"), version, build, model.scroll.positions(),
      )
    } catch (error: Exception) {
      complete(WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "invalid snapshot"))
      return
    }
    complete(if (saved) WearResult.ok else WearResult.fail(WearErrorCode.NATIVE_ERROR, "the snapshot could not be written"))
  }

  /** Ui.seedLevels: the payloads of the screens below the top one. */
  private fun seedLevels(argsJson: String, complete: WearCompletion) {
    val levels = try {
      val array = JSONObject(argsJson).getJSONArray("levels")
      (0 until array.length()).map { RenderPayload.parse(array.getJSONObject(it).toString()) }
    } catch (error: Exception) {
      null
    }
    if (levels == null || levels.any { it == null }) {
      complete(WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "invalid levels"))
      return
    }
    val owner = generation
    mainHandler.post { if (owner == generation) model.seed(levels.filterNotNull()) }
    complete(WearResult.ok)
  }

  /** The app's version name and build number, which a snapshot must match. */
  @Suppress("DEPRECATION")
  private fun appVersionAndBuild(): Pair<String, String> {
    return try {
      val info = appContext.packageManager.getPackageInfo(appContext.packageName, 0)
      Pair(info.versionName ?: "", PackageInfoCompat.getLongVersionCode(info).toString())
    } catch (error: Exception) {
      Pair("", "")
    }
  }

  /**
   * Tell the JS app its phase: "active", "inactive" or "background". May be
   * called from any thread. The report is handled in one job on the engine
   * thread, so a snapshot saved while handling an earlier pause is in place
   * before the one removed here, once the app is in front again.
   */
  fun reportPhase(phase: String) {
//#wear if health
    healthSource.onPhase(phase)
//#wear end
//#wear if phoneLink
    phoneLinkSource.onPhase(phase)
//#wear end
//#wear if sessions
    sessionsSource.onPhase(phase)
//#wear end
//#wear if motion
    motionSource.onPhase(phase)
//#wear end
//#wear if location
    locationSource.onPhase(phase)
//#wear end
    for (hook in phaseHooks) hook(phase)
    // The phase is one of three names of the shell, so the JSON text needs no quoting.
    val data = "{\"phase\":\"$phase\"}"
    jsHandler.post {
      callOnJsThread("__wearNativeEvent", listOf(WearArg.Str("Ui"), WearArg.Str("lifecycle"), WearArg.Str(data)))
      if (phase == "active") snapshots.remove()
    }
  }

  /** Main thread only: whether this process has drawn a render yet. */
  private var firstRenderLogged = false

  /** Logs, in a debuggable build, how long after the process started the first render was handed to Compose. */
  private fun logFirstRender() {
    if (firstRenderLogged) return
    firstRenderLogged = true
    val elapsed = android.os.SystemClock.uptimeMillis() - android.os.Process.getStartUptimeMillis()
    WearLogPolicy.firstRender(debuggable, elapsed)?.let { android.util.Log.i("wear", it) }
  }

  /** The application id, which a development channel reports as the app's identity. */
  val applicationId: String get() = appContext.packageName

  /** Hand commands (a JSON array) from the development channel to JavaScript on the engine thread. */
  fun deliverDevCommand(json: String) {
    callGlobal("__wearDevtoolsCommand", listOf(WearArg.Str(json)))
  }

  /**
   * Enter an engine context on the engine thread and build its global scope
   * with the host funnel. Safe objects omit Packages, java and getClass, and
   * the factory's class shutter hides every Java class, so scripts cannot
   * reach host-language APIs. A new scope belongs to a new script, which has
   * reported no protocol mismatch yet.
   */
  internal fun newScope() {
    rhino = contextFactory.enterContext()
    scope = rhino.initSafeStandardObjects()
    incompatible = false
    val host = object : BaseFunction() {
      override fun call(
        cx: RhinoContext, callScope: Scriptable, thisObj: Scriptable, args: Array<Any?>
      ): Any? {
        val op = args.getOrNull(0) as? CharSequence ?: return null
        // The payloads as text; undefined and null are empty, as in the watchOS shell.
        val payloads = (1 until args.size).map { index ->
          when (val value = args[index]) {
            null, is RhinoUndefined -> ""
            is CharSequence -> value.toString()
            else -> RhinoContext.toString(value)
          }
        }
        return handleHost(op.toString(), payloads)
      }
    }
    ScriptableObject.putProperty(scope, "__wearHost", host)
  }

  fun start() {
    jsHandler.post {
      newScope()
      evaluateAsset("bootstrap.js")
      // Created on the engine thread, before the app runs, so every command
      // queued afterwards runs after this block. The channel is null in release
      // builds and in debug builds started without a channel file, which only
      // the development machine writes (adb run-as) into the app's private storage.
      val channel = WearDevChannel.start(this@WearRuntime, appContext.noBackupFilesDir)
      devChannel = channel
      if (channel != null) {
        evaluateOnJsThread(WearDevChannel.TRANSPORT_SCRIPT, "devchannel.js")
      }
      // A snapshot the app saved when it left the front, offered to the app
      // before its bundle runs, as a string value. It is read once: the file
      // is gone after this.
      val (version, build) = appVersionAndBuild()
      snapshots.takeRestored(version, build)?.let {
        // The positions are in place before any render of the app.
        model.scroll.restore(it.scroll)
        callOnJsThread("__wearRestore", listOf(WearArg.Str(it.snapshot)))
      }
      if (!evaluateAsset("app/app.js")) {
        android.util.Log.w("wear", "no app/app.js asset — run \"wear sync\"")
      }
    }
  }

  /**
   * Ends this runtime when its activity is destroyed. The activity declares the
   * configuration changes it handles itself (AndroidManifest.xml), so that is
   * when it finishes or the system reclaims it, not on a rotation or a font
   * change. Every process-wide hook this runtime set is cleared, so nothing
   * outside keeps it, or the activity, alive.
   */
  fun shutdown(discardSnapshot: Boolean = false) {
    devChannel?.stop()
//#wear if health
    healthSource.detach()
//#wear end
//#wear if phoneLink
    phoneLinkSource.detach()
//#wear end
//#wear if motion
    motionSource.detach()
//#wear end
//#wear if location
    locationSource.detach()
//#wear end
//#wear if buttons
    buttonsSource.detach()
//#wear end
//#wear if speech
    speechSource.shutdown()
//#wear end
//#wear if signIn
    signInSource.detach()
//#wear end
//#wear if attestation
    attestationSource.detach()
//#wear end
//#wear if sessions
    sessionsSource.detach()
//#wear end
//#wear if notifications
    if (WearNotificationActions.onArrive === notificationsArrive) WearNotificationActions.onArrive = null
//#wear end
    for (hook in shutdownHooks) hook()
    activity = null
    permissionPrompt = null

    jsHandler.post {
      if (discardSnapshot) snapshots.remove()
      RhinoContext.exit()
    }
    jsThread.quitSafely()
  }

  /**
   * Register a native plugin so JS calls through @wearjs/core reach it. A
   * handler registered here after the built-in ones (registerAppPlugins)
   * replaces a built-in one of the same name.
   */
  fun registerPlugin(name: String, handler: WearPluginHandler) {
    plugins[name] = handler
  }

  /**
   * Send a plugin event to its JS listeners. `dataJson` is a JSON object as
   * text. May be called from any thread.
   */
  fun emitPluginEvent(plugin: String, event: String, dataJson: String) {
    callGlobal("__wearNativeEvent", listOf(WearArg.Str(plugin), WearArg.Str(event), WearArg.Str(dataJson)))
  }

  internal fun evaluateAsset(name: String): Boolean {
    return try {
      val source = appContext.assets.open(name).bufferedReader().use { it.readText() }
      evaluateOnJsThread(source, name)
      true
    } catch (error: Exception) {
      false
    }
  }

  /**
   * Engine thread only. Evaluates a whole script file: bootstrap.js, the
   * transport script or the app bundle. Returns the error message when the
   * code threw, otherwise null.
   */
  internal fun evaluateOnJsThread(code: String, filename: String): String? =
    enter(filename) { wearEvaluate(contextFactory, scope, code, filename) }

  /**
   * Engine thread only. Calls the script's global function [name] with
   * [args]; a name that is not a function is skipped. Returns the error
   * message when the call failed, otherwise null.
   */
  internal fun callOnJsThread(name: String, args: List<WearArg>): String? =
    enter(name) { wearCall(contextFactory, scope, name, args) }

  /**
   * Thread-safe: always posted to the engine thread, never run inline. With
   * [forGeneration], the call is dropped when the script it was meant for has
   * been replaced; the generation is compared in the same job as the call.
   */
  private fun callGlobal(name: String, args: List<WearArg>, forGeneration: Int? = null) {
    jsHandler.post {
      if (forGeneration == null || forGeneration == generation) callOnJsThread(name, args)
    }
  }

  /**
   * The one entry into the engine; engine thread only. [body] runs one
   * evaluation or one call, which drains the promise jobs it queued within
   * the same time limit. An entry asked for while another one runs (a
   * handler that reaches back into the script while the script is calling
   * the shell) is not run inside it: it waits, and runs after the running
   * entry and its drain, in arrival order, as an entry of its own with its
   * own limit. The waiting entries run from the outermost call only, one
   * after another, so a chain of them does not nest. Returns the entry's
   * error message, or null (always null for an entry that waited). The
   * message reaches logcat in a debuggable build only (WearLogPolicy).
   */
  private fun enter(label: String, body: () -> String?): String? {
    if (entering) {
      waitingEntries.addLast { runEntry(label, body) }
      return null
    }
    val error = runEntry(label, body)
    while (true) {
      val next = waitingEntries.removeFirstOrNull() ?: break
      next()
    }
    return error
  }

  /** One entry: [body] and the report of its error. [entering] is true for its whole length. */
  private fun runEntry(label: String, body: () -> String?): String? {
    entering = true
    val error = try {
      body()
    } finally {
      entering = false
    }
    if (error != null) android.util.Log.e("wear", WearLogPolicy.error(debuggable, label, error))
    return error
  }

  /**
   * A promise rejection no handler took, reported by the engine after an
   * entry: logged as an uncaught error is, and sent to the developer tools
   * as an `error` event. Never thrown into the script.
   */
  private fun reportUnhandledRejection(report: String) {
    android.util.Log.e("wear", WearLogPolicy.unhandledRejection(debuggable, report))
    if (debuggable) postErrorEvent("unhandled promise rejection", report)
  }

  /** Debuggable builds with a development channel: an `error` event for the developer tools. */
  private fun postErrorEvent(context: String, message: String) {
    val channel = devChannel ?: return
    val event = JSONObject()
      .put("type", "error")
      .put("at", System.currentTimeMillis())
      .put("context", context)
      .put("name", "Error")
      .put("message", message)
    channel.post(org.json.JSONArray().put(event).toString())
  }

  /** Forward a UI action (tap/select/back) into the JS app. */
  fun sendAction(handlerId: String, value: String?, renderId: Int? = null) {
    val action = JSONObject().put("handlerId", handlerId)
    if (value != null) {
      action.put("value", value)
    }
    if (renderId != null) {
      action.put("renderId", renderId)
    }
    callGlobal("__wearNativeEvent", listOf(WearArg.Str("Ui"), WearArg.Str("action"), WearArg.Str(action.toString())))
  }

  // ---- host operations (called from JS via __wearHost) ----

  private fun handleHost(op: String, payloads: List<String>): String? {
    val payload = payloads.firstOrNull() ?: ""
    when (op) {
      // Script console output reaches logcat in a debuggable build only.
      "console" -> WearLogPolicy.console(debuggable, payload)?.let { android.util.Log.i("wear js", it) }
      "bridge" -> {
        if (payloads.size == 4) {
          handleBridgeMessage(payloads[0], payloads[1], payloads[2], payloads[3])
        } else {
          android.util.Log.w("wear", "malformed bridge message")
        }
      }
      "incompatible" -> handleIncompatible(payload, payloads.getOrNull(1) ?: "")
      "timer.set" -> scheduleTimer(payload)
      "timer.clear" -> payload.toIntOrNull()?.let { id ->
        timers.remove(id)?.let { jsHandler.removeCallbacks(it) }
      }
      "fetch" -> startFetch(payload)
      "devchannel.post" -> devChannel?.post(payload)
    }
    return null
  }

  /**
   * The script speaks another version of a protocol than this shell
   * (@wearjs/core checks the bridge version when it starts). The app stops:
   * the render model records it for the mismatch screen, and every later
   * bridge request of this script is dropped.
   */
  private fun handleIncompatible(protocol: String, scriptVersion: String) {
    val shellVersion = when (protocol) {
      "bridge" -> WearGenerated.BRIDGE_VERSION
      "schema" -> WearGenerated.SCHEMA_VERSION
      "devtools" -> WearGenerated.DEVTOOLS_VERSION
      else -> null
    }
    val message = WearLogPolicy.mismatch(protocol, scriptVersion, shellVersion)
    incompatible = true
    if (debuggable) postErrorEvent("incompatible $protocol protocol", message)
    // A release build names the protocol only when it is one the shell knows.
    val name = if (shellVersion != null) protocol else "unknown"
    val line = WearLogPolicy.incompatible(debuggable, name, message)
    mainHandler.post { model.recordIncompatible(name, line) }
  }

  private fun scheduleTimer(payload: String) {
    val spec = try { JSONObject(payload) } catch (error: Exception) { return }
    val id = spec.optInt("id", -1)
    if (id < 0) return
    val ms = spec.optLong("ms", 0)
    val repeats = spec.optBoolean("repeat", false)
    val owner = generation
    val task = object : Runnable {
      override fun run() {
        if (owner != generation) return
        if (repeats) {
          jsHandler.postDelayed(this, ms)
        } else {
          timers.remove(id)
        }
        callOnJsThread("__wearTimerFire", listOf(WearArg.Num(id.toDouble())))
      }
    }
    timers[id] = task
    jsHandler.postDelayed(task, ms)
  }

  /** Returns why a request must not be sent, or null when the policy allows it. */
  private fun networkViolation(url: URL): String? {
    val scheme = url.protocol.lowercase()
    val host = url.host.lowercase().removePrefix("[").removeSuffix("]").removeSuffix(".")
    if (host.isEmpty()) return "URL has no host"
    if (scheme != "https") {
      if (debuggable && scheme == "http" &&
        host in listOf("localhost", "127.0.0.1", "::1", "10.0.2.2")
      ) {
        return null
      }
      return "only https URLs are allowed"
    }
    return wearAllowListViolation(host)
  }

  private fun startFetch(payload: String) {
    val spec = try { JSONObject(payload) } catch (error: Exception) { return }
    val id = spec.optInt("id", -1)
    // Read on the engine thread, where the request was made: the answer is for this script only.
    val owner = generation
    Thread {
      var status = 0
      var body = ""
      var errorMessage = ""
      try {
        var url = URL(spec.getString("url"))
        var method = spec.optString("method", "GET").uppercase()
        var requestBody: String? = if (spec.has("body")) spec.getString("body") else null
        var sendCredentials = true
        var redirects = 0
        while (true) {
          // Every hop is checked, so a redirect cannot leave the allow list or downgrade to http.
          val violation = networkViolation(url)
          if (violation != null) {
            throw SecurityException("blocked by network policy: $violation")
          }
          val connection = url.openConnection() as HttpURLConnection
          connection.instanceFollowRedirects = false
          connection.connectTimeout = 30_000
          connection.readTimeout = 30_000
          connection.requestMethod = method
          val headers = spec.optJSONObject("headers")
          headers?.keys()?.forEach { key ->
            val name = key.lowercase()
            val bodyHeader = name == "content-type" || name == "content-length"
            val credential = name == "authorization" || name == "cookie"
            if ((requestBody != null || !bodyHeader) && (sendCredentials || !credential)) {
              connection.setRequestProperty(key, headers.getString(key))
            }
          }
          val bytes = requestBody?.toByteArray()
          if (bytes != null) {
            connection.doOutput = true
            connection.outputStream.use { it.write(bytes) }
          }
          status = connection.responseCode
          val location = connection.getHeaderField("Location")
          if (status in REDIRECT_STATUSES && location != null) {
            if (redirects >= MAX_REDIRECTS) {
              connection.disconnect()
              throw java.io.IOException("too many redirects")
            }
            redirects++
            val next = URL(url, location)
            if (next.host != url.host) sendCredentials = false
            if (status == 303 || ((status == 301 || status == 302) && method != "GET" && method != "HEAD")) {
              if (method != "HEAD") method = "GET"
              requestBody = null
            }
            url = next
            connection.disconnect()
            continue
          }
          val stream = if (status >= 400) connection.errorStream else connection.inputStream
          // At most WEAR_MAX_FETCH_BODY_BYTES; a larger body rejects the fetch.
          try {
            body = wearReadBody(stream, connection.contentLengthLong)
          } catch (error: WearFetchTooLarge) {
            connection.disconnect()
            status = 0
            throw error
          }
          break
        }
      } catch (error: Exception) {
        errorMessage = error.message ?: "network error"
      }
      // The body is passed once, as a string value.
      callGlobal(
        "__wearFetchDone",
        listOf(WearArg.Num(id.toDouble()), WearArg.Num(status.toDouble()), WearArg.Str(body), WearArg.Str(errorMessage)),
        owner,
      )
    }.start()
  }

  // ---- plugin bridge (protocol shared with @wearjs/core) ----

  /**
   * A request of the script: four strings, as bootstrap.js passes them. The
   * arguments reach the handler as the JSON text the script wrote; the shell
   * does not parse them. Engine thread.
   */
  private fun handleBridgeMessage(callbackId: String, plugin: String, method: String, argsJson: String) {
    // A script that reported a protocol mismatch is not served.
    if (incompatible) return
    val owner = generation
    val handler = plugins[plugin]
    if (handler == null) {
      val setting = WearGenerated.DISABLED_PLUGINS[plugin]
      val result = if (setting != null) {
        WearResult.fail(WearErrorCode.DISABLED, "$plugin is disabled: set $setting in wear.config.json and run wear sync")
      } else {
        WearResult.fail(WearErrorCode.NOT_IMPLEMENTED, "$plugin.$method is not implemented on $WEAR_PLATFORM")
      }
      respond(callbackId, result, owner)
      return
    }
    handler(method, argsJson) { result -> respond(callbackId, result, owner) }
  }

  /**
   * Answers a bridge call: __wearNativeResponse(callbackId, dataJson,
   * errorCode, errorMessage). A success has no code; a failure has no data.
   * Dropped when the script that asked has been replaced.
   */
  private fun respond(callbackId: String, result: WearResult, owner: Int) {
    callGlobal("__wearNativeResponse", wearResponseArgs(callbackId, result), owner)
  }
}
