package wearjs.shell

import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The conformance runs on a device, in QuickJS through the shell's own engine
 * code: WearScriptEngine over the JNI layer and the shim. Each folder of the
 * test APK's assets conformance/<platform>/ is one run: the files of its
 * order.txt are evaluated in that order (the setup files, `--`, the app
 * files), and every host operation the scripts queue is served as the
 * harness protocol says: a `conformance.call` is a call through
 * WearScriptEngine.call, every other operation goes to the driver's
 * __conformanceHost. The transcript must equal the folder's expected.json.
 * Each transcript is also written to the app's files/conformance/ for review.
 * conformance/count.txt holds the number of runs written, which must all be
 * found.
 *
 * The runs are prepared by packages/cli/scripts/conformance-project.mjs of the
 * wear.js repository (`--engine quickjs`); projects that users generate do
 * not have this class.
 */
@RunWith(AndroidJUnit4::class)
class WearConformanceTest {

  @Test
  fun everyRunGivesItsStoredTranscript() {
    val assets = InstrumentationRegistry.getInstrumentation().context.assets
    val out = File(InstrumentationRegistry.getInstrumentation().targetContext.filesDir, "conformance")
    out.deleteRecursively()
    val failures = mutableListOf<String>()
    var runs = 0
    // On a thread with the engine thread's stack, as the runtime enters.
    val work = Thread(null, {
      for (platform in assets.list("conformance")!!.filter { !it.endsWith(".txt") }.sorted()) {
        for (run in assets.list("conformance/$platform")!!.sorted()) {
          val base = "conformance/$platform/$run"
          val read = { name: String -> assets.open("$base/$name").use { String(it.readBytes(), Charsets.UTF_8) } }
          val files = assets.list(base)!!.toSet()
          runs++
          val name = "$platform/$run"
          val limit = if ("limit-ms.txt" in files) read("limit-ms.txt").trim().toLong() * 1_000_000L else null
          val started = System.nanoTime()
          val outcome = ConformanceHarness(read, limit).run()
          Log.i("wear.conformance", "$name ${if (outcome.done) "done" else "failed"} in ${(System.nanoTime() - started) / 1_000_000} ms")
          val written = File(out, "$name.json")
          written.parentFile!!.mkdirs()
          written.writeText(outcome.text)
          when {
            !outcome.done -> failures.add("$name failed: ${outcome.text}")
            "expected.json" !in files -> failures.add("$name has no expected.json; its transcript is in $written")
            canonical(read("expected.json")) != canonical(outcome.text) ->
              failures.add("$name differs from expected.json; its transcript is in $written")
          }
        }
      }
    }, "wear-js", ENGINE_STACK_BYTES)
    work.start()
    work.join()
    val count = assets.open("conformance/count.txt").use { String(it.readBytes(), Charsets.UTF_8) }.trim().toInt()
    Log.i("wear.conformance", "runs=$runs of $count, failed=${failures.size}")
    assertEquals("conformance runs found", count, runs)
    assertEquals(emptyList<String>(), failures)
  }

  /**
   * The JSON text as `JSON.stringify(JSON.parse(text))` gives it, in an
   * engine of its own: the stored file is formatted, the transcript is not.
   */
  private fun canonical(text: String): String {
    var result = ""
    val engine = WearScriptEngine({ op, payloads ->
      if (op == "canonical") result = payloads.firstOrNull() ?: ""
      null
    }, {})
    engine.reset()
    try {
      engine.evaluate("function canonical(t) { __wearHost('canonical', JSON.stringify(JSON.parse(t))) }", "canonical.js")
      engine.call("canonical", listOf(WearArg.Str(text)))
    } finally {
      engine.close()
    }
    return result
  }
}

private class Outcome(val done: Boolean, val text: String)

/** One run in an engine of its own, on the calling thread. */
private class ConformanceHarness(private val read: (String) -> String, limitNanos: Long?) {
  private val queue = ArrayDeque<List<String>>()
  private val rejections = mutableListOf<String>()
  private val engine = WearScriptEngine(
    { op, payloads ->
      queue.addLast(listOf(op) + payloads)
      null
    },
    { report -> rejections.add(report) },
    // A run of the limits has the time limit of an entry lowered.
    limitNanos ?: WearScriptEngine.EVAL_LIMIT_NANOS,
  )
  private var failure: String? = null
  private val order = read("order.txt").lines().filter { it.isNotEmpty() }
  private val setup = order.takeWhile { it != "--" }
  private val app = order.dropWhile { it != "--" }.drop(1)

  fun run(): Outcome {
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
        val op = queue.removeFirst()
        when (op[0]) {
          "conformance.call" -> reportError(engine.call(op[1], op.drop(2).map(::decode)))
          "conformance.done" -> return Outcome(true, op.getOrElse(1) { "" })
          "conformance.fail" -> return Outcome(false, "scenario: ${op.getOrElse(1) { "failed" }}")
          "conformance.restart" -> start(op.getOrElse(1) { "" }, op.getOrElse(2) { "" })
          else -> driver("__conformanceHost", op)
        }
      }
      return Outcome(false, failure ?: "failed")
    } finally {
      engine.close()
    }
  }

  /**
   * A new engine with the setup files evaluated, then the app files. A
   * restart passes the driver's state and the snapshot to restore.
   */
  private fun start(state: String?, snapshot: String) {
    queue.clear()
    engine.reset()
    for (name in setup) {
      val error = engine.evaluate(read(name), name)
      if (error != null) {
        failure = "$name: $error"
        return
      }
    }
    if (state != null) {
      driver("__conformanceResume", listOf(state))
      if (snapshot.isNotEmpty()) reportError(engine.call("__wearRestore", listOf(WearArg.Str(snapshot))))
    }
    for (name in app) {
      if (failure != null) return
      reportError(engine.evaluate(read(name), name))
    }
  }

  /** A call of the driver: its failure ends the run. */
  private fun driver(name: String, args: List<String>) {
    if (failure != null) return
    val error = engine.call(name, args.map { WearArg.Str(it) })
    if (error != null) failure = "$name: $error"
  }

  /** Hands an error of the app, and the rejections no handler took, to the driver. */
  private fun reportError(error: String?) {
    if (error != null) driver("__conformanceHost", listOf("conformance.error", error))
    while (failure == null && rejections.isNotEmpty()) {
      driver("__conformanceHost", listOf("conformance.rejection", rejections.removeAt(0)))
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
