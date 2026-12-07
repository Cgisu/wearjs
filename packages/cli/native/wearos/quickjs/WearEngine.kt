package wearjs.shell

/**
 * The natives of libwearjs.so (wear_jni.c): one function per function of the
 * QuickJS shim (WearShim.h) that the watchOS shell compiles as well. Text
 * crosses as UTF-8 bytes. The shim calls the shell through one process-wide
 * function, [host]; it serves the call with the host operations of the
 * engine the calling thread entered last (each entry of [WearScriptEngine]
 * sets them, so engines on several threads, or one after another on the
 * same thread, each reach their own).
 * JNI finds this class, its natives and [host] by name (proguard-rules.pro).
 */
object WearQuickJs {
  init {
    System.loadLibrary("wearjs")
  }

  /** The host operations of the engine the current thread entered last. */
  internal val hosts = ThreadLocal<((String, List<String>) -> String?)?>()

  /** `__wearHost(op, payloads…)` of the script that runs on this thread. */
  @JvmStatic
  fun host(op: ByteArray, payloads: Array<ByteArray>): ByteArray? {
    val handler = hosts.get() ?: return null
    return try {
      handler(String(op, Charsets.UTF_8), payloads.map { String(it, Charsets.UTF_8) })
        ?.toByteArray(Charsets.UTF_8)
    } catch (error: Exception) {
      android.util.Log.w("wear", "host operation failed: ${error.javaClass.simpleName}")
      null
    }
  }

  /** wear_set_limits and wear_engine_new; 0 for a limit is the shim's default. Returns 0 when no engine could be made. */
  @JvmStatic external fun newEngine(evalLimitNanos: Long, memoryLimitBytes: Long): Long
  @JvmStatic external fun freeEngine(engine: Long)
  @JvmStatic external fun eval(engine: Long, code: ByteArray, filename: String): ByteArray?
  @JvmStatic external fun callBegin(engine: Long, name: String): Long
  @JvmStatic external fun callString(call: Long, value: ByteArray)
  @JvmStatic external fun callNumber(call: Long, value: Double)
  @JvmStatic external fun callBool(call: Long, value: Boolean)
  @JvmStatic external fun callUndefined(call: Long)
  @JvmStatic external fun callInvoke(call: Long): ByteArray?
  /** Ends a call without running it, freeing its values. */
  @JvmStatic external fun callCancel(call: Long)
  @JvmStatic external fun takeRejection(engine: Long): ByteArray?
  /** The bytes of the engine's heap; only the measure variant's recorder calls it. */
  @JvmStatic external fun memoryUsed(engine: Long): Long
}

/** An argument of a call into the script. Nothing else can be passed. */
sealed class WearArg {
  data class Str(val value: String) : WearArg()
  data class Num(val value: Double) : WearArg()
  data class Bool(val value: Boolean) : WearArg()
  object Undefined : WearArg()
}

private fun ByteArray?.text(): String? = this?.let { String(it, Charsets.UTF_8) }

/**
 * The script engine of the shell: QuickJS through the shim, as on watchOS.
 * One engine at a time, with the global function `__wearHost` that reaches
 * [host]. Every function runs on the engine thread (WearRuntime), the thread
 * that called [reset].
 *
 * The shim applies the limits of an entry: [evalLimitNanos] of wall-clock
 * time, the promise jobs the entry queued included, and [memoryLimitBytes]
 * of heap. An entry over either fails with the shim's message, the jobs it
 * left queued are dropped, and the engine stays usable. Deeper recursion than
 * the thread's stack allows fails as a catchable "stack overflow" error.
 *
 * After each entry, the rejections no handler took are handed to
 * [onUnhandledRejection] as `Unhandled promise rejection: <reason>`; a
 * report never fails the entry.
 */
class WearScriptEngine(
  private val host: (String, List<String>) -> String?,
  private val onUnhandledRejection: (String) -> Unit,
  private val evalLimitNanos: Long = EVAL_LIMIT_NANOS,
  private val memoryLimitBytes: Long = MEMORY_LIMIT_BYTES,
) {
  private var handle = 0L

  /** QuickJS has a heap of its own, which [memoryUsed] reads. */
  val hasOwnHeap: Boolean get() = true

  /** Replaces the engine, and with it every global of the script, by a new one. */
  fun reset() {
    close()
    handle = WearQuickJs.newEngine(evalLimitNanos, memoryLimitBytes)
  }

  /** Evaluates a whole script file; the error message or null. */
  fun evaluate(code: String, filename: String): String? {
    if (handle == 0L) return MEMORY_MESSAGE
    WearQuickJs.hosts.set(host)
    val error = WearQuickJs.eval(handle, code.toByteArray(Charsets.UTF_8), filename).text()
    reportRejections()
    return error
  }

  /**
   * Calls the global function [name] with [args], with the global object as
   * `this`. A name that is not a function at call time is skipped and
   * reports no error. The function is looked up at each call because the
   * script may install it late or replace it. The error message or null.
   */
  fun call(name: String, args: List<WearArg>): String? {
    if (handle == 0L) return MEMORY_MESSAGE
    WearQuickJs.hosts.set(host)
    val call = WearQuickJs.callBegin(handle, name)
    if (call == 0L) return null
    // The call holds values of the engine until it is invoked or cancelled.
    var ended = false
    val error = try {
      for (arg in args) {
        when (arg) {
          is WearArg.Str -> WearQuickJs.callString(call, arg.value.toByteArray(Charsets.UTF_8))
          is WearArg.Num -> WearQuickJs.callNumber(call, arg.value)
          is WearArg.Bool -> WearQuickJs.callBool(call, arg.value)
          WearArg.Undefined -> WearQuickJs.callUndefined(call)
        }
      }
      ended = true
      WearQuickJs.callInvoke(call).text()
    } finally {
      if (!ended) WearQuickJs.callCancel(call)
    }
    reportRejections()
    return error
  }

  /** The bytes the engine's heap uses, or -1 when the engine is closed. */
  fun memoryUsed(): Long = if (handle == 0L) -1L else WearQuickJs.memoryUsed(handle)

  /** Frees the engine; [reset] makes a new one. */
  fun close() {
    if (handle != 0L) WearQuickJs.freeEngine(handle)
    handle = 0L
    WearQuickJs.hosts.remove()
  }

  private fun reportRejections() {
    while (true) {
      val report = WearQuickJs.takeRejection(handle).text() ?: return
      onUnhandledRejection(report)
    }
  }

  companion object {
    /** The time one entry may take: the shim's default. */
    const val EVAL_LIMIT_NANOS = 10_000_000_000L
    /** The heap of the engine: the shim's default, as on watchOS. */
    const val MEMORY_LIMIT_BYTES = 64L * 1024 * 1024
  }
}

/**
 * The stack of the engine thread: 4 MiB, as WearJsThread on watchOS. The shim
 * lets QuickJS use 3 MiB of it before a script's recursion fails as a
 * catchable stack overflow, and keeps the rest for the shell's code that runs
 * on top of the deepest script frame.
 */
const val ENGINE_STACK_BYTES = 4L * 1024 * 1024

/** The error of an entry stopped over its heap budget; the shim's text for running out of memory. */
const val MEMORY_MESSAGE = "script failed: out of memory or uncatchable error"
