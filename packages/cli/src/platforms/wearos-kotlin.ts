/**
 * Kotlin sources for the Wear OS host shell: Rhino-backed JS runtime and a
 * Compose for Wear OS renderer for @wearjs/ui render-tree schema v1.
 * Rhino runs interpreted (optimizationLevel -1) — Android has no JVM
 * bytecode generation, and glance-sized apps do not need a JIT.
 */

import { normalizeAllowList } from '../network-policy'
import { DEFAULT_CAPABILITIES, disabledPlugins, type ShellCapabilities } from './capabilities'
import { IMAGE_SRC_PATTERN } from '../assets'
import { kotlinIconCases, kotlinIconImports, pathIconProperty, pathIcons } from './icon-table'

/** Package of every generated Wear OS source; independent of the application id. */
export const SHELL_PACKAGE = 'wearjs.shell'

/**
 * Interpreted call frames a script may nest before the engine fails it. Rhino's
 * interpreter keeps script-to-script calls on the heap, so without a bound
 * runaway recursion fills the heap instead of failing.
 */
export const MAX_INTERPRETER_DEPTH = 10_000

/** The error of an evaluation that ran out of Java stack (native recursion such as JSON.parse). */
export const STACK_OVERFLOW_MESSAGE = 'script exceeded the stack: recursion or nesting is too deep'

/** \`IMAGE_SRC_PATTERN\` as a Kotlin string literal (\`$\` would start a template). */
const kotlinImageRule = JSON.stringify(IMAGE_SRC_PATTERN).replace(/\$/g, '\\$')

/** Package of the app-owned sources `wear sync` never overwrites. */
export const APP_PACKAGE = 'wearjs.app'

export const appPluginsKt = `package ${APP_PACKAGE}

import wearjs.shell.WearRuntime

/**
 * App-owned native code: \`wear sync\` never overwrites this file. Called
 * once from WearRuntime after the built-in plugins are registered. Register a
 * handler for a plugin that calls into the bridge, for example:
 *
 *   runtime.registerPlugin("Greeter") { method, argsJson, complete ->
 *     complete("{\\"greeting\\":\\"hello\\"}", null) // or complete(null, "error message")
 *   }
 *
 * and send an event to the plugin's JS listeners at any time with
 *
 *   runtime.emitPluginEvent("Greeter", "greeted", "{\\"name\\":\\"Ada\\"}")
 */
fun registerAppPlugins(runtime: WearRuntime) {
}
`

export const mainActivityKt = (
  packageName: string = SHELL_PACKAGE,
  capabilities: ShellCapabilities = DEFAULT_CAPABILITIES,
): string => {
  const needsPermissionLauncher =
    capabilities.health ||
    capabilities.notifications ||
    capabilities.motion ||
    capabilities.location
  return `package ${packageName}

${capabilities.notifications ? 'import android.content.Intent\n' : ''}import android.os.Bundle
import android.view.KeyEvent
import androidx.activity.ComponentActivity
${needsPermissionLauncher ? 'import androidx.activity.result.contract.ActivityResultContracts\n' : ''}import androidx.activity.compose.setContent
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen

class MainActivity : ComponentActivity() {

  private lateinit var runtime: WearRuntime
  private val model = RenderModel()
${
  needsPermissionLauncher
    ? `  // Runtime permissions for the Health, Location, Motion and Notifications plugins: one launcher, registered before
  // the activity starts, answering every request that waits for its result.
  private val permissionWaiting = mutableListOf<() -> Unit>()
  private val permissionLauncher =
    registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
      val waiting = permissionWaiting.toList()
      permissionWaiting.clear()
      waiting.forEach { it() }
    }
`
    : ''
}
  override fun onCreate(savedInstanceState: Bundle?) {
    // Must run before the superclass onCreate (developer.android.com/training/wearables/apps/splash-screen).
    installSplashScreen()
    super.onCreate(savedInstanceState)
    // The runtime and the plugin sources hold the application context, never
    // this activity: some of them live in process-wide objects that outlast it.
    // What needs the activity (permission prompts, the sign-in sheet) is handed
    // over below and cleared again in WearRuntime.shutdown.
    runtime = WearRuntime(applicationContext, model)
${
  capabilities.signIn
    ? `    // Credential Manager shows its sheet from this activity, and the sign-in
    // calls run in its lifecycle scope.
    runtime.signInActivity = this
`
    : ''
}${
    needsPermissionLauncher
      ? `    runtime.permissionPrompt = { names, done ->
      permissionWaiting.add(done)
      permissionLauncher.launch(names)
      true
    }
`
      : ''
  }${
    capabilities.notifications
      ? `    // A notification's tap or button opened the app: hand the choice to the script.
    // Not when the system restores the activity (savedInstanceState) or brings it back
    // from recents, where the intent is the one that started it earlier.
    if (savedInstanceState == null && (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0) {
      WearNotificationActions.record(this, intent)
    }
`
      : ''
  }    setContent { RenderTreeScreen(model) }
    // A debug build may find a development channel file the CLI wrote (WearDevChannel).
    runtime.start()
  }
${
  capabilities.notifications
    ? `
  // A tap or button on a notification while the activity is already running.
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    WearNotificationActions.record(this, intent)
  }
`
    : ''
}
  // The phases the JS app sees, from the Activity lifecycle
  // (developer.android.com/guide/components/activities/activity-lifecycle):
  // resumed is "active", started but not resumed is "inactive", stopped is "background".
  override fun onStart() {
    super.onStart()
    runtime.reportPhase("inactive")
  }

  override fun onResume() {
    super.onResume()
    runtime.reportPhase("active")
  }

  override fun onPause() {
    runtime.reportPhase("inactive")
    super.onPause()
  }

  override fun onStop() {
    runtime.reportPhase("background")
    super.onStop()
  }

  // The first multifunction button runs the screen's primary action
  // (developer.android.com/training/wearables/user-input/physical-buttons);
  // without one the press goes to the system as before.
  override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
${capabilities.buttons ? '    // While the script listens, the multifunction buttons are its own.\n    if (runtime.buttonKey(keyCode, event)) return true\n' : ''}    if (keyCode == KeyEvent.KEYCODE_STEM_1 && event.repeatCount == 0 && model.runPrimaryAction()) {
      return true
    }
    return super.onKeyDown(keyCode, event)
  }

  override fun onDestroy() {
    // A finished activity was left on purpose: nothing is offered at the next launch.
    runtime.shutdown(discardSnapshot = isFinishing)
    super.onDestroy()
  }
}
`
}

export const wearRuntimeKt = (
  packageName: string = SHELL_PACKAGE,
  capabilities: ShellCapabilities = DEFAULT_CAPABILITIES,
  allowedHosts: string[] = [],
): string =>
  `package ${packageName}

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
internal val WEAR_NETWORK_ALLOW: List<String> = listOf(${normalizeAllowList(allowedHosts)
    .map(h => JSON.stringify(h))
    .join(', ')})

/** Known plugins whose handler is not generated, with the capability that enables each. */
private val DISABLED_PLUGINS: Map<String, String> = mapOf(${disabledPlugins(capabilities)
    .map(([plugin, capability]) => `${JSON.stringify(plugin)} to ${JSON.stringify(capability)}`)
    .join(', ')})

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
    const val MAX_INTERPRETER_DEPTH = ${MAX_INTERPRETER_DEPTH}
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
const val STACK_OVERFLOW_MESSAGE = "${STACK_OVERFLOW_MESSAGE}"

/** Why [host] must not be reached under network.allow, or null. Sign-in checks its provider with it. */
internal fun wearAllowListViolation(host: String): String? =
  if (wearHostAllowed(host, WEAR_NETWORK_ALLOW)) null else "host \${host.lowercase()} is not in network.allow"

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
    ${capabilities.haptics ? 'registerHapticsPlugin()' : '// haptics capability off (wear.config.json capabilities.haptics)'}
    ${capabilities.storage ? 'registerStoragePlugin()' : '// storage capability off (wear.config.json capabilities.storage)'}
    ${capabilities.health ? 'registerHealthPlugin()' : '// health capability off (wear.config.json capabilities.health)'}
    ${capabilities.secureStorage ? 'registerSecureStoragePlugin()' : '// secureStorage capability off (wear.config.json capabilities.secureStorage)'}
${capabilities.phoneLink ? '    registerPhoneLinkPlugin()\n' : ''}${capabilities.notifications ? '    registerNotificationsPlugin()\n' : ''}${capabilities.sessions ? '    registerSessionsPlugin()\n' : ''}${capabilities.motion ? '    registerMotionPlugin()\n' : ''}${capabilities.location ? '    registerLocationPlugin()\n' : ''}${capabilities.buttons ? '    registerButtonsPlugin()\n' : ''}${capabilities.speech ? '    registerSpeechPlugin()\n' : ''}${capabilities.signIn ? '    registerSignInPlugin()\n' : ''}${capabilities.attestation ? '    registerAttestationPlugin()\n' : ''}    builtInPlugins.addAll(plugins.keys)
    // App-owned handlers (app/src/main/java/wearjs/app/AppPlugins.kt).
    wearjs.app.registerAppPlugins(this)
  }

${
  capabilities.haptics
    ? `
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

`
    : ''
}${
    capabilities.storage
      ? `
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
`
      : ''
  }${
    capabilities.secureStorage
      ? `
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
        Pair(null, WearError.message(WearErrorCode.NATIVE_ERROR, "SecureStorage.$method failed: \${e.message}"))
      } catch (e: Exception) {
        Pair(null, WearError.message(WearError.code(e), "SecureStorage.$method failed: \${e.javaClass.simpleName}: \${e.message}"))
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
            return Pair(null, "SecureStorage.get: the stored value for key \\"$key\\" could not be read: \${e.message}")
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
          return Pair(null, "SecureStorage.set: the value for key \\"$key\\" could not be written")
        }
        Pair(null, null)
      }
      "remove" -> {
        if (key.isEmpty()) return Pair(null, "SecureStorage.remove needs a key")
        if (!prefs.edit().remove(key).commit()) {
          return Pair(null, "SecureStorage.remove: key \\"$key\\" could not be removed")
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
`
      : ''
  }${
    capabilities.health
      ? `
  // ---- built-in Health plugin (@wearjs/plugin-health), opt-in ----

  private lateinit var healthSource: WearHealthSource

  /**
   * The calls go to WearHealthSource (WearHealth.kt), which owns Health
   * Services. Its answers go through \`complete\`, so the runtime drops one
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
`
      : ''
  }
${
  capabilities.health || capabilities.notifications || capabilities.motion || capabilities.location
    ? `
  /** Set by MainActivity: asks for runtime permissions and calls back when the user has answered. */
  @Volatile internal var permissionPrompt: ((Array<String>, () -> Unit) -> Boolean)? = null
`
    : ''
}${
    capabilities.notifications
      ? `
  // ---- built-in Notifications plugin (@wearjs/plugin-notifications), opt-in ----

  /**
   * The calls go to WearNotificationsSource (WearNotifications.kt). A tap or
   * button that opened the app waits in a process-wide buffer; this runtime
   * announces it to the script with the internal event \`actions\`.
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
`
      : ''
  }${
    capabilities.phoneLink
      ? `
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
`
      : ''
  }${
    capabilities.sessions
      ? `
  // ---- built-in Sessions plugin (@wearjs/plugin-sessions), opt-in ----

  private lateinit var sessionsSource: WearSessionsSource

  /**
   * The calls go to WearSessionsSource (WearSessions.kt). The session lives in
   * a process-wide host, outside this runtime; the runtime gives it the
   * callback for \`ended\` and tells the source the activity's phase.
   */
  private fun registerSessionsPlugin() {
    val source = WearSessionsSource(
      appContext,
      { event, dataJson -> emitPluginEvent("Sessions", event, dataJson) },
    )
    sessionsSource = source
    registerPlugin("Sessions") { method, argsJson, complete -> source.handle(method, argsJson, complete) }
  }
`
      : ''
  }${
    capabilities.buttons
      ? `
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
`
      : ''
  }${
    capabilities.speech
      ? `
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
`
      : ''
  }${
    capabilities.signIn
      ? `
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
`
      : ''
  }${
    capabilities.attestation
      ? `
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
`
      : ''
  }${
    capabilities.motion
      ? `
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
`
      : ''
  }${
    capabilities.location
      ? `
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
`
      : ''
  }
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
${capabilities.health ? '    healthSource.onPhase(phase)\n' : ''}${capabilities.phoneLink ? '    phoneLinkSource.onPhase(phase)\n' : ''}${capabilities.sessions ? '    sessionsSource.onPhase(phase)\n' : ''}${capabilities.motion ? '    motionSource.onPhase(phase)\n' : ''}${capabilities.location ? '    locationSource.onPhase(phase)\n' : ''}    jsHandler.post {
      evaluateOnJsThread(
        "typeof __wearNativeEvent === 'function' && __wearNativeEvent('Ui', 'lifecycle', '{\\"phase\\":\\"$phase\\"}')",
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
        android.util.Log.w("wear", "no app/app.js asset — run \\"wear sync\\"")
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
${capabilities.health ? '    healthSource.detach()\n' : ''}${capabilities.phoneLink ? '    phoneLinkSource.detach()\n' : ''}${capabilities.motion ? '    motionSource.detach()\n' : ''}${capabilities.location ? '    locationSource.detach()\n' : ''}${capabilities.buttons ? '    buttonsSource.detach()\n' : ''}${capabilities.speech ? '    speechSource.shutdown()\n' : ''}${capabilities.signIn ? '    signInSource.detach()\n    signInActivity = null\n' : ''}${capabilities.attestation ? '    attestationSource.detach()\n' : ''}${capabilities.sessions ? '    sessionsSource.detach()\n' : ''}${capabilities.notifications ? '    if (WearNotificationActions.onArrive === notificationsArrive) WearNotificationActions.onArrive = null\n' : ''}${capabilities.health || capabilities.notifications || capabilities.motion || capabilities.location ? '    permissionPrompt = null\n' : ''}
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
   * Send a plugin event to its JS listeners. \`dataJson\` is a JSON object as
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

  /** With \`forGeneration\`, the code is dropped when the script it was meant for has been replaced. */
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
          "$plugin is disabled: set \\"capabilities\\": { \\"$capability\\": true } in wear.config.json and run wear sync",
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
`

export const renderModelKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import androidx.compose.runtime.mutableStateOf
import java.math.BigDecimal
import java.math.RoundingMode
import org.json.JSONObject

/** Parsed mirror of the @wearjs/ui render-tree schema v1 (org.json based). */
data class ListEntry(
  val id: String,
  val label: String,
  val detail: String?,
  /** Semantic icon name drawn before the label; null from older apps. */
  val icon: String? = null,
)

sealed class BodyNode {
  data class Text(val value: String, val role: String?, val color: String?) : BodyNode()
  data class Metric(val label: String, val value: String, val unit: String?, val color: String?) :
    BodyNode()
  data class ListView(val items: List<ListEntry>, val onSelect: String?) : BodyNode()
  data class Button(
    val label: String,
    val onTap: String,
    val role: String?,
    val icon: String? = null,
    /** The screen's primary action: the first multifunction button runs it. */
    val primaryAction: Boolean = false,
  ) :
    BodyNode()
  data class ProgressRing(val value: Double, val label: String?, val color: String?) : BodyNode()
  object Spacer : BodyNode()
  data class Toggle(val label: String, val value: Boolean, val onChange: String) : BodyNode()
  data class Card(val body: List<BodyNode>) : BodyNode()
  data class SectionHeader(val label: String) : BodyNode()
  object Divider : BodyNode()
  data class Icon(val name: String, val color: String?, val size: String?) : BodyNode()
  data class Image(
    val src: String,
    val alt: String?,
    val height: Int?,
    val fit: String?,
    val radius: Int?,
  ) : BodyNode()
  data class Slider(
    val value: Double,
    val min: Double?,
    val max: Double?,
    val step: Double?,
    val label: String?,
    val color: String?,
    val onChange: String,
  ) : BodyNode()
  data class Stepper(
    val value: Double,
    val min: Double?,
    val max: Double?,
    val step: Double?,
    val label: String?,
    val unit: String?,
    val onChange: String,
  ) : BodyNode()
  data class Chip(
    val label: String,
    val selected: Boolean,
    val icon: String?,
    val onTap: String,
  ) : BodyNode()
  data class Unknown(val type: String) : BodyNode()
}

/**
 * The number rules of slider and stepper, the same as stepping.ts in @wearjs/ui.
 * Values are \`anchor + k * step\` for whole k. A slider anchors at min (default 0),
 * has max 1 and a tenth of the range as step by default, and ends at the last
 * grid value at or below max (the Wear Compose slider documents the same:
 * developer.android.com/reference/kotlin/androidx/wear/compose/material/InlineSlider.composable).
 * A stepper anchors at min, or at its own value without one. The text sent for
 * index k is exact decimal arithmetic rounded to the decimals of anchor and step
 * (at most 9), written without exponent or trailing zeros and with no locale,
 * so 3 * 0.1 is sent as 0.3.
 */
class StepGrid(val anchor: Double, val step: Double, val lowest: Int?, val highest: Int?) {
  /** The index nearest to a value, kept inside the bounds. */
  fun indexOf(value: Double): Int {
    var k = Math.floor((value - anchor) / step + 0.5).toInt()
    if (highest != null && k > highest) k = highest
    if (lowest != null && k < lowest) k = lowest
    return k
  }

  /** The decimal text of the grid value at index k: what an action carries. */
  fun text(k: Int): String {
    val places = minOf(MAX_DECIMALS, maxOf(decimals(anchor), decimals(step)))
    val exact = BigDecimal.valueOf(anchor).add(BigDecimal.valueOf(step).multiply(BigDecimal(k)))
    return plain(exact.setScale(places, RoundingMode.HALF_UP))
  }

  companion object {
    const val MAX_DECIMALS = 9
    private const val TOLERANCE = 1e-9

    fun forSlider(min: Double?, max: Double?, step: Double?): StepGrid {
      val low = min ?: 0.0
      val high = max ?: 1.0
      return build(low, step ?: ((high - low) / 10), low, high)
    }

    fun forStepper(value: Double, min: Double?, max: Double?, step: Double?): StepGrid =
      build(min ?: value, step ?: 1.0, min, max)

    private fun build(anchor: Double, step: Double, min: Double?, max: Double?): StepGrid {
      val safeStep = if (step > 0 && step.isFinite()) step else 1.0
      val highest = max?.let { Math.max(0, Math.floor((it - anchor) / safeStep + TOLERANCE).toInt()) }
      return StepGrid(anchor, safeStep, if (min != null) 0 else null, highest)
    }

    /** Decimals needed to write a number, from its shortest form. */
    fun decimals(value: Double): Int =
      Math.max(0, BigDecimal.valueOf(Math.abs(value)).stripTrailingZeros().scale())

    /** Plain decimal text: at most 9 decimals, no exponent, no trailing zeros, no -0. */
    fun plain(value: BigDecimal): String {
      val rounded = value.setScale(MAX_DECIMALS, RoundingMode.HALF_UP).stripTrailingZeros()
      return if (rounded.signum() == 0) "0" else rounded.toPlainString()
    }

    /** The text of a displayed number. */
    fun display(value: Double): String = plain(BigDecimal.valueOf(value))
  }
}

data class RenderPayload(
  val version: Int,
  val title: String?,
  val body: List<BodyNode>,
  val canGoBack: Boolean,
  /** Semantic color name → hex, overriding the built-in brand defaults. */
  val theme: Map<String, String> = emptyMap(),
  /** Monotonic id of this render, echoed with every action; null from older apps. */
  val renderId: Int? = null,
  /** Screens below this one on the JS navigation stack (0 at the root); null from older apps. */
  val depth: Int? = null,
) {
  companion object {
    /** The highest render-tree schema version this shell can draw. */
    const val SUPPORTED_VERSION = 1

    fun parse(json: String): RenderPayload? {
      return try {
        val root = JSONObject(json)
        val screen = root.getJSONObject("screen")
        val body = parseBody(screen.getJSONArray("body"))
        val theme = mutableMapOf<String, String>()
        root.optJSONObject("theme")?.let { themeJson ->
          for (name in themeJson.keys()) {
            theme[name] = themeJson.getString(name)
          }
        }
        RenderPayload(
          root.getInt("version"),
          screen.optString("title", null),
          body,
          root.optBoolean("canGoBack", false),
          theme,
          if (root.has("renderId") && !root.isNull("renderId")) root.getInt("renderId") else null,
          if (root.has("depth") && !root.isNull("depth")) root.getInt("depth") else null,
        )
      } catch (error: Exception) {
        // A payload from a newer schema may not parse at all; its version is
        // still readable, so the screen can say the shell needs updating.
        val version = try { JSONObject(json).getInt("version") } catch (e: Exception) { null }
        if (version != null && version > SUPPORTED_VERSION) {
          RenderPayload(version, null, emptyList(), false)
        } else {
          null
        }
      }
    }

    /**
     * The per-depth payload cache after \`next\` arrives: entries above its depth are
     * dropped, missing lower entries are filled with \`next\`, and \`next\` is stored at
     * its depth (index = depth). A payload without a depth clears the cache.
     */
    fun cacheLevels(current: List<RenderPayload>, next: RenderPayload): List<RenderPayload> {
      val depth = next.depth
      if (depth == null || depth < 0) return emptyList()
      val levels = current.take(depth).toMutableList()
      while (levels.size < depth) levels.add(next)
      levels.add(next)
      return levels
    }

    private fun parseBody(bodyJson: org.json.JSONArray): List<BodyNode> {
      val body = mutableListOf<BodyNode>()
      for (index in 0 until bodyJson.length()) {
        body.add(parseNode(bodyJson.getJSONObject(index)))
      }
      return body
    }

    private fun parseNode(node: JSONObject): BodyNode = when (node.getString("type")) {
      "text" -> BodyNode.Text(
        node.getString("value"),
        node.optString("role", null),
        node.optString("color", null),
      )
      "metric" -> BodyNode.Metric(
        node.getString("label"),
        node.getString("value"),
        node.optString("unit", null),
        node.optString("color", null),
      )
      "list" -> {
        val itemsJson = node.getJSONArray("items")
        val items = mutableListOf<ListEntry>()
        for (itemIndex in 0 until itemsJson.length()) {
          val item = itemsJson.getJSONObject(itemIndex)
          items.add(
            ListEntry(
              item.getString("id"),
              item.getString("label"),
              item.optString("detail", null),
              item.optString("icon", null),
            )
          )
        }
        BodyNode.ListView(items, node.optString("onSelect", null))
      }
      "button" -> BodyNode.Button(
        node.getString("label"),
        node.getString("onTap"),
        node.optString("role", null),
        node.optString("icon", null),
        node.optBoolean("primaryAction", false),
      )
      "progressRing" -> BodyNode.ProgressRing(
        node.getDouble("value"),
        node.optString("label", null),
        node.optString("color", null),
      )
      "spacer" -> BodyNode.Spacer
      "toggle" -> BodyNode.Toggle(
        node.getString("label"),
        node.getBoolean("value"),
        node.getString("onChange"),
      )
      "card" -> BodyNode.Card(parseBody(node.getJSONArray("body")))
      "sectionHeader" -> BodyNode.SectionHeader(node.getString("label"))
      "divider" -> BodyNode.Divider
      "icon" -> BodyNode.Icon(
        node.getString("name"),
        node.optString("color", null),
        node.optString("size", null),
      )
      "image" -> BodyNode.Image(
        node.getString("src"),
        node.optString("alt", null),
        if (node.has("height") && !node.isNull("height")) node.getInt("height") else null,
        node.optString("fit", null),
        if (node.has("radius") && !node.isNull("radius")) node.getInt("radius") else null,
      )
      "slider" -> BodyNode.Slider(
        node.getDouble("value"),
        if (node.has("min") && !node.isNull("min")) node.getDouble("min") else null,
        if (node.has("max") && !node.isNull("max")) node.getDouble("max") else null,
        if (node.has("step") && !node.isNull("step")) node.getDouble("step") else null,
        node.optString("label", null),
        node.optString("color", null),
        node.getString("onChange"),
      )
      "stepper" -> BodyNode.Stepper(
        node.getDouble("value"),
        if (node.has("min") && !node.isNull("min")) node.getDouble("min") else null,
        if (node.has("max") && !node.isNull("max")) node.getDouble("max") else null,
        if (node.has("step") && !node.isNull("step")) node.getDouble("step") else null,
        node.optString("label", null),
        node.optString("unit", null),
        node.getString("onChange"),
      )
      "chip" -> BodyNode.Chip(
        node.getString("label"),
        node.optBoolean("selected", false),
        node.optString("icon", null),
        node.getString("onTap"),
      )
      else -> BodyNode.Unknown(node.getString("type"))
    }
  }
}

/**
 * The rule every image source must satisfy before an asset is opened: the
 * pattern of the render-tree schema (\`IMAGE_SRC_PATTERN\`), which allows only
 * \`assets/\` plus plain path segments ending in .png, .jpg or .jpeg. The whole
 * string must match; \`matches\` is not satisfied by a trailing line break.
 */
object ImageSource {
  private val rule = Regex(${kotlinImageRule})

  fun isValid(src: String): Boolean = rule.matches(src)
}

/** Observable state driving the Compose renderer, updated by WearRuntime. */
class RenderModel {
  val payload = mutableStateOf<RenderPayload?>(null)
  /** The last payload received for each stack depth (index = depth). */
  val levels = mutableStateOf<List<RenderPayload>>(emptyList())
  var runtime: WearRuntime? = null
  /** Where each level's list is scrolled to; a plain object, never read by composition. */
  val scroll = WearScrollStore()

  /**
   * The payloads of the screens below the top one, ahead of the first render of
   * a restored stack. They fill the level cache and change nothing on screen.
   */
  fun seed(payloads: List<RenderPayload>) {
    levels.value = payloads
  }

  fun update(next: RenderPayload) {
    scroll.forget(next.depth ?: -1)
    levels.value = RenderPayload.cacheLevels(levels.value, next)
    payload.value = next
  }

  fun send(handlerId: String, value: String? = null, renderId: Int? = null) {
    runtime?.sendAction(handlerId, value, renderId)
  }

  /** Runs the shown screen's primary action; false when the screen has none. */
  fun runPrimaryAction(): Boolean {
    val shown = payload.value ?: return false
    val button = primaryActionOf(shown.body) ?: return false
    send(button.onTap, null, shown.renderId)
    return true
  }

  companion object {
    /** The button marked as the primary action, also inside a card. */
    fun primaryActionOf(body: List<BodyNode>): BodyNode.Button? {
      for (node in body) {
        when (node) {
          is BodyNode.Button -> if (node.primaryAction) return node
          is BodyNode.Card -> primaryActionOf(node.body)?.let { return it }
          else -> {}
        }
      }
      return null
    }
  }
}
`

/**
 * The icons Wear OS draws from path data of their own: the core Material
 * artifact has no counterpart for them. Each vector is built once, on first
 * use, from the same SVG path string the preview draws, with a solid fill that
 * `Icon` tints. `addPathNodes` has been part of androidx.compose.ui since 1.0.0
 * (developer.android.com/reference/kotlin/androidx/compose/ui/graphics/vector/package-summary#addPathNodes(kotlin.String));
 * compose-material 1.4.0 resolves androidx.compose.ui 1.7.0. A path the parser
 * rejects throws, which `WearIconsTest` turns into a failing unit test.
 */
export const renderWearIconsKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.unit.dp

/** Vectors for the icon names that have no Material icon in material-icons-core. */
internal object WearIcons {
  private fun build(name: String, pathData: String, evenOdd: Boolean): ImageVector =
    ImageVector.Builder(
      name = name,
      defaultWidth = 24.dp,
      defaultHeight = 24.dp,
      viewportWidth = 24f,
      viewportHeight = 24f,
    ).addPath(
      pathData = addPathNodes(pathData),
      pathFillType = if (evenOdd) PathFillType.EvenOdd else PathFillType.NonZero,
      fill = SolidColor(Color.Black),
    ).build()

${pathIcons
  .map(
    ({ name, path, fillRule }) =>
      `  val ${pathIconProperty(name)}: ImageVector by lazy {\n    build("${name}", "${path}", ${fillRule === 'evenodd'})\n  }`,
  )
  .join('\n\n')}

  /** Every vector by semantic icon name, in table order. */
  val all: Map<String, () -> ImageVector> = linkedMapOf(
${pathIcons.map(({ name }) => `    "${name}" to { ${pathIconProperty(name)} },`).join('\n')}
  )
}
`

export const renderTreeScreenKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import android.content.res.AssetManager
import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.activity.compose.BackHandler
${kotlinIconImports}
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.Dp
import androidx.wear.compose.material.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.wear.compose.material.Button
import androidx.wear.compose.material.ButtonDefaults
import androidx.wear.compose.material.Chip
import androidx.wear.compose.material.CompactChip
import androidx.wear.compose.material.InlineSlider
import androidx.wear.compose.material.InlineSliderDefaults
import androidx.wear.compose.material.ChipDefaults
import androidx.wear.compose.material.CircularProgressIndicator
import androidx.wear.compose.material.Colors
import androidx.wear.compose.material.MaterialTheme
import androidx.wear.compose.material.SwipeToDismissBox
import androidx.wear.compose.material.Text
import androidx.wear.compose.material.ToggleChip
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.ScalingLazyListState
import androidx.wear.compose.foundation.lazy.rememberScalingLazyListState

// Brand palette — the single green accent shared with the wear.js site.
private val BrandGreen = Color(0xFF4DF08C)
private val BrandGreenOn = Color(0xFF04120A)
private val BrandSurface = Color(0xFF16181C)
private val BrandMuted = Color(0xFF9A9AA2)

private val wearColors = Colors(
  primary = BrandGreen,
  onPrimary = BrandGreenOn,
  surface = BrandSurface,
  onSurface = Color(0xFFEDEDF0),
  onSurfaceVariant = BrandMuted,
  background = Color.Black,
  onBackground = Color(0xFFEDEDF0),
)

/** Parse a "#RRGGBB" theme override, or null when absent/invalid. */
private fun themeColor(theme: Map<String, String>, name: String): Color? =
  theme[name]?.let { hex ->
    try { Color(android.graphics.Color.parseColor(hex)) } catch (e: Exception) { null }
  }

/**
 * Vector for a semantic icon name (a Material icon, or a path drawn for this project in WearIcons); null for a name this shell does not
 * know (a newer app on an older shell), which the caller shows as unsupported.
 * Every icon comes from androidx.compose.material:material-icons-core, which the
 * project declares itself: compose-material publishes it as a runtime-only
 * dependency (developer.android.com/jetpack/androidx/releases/compose-material).
 */
private fun iconVector(name: String?): ImageVector? = when (name) {
${kotlinIconCases}
  else -> null
}

/** Size of the three icon steps, matching the point sizes of the watchOS shell. */
private fun iconSize(size: String?): Dp = when (size) {
  "small" -> 16.dp
  "large" -> 36.dp
  else -> 24.dp
}

/** Size of the glyph before the label of a button or a list row. */
private val InlineIconSize = 18.dp

/**
 * A glyph at a fixed size. A null tint keeps the content color of the parent
 * (a chip or button); decorative glyphs sit before a label that already names
 * the action, so they carry no description.
 */
@Composable
private fun GlyphIcon(
  vector: ImageVector,
  name: String,
  tint: Color?,
  size: Dp,
  decorative: Boolean = false,
) {
  val description = if (decorative) null else name.replace('-', ' ')
  if (tint == null) {
    Icon(imageVector = vector, contentDescription = description, modifier = Modifier.size(size))
  } else {
    Icon(
      imageVector = vector,
      contentDescription = description,
      tint = tint,
      modifier = Modifier.size(size),
    )
  }
}

/**
 * Decodes the images bundled in the app's assets (\`app/assets/...\`, copied
 * there by \`wear sync\`), each downsampled to the screen width, and keeps the
 * most recently drawn ones (WearLruCache); the files total at most 8 MB at
 * sync. A source that is rejected, missing or undecodable is remembered as a
 * failure, logged once in debuggable builds, and drawn as a placeholder without
 * being read again.
 */
private object BundledImages {
  private const val FAILURE_LIMIT = 64
  private val decoded = WearLruCache<String, ImageBitmap>()
  private val failed = HashSet<String>()

  @Synchronized
  fun load(assets: AssetManager, src: String, screenWidthPx: Int, debuggable: Boolean): ImageBitmap? {
    decoded[src]?.let { return it }
    if (src in failed) return null
    // The rule runs before any asset path is built from the source.
    val problem = if (!ImageSource.isValid(src)) {
      "the source is not a path under assets/"
    } else {
      try {
        val path = "app/" + src
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        assets.open(path).use { BitmapFactory.decodeStream(it, null, bounds) }
        // Halve while the decoded width stays at least the screen width: the
        // bitmap is never larger than needed (BitmapFactory.Options.inSampleSize).
        var sample = 1
        while (screenWidthPx > 0 && bounds.outWidth / (sample * 2) >= screenWidthPx) sample *= 2
        val options = BitmapFactory.Options().apply { inSampleSize = sample }
        val bitmap = assets.open(path).use { BitmapFactory.decodeStream(it, null, options) }
        if (bitmap == null) {
          "the file cannot be decoded"
        } else {
          decoded[src] = bitmap.asImageBitmap()
          return decoded[src]
        }
      } catch (e: Exception) {
        "the file is missing or cannot be read: " + e.message
      }
    }
    // A release build logs nothing about the app's files.
    WearLogPolicy.image(debuggable, src, problem)?.let { android.util.Log.e("wear", it) }
    if (failed.size < FAILURE_LIMIT) failed.add(src)
    return null
  }
}

/**
 * A picture of the app's assets. The box is the row's width and either the
 * image's own aspect ratio or, with a height, that height (\`contain\` shows the
 * whole picture, \`cover\` fills the box and crops). Without \`alt\` the image is
 * decorative and has no content description. Values outside the schema's ranges
 * are clamped so a malformed payload cannot size a view beyond them.
 */
@Composable
private fun BundledImage(node: BodyNode.Image) {
  val context = LocalContext.current
  val widthPx = context.resources.displayMetrics.widthPixels
  val debuggable =
    (context.applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0
  val bitmap = remember(node.src, widthPx) {
    BundledImages.load(context.assets, node.src, widthPx, debuggable)
  }
  if (bitmap == null) {
    // Same treatment as a node this shell cannot draw, with the file name.
    Text(
      text = "unsupported: image " + node.src.substringAfterLast('/'),
      style = MaterialTheme.typography.caption3,
    )
    return
  }
  val height = node.height
  val sized = if (height == null) {
    Modifier.fillMaxWidth()
  } else {
    Modifier.fillMaxWidth().height(height.coerceIn(16, 200).dp)
  }
  Image(
    bitmap = bitmap,
    contentDescription = node.alt,
    modifier = sized.clip(RoundedCornerShape((node.radius ?: 0).coerceIn(0, 32).dp)),
    contentScale = when {
      height == null -> ContentScale.FillWidth
      node.fit == "cover" -> ContentScale.Crop
      else -> ContentScale.Fit
    },
  )
}

/** Renders the @wearjs/ui render tree with Wear OS idioms. */
@Composable
fun RenderTreeScreen(model: RenderModel) {
  val payload = model.payload.value
  if (payload == null) {
    // Until the script's first render, as the watchOS shell does.
    Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxSize()) {
      CircularProgressIndicator(indicatorColor = MaterialTheme.colors.primary)
    }
    return
  }
  if (payload.version > RenderPayload.SUPPORTED_VERSION) {
    Text(
      text = "This app was built for a newer wear.js than this shell supports. Run wear sync to update the shell.",
      textAlign = TextAlign.Center,
      modifier = Modifier.fillMaxWidth().padding(16.dp),
    )
    return
  }
  val depth = payload.depth
  if (depth == null) {
    // No stack depth: one screen with an in-list Back button.
    RenderScreenList(payload, model, rememberScalingLazyListState(), showBackButton = true, tagged = true)
    return
  }

  // The JS stack owns navigation; the platform back gestures pop it.
  BackHandler(enabled = depth > 0) { model.send("__back") }
  // One list state per depth: a covered screen keeps its scroll position and a
  // newly pushed one starts at the top. A level of a restored launch starts at
  // its saved position: the state is created with it, so the first frame
  // already shows it (ScalingLazyListState takes the initial centre item and
  // its offset).
  val listStates = remember { mutableMapOf<Int, ScalingLazyListState>() }
  listStates.keys.removeAll { it > depth }
  val background = model.levels.value.getOrNull(depth - 1) ?: payload
  SwipeToDismissBox(
    onDismissed = { model.send("__back") },
    backgroundKey = depth - 1,
    contentKey = depth,
    hasBackground = depth > 0,
  ) { isBackground ->
    val level = if (isBackground) depth - 1 else depth
    val screen = if (isBackground) background else payload
    val listState = listStates.getOrPut(level) {
      val saved = model.scroll.take(level, listItemCount(screen))
      if (saved == null) ScalingLazyListState() else ScalingLazyListState(saved.index, saved.offset)
    }
    // Recorded outside composition: reading the state in a flow does not
    // recompose the screen as the list scrolls.
    LaunchedEffect(listState, level) {
      snapshotFlow { ScrollPosition(listState.centerItemIndex, listState.centerItemScrollOffset) }
        .collect { model.scroll.record(level, it) }
    }
    RenderScreenList(
      screen,
      model,
      listState,
      showBackButton = false,
      tagged = !isBackground,
    )
  }
}

/**
 * The items a screen's list has: its title, one per entry of a list node at
 * the top of the body, and one per other run.
 */
private fun listItemCount(payload: RenderPayload): Int =
  (if (payload.title != null) 1 else 0) +
    chipRuns(payload.body).sumOf { run -> (run.first() as? BodyNode.ListView)?.items?.size ?: 1 }

/** One screen's scrollable list; the Back button is only for the no-depth fallback. */
@Composable
private fun RenderScreenList(
  payload: RenderPayload,
  model: RenderModel,
  listState: ScalingLazyListState,
  showBackButton: Boolean,
  tagged: Boolean,
) {
  val theme = payload.theme
  val renderId = payload.renderId
  // The app's accent overrides the brand primary when set.
  val colors = themeColor(theme, "accent")?.let { wearColors.copy(primary = it) } ?: wearColors

  MaterialTheme(colors = colors) {
    ScalingLazyColumn(
      state = listState,
      modifier = if (tagged) Modifier.testTag("wearRenderTree") else Modifier,
      horizontalAlignment = Alignment.CenterHorizontally,
      contentPadding = PaddingValues(horizontal = 10.dp, vertical = 26.dp),
    ) {
      payload.title?.let { title ->
        item {
          Text(
            text = title,
            style = MaterialTheme.typography.title2,
            color = MaterialTheme.colors.onBackground,
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(bottom = 6.dp).semantics { heading() },
          )
        }
      }
      chipRuns(payload.body).forEach { run ->
        val node = run.first()
        if (node is BodyNode.ListView) {
          // One lazy item per entry, as watchOS has one row per entry: the
          // list scales and scrolls each entry on its own, and rotary input
          // and the saved scroll position count entries.
          node.items.forEach { entry -> item { ListEntryChip(node, entry, model, renderId) } }
        } else {
          item { RenderRun(run, model, theme, renderId) }
        }
      }
      if (showBackButton && payload.canGoBack) {
        item {
          Button(
            onClick = { model.send("__back", null, renderId) },
            colors = androidx.wear.compose.material.ButtonDefaults.secondaryButtonColors(),
            modifier = Modifier.padding(top = 4.dp),
          ) { Text("Back") }
        }
      }
    }
  }
}

/**
 * Consecutive chips form one run, drawn as one wrapping row; every other node is a
 * run of its own.
 */
private fun chipRuns(body: List<BodyNode>): List<List<BodyNode>> {
  val runs = mutableListOf<MutableList<BodyNode>>()
  for (node in body) {
    val last = runs.lastOrNull()
    if (node is BodyNode.Chip && last != null && last.first() is BodyNode.Chip) {
      last.add(node)
    } else {
      runs.add(mutableListOf(node))
    }
  }
  return runs
}

/** One entry of a list node: a full-width chip with an optional detail line. */
@Composable
private fun ListEntryChip(
  node: BodyNode.ListView,
  entry: ListEntry,
  model: RenderModel,
  renderId: Int?,
) {
  Chip(
    modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp),
    colors = ChipDefaults.secondaryChipColors(),
    // A name this shell does not know leaves the row without a glyph.
    icon = iconVector(entry.icon)?.let { vector ->
      { GlyphIcon(vector, entry.icon ?: "", null, InlineIconSize, decorative = true) }
    },
    label = { Text(entry.label) },
    secondaryLabel = entry.detail?.let { { Text(it) } },
    onClick = { node.onSelect?.let { model.send(it, entry.id, renderId) } },
  )
}

@Composable
private fun RenderRun(
  run: List<BodyNode>,
  model: RenderModel,
  theme: Map<String, String>,
  renderId: Int?,
) {
  if (run.first() is BodyNode.Chip) {
    ChipFlow(run.filterIsInstance<BodyNode.Chip>(), model, renderId)
  } else {
    RenderNodeContent(run.first(), model, theme, renderId)
  }
}

/**
 * Chips of one run, wrapped onto as many lines as the width needs. A chip is
 * Wear Material CompactChip (developer.android.com/reference/kotlin/androidx/wear/compose/material/CompactChip.composable):
 * primary colors for the selected chip, secondary colors for the others, and the
 * semantic selected state for assistive technology. FlowRow is
 * androidx.compose.foundation.layout.FlowRow, opted into as experimental.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ChipFlow(chips: List<BodyNode.Chip>, model: RenderModel, renderId: Int?) {
  FlowRow(
    modifier = Modifier.fillMaxWidth(),
    horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterHorizontally),
  ) {
    chips.forEach { chip ->
      CompactChip(
        onClick = { model.send(chip.onTap, null, renderId) },
        modifier = Modifier
          .testTag("wear-chip:" + chip.label)
          .semantics { selected = chip.selected },
        colors = if (chip.selected) ChipDefaults.primaryChipColors() else ChipDefaults.secondaryChipColors(),
        // A name this shell does not know leaves the chip without a glyph.
        icon = iconVector(chip.icon)?.let { vector ->
          { GlyphIcon(vector, chip.icon ?: "", null, InlineIconSize, decorative = true) }
        },
        label = { Text(chip.label, maxLines = 1, overflow = TextOverflow.Ellipsis) },
      )
    }
  }
}

/**
 * The slider row: the Wear Material InlineSlider, a bar with a decrease and an
 * increase button (developer.android.com/reference/kotlin/androidx/wear/compose/material/InlineSlider.composable).
 * The Int overload runs over the step index 0..highest, and the value sent is
 * the exact decimal text of the grid value at that index, never a float.
 * Rotary input: not described on the InlineSlider page, so none is added here.
 */
@Composable
private fun SliderRow(
  node: BodyNode.Slider,
  model: RenderModel,
  theme: Map<String, String>,
  renderId: Int?,
) {
  val grid = StepGrid.forSlider(node.min, node.max, node.step)
  val highest = grid.highest ?: 0
  val name = node.label ?: "Slider"
  Column(
    horizontalAlignment = Alignment.CenterHorizontally,
    modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp),
  ) {
    node.label?.let {
      Text(it, style = MaterialTheme.typography.caption2, color = MaterialTheme.colors.onSurfaceVariant)
    }
    if (highest < 1) {
      // A range without a second value cannot be moved.
      Text(StepGrid.display(node.value), style = MaterialTheme.typography.body1)
    } else {
      InlineSlider(
        value = grid.indexOf(node.value),
        onValueChange = { k -> model.send(node.onChange, grid.text(k), renderId) },
        valueProgression = 0..highest,
        decreaseIcon = { Icon(InlineSliderDefaults.Decrease, "Decrease " + name) },
        increaseIcon = { Icon(InlineSliderDefaults.Increase, "Increase " + name) },
        colors = InlineSliderDefaults.colors(
          selectedBarColor = if (node.color == null) MaterialTheme.colors.primary else glanceColor(node.color, theme),
        ),
        modifier = Modifier
          .testTag("wear-slider:" + name)
          .semantics { contentDescription = name + " " + StepGrid.display(node.value) },
      )
    }
  }
}

/**
 * The stepper row, built from inline parts: a decrease Button, the value and an
 * increase Button (Wear Material Button, developer.android.com/reference/kotlin/androidx/wear/compose/material/Button.composable).
 * The full-screen Stepper composable of Wear Compose is a whole-screen control
 * and is not used. A button is disabled at its bound; rotary input is not added.
 */
@Composable
private fun StepperRow(node: BodyNode.Stepper, model: RenderModel, renderId: Int?) {
  val grid = StepGrid.forStepper(node.value, node.min, node.max, node.step)
  val k = grid.indexOf(node.value)
  val name = node.label ?: "Stepper"
  val canDecrease = grid.lowest == null || k > grid.lowest
  val canIncrease = grid.highest == null || k < grid.highest
  Column(
    horizontalAlignment = Alignment.CenterHorizontally,
    modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp),
  ) {
    node.label?.let {
      Text(it, style = MaterialTheme.typography.caption2, color = MaterialTheme.colors.onSurfaceVariant)
    }
    Row(
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.SpaceBetween,
      modifier = Modifier.fillMaxWidth(),
    ) {
      Button(
        onClick = { model.send(node.onChange, grid.text(k - 1), renderId) },
        enabled = canDecrease,
        colors = ButtonDefaults.secondaryButtonColors(),
        modifier = Modifier.size(ButtonDefaults.SmallButtonSize).testTag("wear-stepper-decrease:" + name),
      ) { Icon(InlineSliderDefaults.Decrease, "Decrease " + name) }
      Text(
        text = StepGrid.display(node.value) + (node.unit?.let { " " + it } ?: ""),
        style = MaterialTheme.typography.title3,
        modifier = Modifier.semantics { contentDescription = name + " " + StepGrid.display(node.value) + (node.unit?.let { " " + it } ?: "") },
      )
      Button(
        onClick = { model.send(node.onChange, grid.text(k + 1), renderId) },
        enabled = canIncrease,
        colors = ButtonDefaults.secondaryButtonColors(),
        modifier = Modifier.size(ButtonDefaults.SmallButtonSize).testTag("wear-stepper-increase:" + name),
      ) { Icon(InlineSliderDefaults.Increase, "Increase " + name) }
    }
  }
}

/** Renders one node's content (no lazy-list item wrapper), so cards can nest. */
@Composable
private fun RenderNodeContent(
  node: BodyNode,
  model: RenderModel,
  theme: Map<String, String>,
  renderId: Int?,
) {
  when (node) {
    is BodyNode.Text -> Text(
      text = node.value,
      style = when (node.role) {
        "title" -> MaterialTheme.typography.title3
        "caption" -> MaterialTheme.typography.caption1
        else -> MaterialTheme.typography.body1
      },
      color = glanceColor(node.color, theme),
      textAlign = TextAlign.Center,
      modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
    )
    is BodyNode.Metric -> MetricTile(node, theme)
    is BodyNode.ListView -> Column(Modifier.fillMaxWidth()) {
      node.items.forEach { entry -> ListEntryChip(node, entry, model, renderId) }
    }
    // A full-width chip, Wear's control for an action with a text label, and
    // the counterpart of the full-width watchOS button; Button is the round
    // control for a single icon.
    is BodyNode.Button -> Chip(
      onClick = { model.send(node.onTap, null, renderId) },
      colors = when (node.role) {
        "primary" -> ChipDefaults.primaryChipColors()
        "destructive" -> ChipDefaults.primaryChipColors(
          backgroundColor = glanceColor("critical", theme),
          contentColor = Color.Black,
          iconColor = Color.Black,
        )
        else -> ChipDefaults.secondaryChipColors()
      },
      modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
      // A name this shell does not know leaves the button without a glyph.
      icon = iconVector(node.icon)?.let { vector ->
        { GlyphIcon(vector, node.icon ?: "", null, InlineIconSize, decorative = true) }
      },
      label = {
        Text(
          node.label,
          maxLines = 2,
          overflow = TextOverflow.Ellipsis,
          textAlign = TextAlign.Center,
          modifier = Modifier.fillMaxWidth(),
        )
      },
    )
    is BodyNode.ProgressRing -> ProgressRing(node, theme)
    BodyNode.Spacer -> Spacer(Modifier.height(12.dp))
    is BodyNode.Toggle -> ToggleChip(
      modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp),
      checked = node.value,
      onCheckedChange = { model.send(node.onChange, it.toString(), renderId) },
      label = { Text(node.label) },
      // A real switch (track + thumb) so it reads as a toggle, not a button.
      toggleControl = {
        Box(
          Modifier.width(34.dp).height(20.dp).background(
            if (node.value) MaterialTheme.colors.primary else Color(0x40FFFFFF),
            RoundedCornerShape(10.dp),
          ),
          contentAlignment = if (node.value) Alignment.CenterEnd else Alignment.CenterStart,
        ) {
          Box(Modifier.padding(2.dp).size(16.dp).background(Color.White, CircleShape))
        }
      },
    )
    is BodyNode.Card -> Column(
      horizontalAlignment = Alignment.CenterHorizontally,
      modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp)
        .background(Color(0x14FFFFFF), RoundedCornerShape(18.dp))
        .padding(12.dp),
    ) {
      chipRuns(node.body).forEach { run -> RenderRun(run, model, theme, renderId) }
    }
    is BodyNode.SectionHeader -> Text(
      text = node.label.uppercase(),
      style = MaterialTheme.typography.caption2,
      color = MaterialTheme.colors.onSurfaceVariant,
      modifier = Modifier.fillMaxWidth().padding(top = 10.dp, bottom = 2.dp).semantics { heading() },
    )
    BodyNode.Divider -> Box(
      Modifier.fillMaxWidth().padding(vertical = 8.dp).height(1.dp).background(Color(0x22FFFFFF))
    )
    is BodyNode.Icon -> {
      val vector = iconVector(node.name)
      if (vector == null) {
        Text(
          text = "unsupported: icon " + node.name,
          style = MaterialTheme.typography.caption3,
        )
      } else {
        Box(
          contentAlignment = Alignment.Center,
          modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
        ) {
          GlyphIcon(vector, node.name, glanceColor(node.color, theme), iconSize(node.size))
        }
      }
    }
    is BodyNode.Image -> BundledImage(node)
    is BodyNode.Slider -> SliderRow(node, model, theme, renderId)
    is BodyNode.Stepper -> StepperRow(node, model, renderId)
    is BodyNode.Chip -> ChipFlow(listOf(node), model, renderId)
    is BodyNode.Unknown -> Text(
      text = "unsupported: " + node.type,
      style = MaterialTheme.typography.caption3,
    )
  }
}

/** A labelled value: caption label, large value, small unit — the watch stat tile. */
@Composable
private fun MetricTile(node: BodyNode.Metric, theme: Map<String, String>) {
  Column(
    horizontalAlignment = Alignment.CenterHorizontally,
    // Label, value and unit are read as one item.
    modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp).semantics(mergeDescendants = true) {},
  ) {
    Text(
      text = node.label.uppercase(),
      style = MaterialTheme.typography.caption2,
      color = MaterialTheme.colors.onSurfaceVariant,
    )
    Row(verticalAlignment = Alignment.Bottom) {
      Text(
        text = node.value,
        style = MaterialTheme.typography.display2,
        color = glanceColor(node.color, theme),
      )
      node.unit?.let {
        Text(
          text = " " + it,
          style = MaterialTheme.typography.caption1,
          color = MaterialTheme.colors.onSurfaceVariant,
          modifier = Modifier.padding(bottom = 4.dp),
        )
      }
    }
  }
}

/** A progress ring with its label centered inside, matching the watchOS Gauge. */
@Composable
private fun ProgressRing(node: BodyNode.ProgressRing, theme: Map<String, String>) {
  Box(
    contentAlignment = Alignment.Center,
    // Read as one progress item: the value, and the label when there is one.
    modifier = Modifier.size(74.dp).padding(vertical = 6.dp).semantics(mergeDescendants = true) {
      progressBarRangeInfo = ProgressBarRangeInfo(node.value.toFloat().coerceIn(0f, 1f), 0f..1f)
    },
  ) {
    CircularProgressIndicator(
      progress = node.value.toFloat(),
      modifier = Modifier.fillMaxSize(),
      indicatorColor = glanceColor(node.color, theme),
      trackColor = Color(0x22FFFFFF),
      strokeWidth = 6.dp,
    )
    node.label?.let {
      Text(
        text = it,
        style = MaterialTheme.typography.caption3,
        color = MaterialTheme.colors.onBackground,
        textAlign = TextAlign.Center,
      )
    }
  }
}

@Composable
private fun glanceColor(name: String?, theme: Map<String, String>): Color {
  // An app theme override wins for any semantic name; else the brand default.
  if (name != null) themeColor(theme, name)?.let { return it }
  return when (name) {
    "accent" -> MaterialTheme.colors.primary
    "positive" -> BrandGreen
    "warning" -> Color(0xFFF0BE3C)
    "critical" -> Color(0xFFF0645A)
    "muted" -> MaterialTheme.colors.onSurfaceVariant
    else -> MaterialTheme.colors.onBackground
  }
}
`

/**
 * Envelope format and the cipher interface behind it, with no Android
 * imports so the generated JVM tests run it against a software AES-GCM key.
 *
 * A stored value is Base64 (standard alphabet, no line breaks) of
 * version byte | 12-byte IV | ciphertext followed by the 16-byte GCM tag.
 * The associated data is the version byte followed by the UTF-8 preference
 * key, so a value cannot be moved under another key or relabelled with
 * another version.
 */
export const secureEnvelopeKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import java.util.Base64

/** An IV and the ciphertext (with its tag) produced by one encryption. */
class SealedBytes(val iv: ByteArray, val ciphertext: ByteArray)

/** The cipher operations the envelope needs; the shell implements them with the Android Keystore. */
interface SecureCipher {
  /** Encrypts with a fresh random IV chosen by the cipher, binding \`associatedData\`. */
  fun encrypt(plaintext: ByteArray, associatedData: ByteArray): SealedBytes

  /** Decrypts and authenticates; throws when the data, IV, or associated data do not match. */
  fun decrypt(iv: ByteArray, ciphertext: ByteArray, associatedData: ByteArray): ByteArray
}

/** A stored value that cannot be turned back into text. The message says why. */
class SecureEnvelopeException(message: String, cause: Throwable? = null) : Exception(message, cause)

object SecureEnvelope {
  const val VERSION = 1
  const val IV_SIZE = 12
  const val TAG_SIZE = 16

  fun associatedData(key: String): ByteArray = byteArrayOf(VERSION.toByte()) + key.toByteArray(Charsets.UTF_8)

  fun seal(cipher: SecureCipher, key: String, value: String): String {
    val sealed = cipher.encrypt(value.toByteArray(Charsets.UTF_8), associatedData(key))
    if (sealed.iv.size != IV_SIZE) {
      throw SecureEnvelopeException("the cipher returned an IV of \${sealed.iv.size} bytes, expected $IV_SIZE")
    }
    val bytes = byteArrayOf(VERSION.toByte()) + sealed.iv + sealed.ciphertext
    return Base64.getEncoder().encodeToString(bytes)
  }

  fun open(cipher: SecureCipher, key: String, encoded: String): String {
    val bytes = try {
      Base64.getDecoder().decode(encoded)
    } catch (e: IllegalArgumentException) {
      throw SecureEnvelopeException("the stored value is not valid Base64", e)
    }
    if (bytes.size < 1 + IV_SIZE + TAG_SIZE) {
      throw SecureEnvelopeException("the stored value is too short (\${bytes.size} bytes)")
    }
    if (bytes[0].toInt() != VERSION) {
      throw SecureEnvelopeException("the stored value has unsupported version \${bytes[0].toInt() and 0xff}")
    }
    val iv = bytes.copyOfRange(1, 1 + IV_SIZE)
    val ciphertext = bytes.copyOfRange(1 + IV_SIZE, bytes.size)
    val plain = try {
      cipher.decrypt(iv, ciphertext, associatedData(key))
    } catch (e: Exception) {
      throw SecureEnvelopeException(
        "decryption failed (the key may have been lost, for example after a restore, or the value was modified)",
        e,
      )
    }
    return String(plain, Charsets.UTF_8)
  }
}
`

/**
 * The Android Keystore side of the SecureStorage plugin: one AES-256-GCM key
 * under a fixed alias, generated on first use and never exportable
 * (developer.android.com/privacy-and-security/keystore). Needs a device.
 */
export const keystoreCipherKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class KeystoreCipher(private val alias: String = KEY_ALIAS) : SecureCipher {

  private fun keyStore(): KeyStore = KeyStore.getInstance(PROVIDER).apply { load(null) }

  private fun existingKey(): SecretKey? = keyStore().getKey(alias, null) as SecretKey?

  private fun createKey(): SecretKey {
    val spec = KeyGenParameterSpec.Builder(
      alias,
      KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
    )
      .setKeySize(256)
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      // The keystore chooses every IV; a caller-supplied IV is rejected.
      .setRandomizedEncryptionRequired(true)
      .build()
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER)
    generator.init(spec)
    return generator.generateKey()
  }

  @Synchronized
  override fun encrypt(plaintext: ByteArray, associatedData: ByteArray): SealedBytes {
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.ENCRYPT_MODE, existingKey() ?: createKey())
    cipher.updateAAD(associatedData)
    val ciphertext = cipher.doFinal(plaintext)
    return SealedBytes(cipher.iv, ciphertext)
  }

  override fun decrypt(iv: ByteArray, ciphertext: ByteArray, associatedData: ByteArray): ByteArray {
    // Never create a key here: a new key cannot open values sealed by a lost one.
    val key = existingKey() ?: throw java.security.KeyStoreException("the keystore has no key under alias $alias")
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(SecureEnvelope.TAG_SIZE * 8, iv))
    cipher.updateAAD(associatedData)
    return cipher.doFinal(ciphertext)
  }

  companion object {
    const val PROVIDER = "AndroidKeyStore"
    const val KEY_ALIAS = "wearjs.secure-storage.v1"
    private const val TRANSFORMATION = "AES/GCM/NoPadding"
  }
}
`

/**
 * The snapshot a JS app saved for a relaunch: the decisions (age, version and
 * build, malformed content) and the file handling. No Android class is used,
 * so \`WearSnapshotTest\` runs them on the JVM.
 */
export const wearSnapshotKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption

/**
 * The decisions about a snapshot the JS app saved for a relaunch. Nothing here
 * touches an Android class, so the decisions run in local JVM tests.
 */
object WearSnapshot {
  /** The layout of the file; a different value is not read. */
  const val LAYOUT_VERSION = 1

  /** A file larger than this is not read (the app saves at most 256 kB). */
  const val MAX_FILE_BYTES = 300_000L

  /** The most navigation levels whose scroll positions are kept. */
  const val MAX_SCROLL_LEVELS = 64

  /** The file's content: the snapshot with the time, the app's version and build, and the scroll positions. */
  fun encode(
    snapshot: String,
    maxAgeSeconds: Double,
    nowMillis: Long,
    version: String,
    build: String,
    scroll: List<ScrollPosition?> = emptyList(),
  ): String? {
    if (snapshot.isEmpty() || !(maxAgeSeconds > 0) || maxAgeSeconds.isInfinite()) return null
    val positions = JSONArray()
    for (position in scroll.take(MAX_SCROLL_LEVELS)) {
      if (position == null) {
        positions.put(JSONObject.NULL)
      } else {
        positions.put(JSONArray().put(position.index).put(position.offset))
      }
    }
    return JSONObject()
      .put("v", LAYOUT_VERSION)
      .put("savedAt", nowMillis)
      .put("maxAgeSeconds", maxAgeSeconds)
      .put("version", version)
      .put("build", build)
      .put("snapshot", snapshot)
      .put("scroll", positions)
      .toString()
  }

  /**
   * The snapshot and its scroll positions when the file is readable, no older
   * than its window, not from the future, and written by this version and
   * build; otherwise null. Positions that cannot be read are dropped on their
   * own: the snapshot is still returned.
   */
  fun acceptRestored(text: String, nowMillis: Long, version: String, build: String): Restored? {
    return try {
      val envelope = JSONObject(text)
      if (envelope.getInt("v") != LAYOUT_VERSION) return null
      if (envelope.getString("version") != version || envelope.getString("build") != build) return null
      val maxAgeSeconds = envelope.getDouble("maxAgeSeconds")
      val snapshot = envelope.getString("snapshot")
      if (snapshot.isEmpty() || !(maxAgeSeconds > 0) || maxAgeSeconds.isInfinite()) return null
      val ageMillis = nowMillis - envelope.getLong("savedAt")
      if (ageMillis >= 0 && ageMillis <= maxAgeSeconds * 1000) Restored(snapshot, readScroll(envelope)) else null
    } catch (error: Exception) {
      null
    }
  }

  /** The snapshot text alone; see [acceptRestored]. */
  fun accept(text: String, nowMillis: Long, version: String, build: String): String? =
    acceptRestored(text, nowMillis, version, build)?.snapshot

  /**
   * The positions of the envelope: one entry per level, [index, offset] or
   * null. A file without them (written by an earlier shell), a field of
   * another shape, or too many levels gives none; one malformed entry is
   * unknown on its own.
   */
  private fun readScroll(envelope: JSONObject): List<ScrollPosition?> {
    return try {
      val array = envelope.optJSONArray("scroll") ?: return emptyList()
      if (array.length() > MAX_SCROLL_LEVELS) return emptyList()
      (0 until array.length()).map { level ->
        val pair = array.optJSONArray(level)
        val index = (pair?.opt(0) as? Number)?.toDouble()
        val offset = (pair?.opt(1) as? Number)?.toDouble()
        if (pair == null || pair.length() != 2 || index == null || offset == null) null
        else if (index < 0 || index != Math.floor(index) || index > Int.MAX_VALUE) null
        else if (offset != Math.floor(offset) || Math.abs(offset) > MAX_SCROLL_OFFSET) null
        else ScrollPosition(index.toInt(), offset.toInt())
      }
    } catch (error: Exception) {
      emptyList()
    }
  }

  private const val MAX_SCROLL_OFFSET = 1_000_000.0

  /**
   * The script that defines __WEAR_RESTORE__ from the snapshot text. The text
   * travels as a string literal and is parsed inside try, so malformed content
   * defines nothing and is never run as code.
   */
  fun restoreScript(text: String): String {
    val quoted = JSONObject.quote(text).replace("\\u2028", "\\\\u2028").replace("\\u2029", "\\\\u2029")
    return "try { globalThis.__WEAR_RESTORE__ = JSON.parse(" + quoted + ") } catch (e) {}"
  }
}

/** What a readable, current file holds: the script's snapshot and, per navigation level, its scroll position. */
data class Restored(val snapshot: String, val scroll: List<ScrollPosition?>)

/**
 * Where a list was scrolled to: the item closest to the centre of the screen
 * (an index among the list's items) and its offset, as
 * ScalingLazyListState.centerItemIndex and centerItemScrollOffset report them.
 */
data class ScrollPosition(val index: Int, val offset: Int)

/**
 * The scroll position of each navigation level. The UI records into it as a
 * list scrolls, the engine thread reads it when a snapshot is saved, and a
 * restored launch fills it from the file; it is a plain object, so recording a
 * position never recomposes anything.
 */
class WearScrollStore {
  private val recorded = HashMap<Int, ScrollPosition>()
  private val restored = HashMap<Int, ScrollPosition>()

  @Synchronized
  fun record(level: Int, position: ScrollPosition) {
    recorded[level] = position
  }

  /** Takes the positions of a restored launch, one per level (null: none). */
  @Synchronized
  fun restore(positions: List<ScrollPosition?>) {
    restored.clear()
    positions.forEachIndexed { level, position -> if (position != null) restored[level] = position }
  }

  /**
   * The saved position of a level, once: a later call returns null. A position
   * whose item the list no longer has ([itemCount] items now) is dropped, and
   * the list starts at the top.
   */
  @Synchronized
  fun take(level: Int, itemCount: Int): ScrollPosition? {
    val position = restored.remove(level) ?: return null
    return if (position.index < itemCount) position else null
  }

  /** Levels above [levelsAbove] were popped: their positions are gone. */
  @Synchronized
  fun forget(levelsAbove: Int) {
    recorded.keys.removeAll { it > levelsAbove }
    restored.keys.removeAll { it > levelsAbove }
  }

  /**
   * One entry per level up to the highest known, null where unknown. A saved
   * position that has not been applied yet is kept as it was.
   */
  @Synchronized
  fun positions(): List<ScrollPosition?> {
    val highest = (recorded.keys + restored.keys).maxOrNull() ?: return emptyList()
    return (0..minOf(highest, WearSnapshot.MAX_SCROLL_LEVELS - 1)).map { restored[it] ?: recorded[it] }
  }
}

/**
 * The snapshot file: one file, written atomically and read once. The shell
 * puts it in the directory that is not backed up or transferred to another
 * device. [clock] gives the time in milliseconds and [log] receives what went
 * wrong; both are injected so tests need no Android classes.
 */
class WearSnapshotFile(
  private val file: File,
  private val clock: () -> Long,
  private val log: (String) -> Unit,
) {
  /** Replaces the file in one step, so a reader sees the old or the new content. */
  fun save(
    snapshot: String,
    maxAgeSeconds: Double,
    version: String,
    build: String,
    scroll: List<ScrollPosition?> = emptyList(),
  ): Boolean {
    val content = WearSnapshot.encode(snapshot, maxAgeSeconds, clock(), version, build, scroll) ?: return false
    return try {
      val directory = file.parentFile ?: return false
      directory.mkdirs()
      val temporary = File(directory, file.name + ".tmp")
      temporary.writeText(content, Charsets.UTF_8)
      Files.move(temporary.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE)
      true
    } catch (error: Exception) {
      log("could not write the snapshot: " + error.message)
      false
    }
  }

  /**
   * Reads the file and deletes it, whatever it holds, so a snapshot that makes
   * the app fail cannot do so twice. Returns the snapshot and its positions when it fits.
   */
  fun takeRestored(version: String, build: String): Restored? {
    if (!file.exists()) return null
    val text = try {
      if (file.length() > WearSnapshot.MAX_FILE_BYTES) null else file.readText(Charsets.UTF_8)
    } catch (error: Exception) {
      log("could not read the snapshot: " + error.message)
      null
    }
    remove()
    if (text == null) return null
    val restored = WearSnapshot.acceptRestored(text, clock(), version, build)
    if (restored == null) log("the saved snapshot was not used")
    return restored
  }

  /** The snapshot text alone; see [takeRestored]. */
  fun take(version: String, build: String): String? = takeRestored(version, build)?.snapshot

  fun remove() {
    try {
      file.delete()
      File(file.parentFile, file.name + ".tmp").delete()
    } catch (error: Exception) {
      log("could not remove the snapshot: " + error.message)
    }
  }
}
`
