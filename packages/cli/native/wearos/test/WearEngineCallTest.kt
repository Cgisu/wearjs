package wearjs.shell

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.Timeout
import org.mozilla.javascript.BaseFunction
import org.mozilla.javascript.Context as RhinoContext
import org.mozilla.javascript.Function as RhinoFunction
import org.mozilla.javascript.Scriptable
import org.mozilla.javascript.ScriptableObject

/** Calls into the script by function reference (wearCall) and the promise jobs they queue. */
class WearEngineCallTest {
  // Wraps @Before, the test and @After, so the context stays on one thread.
  @get:Rule val timeout: Timeout = Timeout.seconds(120)

  // A lowered limit, so that a runaway entry ends in seconds instead of 10.
  private val factory = WearContextFactory(LIMIT_NANOS)
  private lateinit var scope: ScriptableObject
  private val ops = mutableListOf<String>()
  private val nestedErrors = mutableListOf<String?>()

  @Before
  fun enter() {
    val cx = factory.enterContext()
    scope = cx.initSafeStandardObjects()
    // The same kind of host function the runtime installs: a BaseFunction.
    val host = object : BaseFunction() {
      override fun call(cx: RhinoContext, callScope: Scriptable, thisObj: Scriptable, args: Array<Any?>): Any? {
        val op = args.getOrNull(0)?.toString() ?: return null
        ops.add(op)
        if (op == "fail") throw IllegalStateException("host failure")
        if (op == "reenter") nestedErrors.add(wearCall(factory, scope, args[1].toString(), emptyList()))
        return null
      }
    }
    ScriptableObject.putProperty(scope, "__wearHost", host)
  }

  @After
  fun exit() {
    RhinoContext.exit()
  }

  private fun run(code: String): String? = wearEvaluate(factory, scope, code, "test.js")

  private fun call(name: String, vararg args: WearArg): String? = wearCall(factory, scope, name, args.toList())

  /** Reads a global without entering the engine, so no job runs on the way. */
  private fun global(name: String): String = global(scope, name)

  private fun global(scope: Scriptable, name: String): String =
    RhinoContext.toString(ScriptableObject.getProperty(scope, name))

  /**
   * Runs [body] in a context of [other] with a scope of its own, since a
   * context checks the limits of the factory that made it; the test's own
   * context is entered again afterwards.
   */
  private fun withFactory(other: WearContextFactory, body: (ScriptableObject) -> Unit) {
    RhinoContext.exit()
    try {
      val scope = other.enterContext().initSafeStandardObjects()
      try {
        body(scope)
      } finally {
        RhinoContext.exit()
      }
    } finally {
      factory.enterContext()
    }
  }

  private fun hash(text: String): Int {
    var h = 0
    for (c in text) h = h * 31 + c.code
    return h
  }

  @Test
  fun eachArgumentKindArrivesWithItsValue() {
    assertNull(
      run(
        """
        function probe(s, n, i, t, f, u) {
          seen = [
            typeof s, s, typeof n, n === 1.5, typeof i, i === 42, String(i),
            typeof t, t === true, typeof f, f === false, typeof u, u === undefined,
            arguments.length,
          ].join('|')
        }
        """.trimIndent(),
      ),
    )
    assertNull(
      call(
        "probe",
        WearArg.Str("text"),
        WearArg.Num(1.5),
        WearArg.Num(42.0),
        WearArg.Bool(true),
        WearArg.Bool(false),
        WearArg.Undefined,
      ),
    )
    assertEquals(
      "string|text|number|true|number|true|42|boolean|true|boolean|true|undefined|true|6",
      global("seen"),
    )
  }

  @Test
  fun numbersKeepTheirSpecialValues() {
    assertNull(run("function nums(a, b, c, d) { got = [isNaN(a), b, c, 1 / d].join('|') }"))
    assertNull(
      call(
        "nums",
        WearArg.Num(Double.NaN),
        WearArg.Num(Double.POSITIVE_INFINITY),
        WearArg.Num(-1e308),
        WearArg.Num(-0.0),
      ),
    )
    assertEquals("true|Infinity|-1e+308|-Infinity", global("got"))
  }

  @Test
  fun aStringArgumentIsAScriptStringWithNothingJavaBehindIt() {
    assertNull(
      run(
        "function kind(s) { got = [typeof s, s instanceof String, typeof s.getClass, s.length, s.toUpperCase()].join('|') }",
      ),
    )
    assertNull(call("kind", WearArg.Str("abc")))
    assertEquals("string|false|undefined|3|ABC", global("got"))
  }

  @Test
  fun stringsArriveUnchanged() {
    assertNull(
      run(
        """
        function take(s) {
          got = s
          var h = 0
          for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
          gotHash = h
          gotLength = s.length
        }
        """.trimIndent(),
      ),
    )
    val samples = listOf(
      "",
      "\"double\" and 'single' quotes",
      "back\\slash \\\\ \\u0041 \\n",
      "new\nline\r\nand\ttab",
      "line separator paragraph",
      "nul\u0000inside",
      "astral 😀 face",
      "lone \uD800 high and \uDC00 low",
      "</script><!--",
      "'); __wearHost('fail'); ('",
      "\" + __wearHost('fail') + \"",
    )
    for (sample in samples) {
      assertNull(sample, call("take", WearArg.Str(sample)))
      assertEquals(sample, global("got"))
      assertEquals(sample, sample.length.toString(), global("gotLength"))
      assertEquals(sample, hash(sample).toString(), global("gotHash"))
    }
    assertTrue("no injected text ran", ops.isEmpty())
  }

  @Test
  fun aOneMegabyteStringArrivesUnchanged() {
    assertNull(run("function take(s) { got = s; gotLength = s.length; last = s.charCodeAt(s.length - 1) }"))
    val unit = "{\"k\":\"a\\\"b c \"}\n😀"
    val big = buildString {
      while (length < 1_048_576) append(unit)
      append(' ')
    }
    assertNull(call("take", WearArg.Str(big)))
    assertEquals(big.length.toString(), global("gotLength"))
    assertEquals("8233", global("last"))
    assertEquals(big, global("got"))
  }

  @Test
  fun jsonTextWithLineSeparatorsParsesInTheScript() {
    assertNull(
      run(
        "function parse(text) { var v = JSON.parse(text).v; got = [v.length, v.charCodeAt(1), v.charCodeAt(3)].join('|') }",
      ),
    )
    // Raw separators inside a JSON string value; JSON allows them there and nowhere else.
    assertNull(call("parse", WearArg.Str("{\"v\":\"a b c\"}")))
    assertEquals("5|8232|8233", global("got"))
  }

  @Test
  fun aNameThatIsNotAFunctionIsSkippedWithoutAnError() {
    assertNull(run("var aNumber = 3; var anObject = { call: function () { touched = true } }; var touched = false"))
    assertNull(call("notDefinedAnywhere", WearArg.Str("x")))
    assertNull(call("aNumber"))
    assertNull(call("anObject"))
    assertEquals("false", global("touched"))
  }

  @Test
  fun theFunctionIsLookedUpAtEachCall() {
    assertNull(run("function later() { got = 'first' }"))
    assertNull(call("later"))
    assertEquals("first", global("got"))
    assertNull(run("later = function () { got = 'second' }"))
    assertNull(call("later"))
    assertEquals("second", global("got"))
  }

  @Test
  fun thisIsTheGlobalObject() {
    assertNull(run("var marker = 'global'; function self() { got = this.marker + '|' + (this === globalThis) }"))
    assertNull(call("self"))
    assertEquals("global|true", global("got"))
  }

  @Test
  fun aFunctionThatThrowsIsReportedWithItsMessageAndTheEngineStaysUsable() {
    assertNull(run("var kept = 'yes'; function boom() { throw new Error('bad thing') }; function raw() { throw 'plain text' }"))
    val error = call("boom")
    assertNotNull(error)
    assertTrue(error, error!!.contains("bad thing"))
    val raw = call("raw")
    assertNotNull(raw)
    assertTrue(raw, raw!!.contains("plain text"))
    assertNull(run("var later = kept + '!'"))
    assertEquals("yes!", global("later"))
  }

  @Test
  fun aFunctionCallDoesNotRunJobsByItselfInRhino() {
    // The reason wearCall drains: Rhino runs jobs after a script file, not after a call.
    assertNull(run("var order = []; function queue() { Promise.resolve().then(function () { order.push('job') }) }"))
    val cx = RhinoContext.getCurrentContext()
    val queue = ScriptableObject.getProperty(scope, "queue") as RhinoFunction
    queue.call(cx, scope, scope, emptyArray())
    assertEquals("", global("order"))
    cx.processMicrotasks()
    assertEquals("job", global("order"))
  }

  @Test
  fun jobsQueuedByTheCallHaveRunWhenTheCallReturns() {
    assertNull(
      run(
        """
        var order = []
        function queue(v) {
          Promise.resolve(v)
            .then(function (x) { order.push('a' + x); return x + 1 })
            .then(function (x) { order.push('b' + x); return Promise.resolve(x + 1) })
            .then(function (x) { order.push('c' + x) })
          order.push('sync')
        }
        """.trimIndent(),
      ),
    )
    assertNull(call("queue", WearArg.Num(1.0)))
    assertEquals("sync,a1,b2,c3", global("order"))
  }

  @Test
  fun aJobQueuedBeforeAThrowHasRunAndTheThrowIsReported() {
    assertNull(
      run("var ran = false; function queueThenThrow() { Promise.resolve().then(function () { ran = true }); throw new Error('after queue') }"),
    )
    val error = call("queueThenThrow")
    assertNotNull(error)
    assertTrue(error, error!!.contains("after queue"))
    assertEquals("true", global("ran"))
  }

  @Test
  fun aThrowingReactionRejectsItsPromiseAndTheOtherJobsRun() {
    // Rhino catches a reaction's script error and rejects the derived promise,
    // so it is not an error of the entry.
    assertNull(
      run(
        """
        var next = false, caught = ''
        function queue() {
          Promise.resolve().then(function () { throw new Error('in job') })
            .catch(function (e) { caught = e.message })
          Promise.resolve().then(function () { next = true })
        }
        function unobserved() { Promise.resolve().then(function () { throw new Error('nobody listens') }) }
        """.trimIndent(),
      ),
    )
    assertNull(call("queue"))
    assertEquals("true", global("next"))
    assertEquals("in job", global("caught"))
    assertNull(call("unobserved"))
    assertNull(run("var after = 'ok'"))
    assertEquals("ok", global("after"))
  }

  @Test
  fun aScriptErrorThatEscapesAJobIsReportedAndTheNextJobsRun() {
    // A reaction's handler throws and the reject function of its derived
    // promise throws too: Rhino calls that reject outside its catch, so the
    // error leaves processMicrotasks.
    assertNull(
      run(
        """
        var next = false
        function Capturing(executor) {
          executor(function () {}, function () { throw new Error('reject threw') })
        }
        function queue() {
          var p = Promise.resolve()
          var species = function () {}
          species[Symbol.species] = Capturing
          p.constructor = species
          p.then(function () { throw new Error('handler threw') })
          Promise.resolve().then(function () { next = true })
        }
        """.trimIndent(),
      ),
    )
    val error = call("queue")
    assertNotNull(error)
    assertTrue(error, error!!.contains("reject threw"))
    assertEquals("true", global("next"))
  }

  @Test
  fun anEntryErrorIsKeptOverALaterJobError() {
    assertNull(
      run(
        """
        function Capturing(executor) {
          executor(function () {}, function () { throw new Error('job error') })
        }
        function both() {
          var p = Promise.resolve()
          var species = function () {}
          species[Symbol.species] = Capturing
          p.constructor = species
          p.then(function () { throw new Error('x') })
          throw new Error('entry error')
        }
        """.trimIndent(),
      ),
    )
    val error = call("both")
    assertNotNull(error)
    assertTrue(error, error!!.contains("entry error"))
  }

  @Test
  fun aHostFailureInsideAJobReplacesTheContextAndTheEngineStaysUsable() {
    assertNull(
      run(
        """
        var kept = 'yes', later = false
        function queue() {
          Promise.resolve().then(function () { __wearHost('fail') })
          Promise.resolve().then(function () { later = true })
        }
        """.trimIndent(),
      ),
    )
    assertEquals("host failure", call("queue"))
    // The replaced context took its queued jobs with it.
    assertEquals("false", global("later"))
    assertNull(run("var again = kept + '!'"))
    assertEquals("yes!", global("again"))
  }

  @Test
  fun aCalledFunctionThatNeverEndsIsAbortedAndTheNextCallWorks() {
    assertNull(run("var kept = 'yes'; function spin() { for (;;) {} } function after() { got = kept + '!' }"))
    assertEquals("script exceeded the 10 second execution limit", call("spin"))
    assertNull(call("after"))
    assertEquals("yes!", global("got"))
  }

  @Test
  fun aJobThatNeverEndsIsAbortedAndTheNextCallWorks() {
    assertNull(
      run("var kept = 'yes'; function queueSpin() { Promise.resolve().then(function () { for (;;) {} }) } function after() { got = kept + '!' }"),
    )
    assertEquals("script exceeded the 10 second execution limit", call("queueSpin"))
    assertNull(call("after"))
    assertEquals("yes!", global("got"))
  }

  @Test
  fun aChainOfShortJobsThatNeverEndsIsAborted() {
    // Each job is a top call of its own; the deadline of the entry still holds across them.
    assertNull(run("var count = 0; function again() { count++; Promise.resolve().then(again) } function after() { got = 'ok' }"))
    val started = System.nanoTime()
    assertEquals("script exceeded the 10 second execution limit", call("again"))
    assertTrue(System.nanoTime() - started < LIMIT_NANOS * 3)
    assertTrue(global("count").toDouble() > 1)
    assertNull(call("after"))
    assertEquals("ok", global("got"))
  }

  @Test
  fun aChainOfShortJobsStartedByAScriptFileIsAborted() {
    assertNull(run("var kept = 'yes'; function again() { Promise.resolve().then(again) }"))
    assertEquals("script exceeded the 10 second execution limit", run("again()"))
    assertNull(run("var after = kept + '!'"))
    assertEquals("yes!", global("after"))
  }

  @Test
  fun aScriptFileThatThrowsLeavesItsJobsToTheDrain() {
    // Rhino runs jobs after a script file that completes, not after one that throws.
    assertNull(run("var ran = false"))
    val cx = RhinoContext.getCurrentContext()
    val thrown = runCatching {
      cx.evaluateString(scope, "Promise.resolve().then(function () { ran = true }); throw new Error('x')", "raw.js", 1, null)
    }.exceptionOrNull()
    assertNotNull(thrown)
    assertEquals("false", global("ran"))
    cx.processMicrotasks()
    assertEquals("true", global("ran"))
    // Through wearEvaluate the job has run when the evaluation returns.
    assertNull(run("ran = false"))
    assertNotNull(run("Promise.resolve().then(function () { ran = true }); throw new Error('x')"))
    assertEquals("true", global("ran"))
  }

  /** A chain of promises in which each one waits for the next: none of them can be collected while it grows. */
  private val chain = "var links = 0; function cb() { links++; return Promise.resolve().then(cb) }"

  @Test
  fun aScriptOverTheHeapBudgetIsStoppedAndItsJobsAreDropped() {
    // A budget that finds the heap over it once, at its 5,000th reading.
    var readings = 0
    val budget = WearContextFactory(LIMIT_NANOS) { ++readings == 5_000 }
    withFactory(budget) { scope ->
      assertNull(wearEvaluate(budget, scope, "$chain; var kept = 'yes'; function after() { got = kept + '!' }", "test.js"))
      assertEquals(MEMORY_MESSAGE, wearCall(budget, scope, "cb", emptyList()))
      val links = global(scope, "links")
      assertTrue(links.toDouble() > 1)
      // The next entry runs, and the chain's jobs went with the replaced context.
      assertNull(wearCall(budget, scope, "after", emptyList()))
      assertEquals("yes!", global(scope, "got"))
      assertEquals(links, global(scope, "links"))
    }
  }

  @Test
  fun anEarlierErrorOfTheEntryIsKeptOverTheMemoryStop() {
    var readings = 0
    val budget = WearContextFactory(LIMIT_NANOS) { ++readings == 5_000 }
    withFactory(budget) { scope ->
      assertNull(wearEvaluate(budget, scope, "$chain; function both() { cb(); throw new Error('entry error') }", "test.js"))
      val error = wearCall(budget, scope, "both", emptyList())
      assertNotNull(error)
      assertTrue(error, error!!.contains("entry error"))
      assertTrue(readings >= 5_000)
    }
  }

  @Test
  fun theChainIsStoppedByTheHeapReadingBeforeTheHeapIsFull() {
    val runtime = Runtime.getRuntime()
    runtime.gc()
    val limit = runtime.totalMemory() - runtime.freeMemory() + 48L * 1024 * 1024
    // The shell's time limit: the heap budget, not the deadline, ends the entry.
    val budget = WearContextFactory(overBudget = WearHeapBudget(limit)::exceeded)
    withFactory(budget) { scope ->
      assertNull(wearEvaluate(budget, scope, "$chain; function after() { got = 'ok' }", "test.js"))
      assertEquals(MEMORY_MESSAGE, wearCall(budget, scope, "cb", emptyList()))
      assertTrue(global(scope, "links").toDouble() > 1000)
      assertNull(wearCall(budget, scope, "after", emptyList()))
      assertEquals("ok", global(scope, "got"))
      // What only the dropped jobs held is reclaimed.
      runtime.gc()
      assertTrue(runtime.totalMemory() - runtime.freeMemory() < limit)
    }
  }

  @Test
  fun anAllocationLargerThanAnyHeapIsAnErrorOfTheEntryAndTheNextCallWorks() {
    // A string of 2^31 - 1 characters needs an array larger than a Java VM allocates.
    assertNull(run("var kept = 'yes'; function huge() { return 'x'.repeat(2147483647) } function after() { got = kept + '!' }"))
    assertEquals(MEMORY_MESSAGE, call("huge"))
    assertNull(call("after"))
    assertEquals("yes!", global("got"))
  }

  @Test
  fun theDefaultBudgetIsThreeQuartersOfTheHeap() {
    assertEquals(Runtime.getRuntime().maxMemory() / 4 * 3, WearHeapBudget().limitBytes)
  }

  @Test
  fun eachEntryGetsAFreshDeadline() {
    assertNull(run("function busy() { var end = Date.now() + ${LIMIT_NANOS / 1_000_000 * 6 / 10}; while (Date.now() < end) {} }"))
    // Together the calls take longer than one limit; each alone does not.
    assertNull(call("busy"))
    assertNull(call("busy"))
  }

  @Test
  fun runawayRecursionInACalledFunctionIsAScriptErrorAndItsJobsStillRun() {
    assertNull(
      run(
        """
        var ran = false
        function f(n) { return f(n + 1) + 1 }
        function deep() { Promise.resolve().then(function () { ran = true }); f(0) }
        function after() { got = 'ok' }
        """.trimIndent(),
      ),
    )
    val error = call("deep")
    assertNotNull(error)
    assertTrue(error, error!!.contains("stack depth"))
    assertEquals("true", global("ran"))
    assertNull(call("after"))
    assertEquals("ok", global("got"))
  }

  @Test
  fun runawayRecursionInsideAJobRejectsItsPromise() {
    assertNull(
      run(
        """
        var caught = ''
        function f(n) { return f(n + 1) + 1 }
        function deepJob() { Promise.resolve().then(function () { f(0) }).catch(function (e) { caught = String(e) }) }
        """.trimIndent(),
      ),
    )
    assertNull(call("deepJob"))
    assertTrue(global("caught"), global("caught").contains("stack depth"))
  }

  @Test
  fun deeplyNestedJsonThroughACallIsAScriptErrorAndTheEngineStaysUsable() {
    assertNull(run("var kept = 'yes'; function nest(text) { JSON.parse(text) } function after() { got = kept + '!' }"))
    assertEquals(STACK_OVERFLOW_MESSAGE, call("nest", WearArg.Str("[".repeat(300_000))))
    assertNull(call("after"))
    assertEquals("yes!", global("got"))
  }

  @Test
  fun calledCodeAndItsJobsReachNoJavaObjects() {
    assertNull(
      run(
        """
        function names() {
          return [typeof java, typeof Packages, typeof getClass, typeof JavaAdapter, typeof JavaImporter, typeof importPackage].join(',')
        }
        function errorKinds() {
          var seen = []
          try { null.x } catch (e) { seen.push(typeof e.javaException, typeof e.rhinoException) }
          return seen.join(',')
        }
        function probe() {
          inCall = names() + '|' + errorKinds()
          Promise.resolve().then(function () { inJob = names() + '|' + errorKinds() })
        }
        """.trimIndent(),
      ),
    )
    assertNull(call("probe"))
    val expected = "undefined,undefined,undefined,undefined,undefined,undefined|undefined,undefined"
    assertEquals(expected, global("inCall"))
    assertEquals(expected, global("inJob"))
  }

  @Test
  fun aReplacedContextKeepsTheLimits() {
    assertNull(run("function spin() { for (;;) {} } function f(n) { return f(n + 1) + 1 } function deep() { f(0) }"))
    assertNotNull(call("spin"))
    val cx = RhinoContext.getCurrentContext()
    assertTrue(runCatching { cx.setClassShutter { true } }.exceptionOrNull() is SecurityException)
    assertEquals(WearContextFactory.MAX_INTERPRETER_DEPTH, cx.maximumInterpreterStackDepth)
    val error = call("deep")
    assertNotNull(error)
    assertTrue(error, error!!.contains("stack depth"))
  }

  @Test
  fun aNestedCallRunsInsideTheRunningScript() {
    // The runtime never enters the engine from inside a script (every entry is
    // queued); this records what a nested entry does if one happens.
    assertNull(
      run(
        """
        var order = []
        function inner() { order.push('inner') }
        function outer() {
          Promise.resolve().then(function () { order.push('outer job') })
          __wearHost('reenter', 'inner')
          order.push('outer continues')
        }
        """.trimIndent(),
      ),
    )
    assertNull(call("outer"))
    assertEquals(listOf<String?>(null), nestedErrors)
    // The nested entry drains the queue in the middle of the outer function.
    assertEquals("inner,outer job,outer continues", global("order"))
  }

  @Test
  fun aNestedCallThatTimesOutLeavesTheEngineUsable() {
    assertNull(
      run(
        """
        var order = []
        function spin() { for (;;) {} }
        function outer() {
          __wearHost('reenter', 'spin')
          order.push('outer continues')
          Promise.resolve().then(function () { order.push('job after replacement') })
        }
        function after() { got = 'ok' }
        """.trimIndent(),
      ),
    )
    // The nested entry replaces the context under the running outer function,
    // which completes on the context it started with. A job it queues after
    // that lands on the replaced context and never runs.
    assertNull(call("outer"))
    assertEquals(listOf<String?>("script exceeded the 10 second execution limit"), nestedErrors)
    assertEquals("outer continues", global("order"))
    assertNull(call("after"))
    assertEquals("ok", global("got"))
  }

  @Test
  fun aResponsePassesTheCodeAndTheMessageOfAFailureUnchanged() {
    assertNull(
      run(
        """
        function __wearNativeResponse(id, data, code, message) {
          got = [id, typeof data, data, typeof code, code, message, arguments.length].join('|')
        }
        """.trimIndent(),
      ),
    )
    val message = "Motion.startUpdates failed: \"quoted\"   and 😀"
    assertNull(
      call(
        "__wearNativeResponse",
        *wearResponseArgs("Motion.startUpdates.3", WearResult.fail(WearErrorCode.UNAVAILABLE, message)).toTypedArray(),
      ),
    )
    assertEquals("Motion.startUpdates.3|undefined||string|UNAVAILABLE|$message|4", global("got"))
    assertNull(call("__wearNativeResponse", *wearResponseArgs("Ui.render.1", WearResult.json("{\"a\":1}")).toTypedArray()))
    assertEquals("Ui.render.1|string|{\"a\":1}|undefined|||2", global("got"))
    assertNull(call("__wearNativeResponse", *wearResponseArgs("Ui.render.2", WearResult.ok).toTypedArray()))
    assertEquals("Ui.render.2|undefined||undefined|||2", global("got"))
  }

  @Test
  fun anUnhandledRejectionIsReportedAndDoesNotFailTheEntry() {
    val reports = mutableListOf<String>()
    factory.onUnhandledRejection = { reports.add(it) }
    assertNull(
      run(
        """
        function reject() { Promise.reject(new Error('lost')) }
        function handled() { Promise.reject(new Error('kept')).catch(function () { caught = 'yes' }) }
        function throwsInThen() { Promise.resolve().then(function () { throw new TypeError('in then') }) }
        """.trimIndent(),
      ),
    )
    assertNull(call("reject"))
    assertEquals(listOf("Unhandled promise rejection: Error: lost"), reports)
    reports.clear()
    assertNull(call("handled"))
    assertEquals("yes", global("caught"))
    assertEquals(emptyList<String>(), reports)
    assertNull(call("throwsInThen"))
    assertEquals(listOf("Unhandled promise rejection: TypeError: in then"), reports)
  }

  @Test
  fun anEntryReportsAtMostThirtyTwoRejections() {
    val reports = mutableListOf<String>()
    factory.onUnhandledRejection = { reports.add(it) }
    assertNull(run("function many() { for (var i = 0; i < 40; i++) Promise.reject(i) }"))
    assertNull(call("many"))
    assertEquals(MAX_REJECTION_REPORTS, reports.size)
    // Rhino's tracker keeps no order, so which 32 of the 40 are reported is open.
    val all = (0 until 40).map { "Unhandled promise rejection: $it" }.toSet()
    assertEquals(MAX_REJECTION_REPORTS, reports.toSet().size)
    assertTrue(all.containsAll(reports))
    // The rest were taken with the others: the next entry reports none of them.
    reports.clear()
    assertNull(run("1"))
    assertEquals(emptyList<String>(), reports)
  }

  private companion object {
    const val LIMIT_NANOS = 2_000_000_000L
  }
}
