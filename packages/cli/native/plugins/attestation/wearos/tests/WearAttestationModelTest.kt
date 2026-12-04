package wearjs.shell

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The JSON text of a success, or null. */
private val WearResult.result: String? get() = (this as? WearResult.Success)?.json

/** The message of a failure, or null. */
private val WearResult.error: String? get() = (this as? WearResult.Failure)?.failure?.message

class WearAttestationModelTest {

  private class Run(val outcome: WearResult, val requests: Int, val prepares: Int)

  /**
   * Runs one assert against scripted answers: a String is a token, an Int an
   * error code; for prepare, null is success.
   */
  private fun assertWith(requests: List<Any>, prepares: List<Int?> = emptyList()): Run {
    var requested = 0
    var prepared = 0
    val settled = mutableListOf<WearResult>()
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
    assertNull(digits("\u0661\u0662"))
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
      WearAttestationModel.requestHash("{\"challenge\":\"\u00e9\u2713\",\"n\":1}"),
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
      assertEquals("Attestation.assert failed: $text", WearAttestationModel.failure("assert", code).message)
    }
    assertEquals(
      WearFailure(WearErrorCode.NATIVE_ERROR, "Attestation.prepare failed: error unknown"),
      WearAttestationModel.failure("prepare", null),
    )
    assertEquals(WearErrorCode.UNAVAILABLE, WearAttestationModel.failure("assert", -1).code)
    assertEquals(WearErrorCode.UNAVAILABLE, WearAttestationModel.failure("assert", -3).code)
    assertEquals(WearErrorCode.UNAVAILABLE, WearAttestationModel.failure("assert", -8).code)
    assertEquals(WearErrorCode.UNAVAILABLE, WearAttestationModel.failure("assert", -2).code)
    assertEquals(WearErrorCode.UNAVAILABLE, WearAttestationModel.failure("assert", -6).code)
    assertEquals(WearErrorCode.NATIVE_ERROR, WearAttestationModel.failure("assert", -5).code)
    assertEquals(WearErrorCode.INVALID_ARGUMENT, WearAttestationModel.failure("assert", -17).code)
    assertEquals(WearErrorCode.NATIVE_ERROR, WearAttestationModel.failure("assert", 7).code)
    assertEquals(
      WearFailure(WearErrorCode.INVALID_ARGUMENT, "Attestation.prepare failed: the cloud project number is not valid"),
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
    assertEquals(
      WearFailure(WearErrorCode.UNAVAILABLE, "Attestation.createKey failed: not available on Wear OS"),
      WearAttestationModel.notAvailable("createKey"),
    )
    assertEquals(
      WearFailure(WearErrorCode.INVALID_ARGUMENT, "Attestation.assert failed: invalid arguments"),
      WearAttestationModel.invalid("assert"),
    )
    assertEquals(
      WearFailure(WearErrorCode.CANCELLED, "Attestation.prepare failed: cancelled"),
      WearAttestationModel.cancelled("prepare"),
    )
    assertEquals(
      WearFailure(WearErrorCode.NATIVE_ERROR, "Attestation.assert failed: the app is closing"),
      WearAttestationModel.closing("assert"),
    )
    assertEquals(
      WearFailure(WearErrorCode.NATIVE_ERROR, "Attestation.assert failed: call prepare first"),
      WearAttestationModel.NOT_PREPARED,
    )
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
    val settled = mutableListOf<WearResult>()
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
    val prepare = calls.add("prepare") { answer -> answers.add("prepare " + answer.result + " " + answer.error) }
    val assertion = calls.add("assert") { answer -> answers.add("assert " + answer.result + " " + answer.error) }
    assertEquals(2, calls.size)
    assertTrue(calls.settle(prepare, WearResult.ok))
    assertFalse(calls.settle(prepare, WearResult.fail(WearErrorCode.NATIVE_ERROR, "late")))
    assertEquals(listOf("prepare null null"), answers)

    val second = calls.add("prepare") { answer -> answers.add("second " + answer.result + " " + answer.error) }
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
    assertFalse(calls.settle(assertion, WearResult.json("{}")))
    assertFalse(calls.settle(second, WearResult.ok))
    calls.dropAll()
    assertEquals(3, answers.size)
  }
}
