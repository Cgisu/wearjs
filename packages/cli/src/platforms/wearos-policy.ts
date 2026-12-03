/**
 * Plain-JVM Kotlin of the Wear OS shell that the runtime's limits rest on:
 * the host matching rule of `network.allow`, the bound on fetch response
 * bodies and what reaches logcat. It uses no Android API, so the local JVM
 * tests exercise it directly; the engine's own sandbox and limits are tested
 * through WearContextFactory and wearEvaluate (WearEngineTest).
 */
import { wearErrorsKt, wearErrorsTestKt } from './error-codes'
import { IMAGE_CACHE_CAPACITY, MAX_FETCH_BODY_BYTES } from './watchos-policy'
import { MAX_INTERPRETER_DEPTH, SHELL_PACKAGE, STACK_OVERFLOW_MESSAGE } from './wearos-kotlin'

export const wearPolicyKt = (packageName: string = SHELL_PACKAGE): string => `package ${packageName}

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream

/** The largest response body fetch reads (8 MB); a larger body rejects the fetch. */
const val WEAR_MAX_FETCH_BODY_BYTES = ${MAX_FETCH_BODY_BYTES}

/** The message a fetch rejects with when the body is larger than [limit]. */
fun wearFetchLimitMessage(limit: Int): String {
  val size = if (limit % (1024 * 1024) == 0) "\${limit / (1024 * 1024)} MB" else "$limit bytes"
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
class WearLruCache<K, V>(val capacity: Int = ${IMAGE_CACHE_CAPACITY}) {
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

${wearErrorsKt()}`

export const wearPolicyTestKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import java.io.ByteArrayInputStream
import java.io.InputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class WearPolicyTest {

  @Test
  fun anEmptyAllowListAllowsEveryHost() {
    assertTrue(wearHostAllowed("anything.test", emptyList()))
  }

  @Test
  fun exactEntriesMatchOnlyExactly() {
    assertTrue(wearHostAllowed("api.example.com", listOf("api.example.com")))
    assertFalse(wearHostAllowed("x.api.example.com", listOf("api.example.com")))
    assertFalse(wearHostAllowed("example.com", listOf("api.example.com")))
  }

  @Test
  fun wildcardsMatchSubdomainsButNotTheBareDomainOrLookalikes() {
    val allow = listOf("*.example.com")
    assertTrue(wearHostAllowed("a.example.com", allow))
    assertTrue(wearHostAllowed("a.b.example.com", allow))
    assertFalse(wearHostAllowed("example.com", allow))
    assertFalse(wearHostAllowed("evilexample.com", allow))
    assertFalse(wearHostAllowed("example.com.evil.test", allow))
  }

  @Test
  fun caseAndATrailingDotAreIgnored() {
    assertTrue(wearHostAllowed("API.Example.com.", listOf("api.example.com")))
  }

  @Test
  fun aBodyWithinTheLimitIsRead() {
    val text = "é".repeat(5)
    assertEquals(text, wearReadBody(ByteArrayInputStream(text.toByteArray()), -1, 10))
    assertEquals("", wearReadBody(null, -1, 10))
  }

  @Test
  fun aBodyOverTheLimitFailsWithTheLimitInTheMessage() {
    val error = assertThrows(WearFetchTooLarge::class.java) {
      wearReadBody(ByteArrayInputStream(ByteArray(11)), -1, 10)
    }
    assertEquals("response body exceeds the 10 bytes fetch limit", error.message)
  }

  @Test
  fun anAnnouncedLengthOverTheLimitFailsBeforeReading() {
    var read = false
    var closed = false
    val stream = object : InputStream() {
      override fun read(): Int {
        read = true
        return -1
      }
      override fun close() {
        closed = true
      }
    }
    assertThrows(WearFetchTooLarge::class.java) { wearReadBody(stream, 11, 10) }
    assertFalse(read)
    assertTrue(closed)
  }

  @Test
  fun theDefaultLimitIsEightMegabytes() {
    assertEquals(8 * 1024 * 1024, WEAR_MAX_FETCH_BODY_BYTES)
    assertEquals("response body exceeds the 8 MB fetch limit", wearFetchLimitMessage(WEAR_MAX_FETCH_BODY_BYTES))
    val body = ByteArray(WEAR_MAX_FETCH_BODY_BYTES) { 'a'.code.toByte() }
    assertEquals(WEAR_MAX_FETCH_BODY_BYTES, wearReadBody(ByteArrayInputStream(body), -1).length)
    assertThrows(WearFetchTooLarge::class.java) {
      wearReadBody(ByteArrayInputStream(ByteArray(WEAR_MAX_FETCH_BODY_BYTES + 1)), -1)
    }
  }

  @Test
  fun aReleaseBuildLogsNoScriptText() {
    assertEquals("hello", WearLogPolicy.console(true, "hello"))
    assertNull(WearLogPolicy.console(false, "hello"))
    assertEquals("js error in app.js: secret", WearLogPolicy.error(true, "app.js", "secret"))
    assertEquals("js error in app.js", WearLogPolicy.error(false, "app.js", "secret"))
    assertEquals("image assets/a.png: missing", WearLogPolicy.image(true, "assets/a.png", "missing"))
    assertNull(WearLogPolicy.image(false, "assets/a.png", "missing"))
    assertEquals("first render after 42 ms", WearLogPolicy.firstRender(true, 42))
    assertNull(WearLogPolicy.firstRender(false, 42))
  }

  @Test
  fun theCacheKeepsTheMostRecentlyUsedValues() {
    val cache = WearLruCache<String, Int>(2)
    cache["a"] = 1
    cache["b"] = 2
    assertEquals(1, cache["a"])
    cache["c"] = 3
    assertNull(cache["b"])
    assertEquals(1, cache["a"])
    assertEquals(3, cache["c"])
    assertEquals(2, cache.size)
    assertEquals(${IMAGE_CACHE_CAPACITY}, WearLruCache<String, Int>().capacity)
  }
${wearErrorsTestKt()}}
`

/** The engine sandbox and limits, through the same factory and evaluation boundary the runtime uses. */
export const wearEngineTestKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import java.io.File
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.mozilla.javascript.BaseFunction
import org.mozilla.javascript.Context as RhinoContext
import org.mozilla.javascript.Scriptable
import org.mozilla.javascript.ScriptableObject

class WearEngineTest {
  private val factory = WearContextFactory()
  private lateinit var cx: RhinoContext
  private lateinit var scope: ScriptableObject
  private val ops = mutableListOf<String>()

  @Before
  fun enter() {
    cx = factory.enterContext()
    scope = cx.initSafeStandardObjects()
    // The same kind of host function the runtime installs: a BaseFunction.
    val host = object : BaseFunction() {
      override fun call(cx: RhinoContext, callScope: Scriptable, thisObj: Scriptable, args: Array<Any?>): Any? {
        val op = args.getOrNull(0)?.toString() ?: return null
        if (op == "fail") throw IllegalStateException("host failure")
        ops.add(op)
        return if (op == "echo") args.getOrNull(1)?.toString() else null
      }
    }
    ScriptableObject.putProperty(scope, "__wearHost", host)
  }

  @After
  fun exit() {
    RhinoContext.exit()
  }

  private fun run(code: String): String? = wearEvaluate(factory, scope, code, "test.js")

  private fun value(code: String): String =
    RhinoContext.toString(RhinoContext.getCurrentContext().evaluateString(scope, code, "value.js", 1, null))

  @Test
  fun aCaughtErrorCarriesNoJavaObjects() {
    assertNull(
      run(
        """
        var seen = [];
        function probe(fn) {
          try { fn() } catch (e) { seen.push(typeof e.javaException, typeof e.rhinoException) }
        }
        probe(function () { null.x });
        probe(function () { undefinedName });
        probe(function () { JSON.parse('{') });
        probe(function () { new Array(-1) });
        """.trimIndent(),
      ),
    )
    assertEquals(List(8) { "undefined" }.joinToString(","), value("String(seen)"))
  }

  @Test
  fun scriptsReachNoJavaPackagesOrClasses() {
    assertEquals(
      "undefined,undefined,undefined,undefined,undefined,undefined",
      value("String([typeof java, typeof Packages, typeof getClass, typeof JavaAdapter, typeof JavaImporter, typeof importPackage])"),
    )
  }

  @Test
  fun aContextTakesNoOtherShutter() {
    // Rhino refuses a second shutter, so a script-reachable path cannot replace the deny-all one.
    assertTrue(
      runCatching { cx.setClassShutter { true } }.exceptionOrNull() is SecurityException,
    )
  }

  @Test
  fun runawayRecursionIsAScriptErrorTheScriptCanCatch() {
    val error = run("function f(n) { return f(n + 1) + 1 } f(0)")
    assertNotNull(error)
    assertTrue(error, error!!.contains("stack depth"))
    assertNull(run("var r = ''; try { (function g() { g() })() } catch (e) { r = String(e) }"))
    assertTrue(value("r"), value("r").contains("stack depth"))
  }

  @Test
  fun ordinaryRecursionStillWorks() {
    assertNull(run("function d(n) { return n === 0 ? 0 : 1 + d(n - 1) } var depth = d(${MAX_INTERPRETER_DEPTH / 2})"))
    assertEquals("${MAX_INTERPRETER_DEPTH / 2}", value("String(depth)"))
  }

  @Test
  fun deeplyNestedJsonIsAScriptErrorAndTheEngineStaysUsable() {
    assertEquals(
      "${STACK_OVERFLOW_MESSAGE}",
      run("var s = ''; for (var i = 0; i < 300000; i++) s += '['; JSON.parse(s)"),
    )
    assertEquals(
      "${STACK_OVERFLOW_MESSAGE}",
      run("var o = {}; for (var i = 0; i < 300000; i++) o = { a: o }; JSON.stringify(o)"),
    )
    assertNull(run("var after = 1 + 1"))
    assertEquals("2", value("String(after)"))
  }

  @Test
  fun recursionThroughABuiltinIsAScriptErrorAndTheGlobalsStay() {
    assertNull(run("var before = 'kept'"))
    // Rhino can run out of stack while it unwinds; the context is replaced.
    assertNotNull(run("function h(n) { return [1].map(function () { return h(n + 1) }) } h(0)"))
    assertNull(run("var again = before + 3"))
    assertEquals("kept3", value("again"))
  }

  @Test
  fun aFailingHostCallEndsTheEvaluationAndTheEngineStaysUsable() {
    assertNull(run("var kept = 'yes'"))
    assertEquals("host failure", run("__wearHost('fail')"))
    assertNull(run("var later = kept + '!'"))
    assertEquals("yes!", value("later"))
  }

  @Test
  fun theBootstrapRunsInTheSandbox() {
    // Unit tests run in the module directory.
    val bootstrap = File("src/main/assets/bootstrap.js").readText()
    assertNull(run(bootstrap))
    assertNull(
      run(
        """
        console.log('hello', { a: 1 });
        setTimeout(function () {}, 5);
        fetch('https://api.example.com/x');
        WearAndroidBridge.postMessage(JSON.stringify({ plugin: 'Ui', method: 'render' }));
        var echoed = __wearHost('echo', 'text');
        """.trimIndent(),
      ),
    )
    assertEquals(listOf("console", "timer.set", "fetch", "bridge", "echo"), ops)
    assertEquals("text", value("echoed"))
  }
}
`
