/**
 * Kotlin sources of the Attestation plugin on Wear OS, generated into the
 * shell only when `capabilities.attestation` is on: the pure model (argument
 * checks, the error code to message mapping, the request hash, the calls
 * that wait, and the one retry after an invalid token provider) with its JVM
 * tests, and the source behind the `Attestation` handler, on the Play
 * Integrity standard API. Results carry integrity tokens; nothing in these
 * files logs them, and nothing is verified on the watch.
 */

import { SHELL_PACKAGE } from './wearos-kotlin'

/** The model: no Android classes, so it runs in plain JVM tests (org.json only). */
export const wearAttestationModelKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import java.security.MessageDigest
import java.util.Base64
import org.json.JSONObject

/** A settled call: a result or an error message. */
data class AttestationOutcome(val result: String?, val error: String?)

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

  const val NOT_PREPARED = "Attestation.assert failed: call prepare first"

  fun notAvailable(method: String): String = "Attestation.$method failed: not available on Wear OS"
  fun invalid(method: String): String = "Attestation.$method failed: invalid arguments"
  fun cancelled(method: String): String = "Attestation.$method failed: cancelled"
  fun closing(method: String): String = "Attestation.$method failed: the app is closing"

  /**
   * The message of a failed Play Integrity call, from its error code; null is
   * a failure that carries no code. An exception's text is never passed on.
   */
  fun failure(method: String, code: Int?): String = "Attestation.$method failed: " + when (code) {
    API_NOT_AVAILABLE, CANNOT_BIND_TO_SERVICE -> "not supported on this watch"
    NETWORK_ERROR, GOOGLE_SERVER_UNAVAILABLE, CLIENT_TRANSIENT_ERROR, INTERNAL_ERROR -> "the attestation service is not reachable, try again"
    TOO_MANY_REQUESTS -> "too many requests, try again later"
    PLAY_STORE_NOT_FOUND, PLAY_STORE_VERSION_OUTDATED -> "Google Play Store is missing or out of date"
    PLAY_SERVICES_NOT_FOUND, PLAY_SERVICES_VERSION_OUTDATED -> "Google Play services is missing or out of date"
    CLOUD_PROJECT_NUMBER_IS_INVALID -> "the cloud project number is not valid"
    APP_NOT_INSTALLED, APP_UID_MISMATCH -> "the app is not recognized on this watch"
    REQUEST_HASH_TOO_LONG -> "invalid arguments"
    null -> "error unknown"
    else -> "error $code"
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
  private class Call(val method: String, val complete: (String?, String?) -> Unit)

  private val waiting = LinkedHashMap<Int, Call>()
  private var next = 0

  val size: Int get() = waiting.size

  fun add(method: String, complete: (String?, String?) -> Unit): Int {
    val id = next++
    waiting[id] = Call(method, complete)
    return id
  }

  /** false when the call was settled or dropped before. */
  fun settle(id: Int, outcome: AttestationOutcome): Boolean {
    val call = waiting.remove(id) ?: return false
    call.complete(outcome.result, outcome.error)
    return true
  }

  fun dropAll() {
    val dropped = waiting.values.toList()
    waiting.clear()
    for (call in dropped) call.complete(null, WearAttestationModel.cancelled(call.method))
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
  private val settle: (AttestationOutcome) -> Unit,
) {
  private var retried = false
  private var settled = false

  fun start() {
    attempt()
  }

  private fun attempt() {
    request({ token -> finish(AttestationOutcome(WearAttestationModel.assertJson(token), null)) }) { code ->
      if (code == WearAttestationModel.INTEGRITY_TOKEN_PROVIDER_INVALID && !retried) {
        retried = true
        prepare({ attempt() }) { prepareCode -> fail(prepareCode) }
      } else {
        fail(code)
      }
    }
  }

  private fun fail(code: Int?) {
    finish(AttestationOutcome(null, WearAttestationModel.failure("assert", code)))
  }

  private fun finish(outcome: AttestationOutcome) {
    if (settled) return
    settled = true
    settle(outcome)
  }
}
`

export const wearAttestationModelTestKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WearAttestationModelTest {

  private class Run(val outcome: AttestationOutcome, val requests: Int, val prepares: Int)

  /**
   * Runs one assert against scripted answers: a String is a token, an Int an
   * error code; for prepare, null is success.
   */
  private fun assertWith(requests: List<Any>, prepares: List<Int?> = emptyList()): Run {
    var requested = 0
    var prepared = 0
    val settled = mutableListOf<AttestationOutcome>()
    AttestationAssertFlow(
      request = { onToken, onError ->
        val answer = requests[requested++]
        if (answer is String) onToken(answer) else onError(answer as Int)
      },
      prepare = { onReady, onError ->
        val answer = prepares[prepared++]
        if (answer == null) onReady() else onError(answer)
      },
      settle = { settled.add(it) },
    ).start()
    assertEquals(1, settled.size)
    return Run(settled[0], requested, prepared)
  }

  @Test
  fun theProjectNumberIsOneToTwentyDigitsThatFitALong() {
    fun digits(value: Any?): String? = WearAttestationModel.projectDigits(JSONObject().put("cloudProjectNumber", value))
    assertEquals("123456789012", digits("123456789012"))
    assertEquals("0", digits("0"))
    assertEquals("9".repeat(20), digits("9".repeat(20)))
    assertNull(digits(""))
    assertNull(digits("1".repeat(21)))
    assertNull(digits("12a"))
    assertNull(digits("-1"))
    assertNull(digits(" 1"))
    assertNull(digits("1.5"))
    // Digits of other scripts are not digits here.
    assertNull(digits("\\u0661\\u0662"))
    // A number is not a string of digits.
    assertNull(digits(123456789012L))
    assertNull(WearAttestationModel.projectDigits(JSONObject()))
    assertEquals(123456789012L, WearAttestationModel.projectNumber("123456789012"))
    assertEquals(Long.MAX_VALUE, WearAttestationModel.projectNumber("9223372036854775807"))
    // Twenty digits pass the check and can still exceed a Long.
    assertNull(WearAttestationModel.projectNumber("9223372036854775808"))
    assertNull(WearAttestationModel.projectNumber("9".repeat(20)))
  }

  @Test
  fun clientDataIsOneTo4096Characters() {
    fun data(value: Any?): String? = WearAttestationModel.clientData(JSONObject().put("clientData", value))
    assertEquals("x", data("x"))
    assertEquals(4096, data("d".repeat(4096))!!.length)
    assertNull(data(""))
    assertNull(data("d".repeat(4097)))
    assertNull(data(7))
    assertNull(WearAttestationModel.clientData(JSONObject()))
  }

  @Test
  fun theRequestHashIsTheUnpaddedBase64UrlSha256OfTheUtf8Bytes() {
    // SHA-256("abc") = ba7816bf 8f01cfea 414140de 5dae2223 b00361a3 96177a9c b410ff61 f20015ad
    assertEquals("ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0", WearAttestationModel.requestHash("abc"))
    assertEquals("47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU", WearAttestationModel.requestHash(""))
    // Characters outside ASCII are hashed as UTF-8.
    assertEquals(
      "Qo2bgWurq2LzTnQVU1DhDuSRMI4OBpsgDxdy3OFtY9I",
      WearAttestationModel.requestHash("{\\"challenge\\":\\"\\u00e9\\u2713\\",\\"n\\":1}"),
    )
    val longest = WearAttestationModel.requestHash("a".repeat(WearAttestationModel.MAX_CLIENT_DATA_LENGTH))
    assertEquals("yT7uLQ2wLxCsx0YNlXbhItz4zVPEv438rhs-dOvP_1o", longest)
    assertTrue(longest.matches(Regex("[A-Za-z0-9_-]{43}")))
  }

  @Test
  fun everyErrorCodeHasItsMessage() {
    val expected = mapOf(
      -1 to "not supported on this watch",
      -9 to "not supported on this watch",
      -3 to "the attestation service is not reachable, try again",
      -12 to "the attestation service is not reachable, try again",
      -18 to "the attestation service is not reachable, try again",
      -100 to "the attestation service is not reachable, try again",
      -8 to "too many requests, try again later",
      -2 to "Google Play Store is missing or out of date",
      -14 to "Google Play Store is missing or out of date",
      -6 to "Google Play services is missing or out of date",
      -15 to "Google Play services is missing or out of date",
      -16 to "the cloud project number is not valid",
      -5 to "the app is not recognized on this watch",
      -7 to "the app is not recognized on this watch",
      -17 to "invalid arguments",
      // An invalid provider that the retry did not cure, and codes without a name.
      -19 to "error -19",
      -4 to "error -4",
      7 to "error 7",
    )
    for ((code, text) in expected) {
      assertEquals("Attestation.assert failed: $text", WearAttestationModel.failure("assert", code))
    }
    assertEquals("Attestation.prepare failed: error unknown", WearAttestationModel.failure("prepare", null))
    assertEquals(
      "Attestation.prepare failed: the cloud project number is not valid",
      WearAttestationModel.failure("prepare", WearAttestationModel.CLOUD_PROJECT_NUMBER_IS_INVALID),
    )
  }

  @Test
  fun theConstantsAreTheLibrarysErrorCodes() {
    assertEquals(-1, WearAttestationModel.API_NOT_AVAILABLE)
    assertEquals(-2, WearAttestationModel.PLAY_STORE_NOT_FOUND)
    assertEquals(-3, WearAttestationModel.NETWORK_ERROR)
    assertEquals(-5, WearAttestationModel.APP_NOT_INSTALLED)
    assertEquals(-6, WearAttestationModel.PLAY_SERVICES_NOT_FOUND)
    assertEquals(-7, WearAttestationModel.APP_UID_MISMATCH)
    assertEquals(-8, WearAttestationModel.TOO_MANY_REQUESTS)
    assertEquals(-9, WearAttestationModel.CANNOT_BIND_TO_SERVICE)
    assertEquals(-12, WearAttestationModel.GOOGLE_SERVER_UNAVAILABLE)
    assertEquals(-14, WearAttestationModel.PLAY_STORE_VERSION_OUTDATED)
    assertEquals(-15, WearAttestationModel.PLAY_SERVICES_VERSION_OUTDATED)
    assertEquals(-16, WearAttestationModel.CLOUD_PROJECT_NUMBER_IS_INVALID)
    assertEquals(-17, WearAttestationModel.REQUEST_HASH_TOO_LONG)
    assertEquals(-18, WearAttestationModel.CLIENT_TRANSIENT_ERROR)
    assertEquals(-19, WearAttestationModel.INTEGRITY_TOKEN_PROVIDER_INVALID)
    assertEquals(-100, WearAttestationModel.INTERNAL_ERROR)
  }

  @Test
  fun theOtherMessagesNameTheMethod() {
    assertEquals("Attestation.createKey failed: not available on Wear OS", WearAttestationModel.notAvailable("createKey"))
    assertEquals("Attestation.assert failed: invalid arguments", WearAttestationModel.invalid("assert"))
    assertEquals("Attestation.prepare failed: cancelled", WearAttestationModel.cancelled("prepare"))
    assertEquals("Attestation.assert failed: the app is closing", WearAttestationModel.closing("assert"))
    assertEquals("Attestation.assert failed: call prepare first", WearAttestationModel.NOT_PREPARED)
  }

  @Test
  fun resultsCarryThePlatformAndTheToken() {
    val result = JSONObject(WearAttestationModel.assertJson("tok.en"))
    assertEquals("google", result.getString("platform"))
    assertEquals("tok.en", result.getString("token"))
    assertTrue(JSONObject(WearAttestationModel.availabilityJson(true)).getBoolean("supported"))
    assertFalse(JSONObject(WearAttestationModel.availabilityJson(false)).getBoolean("supported"))
  }

  @Test
  fun aTokenSettlesTheAssertWithoutANewPrepare() {
    val flow = assertWith(listOf("token-1"))
    assertNull(flow.outcome.error)
    assertEquals("token-1", JSONObject(flow.outcome.result!!).getString("token"))
    assertEquals(1, flow.requests)
    assertEquals(0, flow.prepares)
  }

  @Test
  fun anInvalidProviderIsPreparedAgainOnceAndTheRequestRetriedOnce() {
    val invalid = WearAttestationModel.INTEGRITY_TOKEN_PROVIDER_INVALID
    val cured = assertWith(listOf(invalid, "token-2"), listOf(null))
    assertNull(cured.outcome.error)
    assertEquals("token-2", JSONObject(cured.outcome.result!!).getString("token"))
    assertEquals(2, cured.requests)
    assertEquals(1, cured.prepares)

    // Still invalid after the new provider: no second prepare, no third request.
    val twice = assertWith(listOf(invalid, invalid, "never"), listOf(null, null))
    assertEquals("Attestation.assert failed: error -19", twice.outcome.error)
    assertNull(twice.outcome.result)
    assertEquals(2, twice.requests)
    assertEquals(1, twice.prepares)

    // Another error on the retry ends the call with its own message.
    val other = assertWith(listOf(invalid, WearAttestationModel.TOO_MANY_REQUESTS), listOf(null))
    assertEquals("Attestation.assert failed: too many requests, try again later", other.outcome.error)
    assertEquals(2, other.requests)
    assertEquals(1, other.prepares)
  }

  @Test
  fun aFailedPrepareEndsTheAssertWithoutASecondRequest() {
    val flow = assertWith(
      listOf(WearAttestationModel.INTEGRITY_TOKEN_PROVIDER_INVALID, "never"),
      listOf(WearAttestationModel.NETWORK_ERROR),
    )
    assertEquals(
      "Attestation.assert failed: the attestation service is not reachable, try again",
      flow.outcome.error,
    )
    assertEquals(1, flow.requests)
    assertEquals(1, flow.prepares)
  }

  @Test
  fun anyOtherErrorEndsTheAssertAtOnce() {
    val flow = assertWith(listOf(WearAttestationModel.NETWORK_ERROR, "never"), listOf(null))
    assertEquals(
      "Attestation.assert failed: the attestation service is not reachable, try again",
      flow.outcome.error,
    )
    assertEquals(1, flow.requests)
    assertEquals(0, flow.prepares)
  }

  @Test
  fun anAnswerThatComesTwiceSettlesOnce() {
    val settled = mutableListOf<AttestationOutcome>()
    AttestationAssertFlow(
      request = { onToken, onError ->
        onToken("first")
        onToken("second")
        onError(WearAttestationModel.NETWORK_ERROR)
      },
      prepare = { onReady, _ -> onReady() },
      settle = { settled.add(it) },
    ).start()
    assertEquals(1, settled.size)
    assertEquals("first", JSONObject(settled[0].result!!).getString("token"))
  }

  @Test
  fun waitingCallsSettleOnceAndAReloadDropsThem() {
    val calls = AttestationCalls()
    val answers = mutableListOf<String>()
    val prepare = calls.add("prepare") { result, error -> answers.add("prepare " + result + " " + error) }
    val assertion = calls.add("assert") { result, error -> answers.add("assert " + result + " " + error) }
    assertEquals(2, calls.size)
    assertTrue(calls.settle(prepare, AttestationOutcome(null, null)))
    assertFalse(calls.settle(prepare, AttestationOutcome(null, "late")))
    assertEquals(listOf("prepare null null"), answers)

    val second = calls.add("prepare") { result, error -> answers.add("second " + result + " " + error) }
    calls.dropAll()
    assertEquals(0, calls.size)
    assertEquals(
      listOf(
        "prepare null null",
        "assert null Attestation.assert failed: cancelled",
        "second null Attestation.prepare failed: cancelled",
      ),
      answers,
    )
    // Answers that arrive after the reload settle nothing.
    assertFalse(calls.settle(assertion, AttestationOutcome("{}", null)))
    assertFalse(calls.settle(second, AttestationOutcome(null, null)))
    calls.dropAll()
    assertEquals(3, answers.size)
  }
}
`

/** The source behind the `Attestation` handler: Play Integrity standard requests. */
export const wearAttestationKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import android.content.Context
import android.os.Handler
import android.os.Looper
import com.google.android.gms.common.api.ApiException
import com.google.android.play.core.integrity.IntegrityManagerFactory
import com.google.android.play.core.integrity.StandardIntegrityException
import com.google.android.play.core.integrity.StandardIntegrityManager
import com.google.android.play.core.integrity.StandardIntegrityManager.PrepareIntegrityTokenRequest
import com.google.android.play.core.integrity.StandardIntegrityManager.StandardIntegrityTokenProvider
import com.google.android.play.core.integrity.StandardIntegrityManager.StandardIntegrityTokenRequest
import org.json.JSONObject

/**
 * The Attestation plugin: Play Integrity standard requests. prepare asks
 * Google Play for a token provider and keeps it in memory; assert asks the
 * provider for a token bound to the hash of the client data. The token goes
 * to the script as it is: only Google's servers can read it, and the app's
 * server asks them to. Nothing is verified on the watch.
 *
 * State is touched on the main thread only; the library's tasks call their
 * listeners there. Every call settles once (AttestationCalls). A reload
 * raises the generation, so a provider or a token the old script asked for
 * is not kept and settles nothing. Tokens are never logged, and an error
 * message carries an error code, never an exception's text.
 */
class WearAttestationSource(private val context: Context) {
  private val main = Handler(Looper.getMainLooper())
  private val calls = AttestationCalls()

  private var manager: StandardIntegrityManager? = null
  private var provider: StandardIntegrityTokenProvider? = null
  /** The project number of the last successful prepare, for the one retry of assert. */
  private var projectNumber: Long? = null
  private var generation = 0
  private var stopped = false

  fun handle(method: String, argsJson: String, complete: (String?, String?) -> Unit) {
    val args = try { JSONObject(argsJson) } catch (e: Exception) { JSONObject() }
    main.post {
      if (stopped) {
        complete(null, WearAttestationModel.closing(method))
        return@post
      }
      when (method) {
        "getAvailability" -> complete(WearAttestationModel.availabilityJson(integrityManager() != null), null)
        "prepare" -> prepare(args, complete)
        "assert" -> requestAssertion(args, complete)
        // App Attest keys and DeviceCheck tokens exist on watchOS only.
        "createKey", "attestKey", "getDeviceToken" -> complete(null, WearAttestationModel.notAvailable(method))
        else -> complete(null, "Attestation.$method is not supported")
      }
    }
  }

  /** A development reload replaced the script: its provider and its waiting calls are dropped. */
  fun reset() {
    main.post { drop() }
  }

  /** The activity is going away: no new calls, and the waiting ones end. */
  fun detach() {
    main.post {
      stopped = true
      drop()
    }
  }

  private fun drop() {
    generation++
    provider = null
    projectNumber = null
    calls.dropAll()
  }

  private fun integrityManager(): StandardIntegrityManager? {
    manager?.let { return it }
    return try {
      IntegrityManagerFactory.createStandard(context).also { manager = it }
    } catch (e: Exception) {
      null
    }
  }

  /** The error code of a failed task; null when the failure carries none. */
  private fun codeOf(error: Exception): Int? = when (error) {
    is StandardIntegrityException -> error.errorCode
    is ApiException -> error.statusCode
    else -> null
  }

  private fun prepare(args: JSONObject, complete: (String?, String?) -> Unit) {
    // Twenty digits pass the JavaScript check and can still exceed a Long.
    val number = WearAttestationModel.projectDigits(args)?.let { WearAttestationModel.projectNumber(it) }
    if (number == null) {
      complete(null, WearAttestationModel.invalid("prepare"))
      return
    }
    val id = calls.add("prepare", complete)
    startPrepare(number, { calls.settle(id, AttestationOutcome(null, null)) }) { code ->
      calls.settle(id, AttestationOutcome(null, WearAttestationModel.failure("prepare", code)))
    }
  }

  /**
   * Asks Google Play for a token provider. One that arrives after a reload
   * is not kept; a failure leaves an earlier provider in place.
   */
  private fun startPrepare(number: Long, onReady: () -> Unit, onError: (Int?) -> Unit) {
    val started = generation
    val integrity = integrityManager()
    if (integrity == null) {
      onError(WearAttestationModel.API_NOT_AVAILABLE)
      return
    }
    try {
      integrity.prepareIntegrityToken(
        PrepareIntegrityTokenRequest.builder().setCloudProjectNumber(number).build(),
      )
        .addOnSuccessListener { ready ->
          if (started == generation) {
            provider = ready
            projectNumber = number
            onReady()
          }
        }
        .addOnFailureListener { error -> if (started == generation) onError(codeOf(error)) }
    } catch (e: Exception) {
      onError(codeOf(e))
    }
  }

  private fun requestAssertion(args: JSONObject, complete: (String?, String?) -> Unit) {
    val clientData = WearAttestationModel.clientData(args)
    if (clientData == null) {
      complete(null, WearAttestationModel.invalid("assert"))
      return
    }
    if (provider == null) {
      complete(null, WearAttestationModel.NOT_PREPARED)
      return
    }
    val hash = WearAttestationModel.requestHash(clientData)
    val started = generation
    val id = calls.add("assert", complete)
    AttestationAssertFlow(
      request = { onToken, onError -> requestToken(started, hash, onToken, onError) },
      prepare = { onReady, onError ->
        val number = projectNumber
        if (started == generation && number != null) startPrepare(number, onReady, onError)
      },
      settle = { outcome -> calls.settle(id, outcome) },
    ).start()
  }

  /** One standard request to the current provider; nothing happens after a reload. */
  private fun requestToken(started: Int, hash: String, onToken: (String) -> Unit, onError: (Int?) -> Unit) {
    val current = provider
    if (started != generation || current == null) return
    try {
      current.request(StandardIntegrityTokenRequest.builder().setRequestHash(hash).build())
        .addOnSuccessListener { response -> if (started == generation) onToken(response.token()) }
        .addOnFailureListener { error -> if (started == generation) onError(codeOf(error)) }
    } catch (e: Exception) {
      onError(codeOf(e))
    }
  }
}
`
