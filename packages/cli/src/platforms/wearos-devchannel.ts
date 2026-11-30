/**
 * The development channel of the Wear OS shell: how an app started by
 * `wear dev --target wearos` reaches the dev server's device sessions.
 *
 * The channel is a source set, not a flag: `app/src/debug` holds the real
 * class and `app/src/release` a stand-in with the same entry points that does
 * nothing and has no network code, so `main` compiles for both variants and a
 * release APK contains no channel.
 *
 * Constraints that shape it:
 * - An Android emulator reaches the host's loopback interface as 10.0.2.2
 *   (developer.android.com/studio/run/emulator-networking). A physical watch
 *   reaches a host port after `adb reverse tcp:<port> tcp:<port>`, as
 *   127.0.0.1:<port> (developer.android.com/tools/adb, port forwarding). The
 *   CLI chooses the base URL; the app only reads it from the launch intent.
 * - Cleartext HTTP is allowed in debug builds only, by the manifest
 *   placeholder in app/build.gradle (usesCleartextTraffic).
 * - Rhino contexts are bound to one thread, so network work runs on its own
 *   threads and commands are handed to the engine thread through the runtime.
 */
import { devTransportScript } from './dev-transport-script'

/** String extras of the launching intent (`adb shell am start --es <key> <value>`). */
export const DEV_EXTRAS = {
  server: 'wearDevServer',
  token: 'wearDevToken',
  client: 'wearDevClient',
} as const

/** Relative path of the channel in a source set (`debug` or `release`). */
export const devChannelPath = (variant: 'debug' | 'release', packagePath: string): string =>
  `app/src/${variant}/java/${packagePath}/WearDevChannel.kt`

/** The debug variant: configuration, protocol helpers, HTTP seam and the channel. */
export const wearDevChannelDebugKt = (packageName: string): string => `package ${packageName}

import android.content.Intent
import android.os.Build
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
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

/** Where the dev server is and who this app is; read from the launching intent. */
data class DevChannelConfig(val server: String, val token: String, val clientId: String) {
  companion object {
    const val EXTRA_SERVER = "${DEV_EXTRAS.server}"
    const val EXTRA_TOKEN = "${DEV_EXTRAS.token}"
    const val EXTRA_CLIENT = "${DEV_EXTRAS.client}"

    /** Null unless the server (an http or https URL) and the token are present. */
    fun fromExtras(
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
  const val VERSION = 1
  const val POLL_SECONDS = 25
  const val HELLO = "/__wear/device/hello"
  const val EVENTS = "/__wear/device/events"
  const val COMMANDS = "/__wear/device/commands"
  const val REQUEST_SNAPSHOT = """{"type":"requestSnapshot"}"""

  /** The token comes first, then the other parameters; every value is percent-encoded. */
  fun url(server: String, route: String, token: String, params: List<Pair<String, String>> = emptyList()): String {
    val query = (listOf("token" to token) + params).joinToString("&") { (name, value) ->
      URLEncoder.encode(name, "UTF-8") + "=" + URLEncoder.encode(value, "UTF-8")
    }
    return server.trimEnd('/') + route + "?" + query
  }

  fun helloBody(clientId: String, appId: String, name: String): String =
    JSONObject()
      .put("clientId", clientId)
      .put("platform", "wearos")
      .put("appId", appId)
      .put("name", name)
      .put("protocolVersion", VERSION)
      .toString()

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

class DevHttpResponse(val status: Int, val body: String)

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
      val stream = if (status >= 400) connection.errorStream else connection.inputStream
      val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
      return DevHttpResponse(status, text)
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
  }
}

/**
 * The link between the app and the dev server. Two threads, both daemons:
 * the sender registers the session (hello) and posts event batches in order,
 * the poller long-polls for commands. Neither runs on the engine or main
 * thread; commands go back to JavaScript through [deliver], which queues them
 * for the engine thread. Every network error is retried with a back-off and
 * never raised.
 */
class WearDevChannel internal constructor(
  private val config: DevChannelConfig,
  private val appId: String,
  private val deviceName: String,
  private val http: DevHttp,
  private val deliver: (String) -> Unit,
) {
  private val lock = ReentrantLock()
  private val changed = lock.newCondition()
  private val outbox = DevOutbox(MAX_OUTBOX)
  private var sessionId: String? = null
  private var everConnected = false
  private var stopped = false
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

  private fun lose(id: String) {
    lock.withLock {
      if (sessionId == id) sessionId = null
      changed.signalAll()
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
    val body = DevProtocol.helloBody(config.clientId, appId, deviceName)
    val response = attempt("POST", endpoint(DevProtocol.HELLO), body) ?: return false
    val id = (if (response.status == 200) DevProtocol.parseSessionId(response.body) else null) ?: return false
    val again = lock.withLock {
      sessionId = id
      val seenBefore = everConnected
      everConnected = true
      changed.signalAll()
      seenBefore
    }
    // The server forgot the session: ask the app to describe itself again.
    if (again) deliver(DevProtocol.REQUEST_SNAPSHOT)
    return true
  }

  private fun sendLoop() {
    val backoff = DevBackoff()
    try {
      while (true) {
        val state = lock.withLock {
          while (!stopped && sessionId != null && outbox.isEmpty()) changed.await()
          if (stopped) null else Pair(sessionId, outbox.peek())
        } ?: return
        val id = state.first
        val batch = state.second
        if (id == null) {
          if (hello()) backoff.reset() else if (!pause(backoff.next())) return
          continue
        }
        if (batch == null) continue
        val status = attempt("POST", endpoint(DevProtocol.EVENTS, listOf("session" to id)), batch)?.status ?: -1
        when {
          // Delivered, or refused for good (malformed or too large): drop it either way.
          status in 200..299 || status == 400 || status == 413 -> {
            lock.withLock { outbox.removeIfHead(batch) }
            backoff.reset()
          }
          status == 404 -> lose(id)
          else -> if (!pause(backoff.next())) return
        }
      }
    } catch (error: InterruptedException) {
      // stop() was called.
    }
  }

  private fun pollLoop() {
    val backoff = DevBackoff()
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
          response == null -> if (!pause(backoff.next())) return
          response.status == 200 -> {
            backoff.reset()
            val commands = DevProtocol.parseCommands(response.body)
            if (commands != null) deliver(commands)
          }
          response.status == 404 -> lose(id)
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
    const val TRANSPORT_SCRIPT = """${devTransportScript}"""

    /** Null when the launch carried no channel extras: an ordinary debug build. */
    fun start(intent: Intent?, runtime: WearRuntime): WearDevChannel? {
      val server = intent?.getStringExtra(DevChannelConfig.EXTRA_SERVER)
      val token = intent?.getStringExtra(DevChannelConfig.EXTRA_TOKEN)
      val config = DevChannelConfig.fromExtras(
        server,
        token,
        intent?.getStringExtra(DevChannelConfig.EXTRA_CLIENT),
      )
      if (config == null) {
        if (server != null || token != null) {
          Log.w("wear", "dev channel not started: the launch needs a server URL (http or https) and a token")
        }
        return null
      }
      val channel = WearDevChannel(
        config,
        runtime.applicationId,
        Build.MODEL ?: "Wear OS",
        UrlConnectionHttp(),
      ) { json -> runtime.deliverDevCommand(json) }
      channel.begin()
      Log.i("wear", "dev channel connecting to " + config.server)
      return channel
    }
  }
}
`

/** The release variant: the same entry points, no behaviour and no network code. */
export const wearDevChannelReleaseKt = (packageName: string): string => `package ${packageName}

import android.content.Intent

/**
 * Release builds have no development channel. This stand-in keeps the shared
 * sources compiling for both variants (app/src/debug holds the real class);
 * nothing here connects anywhere.
 */
class WearDevChannel private constructor() {

  fun post(json: String) {
  }

  fun stop() {
  }

  companion object {
    const val TRANSPORT_SCRIPT = ""

    /** Always null: a release build never starts a channel. */
    @Suppress("UNUSED_PARAMETER")
    fun start(intent: Intent?, runtime: WearRuntime): WearDevChannel? = null
  }
}
`
