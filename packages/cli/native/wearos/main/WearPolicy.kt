package wearjs.shell

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream

/** The largest response body fetch reads (8 MB); a larger body rejects the fetch. */
const val WEAR_MAX_FETCH_BODY_BYTES = __WEAR_TOKEN_MAX_FETCH_BODY_BYTES__

/** The message a fetch rejects with when the body is larger than [limit]. */
fun wearFetchLimitMessage(limit: Int): String {
  val size = if (limit % (1024 * 1024) == 0) "${limit / (1024 * 1024)} MB" else "$limit bytes"
  return "response body exceeds the $size fetch limit"
}

/** A response body over the limit. */
class WearFetchTooLarge(limit: Int) : IOException(wearFetchLimitMessage(limit))

/**
 * Reads [stream] as UTF-8 text of at most [limit] bytes and closes it. [announced]
 * is the Content-Length, or -1; a larger announced length fails before anything
 * is read. Throws WearFetchTooLarge as soon as the body exceeds the limit.
 */
fun wearReadBody(stream: InputStream?, announced: Long, limit: Int = WEAR_MAX_FETCH_BODY_BYTES): String {
  if (announced > limit) {
    stream?.close()
    throw WearFetchTooLarge(limit)
  }
  if (stream == null) return ""
  stream.use { input ->
    val out = ByteArrayOutputStream()
    val buffer = ByteArray(16 * 1024)
    while (true) {
      val count = input.read(buffer)
      if (count < 0) break
      if (out.size() + count > limit) throw WearFetchTooLarge(limit)
      out.write(buffer, 0, count)
    }
    return out.toString("UTF-8")
  }
}

/**
 * The matching rule of wear.config.json network.allow: an empty list allows
 * every host; otherwise a host equals an entry, or ends with ".<suffix>" for a
 * "*.<suffix>" entry (the bare suffix does not match). Case, IPv6 brackets and
 * a trailing dot are ignored.
 */
fun wearHostAllowed(host: String, allow: List<String>): Boolean {
  if (allow.isEmpty()) return true
  val name = host.lowercase().removePrefix("[").removeSuffix("]").removeSuffix(".")
  return allow.any { entry ->
    if (entry.startsWith("*.")) {
      name.endsWith(entry.substring(1)) && name.length > entry.length - 1
    } else {
      name == entry
    }
  }
}

/**
 * Applies a render on the main thread and acknowledges it there. [post] hands
 * a task to the main thread. [apply] runs only while [current] holds (the
 * script that rendered has not been replaced), and [acknowledge] runs after
 * it, also when the render was dropped, so the script's call returns once the
 * payload is applied or discarded.
 */
fun wearApplyOnMain(
  post: (() -> Unit) -> Unit,
  current: () -> Boolean,
  apply: () -> Unit,
  acknowledge: () -> Unit,
) {
  post {
    if (current()) apply()
    acknowledge()
  }
}

/**
 * What reaches logcat. Text a script provides (console output, the messages of
 * its errors) is logged by a debuggable build only; a release build logs that
 * an evaluation failed and where, and no console output.
 */
object WearLogPolicy {
  /** The console line to log, or null. */
  fun console(debuggable: Boolean, payload: String): String? = if (debuggable) payload else null

  /** The line for an evaluation of [filename] that failed with [message]. */
  fun error(debuggable: Boolean, filename: String, message: String): String =
    if (debuggable) "js error in $filename: $message" else "js error in $filename"

  /** The line for a promise rejection no handler took; [report] holds script text. */
  fun unhandledRejection(debuggable: Boolean, report: String): String =
    if (debuggable) "js error: $report" else "js error: unhandled promise rejection"

  /**
   * What the app says when the script speaks [protocol] in version
   * [scriptVersion] and the shell in [shellVersion] (null: a protocol the
   * shell does not know).
   */
  fun mismatch(protocol: String, scriptVersion: String, shellVersion: Int?): String =
    "wear.js version mismatch: $protocol protocol, script $scriptVersion, shell ${shellVersion ?: "none"}. " +
      "Install one version of every @wearjs package, run \"wear sync\" and build the app again."

  /** The line for a protocol mismatch: the whole [message] in a debuggable build, the protocol alone otherwise. */
  fun incompatible(debuggable: Boolean, protocol: String, message: String): String =
    if (debuggable) message else "incompatible $protocol protocol"

  /** The line for a bundled image that failed to load, or null: a release build logs none. */
  fun image(debuggable: Boolean, src: String, problem: String): String? =
    if (debuggable) "image $src: $problem" else null

  /**
   * The line for the first render of a process, [elapsedMs] after the process
   * started, or null: a release build logs none. Startup measurements read it.
   */
  fun firstRender(debuggable: Boolean, elapsedMs: Long): String? =
    if (debuggable) "first render after $elapsedMs ms" else null
}

/**
 * Keeps the [capacity] most recently used values and drops the least recently
 * used one beyond that. The renderer keeps its decoded images in one, so a
 * screen of many pictures does not hold every one of them in memory. Safe to
 * use from any thread.
 */
class WearLruCache<K, V>(val capacity: Int = __WEAR_TOKEN_IMAGE_CACHE_CAPACITY__) {
  private val values = object : LinkedHashMap<K, V>(16, 0.75f, true) {
    override fun removeEldestEntry(eldest: MutableMap.MutableEntry<K, V>?): Boolean =
      size > capacity.coerceAtLeast(1)
  }

  val size: Int
    @Synchronized get() = values.size

  @Synchronized
  operator fun get(key: K): V? = values[key]

  @Synchronized
  operator fun set(key: K, value: V) {
    values[key] = value
  }
}

/**
 * Whether the activity observes ambient mode: with the always-on display
 * (wear.config.json display.alwaysOn), and on a Wear OS 6 watch (API 36) for an
 * app that targets API 36 or higher, which the system keeps visible and
 * resumed while the screen is dimmed whether it observes ambient mode or not
 * (developer.android.com/training/wearables/always-on). Observing it there
 * tells the script that the screen dimmed (onDim, then "inactive"), draws the
 * dimmed screen and holds renders until the system's update. On an earlier
 * watch an observer would turn the always-on display on, so it stays off there.
 */
fun wearObservesAmbient(alwaysOn: Boolean, deviceSdk: Int, targetSdk: Int): Boolean =
  alwaysOn || (deviceSdk >= 36 && targetSdk >= 36)

/** What a resumed activity tells the script. */
enum class WearResumeStep { ACTIVE, WAKE, STAY_DIMMED }

/**
 * What a resumed activity tells the script: "active" when the screen is on; a
 * screen dimmed by the system's ambient mode that the observer no longer
 * reports as ambient (no onExitAmbient came, for example after the activity
 * stopped while dimmed) is on again, so the script hears the display event and
 * "active"; a screen still dimmed stays "inactive".
 */
fun wearResumeStep(dimmed: Boolean, systemDimmed: Boolean, systemAmbient: Boolean?): WearResumeStep =
  when {
    !dimmed -> WearResumeStep.ACTIVE
    systemDimmed && systemAmbient == false -> WearResumeStep.WAKE
    else -> WearResumeStep.STAY_DIMMED
  }
