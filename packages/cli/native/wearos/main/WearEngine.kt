package wearjs.shell

import org.mozilla.javascript.BaseFunction
import org.mozilla.javascript.Callable
import org.mozilla.javascript.ClassShutter
import org.mozilla.javascript.ContextFactory
import org.mozilla.javascript.Function as RhinoFunction
import org.mozilla.javascript.RhinoException
import org.mozilla.javascript.Scriptable
import org.mozilla.javascript.ScriptableObject
import org.mozilla.javascript.Context as RhinoContext
import org.mozilla.javascript.Undefined as RhinoUndefined

/** Thrown from the instruction observer; an Error so script try/catch cannot swallow it. */
class WearScriptTimeout(message: String) : Error(message)

/** Thrown where the deadline is checked when the script's heap is over its budget; an Error, as [WearScriptTimeout]. */
class WearScriptMemory : Error(MEMORY_MESSAGE)

/**
 * The share of the Java heap a script may fill. The script shares the heap
 * with the rest of the app, and the heap's limit is the device's, so the
 * script is stopped at [limitBytes], three quarters of the most the heap may
 * grow to (Runtime.maxMemory), before an allocation anywhere in the app fails.
 *
 * The reading of the heap in use counts garbage, so a reading above the
 * budget is taken again after a garbage collection, and only that second
 * reading stops the script. Collections are spaced: another one runs once the
 * heap has grown by half the room between the budget and the most the heap
 * may hold, or [COLLECTION_INTERVAL_NANOS] after the last one, and until then
 * the script runs on. A heap that keeps growing is therefore collected, and
 * the script stopped, before it reaches that most; one allocation larger than
 * the room left is the case the catch of OutOfMemoryError covers.
 *
 * Used on the engine thread only.
 */
class WearHeapBudget(
  val limitBytes: Long = Runtime.getRuntime().maxMemory() / 4 * 3,
  maxBytes: Long = Runtime.getRuntime().maxMemory(),
) {
  private val stepBytes = (maxBytes - limitBytes) / 2
  private var collected = false
  private var collectedAt = 0L
  private var liveBytes = 0L

  /** True when the heap in use, read after a collection, is above [limitBytes]. */
  fun exceeded(): Boolean {
    val runtime = Runtime.getRuntime()
    val used = runtime.totalMemory() - runtime.freeMemory()
    if (used <= limitBytes) return false
    val now = System.nanoTime()
    if (collected && used - liveBytes < stepBytes && now - collectedAt < COLLECTION_INTERVAL_NANOS) {
      return false
    }
    runtime.gc()
    collected = true
    collectedAt = now
    liveBytes = runtime.totalMemory() - runtime.freeMemory()
    return liveBytes > limitBytes
  }

  companion object {
    const val COLLECTION_INTERVAL_NANOS = 500_000_000L
  }
}

/**
 * Creates every Rhino context for the JS thread: interpreted mode, ES6, a
 * bound on nested calls, a class shutter that denies every Java class, and an
 * instruction observer and a top-call check that abort an evaluation running
 * past its deadline or over its heap budget.
 * [limitNanos] is the time one entry into the engine may take; the JVM tests
 * lower it so that a timeout does not take 10 seconds. [overBudget] tells
 * whether the script's heap is over its budget ([WearHeapBudget]); the JVM
 * tests replace it.
 */
class WearContextFactory(
  private val limitNanos: Long = EVAL_LIMIT_NANOS,
  private val overBudget: () -> Boolean = WearHeapBudget()::exceeded,
) : ContextFactory() {
  @Volatile var deadlineNanos = Long.MAX_VALUE

  /**
   * Receives the report of each promise rejection that no handler took by
   * the end of an entry: `Unhandled promise rejection: <reason>`. A report
   * never fails the entry.
   */
  @Volatile var onUnhandledRejection: ((String) -> Unit)? = null

  fun beginEvaluation() {
    deadlineNanos = System.nanoTime() + limitNanos
  }

  override fun makeContext(): RhinoContext {
    val cx = super.makeContext()
    cx.optimizationLevel = -1
    cx.languageVersion = RhinoContext.VERSION_ES6
    cx.instructionObserverThreshold = 10000
    // Interpreted frames live on the heap: deeper recursion fails as a script
    // error ("Exceeded maximum stack depth") instead of filling the heap.
    cx.maximumInterpreterStackDepth = MAX_INTERPRETER_DEPTH
    // The safe standard objects leave out java, Packages and getClass, but
    // without a class shutter Rhino still gives a caught error the Java
    // exception behind it (e.javaException, e.rhinoException), a wrapped Java
    // object. Every class is hidden from scripts; the host function is a
    // BaseFunction, which the shutter does not concern. A context takes one
    // shutter, once, and every context of the shell is made here.
    cx.setClassShutter(ClassShutter { false })
    // A rejection no handler takes is reported after each entry (wearEnter).
    cx.setTrackUnhandledPromiseRejections(true)
    return cx
  }

  override fun observeInstructionCount(cx: RhinoContext, instructionCount: Int) {
    checkLimits()
  }

  // The interpreter adds to the instruction count at a few points only, so a
  // short promise job may never reach the observer, and the loop that runs
  // the jobs is not observed: a job that queues the next one would run without
  // end. Every job's callback starts a top call of its own,
  // so the limits of the entry are checked here as well; they are not reset.
  override fun doTopCall(
    callable: Callable,
    cx: RhinoContext,
    scope: Scriptable,
    thisObj: Scriptable,
    args: Array<Any?>,
  ): Any? {
    checkLimits()
    return super.doTopCall(callable, cx, scope, thisObj, args)
  }

  private fun checkLimits() {
    if (System.nanoTime() - deadlineNanos > 0) {
      throw WearScriptTimeout("script exceeded the 10 second execution limit")
    }
    if (overBudget()) throw WearScriptMemory()
  }

  companion object {
    const val EVAL_LIMIT_NANOS = 10_000_000_000L
    const val MAX_INTERPRETER_DEPTH = __WEAR_TOKEN_MAX_INTERPRETER_DEPTH__
  }
}

/** An argument of a call into the script. Nothing else can be passed. */
sealed class WearArg {
  data class Str(val value: String) : WearArg()
  data class Num(val value: Double) : WearArg()
  data class Bool(val value: Boolean) : WearArg()
  object Undefined : WearArg()

  /** A value Rhino treats as a script primitive: no Java object reaches a script. */
  internal fun toScript(): Any = when (this) {
    is Str -> value
    is Num -> value
    is Bool -> value
    Undefined -> RhinoUndefined.instance
  }
}

/**
 * The script engine of the shell: Rhino, entered through
 * [WearContextFactory], [wearEvaluate] and [wearCall]. One global scope at a
 * time, with the global function `__wearHost` that reaches [host]. Every
 * function runs on the engine thread (WearRuntime), where [reset]
 * entered the context: Rhino contexts are bound to a thread.
 *
 * The rejections no handler took by the end of an entry are handed to
 * [onUnhandledRejection] as `Unhandled promise rejection: <reason>`.
 */
class WearScriptEngine(
  private val host: (String, List<String>) -> String?,
  onUnhandledRejection: (String) -> Unit,
) {
  private val factory = WearContextFactory().also { it.onUnhandledRejection = onUnhandledRejection }
  private var entered = false
  private lateinit var scope: ScriptableObject

  /** Rhino has no heap of its own: the script's objects are in the Java heap. */
  val hasOwnHeap: Boolean get() = false

  /**
   * Enters a new context and builds a new global scope with the host
   * function, so the old script's globals, closures and objects are
   * unreachable. Safe objects omit Packages, java and getClass, and the
   * factory's class shutter hides every Java class, so scripts cannot reach
   * host-language APIs.
   */
  fun reset() {
    if (entered) RhinoContext.exit()
    val cx = factory.enterContext()
    entered = true
    scope = cx.initSafeStandardObjects()
    val function = object : BaseFunction() {
      override fun call(
        cx: RhinoContext, callScope: Scriptable, thisObj: Scriptable, args: Array<Any?>
      ): Any? {
        val op = args.getOrNull(0) as? CharSequence ?: return null
        // The payloads as text; undefined and null are empty, as in the watchOS shell.
        val payloads = (1 until args.size).map { index ->
          when (val value = args[index]) {
            null, is RhinoUndefined -> ""
            is CharSequence -> value.toString()
            else -> RhinoContext.toString(value)
          }
        }
        return host(op.toString(), payloads)
      }
    }
    ScriptableObject.putProperty(scope, "__wearHost", function)
  }

  /** Evaluates a whole script file; the error message or null ([wearEvaluate]). */
  fun evaluate(code: String, filename: String): String? = wearEvaluate(factory, scope, code, filename)

  /** Calls the global function [name] with [args]; the error message or null ([wearCall]). */
  fun call(name: String, args: List<WearArg>): String? = wearCall(factory, scope, name, args)

  /** Always -1: the engine has no heap of its own to read. */
  fun memoryUsed(): Long = -1L

  /** Leaves the context; [reset] enters a new one. */
  fun close() {
    if (entered) RhinoContext.exit()
    entered = false
  }
}

/** The stack of the engine thread: 0, the platform's default. */
const val ENGINE_STACK_BYTES = 0L

/**
 * Evaluates the whole script file [code] in [scope] in the calling thread's
 * current context, which it entered through [factory]. Returns the error
 * message when the script failed, otherwise null; no failure of the script
 * escapes as an exception.
 */
internal fun wearEvaluate(
  factory: WearContextFactory,
  scope: Scriptable,
  code: String,
  filename: String,
): String? = wearEnter(factory) { cx -> cx.evaluateString(scope, code, filename, 1, null) }

/**
 * Calls the global function [name] of [scope] with [args], with the scope as
 * `this`. A name that is not a function at call time is skipped and reports
 * no error. Returns the error message when the call failed, otherwise null.
 * The function is looked up at each call because the script may install it
 * late or replace it.
 */
internal fun wearCall(
  factory: WearContextFactory,
  scope: Scriptable,
  name: String,
  args: List<WearArg>,
): String? = wearEnter(factory) { cx ->
  val target = ScriptableObject.getProperty(scope, name)
  if (target is RhinoFunction) {
    target.call(cx, scope, scope, Array(args.size) { args[it].toScript() })
  }
}

/**
 * One entry into the engine on the calling thread's current context: sets
 * the deadline, runs [body], then runs the promise jobs it queued against the
 * same deadline. Rhino runs queued jobs after a script file that completes
 * and never after a function call, so the drain here is what runs them.
 *
 * A script's own error (RhinoException) leaves the context usable, and the
 * jobs are still run. Running out of Java stack (JSON.parse or JSON.stringify
 * of deeply nested values, recursion through a built-in such as
 * Array.prototype.map) can strike while Rhino unwinds its own bookkeeping,
 * which leaves the context refusing every later evaluation, so after any
 * failure that is not a RhinoException the context is replaced by a new one
 * from [factory], which discards its queued jobs. Scopes do not belong to a
 * context: the script's globals stay as they were.
 *
 * A script over its heap budget is stopped as one past its deadline: the
 * context is replaced, which drops the jobs the entry queued and lets the
 * memory only they held be reclaimed, and the entry's error is
 * [MEMORY_MESSAGE]. An OutOfMemoryError, one allocation larger than the room
 * the budget leaves, is handled the same way; that allocation never
 * happened, so the heap is not full.
 *
 * A job that throws a RhinoException is reported when the entry itself had
 * no error, and the jobs after it still run. Rhino turns an exception thrown
 * by a promise reaction into a rejection of the derived promise, so most
 * script errors inside jobs do not reach this loop.
 *
 * After a drain that leaves the context in place, the rejections no handler
 * took are handed to [WearContextFactory.onUnhandledRejection], at most
 * [MAX_REJECTION_REPORTS] per entry; a replaced context takes its rejections
 * with it.
 *
 * The entry is not reentrant: callers queue every entry on the JS thread and
 * never enter from inside a running script.
 */
private inline fun wearEnter(factory: WearContextFactory, body: (RhinoContext) -> Unit): String? {
  factory.beginEvaluation()
  var error: String? = null
  try {
    body(RhinoContext.getCurrentContext())
  } catch (failure: RhinoException) {
    error = failure.message ?: failure.javaClass.simpleName
  } catch (failure: WearScriptTimeout) {
    renewContext(factory)
    return failure.message ?: "aborted"
  } catch (failure: WearScriptMemory) {
    renewContext(factory)
    return MEMORY_MESSAGE
  } catch (failure: OutOfMemoryError) {
    renewContext(factory)
    return MEMORY_MESSAGE
  } catch (failure: StackOverflowError) {
    renewContext(factory)
    return STACK_OVERFLOW_MESSAGE
  } catch (failure: Exception) {
    renewContext(factory)
    return failure.message ?: failure.javaClass.simpleName
  }
  while (true) {
    try {
      RhinoContext.getCurrentContext().processMicrotasks()
      reportRejections(factory)
      return error
    } catch (failure: RhinoException) {
      if (error == null) error = failure.message ?: failure.javaClass.simpleName
    } catch (failure: WearScriptTimeout) {
      renewContext(factory)
      return error ?: failure.message ?: "aborted"
    } catch (failure: WearScriptMemory) {
      renewContext(factory)
      return error ?: MEMORY_MESSAGE
    } catch (failure: OutOfMemoryError) {
      renewContext(factory)
      return error ?: MEMORY_MESSAGE
    } catch (failure: StackOverflowError) {
      renewContext(factory)
      return error ?: STACK_OVERFLOW_MESSAGE
    } catch (failure: Exception) {
      renewContext(factory)
      return error ?: failure.message ?: failure.javaClass.simpleName
    }
  }
}

/** The most rejections one entry reports; the rest of that entry's are dropped. */
const val MAX_REJECTION_REPORTS = 32

/**
 * Takes the rejections the current context tracked and reports each one
 * through [factory]. The reason is turned into text as `String(reason)`
 * does, which may run a script's toString; a failure there reports the
 * rejection without its reason.
 */
private fun reportRejections(factory: WearContextFactory) {
  val reasons = mutableListOf<Any?>()
  RhinoContext.getCurrentContext().unhandledPromiseTracker.process { reasons.add(it) }
  val report = factory.onUnhandledRejection ?: return
  for (reason in reasons.take(MAX_REJECTION_REPORTS)) {
    val text = try {
      RhinoContext.toString(reason)
    } catch (failure: Throwable) {
      if (failure is VirtualMachineError && failure !is StackOverflowError && failure !is OutOfMemoryError) {
        throw failure
      }
      "(the reason could not be read)"
    }
    report("Unhandled promise rejection: $text")
  }
}

/** Leaves the thread's context and enters a new one from [factory]. */
private fun renewContext(factory: WearContextFactory) {
  RhinoContext.exit()
  factory.enterContext()
}

/** The error of an evaluation that ran out of Java stack. */
const val STACK_OVERFLOW_MESSAGE = "__WEAR_TOKEN_STACK_OVERFLOW_MESSAGE__"

/** The error of an entry stopped over its heap budget; the watchOS shim's text for running out of memory. */
const val MEMORY_MESSAGE = "script failed: out of memory or uncatchable error"
