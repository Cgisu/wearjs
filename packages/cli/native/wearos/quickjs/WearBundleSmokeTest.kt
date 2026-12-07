package wearjs.shell

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Runs this project's own script in QuickJS with the shell's engine code, on a
 * device or an emulator (`gradle connectedDebugAndroidTest`): bootstrap.js and
 * app/app.js from the app's assets, as the runtime evaluates them, with a host
 * that answers every Ui call with success and every other plugin call with an
 * UNAVAILABLE failure, and that fires due timers for a bounded number of
 * turns. It loads the bundle in the engine the shell ships and fails when the
 * script does not run there.
 *
 * Skipped when app/app.js is missing: `wear sync` writes it.
 */
@RunWith(AndroidJUnit4::class)
class WearBundleSmokeTest {
  private class Timer(var due: Long, val ms: Long, val repeats: Boolean)

  private val queue = mutableListOf<List<String>>()
  private val errors = mutableListOf<String>()
  private val renders = mutableListOf<String>()
  // Timers of the bootstrap by id: when each is due, in virtual milliseconds.
  private val timers = sortedMapOf<Int, Timer>()
  private var now = 0L
  private val engine = WearScriptEngine(
    { op, payloads ->
      queue.add(listOf(op) + payloads)
      null
    },
    { },
  )

  @Test
  fun theAppStartsAndRendersInTheEngine() {
    val assets = InstrumentationRegistry.getInstrumentation().targetContext.assets
    Assume.assumeTrue("no app/app.js: run wear sync", assets.list("app")?.contains("app.js") == true)
    val read = { name: String -> assets.open(name).use { String(it.readBytes(), Charsets.UTF_8) } }
    var failure: Throwable? = null
    // On a thread with the engine thread's stack, as the runtime enters.
    val work = Thread(null, {
      try {
        engine.reset()
        record("bootstrap.js", engine.evaluate(read("bootstrap.js"), "bootstrap.js"))
        record("app/app.js", engine.evaluate(read("app/app.js"), "app/app.js"))
        drain()
        for (turn in 0 until MAX_TIMER_TURNS) {
          if (!fireNextTimer()) break
          drain()
        }
      } catch (error: Throwable) {
        failure = error
      } finally {
        engine.close()
      }
    }, "wear-js", ENGINE_STACK_BYTES)
    work.start()
    work.join()
    failure?.let { throw it }
    assertEquals(emptyList<String>(), errors)
    assertTrue("the app sent no render", renders.isNotEmpty())
    for (json in renders) {
      val payload = RenderPayload.parse(json)
      assertNotNull("a render payload does not parse: ${json.take(200)}", payload)
      assertEquals(WearGenerated.SCHEMA_VERSION, payload!!.version)
    }
  }

  private fun record(where: String, error: String?) {
    if (error != null) errors.add("$where: $error")
  }

  /** Serves the queued host operations until none is left. */
  private fun drain() {
    var served = 0
    while (queue.isNotEmpty() && served++ < MAX_OPERATIONS) {
      val op = queue.removeAt(0)
      val payloads = op.drop(1)
      when (op[0]) {
        "bridge" -> if (payloads.size == 4) answer(payloads[0], payloads[1], payloads[2], payloads[3])
        "timer.set" -> {
          val spec = JSONObject(payloads[0])
          val ms = spec.optLong("ms", 0)
          timers[spec.getInt("id")] = Timer(now + ms, ms, spec.optBoolean("repeat", false))
        }
        "timer.clear" -> payloads.firstOrNull()?.toIntOrNull()?.let { timers.remove(it) }
        "fetch" -> {
          val id = JSONObject(payloads[0]).getInt("id")
          call(
            "__wearFetchDone",
            WearArg.Num(id.toDouble()),
            WearArg.Num(0.0),
            WearArg.Str(""),
            WearArg.Str("no network in this test"),
          )
        }
      }
    }
  }

  private fun answer(callbackId: String, plugin: String, method: String, argsJson: String) {
    val result = if (plugin == "Ui") {
      if (method == "render") renders.add(argsJson)
      WearResult.ok
    } else {
      WearResult.fail(WearErrorCode.UNAVAILABLE, "$plugin.$method is not available in this test")
    }
    call("__wearNativeResponse", *wearResponseArgs(callbackId, result).toTypedArray())
  }

  private fun call(name: String, vararg args: WearArg) {
    record(name, engine.call(name, args.toList()))
  }

  /** Fires the timer due first, moving the virtual time to it; false when none is set. */
  private fun fireNextTimer(): Boolean {
    val (id, timer) = timers.entries.minByOrNull { it.value.due }?.toPair() ?: return false
    now = maxOf(now, timer.due)
    if (timer.repeats) timer.due = now + maxOf(timer.ms, 1) else timers.remove(id)
    call("__wearTimerFire", WearArg.Num(id.toDouble()))
    return true
  }

  companion object {
    const val MAX_OPERATIONS = 100_000
    const val MAX_TIMER_TURNS = 50
  }
}
