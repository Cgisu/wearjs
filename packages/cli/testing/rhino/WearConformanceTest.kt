package wearjs.shell

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assume
import org.junit.Rule
import org.junit.Test
import org.junit.rules.Timeout
import org.mozilla.javascript.BaseFunction
import org.mozilla.javascript.Context as RhinoContext
import org.mozilla.javascript.Scriptable
import org.mozilla.javascript.ScriptableObject
import org.mozilla.javascript.Undefined as RhinoUndefined

/**
 * The conformance runs in Rhino, the Wear OS engine, through the shell's own
 * engine code: WearContextFactory, wearEvaluate and wearCall. Each folder of
 * src/test/resources/conformance/<platform>/ is one run: the files of its
 * order.txt are evaluated in that order (the setup files, `--`, the app
 * files), and every host operation the scripts queue is served as the
 * harness protocol says: a `conformance.call` is a call through wearCall,
 * every other operation goes to the driver's __conformanceHost. The
 * transcript must equal the folder's expected.json; each one is also
 * written to build/conformance/ for review.
 *
 * The runs are prepared by packages/cli/scripts/conformance-project.mjs of
 * the wear.js repository; projects that users generate do not have this
 * class.
 */
class WearConformanceTest {
  @get:Rule val timeout: Timeout = Timeout.seconds(900)

  private val root = File("src/test/resources/conformance")

  @Test
  fun everyRunGivesItsStoredTranscript() {
    Assume.assumeTrue("no conformance runs in $root", root.isDirectory)
    val failures = mutableListOf<String>()
    var runs = 0
    for (platform in folders(root)) {
      for (folder in folders(platform)) {
        runs++
        val name = "${platform.name}/${folder.name}"
        val outcome = ConformanceHarness(folder).run()
        val written = File("build/conformance/$name.json")
        written.parentFile.mkdirs()
        written.writeText(outcome.text)
        val expected = File(folder, "expected.json")
        when {
          !outcome.done -> failures.add("$name failed: ${outcome.text}")
          !expected.exists() -> failures.add("$name has no expected.json; its transcript is in $written")
          canonical(expected.readText()) != canonical(outcome.text) ->
            failures.add("$name differs from expected.json; its transcript is in $written")
        }
      }
    }
    assertEquals("conformance runs found", true, runs > 0)
    assertEquals(emptyList<String>(), failures)
  }

  /**
   * The JSON text as `JSON.stringify(JSON.parse(text))` gives it, read in a
   * context of its own: the stored file is formatted, the transcript is not.
   */
  private fun canonical(text: String): String {
    val cx = WearContextFactory().enterContext()
    try {
      val scope = cx.initSafeStandardObjects()
      ScriptableObject.putProperty(scope, "text", text)
      return RhinoContext.toString(cx.evaluateString(scope, "JSON.stringify(JSON.parse(text))", "canonical", 1, null))
    } finally {
      RhinoContext.exit()
    }
  }

  private fun folders(dir: File): List<File> =
    (dir.listFiles() ?: emptyArray()).filter { it.isDirectory }.sortedBy { it.name }
}

private class Outcome(val done: Boolean, val text: String)

/** One run in a context of the shell's factory, on the calling thread. */
private class ConformanceHarness(private val folder: File) {
  // A run of the limits has the time limit of an entry lowered.
  private val factory = File(folder, "limit-ms.txt").let { limit ->
    if (limit.isFile) WearContextFactory(limit.readText().trim().toLong() * 1_000_000L) else WearContextFactory()
  }
  private val queue = mutableListOf<List<String>>()
  private val rejections = mutableListOf<String>()
  private lateinit var scope: ScriptableObject
  private var failure: String? = null
  private val order = File(folder, "order.txt").readLines().filter { it.isNotEmpty() }
  private val setup = order.takeWhile { it != "--" }
  private val app = order.dropWhile { it != "--" }.drop(1)

  fun run(): Outcome {
    factory.onUnhandledRejection = { rejections.add(it) }
    factory.enterContext()
    try {
      start(null, "")
      var operations = 0
      while (failure == null) {
        if (operations++ >= MAX_OPERATIONS) return Outcome(false, "too many host operations")
        if (queue.isEmpty()) {
          driver("__conformanceIdle", emptyList())
          if (failure != null) break
          if (queue.isEmpty()) return Outcome(false, "the scenario did not finish")
        }
        val op = queue.removeAt(0)
        when (op[0]) {
          "conformance.call" -> reportError(wearCall(factory, scope, op[1], op.drop(2).map(::decode)))
          "conformance.done" -> return Outcome(true, op.getOrElse(1) { "" })
          "conformance.fail" -> return Outcome(false, "scenario: ${op.getOrElse(1) { "failed" }}")
          "conformance.restart" -> start(op.getOrElse(1) { "" }, op.getOrElse(2) { "" })
          else -> driver("__conformanceHost", op)
        }
      }
      return Outcome(false, failure ?: "failed")
    } finally {
      RhinoContext.exit()
    }
  }

  /**
   * A new engine with the setup files evaluated, then the app files. A
   * restart passes the driver's state and the snapshot to restore.
   */
  private fun start(state: String?, snapshot: String) {
    queue.clear()
    if (state != null) {
      RhinoContext.exit()
      factory.enterContext()
    }
    scope = RhinoContext.getCurrentContext().initSafeStandardObjects()
    // The same kind of host function the runtime installs, with the same
    // conversion of the payloads to text.
    val host = object : BaseFunction() {
      override fun call(cx: RhinoContext, callScope: Scriptable, thisObj: Scriptable, args: Array<Any?>): Any? {
        val op = args.getOrNull(0) as? CharSequence ?: return null
        val payloads = (1 until args.size).map { index ->
          when (val value = args[index]) {
            null, is RhinoUndefined -> ""
            is CharSequence -> value.toString()
            else -> RhinoContext.toString(value)
          }
        }
        queue.add(listOf(op.toString()) + payloads)
        return null
      }
    }
    ScriptableObject.putProperty(scope, "__wearHost", host)
    for (name in setup) {
      val error = wearEvaluate(factory, scope, File(folder, name).readText(), name)
      if (error != null) {
        failure = "$name: $error"
        return
      }
    }
    if (state != null) {
      driver("__conformanceResume", listOf(state))
      if (snapshot.isNotEmpty()) {
        reportError(wearCall(factory, scope, "__wearRestore", listOf(WearArg.Str(snapshot))))
      }
    }
    for (name in app) {
      if (failure != null) return
      reportError(wearEvaluate(factory, scope, File(folder, name).readText(), name))
    }
  }

  /** A call of the driver: its failure ends the run. */
  private fun driver(name: String, args: List<String>) {
    if (failure != null) return
    val error = wearCall(factory, scope, name, args.map { WearArg.Str(it) })
    if (error != null) failure = "$name: $error"
  }

  /** Hands an error of the app, and the rejections no handler took, to the driver. */
  private fun reportError(error: String?) {
    if (error != null) {
      println("  error: $error")
      driver("__conformanceHost", listOf("conformance.error", error))
    }
    while (failure == null && rejections.isNotEmpty()) {
      val report = rejections.removeAt(0)
      println("  rejection: $report")
      driver("__conformanceHost", listOf("conformance.rejection", report))
    }
  }

  /** An argument of a `conformance.call`, typed by its first two characters. */
  private fun decode(text: String): WearArg = when {
    text.startsWith("s:") -> WearArg.Str(text.substring(2))
    text.startsWith("n:") -> WearArg.Num(text.substring(2).toDouble())
    text.startsWith("b:") -> WearArg.Bool(text.substring(2) == "1")
    else -> WearArg.Undefined
  }

  companion object {
    const val MAX_OPERATIONS = 200_000
  }
}
