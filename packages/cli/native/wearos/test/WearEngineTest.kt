package wearjs.shell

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
    assertNull(run("function d(n) { return n === 0 ? 0 : 1 + d(n - 1) } var depth = d(__WEAR_TOKEN_HALF_INTERPRETER_DEPTH__)"))
    assertEquals("__WEAR_TOKEN_HALF_INTERPRETER_DEPTH__", value("String(depth)"))
  }

  @Test
  fun deeplyNestedJsonIsAScriptErrorAndTheEngineStaysUsable() {
    assertEquals(
      "__WEAR_TOKEN_STACK_OVERFLOW_MESSAGE__",
      run("var s = ''; for (var i = 0; i < 300000; i++) s += '['; JSON.parse(s)"),
    )
    assertEquals(
      "__WEAR_TOKEN_STACK_OVERFLOW_MESSAGE__",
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

  @Test
  fun theBootstrapDefinesEachConsoleMethodWithItsLevel() {
    val bootstrap = File("src/main/assets/bootstrap.js").readText()
    assertNull(run(bootstrap))
    assertNull(
      run(
        """
        var lines = [];
        __wearHost = function (op, text) { if (op === 'console') lines.push(text) };
        console.debug('d', 1); console.log('l'); console.info('i'); console.warn('w'); console.error('e');
        """.trimIndent(),
      ),
    )
    assertEquals("debug: d 1|l|i|warn: w|error: e", value("lines.join('|')"))
  }
}
