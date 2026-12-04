package wearjs.shell

/**
 * A failure a plugin handler completes with. [code] is `error.code` in
 * JavaScript; [message] is for people and may change.
 */
data class WearFailure(val code: WearErrorCode, val message: String)

/** What a plugin handler completes with. */
sealed class WearResult {
  /** The call succeeded. [json] is the result as JSON text, or null for none. */
  data class Success(val json: String?) : WearResult()

  /** The call failed with [failure]. */
  data class Failure(val failure: WearFailure) : WearResult()

  companion object {
    /** Success without a result. */
    val ok: WearResult = Success(null)

    /** Success with a result, as JSON text. */
    fun json(text: String): WearResult = Success(text)

    /** A failure with its code. */
    fun fail(code: WearErrorCode, message: String): WearResult = Failure(WearFailure(code, message))
  }
}

/** Completes a plugin call; called once, from any thread. */
typealias WearCompletion = (WearResult) -> Unit

/** A plugin method handler: the method name, the arguments as JSON text, and the completion. */
typealias WearPluginHandler = (method: String, argsJson: String, complete: WearCompletion) -> Unit

/**
 * The arguments of __wearNativeResponse(callbackId, dataJson, errorCode,
 * errorMessage) for [result]: a success has no code, a failure no data.
 */
fun wearResponseArgs(callbackId: String, result: WearResult): List<WearArg> = when (result) {
  is WearResult.Success -> listOf(WearArg.Str(callbackId), result.json?.let { WearArg.Str(it) } ?: WearArg.Undefined)
  is WearResult.Failure -> listOf(
    WearArg.Str(callbackId),
    WearArg.Undefined,
    WearArg.Str(result.failure.code.name),
    WearArg.Str(result.failure.message),
  )
}

/**
 * The code of an exception: a missing permission, a cancel, a timeout or a
 * refused argument. Sources map their library's own errors first and fall
 * back to this.
 */
fun wearErrorCodeOf(error: Throwable): WearErrorCode = when (error) {
  is SecurityException -> WearErrorCode.PERMISSION_DENIED
  is java.util.concurrent.CancellationException -> WearErrorCode.CANCELLED
  is java.net.SocketTimeoutException, is java.util.concurrent.TimeoutException -> WearErrorCode.TIMEOUT
  is IllegalArgumentException -> WearErrorCode.INVALID_ARGUMENT
  else -> WearErrorCode.NATIVE_ERROR
}
