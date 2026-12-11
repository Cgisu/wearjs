package wearjs.shell

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The execution limits of QuickJS through JNI, on a device or an emulator
 * (`gradle connectedDebugAndroidTest`): each script runs in the engine the
 * shell ships, with its default limits, on a thread with the engine thread's
 * stack, as the runtime enters it. A script that recurses too deeply, loops
 * without end, allocates without end or parses too deeply nested JSON fails
 * with the documented error, and the same engine runs the next script.
 */
@RunWith(AndroidJUnit4::class)
class WearEngineLimitsTest {
  /** Runs [block] with a new engine on a thread like the engine thread. */
  private fun onEngineThread(block: (WearScriptEngine) -> Unit) {
    var failure: Throwable? = null
    val work = Thread(null, {
      val engine = WearScriptEngine({ _, _ -> null }, { })
      try {
        engine.reset()
        block(engine)
      } catch (error: Throwable) {
        failure = error
      } finally {
        engine.close()
      }
    }, "wear-js", ENGINE_STACK_BYTES)
    work.start()
    work.join()
    failure?.let { throw it }
  }

  /** The engine still evaluates a script and keeps its globals. */
  private fun assertUsable(engine: WearScriptEngine) {
    assertNull(engine.evaluate("var after = [1, 2, 3].map(function (n) { return n * 2 }).join(',')", "after.js"))
    assertNull(engine.evaluate("if (after !== '2,4,6') throw new Error(after)", "check.js"))
  }

  @Test
  fun deepRecursionIsAnErrorTheScriptCatches() = onEngineThread { engine ->
    assertNull(
      engine.evaluate(
        "var caught = ''; function down(n) { return down(n + 1) + 1 }\n" +
          "try { down(0) } catch (error) { caught = String(error) }",
        "recursion.js",
      ),
    )
    assertNull(engine.evaluate("if (caught !== 'InternalError: stack overflow') throw new Error(caught)", "caught.js"))
    // Not caught, it ends the entry with the same error.
    val uncaught = engine.evaluate("function deeper(n) { return deeper(n + 1) + 1 } deeper(0)", "uncaught.js")
    assertTrue("uncaught: $uncaught", uncaught?.contains("stack overflow") == true)
    assertUsable(engine)
  }

  @Test
  fun anEndlessLoopStopsAtTheTimeLimit() = onEngineThread { engine ->
    val started = System.nanoTime()
    assertEquals("script exceeded the 10 second execution limit", engine.evaluate("for (;;) {}", "spin.js"))
    val seconds = (System.nanoTime() - started) / 1e9
    assertTrue("stopped after $seconds s", seconds >= 9.5 && seconds < 30)
    assertUsable(engine)
  }

  @Test
  fun anEndlessAllocationStopsAtTheHeapLimit() = onEngineThread { engine ->
    assertEquals(
      MEMORY_MESSAGE,
      engine.evaluate("var kept = []; for (;;) { kept.push(new Array(4096).fill(kept.length)) }", "grow.js"),
    )
    assertTrue(engine.memoryUsed() <= WearScriptEngine.MEMORY_LIMIT_BYTES)
    // The script's own global holds what it allocated; dropping it gives the memory back.
    assertNull(engine.evaluate("kept = null", "drop.js"))
    assertUsable(engine)
  }

  @Test
  fun deeplyNestedJsonIsASyntaxErrorTheScriptCatches() = onEngineThread { engine ->
    assertNull(
      engine.evaluate(
        "var text = new Array(200001).join('[') + new Array(200001).join(']'); var parsed = ''\n" +
          "try { JSON.parse(text) } catch (error) { parsed = error.name + ': ' + error.message }\n" +
          "var nested = []; for (var i = 0; i < 200000; i++) nested = [nested]; var written = ''\n" +
          "try { JSON.stringify(nested) } catch (error) { written = error.name + ': ' + error.message }",
        "nested.js",
      ),
    )
    assertNull(engine.evaluate("if (parsed !== 'SyntaxError: stack overflow') throw new Error(parsed)", "parsed.js"))
    assertNull(engine.evaluate("if (written !== 'InternalError: stack overflow') throw new Error(written)", "written.js"))
    assertUsable(engine)
  }
}
