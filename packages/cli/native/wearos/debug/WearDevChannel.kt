package wearjs.shell

import android.os.Build
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.ArrayDeque
import java.util.Collections
import java.util.UUID
import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/*
 * Debug builds only (app/src/debug). Carries the developer-tools events of the
 * app to the dev server and the server's commands back over the device routes
 * of the server: hello, event batches, and a long poll for commands. The
 * release source set holds a stand-in with the same entry points.
 */

/**
 * Where the dev server is and who this app is; read from the channel file the
 * development machine writes into the app's no-backup directory with
 * `adb shell run-as`, which only works for a debuggable build. Launch intents
 * carry no channel settings: any app on the watch can start the launcher activity.
 */
data class DevChannelConfig(val server: String, val token: String, val clientId: String) {
  companion object {
    const val FILE_NAME = "__WEAR_TOKEN_DEV_CONFIG_FILE__"
    const val MAX_FILE_BYTES = __WEAR_TOKEN_MAX_DEV_CONFIG_BYTES__

    /**
     * Reads the channel file in [directory] and deletes it, so the settings
     * serve this start only. Null when there is no file, or it is too large or
     * not a channel.
     */
    fun take(
      directory: File,
      newId: () -> String = { UUID.randomUUID().toString() },
    ): DevChannelConfig? {
      val file = File(directory, FILE_NAME)
      if (!file.isFile) return null
      val text = try {
        if (file.length() > MAX_FILE_BYTES) null else file.readText()
      } catch (error: IOException) {
        null
      }
      file.delete()
      return text?.let { parse(it, newId) }
    }

    /** The settings of a channel file: `key=value` lines (server, token, client). */
    fun parse(text: String, newId: () -> String = { UUID.randomUUID().toString() }): DevChannelConfig? {
      val values = HashMap<String, String>()
      for (line in text.lineSequence()) {
        val at = line.indexOf('=')
        if (at > 0) values[line.substring(0, at).trim()] = line.substring(at + 1).trim()
      }
      return from(values["__WEAR_TOKEN_DEV_CONFIG_KEY_SERVER__"], values["__WEAR_TOKEN_DEV_CONFIG_KEY_TOKEN__"], values["__WEAR_TOKEN_DEV_CONFIG_KEY_CLIENT__"], newId)
    }

    /** Null unless the server (an http or https URL) and the token are present. */
    fun from(
      server: String?,
      token: String?,
      client: String?,
      newId: () -> String = { UUID.randomUUID().toString() },
    ): DevChannelConfig? {
      if (server.isNullOrBlank() || token.isNullOrBlank()) return null
      val base = server.trim()
      val scheme = base.lowercase()
      if (!scheme.startsWith("http://") && !scheme.startsWith("https://")) return null
      val id = if (client.isNullOrBlank()) newId() else client.trim()
      return DevChannelConfig(base.trimEnd('/'), token.trim(), id)
    }
  }
}

/** Routes and bodies of the dev server's device protocol. */
object DevProtocol {
  const val POLL_SECONDS = 25
  const val HELLO = "/__wear/device/hello"
  const val EVENTS = "/__wear/device/events"
  const val COMMANDS = "/__wear/device/commands"
  const val BUNDLE = "__WEAR_TOKEN_BUNDLE_ROUTE__"
  const val BUNDLE_ID_HEADER = "__WEAR_TOKEN_BUNDLE_ID_HEADER__"
  /** The largest script, and the largest response, a development build reads. */
  const val MAX_BUNDLE_BYTES = __WEAR_TOKEN_MAX_BUNDLE_BYTES__

  /** The token comes first, then the other parameters; every value is percent-encoded. */
  fun url(server: String, route: String, token: String, params: List<Pair<String, String>> = emptyList()): String {
    val query = (listOf("token" to token) + params).joinToString("&") { (name, value) ->
      URLEncoder.encode(name, "UTF-8") + "=" + URLEncoder.encode(value, "UTF-8")
    }
    return server.trimEnd('/') + route + "?" + query
  }

  /**
   * [bundle] is the id of the build the running script was loaded from by a
   * reload; it is left out while the app runs its built-in bundle. The server
   * uses it to bring a session that connects with an older script up to date.
   * `shell` is the fingerprint of the native project this build was made from;
   * the server reloads a script only into an app whose fingerprint matches.
   */
  fun helloBody(clientId: String, appId: String, name: String, bundle: String? = null): String {
    val body = JSONObject()
      .put("clientId", clientId)
      .put("platform", "wearos")
      .put("appId", appId)
      .put("name", name)
      .put("protocolVersion", WearGenerated.DEVTOOLS_VERSION)
      .put("shell", WEAR_SHELL_FINGERPRINT)
    if (bundle != null) body.put("bundle", bundle)
    return body.toString()
  }

  /** The session id of a hello answer, or null when the answer is not one. */
  fun parseSessionId(body: String): String? {
    val id = try { JSONObject(body).optString("sessionId", "") } catch (error: Exception) { "" }
    return if (id.isEmpty()) null else id
  }

  /** The commands of a poll answer as one JSON array, or null when there are none. */
  fun parseCommands(body: String): String? {
    return try {
      val commands = JSONArray(body)
      if (commands.length() == 0) null else commands.toString()
    } catch (error: Exception) {
      null
    }
  }
}

/** One part of a commands answer, in the order the server sent it. */
sealed class DevItem {
  /** Consecutive protocol commands, as one JSON array for JavaScript. */
  data class Commands(val json: String) : DevItem()

  /**
   * An instruction to load the named device build. With [keepSnapshot] (the
   * reload of a test run) the snapshot the app saved for a relaunch stays
   * where it is and none is offered to the new script.
   */
  data class Reload(val bundle: String, val keepSnapshot: Boolean = false) : DevItem()

  /**
   * An instruction to dim the screen as the always-on display does, or to turn
   * it on again ([dimmed] false), for tools and tests that cannot lower a
   * wrist: the renderer draws the dimmed screen and the script hears the
   * display event and the phase.
   */
  data class Display(val dimmed: Boolean) : DevItem()

  /** An instruction this build does not act on. */
  data class Ignored(val reason: String) : DevItem()
}

/** Splitting of a commands answer into protocol commands and channel instructions. */
object DevItems {
  private val ID = Regex("^[A-Za-z0-9_-]{1,32}$")

  fun isBundleId(id: String): Boolean = ID.matches(id)

  /**
   * An item with a channel key is an instruction for the channel, anything
   * else a command for JavaScript. Order is kept: commands on either side of
   * an instruction stay on either side of it. An answer that is not a JSON
   * array has no items.
   */
  fun parse(body: String): List<DevItem> {
    val array = try { JSONArray(body) } catch (error: Exception) { return emptyList() }
    val items = ArrayList<DevItem>()
    var run = JSONArray()
    fun closeRun() {
      if (run.length() > 0) items.add(DevItem.Commands(run.toString()))
      run = JSONArray()
    }
    for (index in 0 until array.length()) {
      val item = array.opt(index)
      if (item is JSONObject && item.has("channel")) {
        closeRun()
        val channel = item.optString("channel", "")
        val bundle = item.optString("bundle", "")
        val state = item.optString("state", "")
        items.add(
          when {
            channel == "display" && (state == "dimmed" || state == "on") -> DevItem.Display(state == "dimmed")
            channel == "display" -> DevItem.Ignored("display without a state of dimmed or on")
            channel != "reload" -> DevItem.Ignored("unknown instruction")
            !isBundleId(bundle) -> DevItem.Ignored("reload without a valid bundle id")
            else -> DevItem.Reload(bundle, item.optBoolean("keepSnapshot", false))
          },
        )
      } else if (item != null) {
        run.put(item)
      }
    }
    closeRun()
    return items
  }
}

/** Waiting time before a retry: 1 s, doubling to 15 s, back to 1 s after a success. */
class DevBackoff(private val initialMs: Long = 1_000, private val maxMs: Long = 15_000) {
  private var nextMs = initialMs

  fun next(): Long {
    val current = nextMs
    nextMs = minOf(nextMs * 2, maxMs)
    return current
  }

  fun reset() {
    nextMs = initialMs
  }
}

/**
 * The failed requests in a row one loop of the channel takes before the
 * channel gives up: with the back-off of 1 s doubling to 15 s, eight failures
 * span about a minute of waiting. A success starts the count again.
 */
class DevFailures(private val limit: Int = MAX_FAILURES) {
  private var count = 0

  /** Counts a failed request; true when it is the last one the budget allows. */
  fun fail(): Boolean {
    count++
    return count >= limit
  }

  fun reset() {
    count = 0
  }

  companion object {
    const val MAX_FAILURES = 8
  }
}

/** Event batches waiting to be sent; the oldest are dropped beyond the capacity. */
class DevOutbox(private val capacity: Int) {
  private val items = ArrayDeque<String>()

  /** Returns how many older batches were dropped to make room. */
  fun add(json: String): Int {
    items.addLast(json)
    var dropped = 0
    while (items.size > capacity) {
      items.pollFirst()
      dropped++
    }
    return dropped
  }

  fun peek(): String? = items.peekFirst()

  fun removeIfHead(json: String) {
    if (items.peekFirst() === json) items.pollFirst()
  }

  fun isEmpty(): Boolean = items.isEmpty()

  fun size(): Int = items.size

  fun clear() {
    items.clear()
  }
}

/** [headers] holds the response headers the channel reads, by lower-case name. */
class DevHttpResponse(val status: Int, val body: String, val headers: Map<String, String> = emptyMap()) {
  fun header(name: String): String? = headers[name.lowercase()]
}

/** The only network seam of the channel; tests replace it. */
interface DevHttp {
  /** Blocks until the answer; throws IOException when there is none. */
  fun request(method: String, url: String, body: String?, readTimeoutMs: Int): DevHttpResponse

  /** Ends requests in flight and makes later ones fail. */
  fun cancel()
}

/** HttpURLConnection on the calling thread; never use it from the main or engine thread. */
class UrlConnectionHttp : DevHttp {
  private val active = Collections.synchronizedSet(HashSet<HttpURLConnection>())
  @Volatile private var cancelled = false

  override fun request(method: String, url: String, body: String?, readTimeoutMs: Int): DevHttpResponse {
    if (cancelled) throw IOException("cancelled")
    val connection = URL(url).openConnection() as HttpURLConnection
    active.add(connection)
    try {
      connection.requestMethod = method
      connection.connectTimeout = TIMEOUT_MS
      connection.readTimeout = readTimeoutMs
      connection.useCaches = false
      if (body != null) {
        connection.doOutput = true
        connection.setRequestProperty("Content-Type", "application/json")
        connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
      }
      val status = connection.responseCode
      if (connection.contentLengthLong > DevProtocol.MAX_BUNDLE_BYTES) {
        throw IOException("the response is larger than " + DevProtocol.MAX_BUNDLE_BYTES + " bytes")
      }
      val stream = if (status >= 400) connection.errorStream else connection.inputStream
      val text = stream?.use { readBounded(it, DevProtocol.MAX_BUNDLE_BYTES) } ?: ""
      val bundleId = connection.getHeaderField(DevProtocol.BUNDLE_ID_HEADER)
      val headers = if (bundleId == null) emptyMap<String, String>() else mapOf(DevProtocol.BUNDLE_ID_HEADER.lowercase() to bundleId)
      return DevHttpResponse(status, text, headers)
    } finally {
      active.remove(connection)
      connection.disconnect()
    }
  }

  override fun cancel() {
    cancelled = true
    val open = synchronized(active) { active.toList() }
    for (connection in open) {
      try { connection.disconnect() } catch (error: Exception) { }
    }
  }

  companion object {
    /** Longer than the server's poll, so an idle poll ends at the server and not here. */
    const val TIMEOUT_MS = (DevProtocol.POLL_SECONDS + 15) * 1000

    /** The whole stream as text, or an IOException when it holds more than [limit] bytes. */
    fun readBounded(stream: InputStream, limit: Int): String {
      val out = ByteArrayOutputStream()
      val buffer = ByteArray(8192)
      var total = 0
      while (true) {
        val count = stream.read(buffer)
        if (count < 0) break
        total += count
        if (total > limit) throw IOException("the response is larger than $limit bytes")
        out.write(buffer, 0, count)
      }
      return out.toString("UTF-8")
    }
  }
}

/** Logcat, where the channel writes its notes unless it is given another place. */
private fun logcat(warning: Boolean, message: String) {
  if (warning) Log.w("wear", message) else Log.i("wear", message)
}

/**
 * The link between the app and the dev server. Two threads, both daemons:
 * the sender registers the session (hello) and posts event batches in order,
 * the poller long-polls for commands. Neither runs on the engine or main
 * thread; commands go back to JavaScript through [deliver], which queues them
 * for the engine thread. A network error is retried with a back-off and never
 * raised. The channel gives up, stops and calls [onGiveUp] when one of its
 * loops fails [failureLimit] requests in a row, or when the server answers
 * that it does not know the session the channel registered: the server it
 * was started for is gone, and whatever listens on its address later is not
 * talked to.
 */
class WearDevChannel internal constructor(
  private val config: DevChannelConfig,
  private val appId: String,
  private val deviceName: String,
  private val http: DevHttp,
  /** Starts the new script: called with its source and the build id, on a thread of the channel. */
  private val onReload: ((source: String, build: String, keepSnapshot: Boolean) -> Unit)? = null,
  /** Dims the screen (true) or turns it on (false), as the display instruction asks. */
  private val onDisplay: ((dimmed: Boolean) -> Unit)? = null,
  /** Where the channel writes what it did. Logcat on a device; the JVM tests pass their own, since android.util.Log does not exist there. */
  private val note: (warning: Boolean, message: String) -> Unit = ::logcat,
  private val failureLimit: Int = DevFailures.MAX_FAILURES,
  /** The waits between retries; the JVM tests pass shorter ones. */
  private val newBackoff: () -> DevBackoff = { DevBackoff() },
  /** Called once when the channel gives up. */
  private val onGiveUp: () -> Unit = {},
  private val deliver: (String) -> Unit,
) {
  private val lock = ReentrantLock()
  private val changed = lock.newCondition()
  private val outbox = DevOutbox(MAX_OUTBOX)
  private var sessionId: String? = null
  /** The build the running script came from, once a reload loaded one; sent with every later hello. */
  private var loadedBundle: String? = null
  private var stopped = false
  private var gaveUp = false
  private val threads = ArrayList<Thread>()

  internal fun begin() {
    threads.add(Thread({ sendLoop() }, "wear-dev-send"))
    threads.add(Thread({ pollLoop() }, "wear-dev-poll"))
    for (thread in threads) {
      thread.isDaemon = true
      thread.start()
    }
  }

  /** One JSON array of events from JavaScript. Never blocks the caller. */
  fun post(json: String) {
    lock.withLock {
      if (stopped) return
      outbox.add(json)
      changed.signalAll()
    }
  }

  /**
   * The script restarts with a new bundle. What the old script posted is
   * dropped and the session says hello again with the same client id: the
   * relay clears its buffer for it, the tools start over, and the new script's
   * starting snapshot follows. Called before the new script is evaluated, so
   * its events queue up behind this.
   */
  fun restarting() {
    lock.withLock {
      if (stopped) return
      outbox.clear()
      sessionId = null
      changed.signalAll()
    }
  }

  /** Ends both threads, including a poll in flight. */
  fun stop() {
    lock.withLock {
      stopped = true
      outbox.clear()
      changed.signalAll()
    }
    http.cancel()
    for (thread in threads) thread.interrupt()
  }

  private fun isStopped(): Boolean = lock.withLock { stopped }

  /** Ends the channel for good: [reason] goes to the log, and [onGiveUp] forgets the settings. */
  private fun giveUp(reason: String) {
    val first = lock.withLock {
      val unset = !gaveUp
      gaveUp = true
      unset
    }
    if (!first) return
    note(true, "dev channel stopped: $reason. Launch the app from wear dev to connect again.")
    onGiveUp()
    stop()
  }

  private fun failedRequests() = "the dev server did not answer $failureLimit requests in a row"

  private fun endpoint(route: String, params: List<Pair<String, String>> = emptyList()): String =
    DevProtocol.url(config.server, route, config.token, params)

  /** False when the wait ended because the channel was stopped. */
  private fun pause(ms: Long): Boolean {
    var left = TimeUnit.MILLISECONDS.toNanos(ms)
    return lock.withLock {
      while (!stopped && left > 0) left = changed.awaitNanos(left)
      !stopped
    }
  }

  /** The answer, or null for any failure: a thread of the channel must never end with an exception. */
  private fun attempt(method: String, url: String, body: String?): DevHttpResponse? {
    try {
      return http.request(method, url, body, READ_TIMEOUT_MS)
    } catch (error: InterruptedException) {
      throw error
    } catch (error: Exception) {
      return null
    }
  }

  private fun hello(): Boolean {
    val body = DevProtocol.helloBody(config.clientId, appId, deviceName, lock.withLock { loadedBundle })
    val response = attempt("POST", endpoint(DevProtocol.HELLO), body) ?: return false
    val id = (if (response.status == 200) DevProtocol.parseSessionId(response.body) else null) ?: return false
    lock.withLock {
      sessionId = id
      changed.signalAll()
    }
    return true
  }

  private fun sendLoop() {
    val backoff = newBackoff()
    val failures = DevFailures(failureLimit)
    try {
      while (true) {
        val state = lock.withLock {
          while (!stopped && sessionId != null && outbox.isEmpty()) changed.await()
          if (stopped) null else Pair(sessionId, outbox.peek())
        } ?: return
        val id = state.first
        val batch = state.second
        if (id == null) {
          if (hello()) {
            backoff.reset()
            failures.reset()
          } else if (failures.fail()) {
            giveUp(failedRequests())
            return
          } else if (!pause(backoff.next())) {
            return
          }
          continue
        }
        if (batch == null) continue
        val status = attempt("POST", endpoint(DevProtocol.EVENTS, listOf("session" to id)), batch)?.status ?: -1
        when {
          // Delivered, or refused for good (malformed or too large): drop it either way.
          status in 200..299 || status == 400 || status == 413 -> {
            lock.withLock { outbox.removeIfHead(batch) }
            backoff.reset()
            failures.reset()
          }
          status == 404 -> {
            giveUp("the dev server does not know this app's session")
            return
          }
          failures.fail() -> {
            giveUp(failedRequests())
            return
          }
          else -> if (!pause(backoff.next())) return
        }
      }
    } catch (error: InterruptedException) {
      // stop() was called.
    }
  }

  /** The server's current bundle, when it is the build the instruction names. */
  private fun reload(bundle: String, keepSnapshot: Boolean) {
    val id = lock.withLock { sessionId } ?: return
    val response = attempt("GET", endpoint(DevProtocol.BUNDLE, listOf("session" to id)), null)
    if (response == null || response.status != 200) {
      note(true, "dev channel: the bundle request failed (status " + (response?.status ?: 0) + ")")
      return
    }
    // A newer build exists: its own instruction is queued behind this one.
    if (response.header(DevProtocol.BUNDLE_ID_HEADER) != bundle) {
      note(false, "dev channel: skipped build " + bundle + "; the server holds build " + response.header(DevProtocol.BUNDLE_ID_HEADER))
      return
    }
    if (response.body.toByteArray(Charsets.UTF_8).size > DevProtocol.MAX_BUNDLE_BYTES) {
      note(true, "dev channel: build " + bundle + " is too large; not loaded")
      return
    }
    note(false, "dev channel: loading build " + bundle + " (" + response.body.length + " characters)")
    lock.withLock { loadedBundle = bundle }
    onReload?.invoke(response.body, bundle, keepSnapshot)
  }

  private fun pollLoop() {
    val backoff = newBackoff()
    val failures = DevFailures(failureLimit)
    try {
      while (true) {
        val id = lock.withLock {
          while (!stopped && sessionId == null) changed.await()
          if (stopped) null else sessionId
        } ?: return
        val response = attempt(
          "GET",
          endpoint(
            DevProtocol.COMMANDS,
            listOf("session" to id, "wait" to DevProtocol.POLL_SECONDS.toString()),
          ),
          null,
        )
        if (isStopped()) return
        when {
          response != null && response.status == 200 -> {
            backoff.reset()
            failures.reset()
            for (item in DevItems.parse(response.body)) {
              when (item) {
                is DevItem.Commands -> deliver(item.json)
                is DevItem.Reload -> reload(item.bundle, item.keepSnapshot)
                is DevItem.Display -> onDisplay?.invoke(item.dimmed)
                is DevItem.Ignored -> note(true, "dev channel: ignored an instruction: " + item.reason)
              }
            }
          }
          response != null && response.status == 404 -> {
            giveUp("the dev server does not know this app's session")
            return
          }
          failures.fail() -> {
            giveUp(failedRequests())
            return
          }
          else -> if (!pause(backoff.next())) return
        }
      }
    } catch (error: InterruptedException) {
      // stop() was called.
    }
  }

  companion object {
    private const val MAX_OUTBOX = 100
    private const val READ_TIMEOUT_MS = UrlConnectionHttp.TIMEOUT_MS

    /**
     * Evaluated in the engine after the bootstrap script, only when a channel
     * exists. It defines the transport the developer-tools hook looks for.
     */
    const val TRANSPORT_SCRIPT = """__WEAR_TOKEN_DEV_TRANSPORT_SCRIPT__"""

    /**
     * The settings this process was started with: the channel file is deleted
     * once read, and an activity the system creates again in the same process
     * keeps its channel. A channel that gave up clears them, so only a new
     * channel file starts another one.
     */
    @Volatile private var processConfig: DevChannelConfig? = null

    /**
     * Null when [directory] holds no channel file and this process has not read
     * one: an ordinary debug build.
     */
    fun start(runtime: WearRuntime, directory: File): WearDevChannel? {
      val config = settings(directory) ?: return null
      var created: WearDevChannel? = null
      val channel = WearDevChannel(
        config,
        runtime.applicationId,
        Build.MODEL ?: "Wear OS",
        UrlConnectionHttp(),
        { source, build, keepSnapshot -> runtime.restartScript(source, build, created, keepSnapshot) },
        { dimmed ->
          runtime.mainHandler.post {
            if (dimmed) runtime.enterDimmed(WearDimmed(burnIn = false, lowBit = false)) else runtime.exitDimmed(resumed = true)
          }
        },
        onGiveUp = { forget(config) },
      ) { json -> runtime.deliverDevCommand(json) }
      created = channel
      channel.begin()
      Log.i("wear", "dev channel connecting to " + config.server)
      return channel
    }

    /**
     * The settings of the channel file in [directory], which this process
     * keeps from then on, or the ones it kept before; null for neither.
     */
    @Synchronized
    internal fun settings(directory: File): DevChannelConfig? {
      val present = File(directory, DevChannelConfig.FILE_NAME).isFile
      val taken = DevChannelConfig.take(directory)
      if (present && taken == null) {
        Log.w("wear", "dev channel not started: the channel file needs a server URL (http or https) and a token")
      }
      val config = taken ?: processConfig ?: return null
      processConfig = config
      return config
    }

    /** Forgets [config] for the rest of the process, unless a newer channel file replaced it. */
    @Synchronized
    internal fun forget(config: DevChannelConfig) {
      if (processConfig === config) processConfig = null
    }
  }
}

/**
 * Debug builds only. Runs [source] as the app script in place of the current
 * one, on the engine thread, in the order of [reloadScript]:
 * - when the app is in front, the old script is told that the app leaves the
 *   front, so its onPause runs and, with restore, it saves its snapshot;
 * - the generation moves on, so no answer to a request of the old script
 *   (fetch, plugin call, render) reaches the new one, and every timer of the
 *   old script is removed (their ids start again at 1);
 * - the engine's global scope is replaced by a new one ([WearRuntime.newScope]),
 *   so globals, closures and the old script's objects are unreachable;
 * - the channel says hello again and drops what the old script posted;
 * - the render model forgets the old screens;
 * - bootstrap.js and the transport script are evaluated, the snapshot is
 *   offered as a launch offers it ([WearRuntime.offerSnapshot]), and [source]
 *   is evaluated: an app with restore comes back on the screens it showed,
 *   with its state, within the limits of a relaunch. With [keepSnapshot] (the
 *   reload of a test run) the snapshot stays where it is and none is offered;
 *   the open request held for the app is offered either way;
 * - once [source] has loaded, it is told the phase the app is in, as a
 *   launch tells it.
 *
 * What stays: registered plugins and their native state, and the channel,
 * except the per-script state each plugin resets through scriptResetHooks
 * (the Buttons capture, the speech and cue that are playing, a sign-in that
 * waits, the attestation token provider and the calls that wait for it).
 * When [source] throws while loading, the error goes through the channel and
 * the screen says that the reload failed; the next successful reload recovers.
 */
internal fun WearRuntime.restartScript(
  source: String,
  build: String,
  channel: WearDevChannel?,
  keepSnapshot: Boolean = false,
) {
  jsHandler.post {
    val error = reloadScript(
      lastPhase,
      leaveFront = { callOnJsThread("__wearNativeEvent", wearLifecycleEvent("inactive")) },
      replace = {
        generation += 1
        for (task in timers.values) jsHandler.removeCallbacks(task)
        timers.clear()
        scriptResetHooks.forEach { it() }
        channel?.restarting()
        mainHandler.post {
          model.forgetHeld()
          model.payload.value = null
          model.levels.value = emptyList()
          model.incompatibleProtocol.value = null
        }
        newScope()
        evaluateAsset("bootstrap.js")
        if (channel != null) evaluateOnJsThread(WearDevChannel.TRANSPORT_SCRIPT, "devchannel.js")
      },
      // A reload of a test run keeps the snapshot for the app and offers
      // none. The open request held for the app is offered to every new
      // script: the request of a test run's relaunch comes this way.
      offerSnapshot = {
        if (!keepSnapshot) offerSnapshot()
        offerOpen()
      },
      // A script that throws while loading is reported once, as the error
      // event of this reload (runEntry).
      evaluate = { evaluateOnJsThread(source, "app.js", "reload of build " + build) },
      tellPhase = {
        // The dimmed screen first, as the activity reports it.
        lastDisplay?.let { dimmed -> tellDisplay(dimmed) }
        tellPhase(it)
      },
    )
    if (error != null) {
      val failure = RenderPayload.parse(RELOAD_FAILED)
      if (failure != null) mainHandler.post { model.update(failure) }
    }
  }
}

/**
 * The steps of a reload, on the engine thread, in this order:
 * - when the app is in front ([lastPhase] is "active"), [leaveFront] tells the
 *   old script that the app leaves the front, as when the user leaves it: its
 *   onPause runs and, with restore, it saves its snapshot. Away from the front
 *   the old script did that when the app left. [lastPhase] stays as it was;
 * - [replace] ends the old script and evaluates bootstrap.js and the
 *   transport script for the new one;
 * - [offerSnapshot] offers the new script the snapshot saved for a relaunch,
 *   as a launch does, so an app with restore comes back where it was, and
 *   the open request held for the app;
 * - [evaluate] runs the new script, and once it has loaded, [tellPhase] hands
 *   it [lastPhase], the phase the shell reported last, as a launch reports
 *   one. The script ignores the first phase it is told, so without this its
 *   first move away from the front would run no onPause and save no
 *   snapshot. A script that failed to load, or a shell that has reported no
 *   phase yet, is told nothing.
 * Returns the error of the new script, or null.
 */
internal fun reloadScript(
  lastPhase: String?,
  leaveFront: () -> Unit,
  replace: () -> Unit,
  offerSnapshot: () -> Unit,
  evaluate: () -> String?,
  tellPhase: (String) -> Unit,
): String? {
  if (lastPhase == "active") leaveFront()
  replace()
  offerSnapshot()
  val error = evaluate()
  if (error == null && lastPhase != null) tellPhase(lastPhase)
  return error
}

private val RELOAD_FAILED =
  """{"version":${WearGenerated.SCHEMA_VERSION},"screen":{"title":"Reload failed","body":[{"type":"text","value":"The new script did not load. Fix the error and save again.","role":"body"}]},"canGoBack":false,"renderId":0,"depth":0}"""
