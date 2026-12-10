package wearjs.shell

import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import androidx.core.content.pm.PackageInfoCompat
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.CountDownLatch
import java.util.concurrent.SynchronousQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong

/** The platform name a NOT_IMPLEMENTED answer of this shell gives. */
private const val WEAR_PLATFORM = "wearos"

/** Redirect statuses followed manually so every hop is checked against the network policy. */
private val REDIRECT_STATUSES = setOf(301, 302, 303, 307, 308)
private const val MAX_REDIRECTS = 5

/** Why [host] must not be reached under network.allow, or null. Sign-in checks its provider with it. */
internal fun wearAllowListViolation(host: String): String? =
  if (wearHostAllowed(host, WearGenerated.NETWORK_ALLOW)) null else "host ${host.lowercase()} is not in network.allow"

/**
 * The arguments of `__wearNativeEvent` that tell the script its phase. The
 * phase is one of three names of the shell, so the JSON text needs no quoting.
 */
internal fun wearLifecycleEvent(phase: String): List<WearArg> =
  listOf(WearArg.Str("Ui"), WearArg.Str("lifecycle"), WearArg.Str("{\"phase\":\"$phase\"}"))

/**
 * The arguments of `__wearNativeEvent` that tell the script the screen dimmed
 * ([dimmed] with its details) or came back on (null). Wear OS draws the dimmed
 * screen about once a minute (developer.android.com/training/wearables/always-on),
 * so `updates` is always "minute"; the JSON text holds only fixed names and booleans.
 */
internal fun wearDisplayEvent(dimmed: WearDimmed?): List<WearArg> =
  listOf(
    WearArg.Str("Ui"),
    WearArg.Str("display"),
    WearArg.Str(
      if (dimmed == null) {
        "{\"state\":\"on\"}"
      } else {
        "{\"state\":\"dimmed\",\"updates\":\"minute\",\"burnIn\":${dimmed.burnIn},\"lowBit\":${dimmed.lowBit}}"
      },
    ),
  )

/**
 * The JavaScript runtime for the wear.js Wear OS shell. All JS runs on one
 * dedicated thread, the engine thread, which every entry into the engine
 * uses; host operations are multiplexed through the single
 * __wearHost(op, payloads…) funnel that bootstrap.js uses, mirroring the
 * watchOS shell. The shell enters the script only to evaluate a whole script
 * file (bootstrap.js, the transport script, the app bundle) or to call one of
 * its global functions with argument values; no script text is built from
 * data. The engine is the project's choice (WearEngine.kt, wearos.engine in
 * wear.config.json); this file is the same for each.
 */
class WearRuntime(private val appContext: Context, internal val model: RenderModel) {

  /** The engine thread, a looper thread with the stack the engine asks for (ENGINE_STACK_BYTES). */
  private val jsLooper: Looper = run {
    val ready = SynchronousQueue<Looper>()
    Thread(null, {
      Looper.prepare()
      ready.put(Looper.myLooper()!!)
      Looper.loop()
    }, "wear-js", ENGINE_STACK_BYTES).start()
    ready.take()
  }
  // Internal, not private: the debug source set restarts the script from outside this file.
  internal val jsHandler = Handler(jsLooper)
  internal val mainHandler = Handler(Looper.getMainLooper())
  /** A debuggable (debug) build: script console output and error text reach logcat only then. */
  private val debuggable =
    (appContext.applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0
  /** Engine thread only, from [newScope] on: the engine of the running script. */
  private val engine = WearScriptEngine(
    { op, payloads -> handleHost(op, payloads) },
    { report -> reportUnhandledRejection(report) },
  )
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
    // The measure build samples the engine's own heap through this; the
    // other builds keep nothing.
    if (engine.hasOwnHeap) {
      WearMeasure.engineMemory { engineMemoryUsed() }
      shutdownHooks.add { WearMeasure.engineMemory(null) }
    }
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
            val received = WearMeasure.renderReceived()
            // Acknowledged once the payload is applied, as on watchOS, so the
            // time the script sees for Ui.render means the same as on watchOS.
            wearApplyOnMain(
              post = { task -> mainHandler.post { task() } },
              current = { renderer == generation },
              apply = {
                model.update(payload)
                firstRenderApplied()
                WearMeasure.renderApplied(received)
              },
              acknowledge = { complete(WearResult.ok) },
            )
          } else {
            complete(WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "invalid render payload"))
          }
        }
        "saveSnapshot" -> saveSnapshot(argsJson, complete)
        "seedLevels" -> seedLevels(argsJson, complete)
        // The held open request, handed over once; no data when none is held.
        "takeOpen" -> complete(WearOpen.take()?.let { WearResult.json(it) } ?: WearResult.ok)
        else -> complete(WearResult.fail(WearErrorCode.NOT_IMPLEMENTED, "Ui.$method is not supported"))
      }
    }
    // The open request an intent for the activity carries (WearOpen). A
    // request is held for this runtime from here on, and offered at start.
    WearOpen.claim(this)
    onIntent { _, intent, fresh -> WearOpen.read(appContext, intent, fresh) }
    // The enabled plugins, from the generated registry (WearPlugins.kt).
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

  /**
   * Ui.seedLevels: the payloads of the screens below the top one, before the
   * first render of a restored stack or of one an open request made, or after
   * it, when a request replaced the stack. `scroll: "drop"`: the stack
   * replaced the restored one, and the restored scroll positions above the
   * root are dropped. `levels` may be empty.
   */
  private fun seedLevels(argsJson: String, complete: WearCompletion) {
    var drop = false
    val levels = try {
      val args = JSONObject(argsJson)
      drop = args.optString("scroll") == "drop"
      val array = args.getJSONArray("levels")
      (0 until array.length()).map { RenderPayload.parse(array.getJSONObject(it).toString()) }
    } catch (error: Exception) {
      null
    }
    if (levels == null || levels.any { it == null }) {
      complete(WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "invalid levels"))
      return
    }
    val owner = generation
    mainHandler.post {
      if (owner == generation) {
        if (drop) model.scroll.dropRestored(0)
        model.seed(levels.filterNotNull())
      }
    }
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
    for (hook in phaseHooks) hook(phase)
    jsHandler.post {
      tellPhase(phase)
      if (phase == "active") snapshots.remove()
    }
  }

  /**
   * Engine thread only: the phase the script was told last. A development
   * reload tells the new script the same phase, as a launch tells it one.
   */
  internal var lastPhase: String? = null

  /**
   * Main thread only: whether the always-on screen is dimmed (MainActivity's
   * ambient callbacks, or the development channel). While it is, the phase is
   * "inactive" although the activity stays resumed.
   */
  val dimmed: Boolean
    get() = model.dimmed.value != null

  /**
   * Main thread only. The screen dimmed while the app stays in front: the
   * renderer draws the dimmed screen in the same frame and holds later renders
   * until the next ambient update; the script hears the display event, then
   * the phase "inactive" (its onDim, then its onPause).
   */
  fun enterDimmed(details: WearDimmed) {
    if (model.dimmed.value != null) return
    model.dimmed.value = details
    // The renders the script makes for the display event and the phase (its
    // onDim and onPause) are drawn at once; they reach the main thread before
    // the job that holds the later ones.
    val generation = model.passRenders()
    reportDisplay(details)
    reportPhase("inactive")
    jsHandler.post { mainHandler.post { model.holdRenders(generation) } }
  }

  /** Main thread only. The system updates the dimmed screen: the latest render is drawn. */
  fun updateDimmed() {
    model.drawHeld()
  }

  /**
   * Main thread only. The screen is on again: the latest render is drawn, the
   * script hears the display event, then the phase "active" when the activity
   * is resumed ([resumed]); otherwise onResume reports it.
   */
  fun exitDimmed(resumed: Boolean) {
    if (model.dimmed.value == null) return
    model.dimmed.value = null
    model.drawHeld()
    reportDisplay(null)
    if (resumed) reportPhase("active")
  }

  /**
   * Main thread only. The activity is resumed: what it tells the script
   * ([wearResumeStep]). [systemAmbient] is the observer's ambient state, null
   * when the activity observes none.
   */
  fun resumed(systemAmbient: Boolean?) {
    when (wearResumeStep(dimmed, systemDimmed, systemAmbient)) {
      WearResumeStep.ACTIVE -> reportPhase("active")
      WearResumeStep.WAKE -> {
        systemDimmed = false
        exitDimmed(resumed = true)
      }
      WearResumeStep.STAY_DIMMED -> Unit
    }
  }

  /** Main thread only: whether the system's ambient mode dimmed the screen (not the development channel). */
  var systemDimmed = false

  /** The display event in one job on the engine thread, ahead of the phase reported after it. */
  private fun reportDisplay(dimmed: WearDimmed?) {
    jsHandler.post { tellDisplay(dimmed) }
  }

  /**
   * Engine thread only: the dimmed screen the script was told of last, or null
   * when the screen is on. A development reload tells the new script before
   * its phase.
   */
  internal var lastDisplay: WearDimmed? = null

  /** Engine thread only. Hands the display state to the script as a Ui display event and remembers it. */
  internal fun tellDisplay(dimmed: WearDimmed?) {
    lastDisplay = dimmed
    callOnJsThread("__wearNativeEvent", wearDisplayEvent(dimmed))
  }

  /** Engine thread only. Hands [phase] to the script as a Ui lifecycle event and remembers it. */
  internal fun tellPhase(phase: String) {
    lastPhase = phase
    callOnJsThread("__wearNativeEvent", wearLifecycleEvent(phase))
  }

  /** Main thread only: whether this process has drawn a render yet. */
  private var firstRenderLogged = false

  /**
   * Set by MainActivity: runs once, when the first render has been handed to
   * Compose (the activity reports that it is fully drawn). Cleared on shutdown.
   */
  @Volatile internal var onFirstRender: (() -> Unit)? = null

  /**
   * A render was applied. The first one logs, in a debuggable build, how long
   * after the process started it was handed to Compose, and runs [onFirstRender].
   */
  private fun firstRenderApplied() {
    if (firstRenderLogged) return
    firstRenderLogged = true
    val elapsed = android.os.SystemClock.uptimeMillis() - android.os.Process.getStartUptimeMillis()
    WearLogPolicy.firstRender(debuggable, elapsed)?.let { android.util.Log.i("wear", it) }
    onFirstRender?.invoke()
  }

  /** The application id, which a development channel reports as the app's identity. */
  val applicationId: String get() = appContext.packageName

  /** Hand commands (a JSON array) from the development channel to JavaScript on the engine thread. */
  fun deliverDevCommand(json: String) {
    callGlobal("__wearDevtoolsCommand", listOf(WearArg.Str(json)))
  }

  /**
   * Engine thread only. Gives the script a new global scope, with the host
   * funnel and nothing of the script before it (WearScriptEngine.reset). A
   * new scope belongs to a new script, which has reported no protocol
   * mismatch yet.
   */
  internal fun newScope() {
    engine.reset()
    incompatible = false
  }

  /**
   * The bytes the engine's own heap uses, read on the engine thread, or -1:
   * an engine without a heap of its own (Rhino, whose objects are in the Java
   * heap), a build that does not measure, an engine thread that has ended, or
   * no reading within two seconds.
   * The caller waits while the engine thread finishes the entry it runs.
   */
  private fun engineMemoryUsed(): Long {
    if (!engine.hasOwnHeap) return -1L
    if (Looper.myLooper() == jsLooper) return engine.memoryUsed()
    val bytes = AtomicLong(-1L)
    val done = CountDownLatch(1)
    val posted = jsHandler.post {
      bytes.set(engine.memoryUsed())
      done.countDown()
    }
    if (!posted) return -1L
    done.await(2, TimeUnit.SECONDS)
    return bytes.get()
  }

  fun start() {
    jsHandler.post {
      newScope()
      evaluateAsset("bootstrap.js")
      WearMeasure.milestone("bootstrap")
      // Created on the engine thread, before the app runs, so every command
      // queued afterwards runs after this block. The channel is null in release
      // builds and in debug builds started without a channel file, which only
      // the development machine writes (adb run-as) into the app's private storage.
      val channel = WearDevChannel.start(this@WearRuntime, appContext.noBackupFilesDir)
      devChannel = channel
      if (channel != null) {
        evaluateOnJsThread(WearDevChannel.TRANSPORT_SCRIPT, "devchannel.js")
      }
      offerSnapshot()
      offerOpen()
      if (!evaluateAsset("app/app.js")) {
        android.util.Log.w("wear", "no app/app.js asset — run \"wear sync\"")
      }
      WearMeasure.milestone("bundle")
    }
  }

  /**
   * Engine thread only, after bootstrap.js and before the app script: offers
   * the script about to run the snapshot the app saved when it left the
   * front, as a string value. It is read once: the file is gone after this.
   */
  internal fun offerSnapshot() {
    val (version, build) = appVersionAndBuild()
    snapshots.takeRestored(version, build)?.let {
      // The positions are in place before any render of the script.
      model.scroll.restore(it.scroll)
      callOnJsThread("__wearRestore", listOf(WearArg.Str(it.snapshot)))
    }
  }

  /**
   * Engine thread only, after [offerSnapshot] and before the app script:
   * offers the script about to run the open request WearOpen holds for it, as
   * a string value that bootstrap.js keeps for the script. In the same step
   * this runtime becomes the one WearOpen tells of a request submitted later
   * (an intent while the activity runs): the script hears the Ui event `open`
   * and takes the request with Ui.takeOpen. An event sent while the app
   * script loads waits behind it on this thread, and the script asks once
   * after its first render anyway. A request an intent carried in onCreate
   * is held before this point, so it is offered here.
   */
  internal fun offerOpen() {
    val request = WearOpen.offer(this) {
      emitPluginEvent("Ui", "open", "{}")
    }
    request?.let { callOnJsThread("__wearOpen", listOf(WearArg.Str(it))) }
  }

  /**
   * Ends this runtime when its activity is destroyed. The activity declares the
   * configuration changes it handles itself (AndroidManifest.xml), so that is
   * when it finishes or the system reclaims it, not on a rotation or a font
   * change. Every process-wide hook this runtime set is cleared, so nothing
   * outside keeps it, or the activity, alive.
   */
  fun shutdown(discardSnapshot: Boolean = false) {
    // A request submitted from now on waits for the next activity's runtime.
    WearOpen.detach(this)
    model.forgetHeld()
    devChannel?.stop()
    for (hook in shutdownHooks) hook()
    activity = null
    permissionPrompt = null
    onFirstRender = null

    jsHandler.post {
      if (discardSnapshot) snapshots.remove()
      engine.close()
    }
    jsLooper.quitSafely()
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
  internal fun evaluateOnJsThread(code: String, filename: String, context: String? = null): String? =
    enter(filename, context) { engine.evaluate(code, filename) }

  /**
   * Engine thread only. Calls the script's global function [name] with
   * [args]; a name that is not a function is skipped. Returns the error
   * message when the call failed, otherwise null.
   */
  internal fun callOnJsThread(name: String, args: List<WearArg>): String? =
    enter(name) { engine.call(name, args) }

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
   * [context] names the entry in the error event of a debuggable build.
   */
  private fun enter(label: String, context: String? = null, body: () -> String?): String? {
    if (entering) {
      waitingEntries.addLast { runEntry(label, context, body) }
      return null
    }
    val error = runEntry(label, context, body)
    while (true) {
      val next = waitingEntries.removeFirstOrNull() ?: break
      next()
    }
    return error
  }

  /**
   * One entry: [body] and the report of its error. [entering] is true for its
   * whole length. A debuggable build also sends the error to the developer
   * tools as an `error` event, whose context is [context], or the entry's label.
   */
  private fun runEntry(label: String, context: String?, body: () -> String?): String? {
    entering = true
    val error = try {
      body()
    } finally {
      entering = false
    }
    if (error != null) {
      android.util.Log.e("wear", WearLogPolicy.error(debuggable, label, error))
      // After a protocol mismatch the shell's event of the mismatch stands for
      // the error the script throws because of it (handleIncompatible).
      if (debuggable && !incompatible) postErrorEvent(context ?: "uncaught error in $label", error)
    }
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
    WearMeasure.actionSent()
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
      // An open request of a test run on a device session, submitted as a
      // shell's source submits one; only while a development channel exists.
      "devchannel.open" -> if (devChannel != null) WearOpen.submitRaw(payload)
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
