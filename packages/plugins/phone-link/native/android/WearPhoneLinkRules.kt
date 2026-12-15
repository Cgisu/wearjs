package wearjs.phone

import org.json.JSONObject
import wearjs.shell.WearPhoneLinkCodec
import wearjs.shell.WearPhoneLinkInbox

/** The wear.js error codes the phone side fails with, named as in @wearjs/core. */
enum class WearErrorCode { INVALID_ARGUMENT, NATIVE_ERROR, UNAVAILABLE }

/**
 * A failure of the phone link: a wear.js error code and the message, the
 * ones the PhoneLink failure table of @wearjs/plugin-phone-link lists for
 * the phone.
 */
class WearPhoneLinkError(val code: WearErrorCode, val message: String) {
  override fun toString(): String = "${code.name}: $message"

  companion object {
    fun fail(code: WearErrorCode, message: String): WearPhoneLinkError = WearPhoneLinkError(code, message)
  }
}

/** A message of the watch waiting in the inbox: its id and the message. */
class WearPhoneLinkQueued(val id: String, val message: JSONObject)

/** The rules of the phone side that need no Data Layer. */
object WearPhoneLinkRules {
  /**
   * Why a call cannot carry [value], or null when it can. [method] is
   * "send" or "transfer" (a message) or "updateContext" (a context).
   */
  fun payloadFailure(method: String, value: Any?): WearPhoneLinkError? {
    val what = if (method == "updateContext") "context" else "message"
    if (value !is JSONObject) {
      return WearPhoneLinkError.fail(WearErrorCode.INVALID_ARGUMENT, "PhoneLink.$method needs a $what that is a JSON object")
    }
    val size = WearPhoneLinkCodec.encode(value).size
    if (size > WearPhoneLinkCodec.MAX_PAYLOAD_BYTES) {
      return WearPhoneLinkError.fail(
        WearErrorCode.INVALID_ARGUMENT,
        "PhoneLink.$method failed: the $what is $size bytes as JSON; the limit is ${WearPhoneLinkCodec.MAX_PAYLOAD_BYTES}"
      )
    }
    return null
  }

  /** A call made before WearPhoneLink.start. */
  fun notStarted(method: String): WearPhoneLinkError =
    WearPhoneLinkError.fail(WearErrorCode.UNAVAILABLE, "PhoneLink.$method failed: start() has not been called")

  /** The waiting messages of an inbox in id order; an entry that is not a JSON object is left out. */
  fun queued(inbox: WearPhoneLinkInbox): List<WearPhoneLinkQueued> =
    inbox.entries().mapNotNull { (id, text) ->
      WearPhoneLinkCodec.decodeText(text)?.let { WearPhoneLinkQueued(id, it) }
    }
}
