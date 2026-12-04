package wearjs.shell

import java.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WearSignInModelTest {
  private fun failure(result: WearResult): WearFailure = (result as WearResult.Failure).failure

  private fun json(result: WearResult): String = (result as WearResult.Success).json!!

  private fun native(message: String) = WearFailure(WearErrorCode.NATIVE_ERROR, message)

  private fun jwt(payload: String): String {
    val encoder = Base64.getUrlEncoder().withoutPadding()
    val head = encoder.encodeToString("{}".toByteArray())
    return head + "." + encoder.encodeToString(payload.toByteArray()) + ".c2ln"
  }

  @Test
  fun platformArgumentsKeepKnownScopesOnce() {
    val args = JSONObject()
      .put("scopes", JSONArray().put("email").put("phone").put("email").put("name"))
      .put("nonce", "n-1")
      .put("googleServerClientId", "server.apps.example.com")
    assertEquals(
      PlatformSignInArgs(listOf("email", "name"), "n-1", "server.apps.example.com"),
      WearSignInModel.parsePlatform(args),
    )
    assertEquals(PlatformSignInArgs(emptyList(), null, null), WearSignInModel.parsePlatform(JSONObject()))
    assertNull(WearSignInModel.parsePlatform(JSONObject().put("googleServerClientId", " ")).serverClientId)
    assertNull(WearSignInModel.parsePlatform(JSONObject().put("googleServerClientId", "x".repeat(257))).serverClientId)
  }

  @Test
  fun webArgumentsNeedAnHttpsUrlAndAClientId() {
    val args = JSONObject().put("authorizationUrl", "https://a.example.com/auth").put("clientId", "c")
    assertEquals(WebSignInArgs("https://a.example.com/auth", "c", null), WearSignInModel.parseWeb(args))
    assertEquals("openid", WearSignInModel.parseWeb(JSONObject(args.toString()).put("scope", "openid"))!!.scope)
    assertNull(WearSignInModel.parseWeb(JSONObject(args.toString()).put("authorizationUrl", "http://a.example.com/")))
    assertNull(WearSignInModel.parseWeb(JSONObject(args.toString()).put("authorizationUrl", "https://a.example.com/#x")))
    assertNull(WearSignInModel.parseWeb(JSONObject(args.toString()).put("clientId", "")))
    assertNull(WearSignInModel.parseWeb(JSONObject()))
  }

  @Test
  fun theProviderHostIsHeldToTheNetworkAllowList() {
    val url = "https://login.example.com/authorize?x=1"
    assertNull(WearSignInModel.hostNotAllowed(url, emptyList()))
    assertNull(WearSignInModel.hostNotAllowed(url, listOf("login.example.com")))
    assertNull(WearSignInModel.hostNotAllowed(url, listOf("*.example.com")))
    assertNull(WearSignInModel.hostNotAllowed("https://LOGIN.example.com./a", listOf("login.example.com")))
    assertEquals(
      WearFailure(WearErrorCode.INVALID_ARGUMENT, "SignIn.signInWithWeb: host login.example.com is not in network.allow"),
      WearSignInModel.hostNotAllowed(url, listOf("api.example.com")),
    )
    assertEquals(
      WearFailure(
        WearErrorCode.INVALID_ARGUMENT,
        "SignIn.signInWithWeb: host login.example.com.evil.test is not in network.allow",
      ),
      WearSignInModel.hostNotAllowed("https://login.example.com.evil.test/", listOf("*.example.com")),
    )
    assertEquals(WearSignInModel.invalid("signInWithWeb"), WearSignInModel.hostNotAllowed("https:///x", listOf("a.example.com")))
  }

  @Test
  fun pkceMatchesTheRfcExample() {
    // RFC 7636, Appendix B.
    val bytes = intArrayOf(
      116, 24, 223, 180, 151, 153, 224, 37, 79, 250, 96, 125, 216, 173, 187, 186,
      22, 212, 37, 77, 105, 214, 191, 240, 91, 88, 5, 88, 83, 132, 141, 121,
    ).map { it.toByte() }.toByteArray()
    val verifier = WearSignInModel.verifier(bytes)
    assertEquals("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk", verifier)
    assertEquals("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", WearSignInModel.challenge(verifier))
    assertEquals(43, WearSignInModel.verifier(ByteArray(WearSignInModel.VERIFIER_BYTES)).length)
    assertTrue(WearSignInModel.verifier(ByteArray(32) { 0xFF.toByte() }).matches(Regex("[A-Za-z0-9_-]{43}")))
    assertEquals(22, WearSignInModel.base64Url(ByteArray(WearSignInModel.STATE_BYTES)).length)
  }

  @Test
  fun theProviderUrlGainsTheStateAndTheScope() {
    assertEquals(
      "https://a.example.com/auth?state=s-1",
      WearSignInModel.providerUrl("https://a.example.com/auth", "s-1", null),
    )
    assertEquals(
      "https://a.example.com/auth?prompt=login&state=s-1&scope=openid%20profile%20a%2Fb",
      WearSignInModel.providerUrl("https://a.example.com/auth?prompt=login", "s-1", "openid profile a/b"),
    )
    assertEquals("https://a.example.com/auth?state=s", WearSignInModel.providerUrl("https://a.example.com/auth?", "s", null))
    assertEquals("a~b.c_d-e%2A", WearSignInModel.encode("a~b.c_d-e*"))
  }

  @Test
  fun theResponseIsCheckedForTheStateFirst() {
    val base = "https://wear.googleapis.com/3p_auth/com.example.app"
    val ok = WearSignInModel.webOutcome("$base?code=c%2B1&state=s-1", "s-1", "v", base)
    val result = JSONObject(json(ok))
    assertEquals("c+1", result.getString("code"))
    assertEquals("v", result.getString("codeVerifier"))
    assertEquals(base, result.getString("redirectUri"))
    assertEquals("s-1", result.getString("state"))
    assertEquals(
      native("SignIn.signInWithWeb failed: the state in the response does not match"),
      failure(WearSignInModel.webOutcome("$base?error=access_denied&state=other", "s-1", "v", base)),
    )
    assertEquals(WearSignInModel.STATE_MISMATCH, failure(WearSignInModel.webOutcome("$base?code=c", "s-1", "v", base)))
    assertEquals(
      native("SignIn.signInWithWeb failed: access_denied"),
      failure(WearSignInModel.webOutcome("$base?error=access_denied&state=s-1", "s-1", "v", base)),
    )
    assertEquals(
      native("SignIn.signInWithWeb failed: the response has no code"),
      failure(WearSignInModel.webOutcome("$base?state=s-1&code=", "s-1", "v", base)),
    )
    assertEquals(WearSignInModel.NO_CODE, failure(WearSignInModel.webOutcome(null, "s-1", "v", base)))
    val long = failure(WearSignInModel.webOutcome("$base?state=s&error=" + "e".repeat(300), "s", "v", base)).message
    assertEquals("SignIn.signInWithWeb failed: ".length + WearSignInModel.MAX_ERROR_LENGTH, long.length)
    // The first value of a repeated parameter counts.
    assertEquals("c1", JSONObject(json(WearSignInModel.webOutcome("$base?state=s&code=c1&code=c2", "s", "v", base))).getString("code"))
  }

  @Test
  fun theSubjectIsReadFromTheTokenPayload() {
    assertEquals("1234567890", WearSignInModel.subject(jwt("{\"sub\":\"1234567890\",\"email\":\"a@b.c\"}")))
    // Payload lengths that need padding in standard base64.
    assertEquals("ab", WearSignInModel.subject(jwt("{\"sub\":\"ab\"}")))
    assertEquals("abc", WearSignInModel.subject(jwt("{\"sub\":\"abc\"}")))
    assertNull(WearSignInModel.subject(jwt("{\"email\":\"a@b.c\"}")))
    assertNull(WearSignInModel.subject("not-a-token"))
    assertNull(WearSignInModel.subject("a.%%%.c"))
    assertNull(WearSignInModel.subject(jwt("[1]")))
  }

  @Test
  fun googleResultsCarryEmailAndNameWhenPresent() {
    val all = JSONObject(WearSignInModel.googleResultJson("u", "t", "a@b.c", "Ada"))
    assertEquals("google", all.getString("provider"))
    assertEquals("u", all.getString("userId"))
    assertEquals("t", all.getString("idToken"))
    assertEquals("a@b.c", all.getString("email"))
    assertEquals("Ada", all.getString("name"))
    val none = JSONObject(WearSignInModel.googleResultJson("u", "t", "", null))
    assertFalse(none.has("email"))
    assertFalse(none.has("name"))
    val password = JSONObject(WearSignInModel.passwordJson("ada", "p"))
    assertEquals("ada", password.getString("username"))
    assertEquals("p", password.getString("password"))
  }

  @Test
  fun failuresHaveNamedMessages() {
    val m = "signInWithPassword"
    assertEquals(
      WearFailure(WearErrorCode.CANCELLED, "SignIn.signInWithPassword failed: cancelled"),
      WearSignInModel.credentialError(m, WearSignInModel.Failure.CANCELLED, "X"),
    )
    assertEquals(
      WearFailure(WearErrorCode.UNAVAILABLE, "SignIn.signInWithPassword failed: no saved credential"),
      WearSignInModel.credentialError(m, WearSignInModel.Failure.NO_CREDENTIAL, "X"),
    )
    assertEquals(
      WearFailure(WearErrorCode.UNAVAILABLE, "SignIn.signInWithPassword failed: Credential Manager is not available on this watch"),
      WearSignInModel.credentialError(m, WearSignInModel.Failure.NO_PROVIDER, "X"),
    )
    assertEquals(
      native("SignIn.signInWithPassword failed: interrupted, try again"),
      WearSignInModel.credentialError(m, WearSignInModel.Failure.INTERRUPTED, "X"),
    )
    assertEquals(
      native("SignIn.signInWithPassword failed: GetCredentialUnknownException"),
      WearSignInModel.credentialError(m, WearSignInModel.Failure.OTHER, "GetCredentialUnknownException"),
    )
    assertEquals(
      WearFailure(WearErrorCode.UNAVAILABLE, "SignIn.signInWithWeb failed: the phone is not reachable"),
      WearSignInModel.remoteError(WearSignInModel.REMOTE_ERROR_PHONE_UNAVAILABLE),
    )
    assertEquals(
      WearFailure(WearErrorCode.UNAVAILABLE, "SignIn.signInWithWeb failed: the phone cannot open the sign-in page"),
      WearSignInModel.remoteError(WearSignInModel.REMOTE_ERROR_UNSUPPORTED),
    )
    assertEquals(native("SignIn.signInWithWeb failed: error 7"), WearSignInModel.remoteError(7))
    assertEquals(
      native("SignIn.signInWithWeb failed: a sign-in is already in progress"),
      WearSignInModel.inProgress("signInWithWeb"),
    )
    assertEquals(
      WearFailure(WearErrorCode.INVALID_ARGUMENT, "SignIn.signInWithWeb failed: invalid arguments"),
      WearSignInModel.invalid("signInWithWeb"),
    )
  }

  @Test
  fun availabilityFollowsCredentialManager() {
    val on = JSONObject(WearSignInModel.availabilityJson(true))
    assertTrue(on.getBoolean("platform") && on.getBoolean("password") && on.getBoolean("web"))
    val off = JSONObject(WearSignInModel.availabilityJson(false))
    assertFalse(off.getBoolean("platform") || off.getBoolean("password"))
    assertTrue(off.getBoolean("web"))
  }
}
