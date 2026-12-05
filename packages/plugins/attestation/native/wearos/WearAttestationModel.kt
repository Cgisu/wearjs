package wearjs.shell

import java.security.MessageDigest
import java.util.Base64
import org.json.JSONObject

object WearAttestationModel {
  const val MAX_CLIENT_DATA_LENGTH = 4096
  const val MAX_PROJECT_NUMBER_DIGITS = 20

  /** StandardIntegrityErrorCode of the Play Integrity library. */
  const val API_NOT_AVAILABLE = -1
  const val PLAY_STORE_NOT_FOUND = -2
  const val NETWORK_ERROR = -3
  const val APP_NOT_INSTALLED = -5
  const val PLAY_SERVICES_NOT_FOUND = -6
  const val APP_UID_MISMATCH = -7
  const val TOO_MANY_REQUESTS = -8
  const val CANNOT_BIND_TO_SERVICE = -9
  const val GOOGLE_SERVER_UNAVAILABLE = -12
  const val PLAY_STORE_VERSION_OUTDATED = -14
  const val PLAY_SERVICES_VERSION_OUTDATED = -15
  const val CLOUD_PROJECT_NUMBER_IS_INVALID = -16
  const val REQUEST_HASH_TOO_LONG = -17
  const val CLIENT_TRANSIENT_ERROR = -18
  const val INTEGRITY_TOKEN_PROVIDER_INVALID = -19
  const val INTERNAL_ERROR = -100

  val NOT_PREPARED = WearFailure(WearErrorCode.NATIVE_ERROR, "Attestation.assert failed: call prepare first")

  fun notAvailable(method: String): WearFailure =
    WearFailure(WearErrorCode.UNAVAILABLE, "Attestation.$method failed: not available on Wear OS")
  fun invalid(method: String): WearFailure =
    WearFailure(WearErrorCode.INVALID_ARGUMENT, "Attestation.$method failed: invalid arguments")
  fun cancelled(method: String): WearFailure =
    WearFailure(WearErrorCode.CANCELLED, "Attestation.$method failed: cancelled")
  fun closing(method: String): WearFailure =
    WearFailure(WearErrorCode.NATIVE_ERROR, "Attestation.$method failed: the app is closing")

  /**
   * The message of a failed Play Integrity call, from its error code; null is
   * a failure that carries no code. An exception's text is never passed on.
   */
  fun failure(method: String, code: Int?): WearFailure = when (code) {
    API_NOT_AVAILABLE, CANNOT_BIND_TO_SERVICE ->
      WearFailure(WearErrorCode.UNAVAILABLE, "Attestation.$method failed: not supported on this watch")
    NETWORK_ERROR, GOOGLE_SERVER_UNAVAILABLE, CLIENT_TRANSIENT_ERROR, INTERNAL_ERROR ->
      WearFailure(
        WearErrorCode.UNAVAILABLE,
        "Attestation.$method failed: the attestation service is not reachable, try again"
      )
    TOO_MANY_REQUESTS ->
      WearFailure(WearErrorCode.UNAVAILABLE, "Attestation.$method failed: too many requests, try again later")
    PLAY_STORE_NOT_FOUND, PLAY_STORE_VERSION_OUTDATED ->
      WearFailure(WearErrorCode.UNAVAILABLE, "Attestation.$method failed: Google Play Store is missing or out of date")
    PLAY_SERVICES_NOT_FOUND, PLAY_SERVICES_VERSION_OUTDATED ->
      WearFailure(
        WearErrorCode.UNAVAILABLE,
        "Attestation.$method failed: Google Play services is missing or out of date"
      )
    CLOUD_PROJECT_NUMBER_IS_INVALID ->
      WearFailure(WearErrorCode.INVALID_ARGUMENT, "Attestation.$method failed: the cloud project number is not valid")
    APP_NOT_INSTALLED, APP_UID_MISMATCH ->
      WearFailure(WearErrorCode.NATIVE_ERROR, "Attestation.$method failed: the app is not recognized on this watch")
    REQUEST_HASH_TOO_LONG -> invalid(method)
    null -> WearFailure(WearErrorCode.NATIVE_ERROR, "Attestation.$method failed: error unknown")
    else -> WearFailure(WearErrorCode.NATIVE_ERROR, "Attestation.$method failed: error $code")
  }

  fun availabilityJson(supported: Boolean): String = JSONObject().put("supported", supported).toString()

  fun assertJson(token: String): String = JSONObject().put("platform", "google").put("token", token).toString()

  /** The digits of cloudProjectNumber; null when it is not a string of 1 to 20 digits. */
  fun projectDigits(args: JSONObject): String? {
    val text = args.opt("cloudProjectNumber") as? String ?: return null
    if (text.isEmpty() || text.length > MAX_PROJECT_NUMBER_DIGITS) return null
    return if (text.all { it in '0'..'9' }) text else null
  }

  /** The project number the library takes; null when the digits do not fit a Long. */
  fun projectNumber(digits: String): Long? = digits.toLongOrNull()

  /** clientData within its limits, counted in UTF-16 units as the JavaScript side counts them. */
  fun clientData(args: JSONObject): String? =
    (args.opt("clientData") as? String)?.takeIf { it.isNotEmpty() && it.length <= MAX_CLIENT_DATA_LENGTH }

  /**
   * The request hash of a standard request: SHA-256 of the UTF-8 bytes of
   * the client data, base64url without padding (43 characters). The watchOS
   * shell hashes the same bytes, and so does the app's server.
   */
  fun requestHash(clientData: String): String =
    Base64.getUrlEncoder().withoutPadding()
      .encodeToString(MessageDigest.getInstance("SHA-256").digest(clientData.toByteArray(Charsets.UTF_8)))
}

/**
 * The calls that wait for Google Play. Each settles once; a reload settles
 * them all as cancelled, and an answer for a dropped call settles nothing.
 */
class AttestationCalls {
  private class Call(val method: String, val complete: WearCompletion)

  private val waiting = LinkedHashMap<Int, Call>()
  private var next = 0

  val size: Int get() = waiting.size

  fun add(method: String, complete: WearCompletion): Int {
    val id = next++
    waiting[id] = Call(method, complete)
    return id
  }

  /** false when the call was settled or dropped before. */
  fun settle(id: Int, outcome: WearResult): Boolean {
    val call = waiting.remove(id) ?: return false
    call.complete(outcome)
    return true
  }

  fun dropAll() {
    val dropped = waiting.values.toList()
    waiting.clear()
    for (call in dropped) call.complete(WearResult.Failure(WearAttestationModel.cancelled(call.method)))
  }
}

/**
 * One assert: a token request, and after INTEGRITY_TOKEN_PROVIDER_INVALID one
 * new prepare and one more request. A second invalid provider, a failed
 * prepare or any other error ends the call. [request] and [prepare] answer
 * through one of their two callbacks; [settle] is called once.
 */
class AttestationAssertFlow(
  private val request: (onToken: (String) -> Unit, onError: (Int?) -> Unit) -> Unit,
  private val prepare: (onReady: () -> Unit, onError: (Int?) -> Unit) -> Unit,
  private val settle: (WearResult) -> Unit,
) {
  private var retried = false
  private var settled = false

  fun start() {
    attempt()
  }

  private fun attempt() {
    request({ token -> finish(WearResult.json(WearAttestationModel.assertJson(token))) }) { code ->
      if (code == WearAttestationModel.INTEGRITY_TOKEN_PROVIDER_INVALID && !retried) {
        retried = true
        prepare({ attempt() }) { prepareCode -> fail(prepareCode) }
      } else {
        fail(code)
      }
    }
  }

  private fun fail(code: Int?) {
    finish(WearResult.Failure(WearAttestationModel.failure("assert", code)))
  }

  private fun finish(outcome: WearResult) {
    if (settled) return
    settled = true
    settle(outcome)
  }
}
