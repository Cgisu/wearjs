package wearjs.shell

import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import androidx.core.content.pm.PackageInfoCompat
import org.json.JSONObject
import org.mozilla.javascript.BaseFunction
import org.mozilla.javascript.ClassShutter
import org.mozilla.javascript.ContextFactory
import org.mozilla.javascript.RhinoException
import org.mozilla.javascript.Scriptable
import org.mozilla.javascript.ScriptableObject
import java.net.HttpURLConnection
import java.net.URL
import org.mozilla.javascript.Context as RhinoContext

/** A plugin method handler. Completes with (dataJson, errorMessage). */
typealias WearPluginHandler =
  (method: String, argsJson: String, complete: (String?, String?) -> Unit) -> Unit

/** Hosts the app may reach (wear.config.json network.allow); empty allows any HTTPS host. */
internal val WEAR_NETWORK_ALLOW: List<String> = listOf(__WEAR_TOKEN_NETWORK_ALLOW__)

/** Known plugins whose handler is not generated, with the capability that enables each. */
private val DISABLED_PLUGINS: Map<String, String> = mapOf(__WEAR_TOKEN_DISABLED_PLUGINS__)

/** Redirect statuses followed manually so every hop is checked against the network policy. */
private val REDIRECT_STATUSES = setOf(301, 302, 303, 307, 308)
private const val MAX_REDIRECTS = 5

/** Thrown from the instruction observer; an Error so script try/catch cannot swallow it. */
class WearScriptTimeout(message: String) : Error(message)

/**
 * Creates every Rhino context for the JS thread: interpreted mode, ES6, a
 * bound on nested calls, a class shutter that denies every Java class, and an
 * instruction observer that aborts an evaluation running past its deadline.
 */
class WearContextFactory : ContextFactory() {
  @Volatile var deadlineNanos = Long.MAX_VALUE

  fun beginEvaluation() {
    deadlineNanos = System.nanoTime() + EVAL_LIMIT_NANOS
  }

  override fun makeContext(): RhinoContext {
    val cx = super.makeContext()
    cx.optimizationLevel = -1
    cx.languageVersion = RhinoContext.VERSION_ES6
    cx.instructionObserverThreshold = 10000
    // Interpreted frames live on the heap: deeper recursion fails as a script
    // error ("Exceeded maximum stack depth") instead of filling the heap.
    cx.maximumInterpreterStackDepth = MAX_INTERPRETER_DEPTH
    // The safe standard objects leave out java, Packages and getClass, but
    // without a class shutter Rhino still gives a caught error the Java
    // exception behind it (e.javaException, e.rhinoException), a wrapped Java
    // object. Every class is hidden from scripts; the host function is a
    // BaseFunction, which the shutter does not concern. A context takes one
    // shutter, once, and every context of the shell is made here.
    cx.setClassShutter(ClassShutter { false })
    return cx
  }

  override fun observeInstructionCount(cx: RhinoContext, instructionCount: Int) {
    if (System.nanoTime() - deadlineNanos > 0) {
      throw WearScriptTimeout("script exceeded the 10 second execution limit")
    }
  }

  companion object {
    const val EVAL_LIMIT_NANOS = 10_000_000_000L
    const val MAX_INTERPRETER_DEPTH = __WEAR_TOKEN_MAX_INTERPRETER_DEPTH__
  }
}

/**
 * Evaluates [code] in [scope] in the calling thread's current context, which
 * it entered through [factory]. Returns the error message when the script
 * failed, otherwise null; no failure of the script escapes as an exception.
 *
 * Running out of Java stack (JSON.parse or JSON.stringify of deeply nested
 * values, recursion through a built-in such as Array.prototype.map) is such a
 * failure. It can strike while Rhino unwinds its own bookkeeping, which leaves
 * the context refusing every later evaluation, so after any failure that is
 * not one of the script's own errors (a RhinoException) the context is
 * replaced by a new one from [factory]. Scopes do not belong to a context:
 * the script's globals stay as they were.
 */
internal fun wearEvaluate(
  factory: WearContextFactory,
  scope: Scriptable,
  code: String,
  filename: String,
): String? {
  factory.beginEvaluation()
  return try {
    RhinoContext.getCurrentContext().evaluateString(scope, code, filename, 1, null)
    null
  } catch (error: WearScriptTimeout) {
    renewContext(factory)
    error.message ?: "aborted"
  } catch (error: StackOverflowError) {
    renewContext(factory)
    STACK_OVERFLOW_MESSAGE
  } catch (error: RhinoException) {
    error.message ?: error.javaClass.simpleName
  } catch (error: Exception) {
    renewContext(factory)
    error.message ?: error.javaClass.simpleName
  }
}

/** Leaves the thread's context and enters a new one from [factory]. */
private fun renewContext(factory: WearContextFactory) {
  RhinoContext.exit()
  factory.enterContext()
}

/** The error of an evaluation that ran out of Java stack. */
const val STACK_OVERFLOW_MESSAGE = "__WEAR_TOKEN_STACK_OVERFLOW_MESSAGE__"

/** Why [host] must not be reached under network.allow, or null. Sign-in checks its provider with it. */
internal fun wearAllowListViolation(host: String): String? =
  if (wearHostAllowed(host, WEAR_NETWORK_ALLOW)) null else "host ${host.lowercase()} is not in network.allow"

/**
 * The JavaScript runtime for the wear.js Wear OS shell. All JS runs on one
 * dedicated thread (Rhino contexts are thread-bound); host operations are
 * multiplexed through the single __wearHost(op, payload) funnel that
 * bootstrap.js uses, mirroring the watchOS shell.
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
  /**
   * The plugins the shell registered itself, whose messages are classified by
   * their wording (WearError.classify). Filled once they are registered.
   */
  private val builtInPlugins = mutableSetOf<String>()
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
    registerPlugin("Ui") { method, argsJson, complete ->
      when (method) {
        "render" -> {
          val payload = RenderPayload.parse(argsJson)
          if (payload != null) {
            // A render of a script that has been replaced is not drawn.
            val renderer = generation
            mainHandler.post {
              if (renderer == generation) {
                model.update(payload)
                logFirstRender()
              }
            }
            complete(null, null)
          } else {
            complete(null, "invalid render payload")
          }
        }
        "saveSnapshot" -> saveSnapshot(argsJson, complete)
        "seedLevels" -> seedLevels(argsJson, complete)
        else -> complete(null, "Ui.$method is not supported")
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
    builtInPlugins.addAll(plugins.keys)
    // App-owned handlers (app/src/main/java/wearjs/app/AppPlugins.kt).
    wearjs.app.registerAppPlugins(this)
  }


//#wear if haptics
  // ---- built-in Haptics plugin (@wearjs/plugin-haptics) ----

  private fun registerHapticsPlugin() {
    registerPlugin("Haptics") { method, argsJson, complete ->
      if (method != "play") {
        complete(null, "Haptics.$method is not supported")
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
      complete(null, null)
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
            complete(null, "Storage.get needs a key")
            return@registerPlugin
          }
          val value = prefs.getString(key, null)
          val result = JSONObject()
          result.put("value", value ?: JSONObject.NULL)
          complete(result.toString(), null)
        }
        "set" -> {
          val value = args.opt("value") as? String
          if (key == null || value == null) {
            complete(null, "Storage.set needs key and value")
            return@registerPlugin
          }
          prefs.edit().putString(key, value).apply()
          complete(null, null)
        }
        "remove" -> {
          if (key == null) {
            complete(null, "Storage.remove needs a key")
            return@registerPlugin
          }
          prefs.edit().remove(key).apply()
          complete(null, null)
        }
        "clear" -> {
          prefs.edit().clear().apply()
          complete(null, null)
        }
        else -> complete(null, "Storage.$method is not supported")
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
      // One outcome per call, so complete runs exactly once on every path.
      val outcome: Pair<String?, String?> = try {
        secureStorageCall(prefs, cipher, method, argsJson)
      } catch (e: SecureEnvelopeException) {
        Pair(null, WearError.message(WearErrorCode.NATIVE_ERROR, "SecureStorage.$method failed: ${e.message}"))
      } catch (e: Exception) {
        Pair(null, WearError.message(WearError.code(e), "SecureStorage.$method failed: ${e.javaClass.simpleName}: ${e.message}"))
      }
      complete(outcome.first, outcome.second)
    }
  }

  private fun secureStorageCall(
    prefs: android.content.SharedPreferences,
    cipher: SecureCipher,
    method: String,
    argsJson: String,
  ): Pair<String?, String?> {
    val args = try { JSONObject(argsJson) } catch (e: Exception) { JSONObject() }
    val key = args.optString("key", "")
    return when (method) {
      "get" -> {
        if (key.isEmpty()) return Pair(null, "SecureStorage.get needs a key")
        val stored = prefs.getString(key, null)
        val result = JSONObject()
        if (stored == null) {
          result.put("value", JSONObject.NULL)
        } else {
          val value = try {
            SecureEnvelope.open(cipher, key, stored)
          } catch (e: SecureEnvelopeException) {
            return Pair(null, "SecureStorage.get: the stored value for key \"$key\" could not be read: ${e.message}")
          }
          result.put("value", value)
        }
        Pair(result.toString(), null)
      }
      "set" -> {
        if (key.isEmpty() || !args.has("value") || args.get("value") !is String) {
          return Pair(null, "SecureStorage.set needs key and value")
        }
        val sealed = SecureEnvelope.seal(cipher, key, args.getString("value"))
        if (!prefs.edit().putString(key, sealed).commit()) {
          return Pair(null, "SecureStorage.set: the value for key \"$key\" could not be written")
        }
        Pair(null, null)
      }
      "remove" -> {
        if (key.isEmpty()) return Pair(null, "SecureStorage.remove needs a key")
        if (!prefs.edit().remove(key).commit()) {
          return Pair(null, "SecureStorage.remove: key \"$key\" could not be removed")
        }
        Pair(null, null)
      }
      "clear" -> {
        if (!prefs.edit().clear().commit()) return Pair(null, "SecureStorage.clear could not write")
        Pair(null, null)
      }
      "keys" -> {
        val list = org.json.JSONArray()
        for (stored in prefs.all.keys.sorted()) list.put(stored)
        Pair(JSONObject().put("keys", list).toString(), null)
      }
      else -> Pair(null, "SecureStorage.$method is not supported")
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
//#wear if health || notifications || motion || location

  /** Set by MainActivity: asks for runtime permissions and calls back when the user has answered. */
  @Volatile internal var permissionPrompt: ((Array<String>, () -> Unit) -> Boolean)? = null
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
   * the activity's onKeyDown through buttonKey and leave through emitPluginEvent.
   */
  private fun registerButtonsPlugin() {
    val source = WearButtonsSource(appContext) { event, dataJson ->
      emitPluginEvent("Buttons", event, dataJson)
    }
    buttonsSource = source
    // A reloaded script captures the buttons only once it listens again.
    scriptResetHooks.add { source.detach() }
    registerPlugin("Buttons") { method, argsJson, complete -> source.handle(method, argsJson, complete) }
  }

  /** A key press from the activity; true when the script captures that button. */
  fun buttonKey(keyCode: Int, event: android.view.KeyEvent): Boolean = buttonsSource.onKey(keyCode, event)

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

  /**
   * Set by MainActivity: Credential Manager shows its sheet from the activity,
   * and the sign-in calls run in the activity's lifecycle scope.
   */
  @Volatile internal var signInActivity: androidx.activity.ComponentActivity? = null

  private lateinit var signInSource: WearSignInSource

  /**
   * The calls go to WearSignInSource (WearSignInSource.kt): Credential Manager
   * and RemoteAuthClient. Its results carry credentials and are never logged.
   */
  private fun registerSignInPlugin() {
    val source = WearSignInSource(appContext) { signInActivity }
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
  private fun saveSnapshot(argsJson: String, complete: (String?, String?) -> Unit) {
    try {
      val args = JSONObject(argsJson)
      val (version, build) = appVersionAndBuild()
      val saved = snapshots.save(
        args.getString("snapshot"), args.getDouble("maxAgeSeconds"), version, build, model.scroll.positions(),
      )
      complete(null, if (saved) null else "the snapshot could not be written")
    } catch (error: Exception) {
      complete(null, "invalid snapshot")
    }
  }

  /** Ui.seedLevels: the payloads of the screens below the top one. */
  private fun seedLevels(argsJson: String, complete: (String?, String?) -> Unit) {
    val levels = try {
      val array = JSONObject(argsJson).getJSONArray("levels")
      (0 until array.length()).map { RenderPayload.parse(array.getJSONObject(it).toString()) }
    } catch (error: Exception) {
      null
    }
    if (levels == null || levels.any { it == null }) {
      complete(null, "invalid levels")
      return
    }
    val owner = generation
    mainHandler.post { if (owner == generation) model.seed(levels.filterNotNull()) }
    complete(null, null)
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
    jsHandler.post {
      evaluateOnJsThread(
        "typeof __wearNativeEvent === 'function' && __wearNativeEvent('Ui', 'lifecycle', '{\"phase\":\"$phase\"}')",
        "<lifecycle>",
      )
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
    callGlobal("__wearDevtoolsCommand", listOf(json))
  }

  /**
   * Enter an engine context on the engine thread and build its global scope
   * with the host funnel. Safe objects omit Packages, java and getClass, and
   * the factory's class shutter hides every Java class, so scripts cannot
   * reach host-language APIs.
   */
  internal fun newScope() {
    rhino = contextFactory.enterContext()
    scope = rhino.initSafeStandardObjects()
    val host = object : BaseFunction() {
      override fun call(
        cx: RhinoContext, callScope: Scriptable, thisObj: Scriptable, args: Array<Any?>
      ): Any? {
        val op = args.getOrNull(0)?.toString() ?: return null
        val payload = args.getOrNull(1)?.toString() ?: ""
        return handleHost(op, payload)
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
      // before its bundle runs. It is read once: the file is gone after this.
      val (version, build) = appVersionAndBuild()
      snapshots.takeRestored(version, build)?.let {
        // The positions are in place before any render of the app.
        model.scroll.restore(it.scroll)
        evaluateOnJsThread(WearSnapshot.restoreScript(it.snapshot), "restore.js")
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
    signInActivity = null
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
//#wear if health || notifications || motion || location
    permissionPrompt = null
//#wear end

    jsHandler.post {
      if (discardSnapshot) snapshots.remove()
      RhinoContext.exit()
    }
    jsThread.quitSafely()
  }

  /**
   * Register a native plugin so JS calls through @wearjs/core reach it. A
   * handler registered here after the built-in ones (registerAppPlugins)
   * replaces a built-in one of the same name, and its unmarked error messages
   * reach the script as NATIVE_ERROR.
   */
  fun registerPlugin(name: String, handler: WearPluginHandler) {
    plugins[name] = handler
    builtInPlugins.remove(name)
  }

  /**
   * Send a plugin event to its JS listeners. `dataJson` is a JSON object as
   * text. May be called from any thread.
   */
  fun emitPluginEvent(plugin: String, event: String, dataJson: String) {
    jsHandler.post { callGlobal("__wearNativeEvent", listOf(plugin, event, dataJson)) }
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
   * Engine thread only. Returns the error message when the code threw, otherwise
   * null. The message reaches logcat in a debuggable build only (WearLogPolicy).
   */
  internal fun evaluateOnJsThread(code: String, filename: String): String? {
    val error = wearEvaluate(contextFactory, scope, code, filename) ?: return null
    android.util.Log.e("wear", WearLogPolicy.error(debuggable, filename, error))
    return error
  }

  /** With `forGeneration`, the code is dropped when the script it was meant for has been replaced. */
  private fun evaluate(code: String, filename: String = "<eval>", forGeneration: Int? = null) {
    jsHandler.post {
      if (forGeneration == null || forGeneration == generation) evaluateOnJsThread(code, filename)
    }
  }

  /** Call a JS global with JSON-encoded arguments (safe quoting). */
  private fun callGlobal(name: String, args: List<Any?>, forGeneration: Int? = null) {
    val encoded = args.joinToString(",") { arg ->
      when (arg) {
        null -> "null"
        is String -> JSONObject.quote(arg)
        is Boolean, is Number -> arg.toString()
        else -> JSONObject.quote(arg.toString())
      }
    }
    evaluate("typeof $name === 'function' && $name($encoded)", forGeneration = forGeneration)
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
    callGlobal("__wearNativeEvent", listOf("Ui", "action", action.toString()))
  }

  // ---- host operations (called from JS via __wearHost) ----

  private fun handleHost(op: String, payload: String): String? {
    when (op) {
      // Script console output reaches logcat in a debuggable build only.
      "console" -> WearLogPolicy.console(debuggable, payload)?.let { android.util.Log.i("wear js", it) }
      "bridge" -> handleBridgeMessage(payload)
      "timer.set" -> scheduleTimer(payload)
      "timer.clear" -> payload.toIntOrNull()?.let { id ->
        timers.remove(id)?.let { jsHandler.removeCallbacks(it) }
      }
      "fetch" -> startFetch(payload)
      "devchannel.post" -> devChannel?.post(payload)
    }
    return null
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
        evaluateOnJsThread("typeof __wearTimerFire === 'function' && __wearTimerFire($id)", "<timer>")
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
      callGlobal("__wearFetchDone", listOf(id, status, body, errorMessage), owner)
    }.start()
  }

  // ---- plugin bridge (protocol shared with @wearjs/core) ----

  private fun handleBridgeMessage(message: String) {
    val request = try { JSONObject(message) } catch (error: Exception) { return }
    val callbackId = request.optString("callbackId")
    val plugin = request.optString("plugin")
    val method = request.optString("method")
    val argsJson = request.opt("args")?.toString() ?: "{}"
    val owner = generation

    val handler = plugins[plugin]
    if (handler == null) {
      val capability = DISABLED_PLUGINS[plugin]
      val message = if (capability != null) {
        WearError.message(
          WearErrorCode.DISABLED,
          "$plugin is disabled: set \"capabilities\": { \"$capability\": true } in wear.config.json and run wear sync",
        )
      } else {
        WearError.message(WearErrorCode.NOT_IMPLEMENTED, "$plugin.$method is not implemented on wearos")
      }
      respond(callbackId, null, message, false, owner)
      return
    }
    // The wording of the built-in plugins' messages gives an unmarked one its code.
    val classify = plugin in builtInPlugins
    handler(method, argsJson) { dataJson, errorMessage ->
      respond(callbackId, dataJson, errorMessage, classify, owner)
    }
  }

  /**
   * Answers a bridge call. An error goes with its code as the fourth argument
   * (WearError in WearPolicy.kt); a success has three.
   */
  private fun respond(callbackId: String, dataJson: String?, errorMessage: String?, classify: Boolean, owner: Int) {
    if (errorMessage == null) {
      callGlobal("__wearNativeResponse", listOf(callbackId, dataJson ?: "", ""), owner)
      return
    }
    val (code, message) = WearError.resolve(errorMessage, classify)
    callGlobal("__wearNativeResponse", listOf(callbackId, dataJson ?: "", message, code.name), owner)
  }
}
