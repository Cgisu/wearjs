package wearjs.shell

import java.io.File
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.Timeout
import org.json.JSONObject
import org.mozilla.javascript.BaseFunction
import org.mozilla.javascript.Context as RhinoContext
import org.mozilla.javascript.Scriptable
import org.mozilla.javascript.ScriptableObject
import org.mozilla.javascript.Undefined as RhinoUndefined

/**
 * Runs this project's own script in Rhino with the shell's engine code:
 * bootstrap.js and app/app.js from src/main/assets, as the runtime evaluates
 * them, with a host that answers every Ui call with success and every other
 * plugin call with an UNAVAILABLE failure, and that fires due timers for a
 * bounded number of turns. A regular expression the engine cannot parse, or
 * a function it lacks, fails here before the app reaches a watch.
 *
 * Skipped when app/app.js is missing: `wear sync` writes it.
 */
class WearBundleSmokeTest {
  @get:Rule val timeout: Timeout = Timeout.seconds(120)

  private val assets = File("src/main/assets")
  private val factory = WearContextFactory()
  private lateinit var scope: ScriptableObject
  private val queue = mutableListOf<List<String>>()
  private val errors = mutableListOf<String>()
  private val renders = mutableListOf<String>()
  // Timers of the bootstrap by id: when each is due, in virtual milliseconds.
  private val timers = sortedMapOf<Int, Timer>()
  private var now = 0L

  private class Timer(var due: Long, val ms: Long, val repeats: Boolean)

  @Before
  fun enter() {
    val cx = factory.enterContext()
    scope = cx.initSafeStandardObjects()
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
  }

  @After
  fun exit() {
    RhinoContext.exit()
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
    record(name, wearCall(factory, scope, name, args.toList()))
  }

  /** Fires the timer due first, moving the virtual time to it; false when none is set. */
  private fun fireNextTimer(): Boolean {
    val (id, timer) = timers.entries.minByOrNull { it.value.due }?.toPair() ?: return false
    now = maxOf(now, timer.due)
    if (timer.repeats) timer.due = now + maxOf(timer.ms, 1) else timers.remove(id)
    call("__wearTimerFire", WearArg.Num(id.toDouble()))
    return true
  }

  @Test
  fun theAppStartsAndRendersInTheEngine() {
    val bundle = File(assets, "app/app.js")
    Assume.assumeTrue("no ${bundle.path}: run wear sync", bundle.isFile)
    record("bootstrap.js", wearEvaluate(factory, scope, File(assets, "bootstrap.js").readText(), "bootstrap.js"))
    record("app/app.js", wearEvaluate(factory, scope, bundle.readText(), "app/app.js"))
    drain()
    for (turn in 0 until MAX_TIMER_TURNS) {
      if (!fireNextTimer()) break
      drain()
    }
    assertEquals(emptyList<String>(), errors)
    assertTrue("the app sent no render", renders.isNotEmpty())
    for (json in renders) {
      val payload = RenderPayload.parse(json)
      assertNotNull("a render payload does not parse: ${json.take(200)}", payload)
      assertEquals(WearGenerated.SCHEMA_VERSION, payload!!.version)
    }
  }

  companion object {
    const val MAX_OPERATIONS = 100_000
    const val MAX_TIMER_TURNS = 50
  }
}
