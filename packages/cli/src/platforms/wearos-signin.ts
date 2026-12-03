/**
 * Kotlin sources of the SignIn plugin on Wear OS, generated into the shell
 * only when `capabilities.signIn` is on: the pure model (argument reading,
 * messages, PKCE and state, the provider URL, the response check, the
 * subject of an id token) with its JVM tests, and the source behind the
 * `SignIn` handler, on Credential Manager (Google accounts, saved passwords)
 * and RemoteAuthClient (OAuth with the browser step on the phone). Results
 * carry credentials; nothing in these files logs them.
 */

import { SHELL_PACKAGE } from './wearos-kotlin'

/** The model: no Android classes, so it runs in plain JVM tests (org.json only). */
export const wearSignInModelKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.security.MessageDigest
import java.util.Base64
import org.json.JSONObject

/** The arguments of signInWithPlatform; \`serverClientId\` is null when missing. */
data class PlatformSignInArgs(val scopes: List<String>, val nonce: String?, val serverClientId: String?)

/** The arguments of signInWithWeb that Wear OS uses (the redirect is the library's). */
data class WebSignInArgs(val authorizationUrl: String, val clientId: String, val scope: String?)

/** A settled call: a result or an error message. */
data class SignInOutcome(val result: String?, val error: String?)

object WearSignInModel {
  const val MAX_ID_LENGTH = 256
  /** Bytes of randomness in the PKCE verifier (43 characters) and the state. */
  const val VERIFIER_BYTES = 32
  const val STATE_BYTES = 16
  /** The longest OAuth error code passed on in a message. */
  const val MAX_ERROR_LENGTH = 100

  /** RemoteAuthClient error codes (NO_ERROR, ERROR_UNSUPPORTED, ERROR_PHONE_UNAVAILABLE). */
  const val REMOTE_NO_ERROR = -1
  const val REMOTE_ERROR_UNSUPPORTED = 0
  const val REMOTE_ERROR_PHONE_UNAVAILABLE = 1

  /** How a Credential Manager call ended, from the exception's class. */
  enum class Failure { CANCELLED, NO_CREDENTIAL, NO_PROVIDER, INTERRUPTED, OTHER }

  const val NEEDS_SERVER_CLIENT_ID = "SignIn.signInWithPlatform needs googleServerClientId on Wear OS"
  const val CREDENTIAL_STATE_NOT_AVAILABLE = "SignIn.getCredentialState failed: not available on Wear OS"
  const val NO_SUBJECT = "SignIn.signInWithPlatform failed: the id token has no subject"
  const val STATE_MISMATCH = "SignIn.signInWithWeb failed: the state in the response does not match"
  const val NO_CODE = "SignIn.signInWithWeb failed: the response has no code"
  const val PHONE_UNREACHABLE = "SignIn.signInWithWeb failed: the phone is not reachable"
  const val PHONE_UNSUPPORTED = "SignIn.signInWithWeb failed: the phone cannot open the sign-in page"

  fun cancelled(method: String): String = "SignIn.$method failed: cancelled"
  fun noCredential(method: String): String = "SignIn.$method failed: no saved credential"
  fun inProgress(method: String): String = "SignIn.$method failed: a sign-in is already in progress"
  fun noProvider(method: String): String = "SignIn.$method failed: Credential Manager is not available on this watch"
  fun interrupted(method: String): String = "SignIn.$method failed: interrupted, try again"
  fun unexpected(method: String): String = "SignIn.$method failed: an unexpected credential type"
  fun invalid(method: String): String = "SignIn.$method failed: invalid arguments"
  fun closing(method: String): String = "SignIn.$method failed: the app is closing"
  /** A failure without a message of its own: the exception's class, never its text. */
  fun failed(method: String, kind: String): String = "SignIn.$method failed: $kind"
  fun webError(error: String): String = "SignIn.signInWithWeb failed: " + error.take(MAX_ERROR_LENGTH)

  /** The message of a failed Credential Manager call. */
  fun credentialError(method: String, failure: Failure, kind: String): String = when (failure) {
    Failure.CANCELLED -> cancelled(method)
    Failure.NO_CREDENTIAL -> noCredential(method)
    Failure.NO_PROVIDER -> noProvider(method)
    Failure.INTERRUPTED -> interrupted(method)
    Failure.OTHER -> failed(method, kind)
  }

  /** The message of a RemoteAuthClient error code. */
  fun remoteError(code: Int): String = when (code) {
    REMOTE_ERROR_PHONE_UNAVAILABLE -> PHONE_UNREACHABLE
    REMOTE_ERROR_UNSUPPORTED -> PHONE_UNSUPPORTED
    else -> failed("signInWithWeb", "error $code")
  }

  fun availabilityJson(credentialManager: Boolean): String =
    JSONObject().put("platform", credentialManager).put("password", credentialManager).put("web", true).toString()

  private fun text(args: JSONObject, name: String): String? =
    (args.opt(name) as? String)?.takeIf { it.isNotBlank() && it.length <= MAX_ID_LENGTH }

  fun parsePlatform(args: JSONObject): PlatformSignInArgs {
    val list = args.optJSONArray("scopes")
    val scopes = mutableListOf<String>()
    if (list != null) {
      for (index in 0 until list.length()) {
        val scope = list.optString(index)
        if ((scope == "email" || scope == "name") && scope !in scopes) scopes.add(scope)
      }
    }
    return PlatformSignInArgs(scopes, text(args, "nonce"), text(args, "googleServerClientId"))
  }

  /**
   * The error when the authorization URL's host is outside [allow]
   * (wear.config.json network.allow, matched as fetch matches it), otherwise
   * null. An empty list allows every host.
   */
  fun hostNotAllowed(authorizationUrl: String, allow: List<String>): String? {
    if (allow.isEmpty()) return null
    val host = try { URI(authorizationUrl).host } catch (e: Exception) { null }
    if (host.isNullOrEmpty()) return invalid("signInWithWeb")
    return if (wearHostAllowed(host, allow)) null else "SignIn.signInWithWeb: host \${host.lowercase()} is not in network.allow"
  }

  /** null when the URL is not https or the client id is missing. */
  fun parseWeb(args: JSONObject): WebSignInArgs? {
    val url = args.opt("authorizationUrl") as? String ?: return null
    if (!url.startsWith("https://") || url.contains('#')) return null
    val clientId = text(args, "clientId") ?: return null
    val scope = (args.opt("scope") as? String)?.takeIf { it.isNotBlank() }
    return WebSignInArgs(url, clientId, scope)
  }

  fun base64Url(bytes: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)

  /** The PKCE verifier from random bytes: 32 bytes give 43 characters (RFC 7636). */
  fun verifier(bytes: ByteArray): String = base64Url(bytes)

  /** The PKCE S256 challenge of a verifier. */
  fun challenge(verifier: String): String =
    base64Url(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(Charsets.US_ASCII)))

  /** A query value with everything but the unreserved characters percent-encoded. */
  fun encode(value: String): String =
    URLEncoder.encode(value, "UTF-8").replace("+", "%20").replace("*", "%2A").replace("%7E", "~")

  /**
   * The provider URL with \`state\` and \`scope\` appended; RemoteAuthClient's
   * request builder adds the client id, the redirect and the challenge, and
   * adds no state of its own.
   */
  fun providerUrl(base: String, state: String, scope: String?): String {
    val params = mutableListOf("state=" + encode(state))
    if (scope != null) params.add("scope=" + encode(scope))
    val joint = when {
      base.endsWith("?") || base.endsWith("&") -> ""
      base.contains('?') -> "&"
      else -> "?"
    }
    return base + joint + params.joinToString("&")
  }

  /** The decoded query parameters of a URL; the first value of a name wins. */
  fun queryOf(url: String): Map<String, String> {
    val query = try { URI(url).rawQuery } catch (e: Exception) { null } ?: return emptyMap()
    val out = linkedMapOf<String, String>()
    for (part in query.split('&')) {
      if (part.isEmpty()) continue
      val cut = part.indexOf('=')
      val name = decode(if (cut < 0) part else part.substring(0, cut)) ?: continue
      val value = decode(if (cut < 0) "" else part.substring(cut + 1)) ?: continue
      if (name !in out) out[name] = value
    }
    return out
  }

  private fun decode(text: String): String? = try { URLDecoder.decode(text, "UTF-8") } catch (e: Exception) { null }

  /**
   * The settlement of the phone's response. The state is checked first, so a
   * response that is not this request's is never taken for one.
   */
  fun webOutcome(responseUrl: String?, state: String, verifier: String, redirectUri: String): SignInOutcome {
    if (responseUrl == null) return SignInOutcome(null, NO_CODE)
    val query = queryOf(responseUrl)
    if (query["state"] != state) return SignInOutcome(null, STATE_MISMATCH)
    query["error"]?.let { return SignInOutcome(null, webError(it)) }
    val code = query["code"]?.takeIf { it.isNotEmpty() } ?: return SignInOutcome(null, NO_CODE)
    val result = JSONObject()
      .put("code", code)
      .put("codeVerifier", verifier)
      .put("redirectUri", redirectUri)
      .put("state", state)
    return SignInOutcome(result.toString(), null)
  }

  /**
   * The \`sub\` claim of a JWT, read from its payload without checking the
   * signature (the app's server verifies the token); null when unreadable.
   */
  fun subject(idToken: String): String? = try {
    val parts = idToken.split('.')
    if (parts.size != 3) {
      null
    } else {
      val payload = String(Base64.getUrlDecoder().decode(parts[1]), Charsets.UTF_8)
      JSONObject(payload).optString("sub").takeIf { it.isNotEmpty() }
    }
  } catch (e: Exception) {
    null
  }

  /** The result of a Google sign-in; email and name whenever the account has them. */
  fun googleResultJson(userId: String, idToken: String, email: String?, name: String?): String {
    val out = JSONObject().put("provider", "google").put("userId", userId).put("idToken", idToken)
    if (!email.isNullOrEmpty()) out.put("email", email)
    if (!name.isNullOrEmpty()) out.put("name", name)
    return out.toString()
  }

  fun passwordJson(username: String, password: String): String =
    JSONObject().put("username", username).put("password", password).toString()
}
`

export const wearSignInModelTestKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import java.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WearSignInModelTest {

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
      "SignIn.signInWithWeb: host login.example.com is not in network.allow",
      WearSignInModel.hostNotAllowed(url, listOf("api.example.com")),
    )
    assertEquals(
      "SignIn.signInWithWeb: host login.example.com.evil.test is not in network.allow",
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
    assertNull(ok.error)
    val result = JSONObject(ok.result!!)
    assertEquals("c+1", result.getString("code"))
    assertEquals("v", result.getString("codeVerifier"))
    assertEquals(base, result.getString("redirectUri"))
    assertEquals("s-1", result.getString("state"))
    assertEquals(
      WearSignInModel.STATE_MISMATCH,
      WearSignInModel.webOutcome("$base?error=access_denied&state=other", "s-1", "v", base).error,
    )
    assertEquals(WearSignInModel.STATE_MISMATCH, WearSignInModel.webOutcome("$base?code=c", "s-1", "v", base).error)
    assertEquals(
      "SignIn.signInWithWeb failed: access_denied",
      WearSignInModel.webOutcome("$base?error=access_denied&state=s-1", "s-1", "v", base).error,
    )
    assertEquals(WearSignInModel.NO_CODE, WearSignInModel.webOutcome("$base?state=s-1&code=", "s-1", "v", base).error)
    assertEquals(WearSignInModel.NO_CODE, WearSignInModel.webOutcome(null, "s-1", "v", base).error)
    val long = WearSignInModel.webOutcome("$base?state=s&error=" + "e".repeat(300), "s", "v", base).error!!
    assertEquals("SignIn.signInWithWeb failed: ".length + WearSignInModel.MAX_ERROR_LENGTH, long.length)
    // The first value of a repeated parameter counts.
    assertEquals("c1", JSONObject(WearSignInModel.webOutcome("$base?state=s&code=c1&code=c2", "s", "v", base).result!!).getString("code"))
  }

  @Test
  fun theSubjectIsReadFromTheTokenPayload() {
    assertEquals("1234567890", WearSignInModel.subject(jwt("{\\"sub\\":\\"1234567890\\",\\"email\\":\\"a@b.c\\"}")))
    // Payload lengths that need padding in standard base64.
    assertEquals("ab", WearSignInModel.subject(jwt("{\\"sub\\":\\"ab\\"}")))
    assertEquals("abc", WearSignInModel.subject(jwt("{\\"sub\\":\\"abc\\"}")))
    assertNull(WearSignInModel.subject(jwt("{\\"email\\":\\"a@b.c\\"}")))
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
    assertEquals("SignIn.signInWithPassword failed: cancelled", WearSignInModel.credentialError(m, WearSignInModel.Failure.CANCELLED, "X"))
    assertEquals("SignIn.signInWithPassword failed: no saved credential", WearSignInModel.credentialError(m, WearSignInModel.Failure.NO_CREDENTIAL, "X"))
    assertEquals(
      "SignIn.signInWithPassword failed: Credential Manager is not available on this watch",
      WearSignInModel.credentialError(m, WearSignInModel.Failure.NO_PROVIDER, "X"),
    )
    assertEquals("SignIn.signInWithPassword failed: interrupted, try again", WearSignInModel.credentialError(m, WearSignInModel.Failure.INTERRUPTED, "X"))
    assertEquals("SignIn.signInWithPassword failed: GetCredentialUnknownException", WearSignInModel.credentialError(m, WearSignInModel.Failure.OTHER, "GetCredentialUnknownException"))
    assertEquals("SignIn.signInWithWeb failed: the phone is not reachable", WearSignInModel.remoteError(WearSignInModel.REMOTE_ERROR_PHONE_UNAVAILABLE))
    assertEquals("SignIn.signInWithWeb failed: the phone cannot open the sign-in page", WearSignInModel.remoteError(WearSignInModel.REMOTE_ERROR_UNSUPPORTED))
    assertEquals("SignIn.signInWithWeb failed: error 7", WearSignInModel.remoteError(7))
    assertEquals("SignIn.signInWithWeb failed: a sign-in is already in progress", WearSignInModel.inProgress("signInWithWeb"))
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
`

/** The source behind the `SignIn` handler: Credential Manager and RemoteAuthClient. */
export const wearSignInKt = (packageName: string = SHELL_PACKAGE): string => `package ${packageName}

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.Credential
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetPasswordOption
import androidx.credentials.PasswordCredential
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.GetCredentialInterruptedException
import androidx.credentials.exceptions.GetCredentialProviderConfigurationException
import androidx.credentials.exceptions.GetCredentialUnsupportedException
import androidx.credentials.exceptions.NoCredentialException
import androidx.lifecycle.lifecycleScope
import androidx.wear.phone.interactions.authentication.CodeChallenge
import androidx.wear.phone.interactions.authentication.CodeVerifier
import androidx.wear.phone.interactions.authentication.OAuthRequest
import androidx.wear.phone.interactions.authentication.OAuthResponse
import androidx.wear.phone.interactions.authentication.RemoteAuthClient
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import java.security.SecureRandom
import java.util.concurrent.Executor
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * The SignIn plugin: Credential Manager for Google accounts and saved
 * passwords, RemoteAuthClient for OAuth with the browser step on the phone.
 * State is touched on the main thread only. Credential Manager runs in the
 * activity's lifecycle scope, so a sign-in ends with the activity.
 *
 * One Credential Manager sign-in and one web sign-in at a time. Every call
 * settles once: a call is matched to its outcome by identity, so an outcome
 * that arrives after a reload dropped its call finds nothing to settle.
 * Results carry credentials; nothing here logs them, and an error message
 * names an exception's class, never its text.
 */
class WearSignInSource(
  private val context: Context,
  private val activity: () -> ComponentActivity?,
) {
  private val main = Handler(Looper.getMainLooper())
  private val mainExecutor = Executor { main.post(it) }
  private val random = SecureRandom()

  private class Call(val method: String, val complete: (String?, String?) -> Unit)

  /** signInWithPlatform and signInWithPassword share the Credential Manager sheet. */
  private var credentialCall: Call? = null
  private var credentialJob: Job? = null
  private var webCall: Call? = null
  private var webClient: RemoteAuthClient? = null
  private var stopped = false

  fun handle(method: String, argsJson: String, complete: (String?, String?) -> Unit) {
    val args = try { JSONObject(argsJson) } catch (e: Exception) { JSONObject() }
    main.post {
      if (stopped) {
        complete(null, WearSignInModel.closing(method))
        return@post
      }
      when (method) {
        "getAvailability" -> complete(WearSignInModel.availabilityJson(credentialManager() != null), null)
        "signInWithPlatform" -> signInWithGoogle(args, complete)
        "getCredentialState" -> complete(null, WearSignInModel.CREDENTIAL_STATE_NOT_AVAILABLE)
        "signInWithPassword" -> signInWithPassword(complete)
        "signInWithWeb" -> signInWithWeb(args, complete)
        "signOut" -> signOut(complete)
        else -> complete(null, "SignIn.$method is not supported")
      }
    }
  }

  /** A development reload replaced the script: its sign-ins are settled and dropped. */
  fun reset() {
    main.post { dropAll() }
  }

  /** The activity is going away: no new calls, and the waiting ones end. */
  fun detach() {
    main.post {
      stopped = true
      dropAll()
    }
  }

  private fun dropAll() {
    credentialCall?.let { call ->
      credentialCall = null
      call.complete(null, WearSignInModel.cancelled(call.method))
    }
    credentialJob?.cancel()
    credentialJob = null
    webCall?.let { call ->
      webCall = null
      call.complete(null, WearSignInModel.cancelled(call.method))
    }
    webClient?.close()
    webClient = null
  }

  private fun credentialManager(): CredentialManager? =
    try { CredentialManager.create(context) } catch (e: Exception) { null }

  // ---- Credential Manager ----

  private fun signInWithGoogle(args: JSONObject, complete: (String?, String?) -> Unit) {
    val parsed = WearSignInModel.parsePlatform(args)
    val serverClientId = parsed.serverClientId
    if (serverClientId == null) {
      complete(null, WearSignInModel.NEEDS_SERVER_CLIENT_ID)
      return
    }
    val builder = GetGoogleIdOption.Builder()
      .setServerClientId(serverClientId)
      .setFilterByAuthorizedAccounts(false)
    parsed.nonce?.let { builder.setNonce(it) }
    val request = GetCredentialRequest.Builder().addCredentialOption(builder.build()).build()
    getCredential("signInWithPlatform", request, complete) { credential ->
      if (credential is CustomCredential &&
        credential.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL
      ) {
        val google = GoogleIdTokenCredential.createFrom(credential.data)
        val userId = WearSignInModel.subject(google.idToken)
        if (userId == null) {
          SignInOutcome(null, WearSignInModel.NO_SUBJECT)
        } else {
          SignInOutcome(
            WearSignInModel.googleResultJson(userId, google.idToken, google.id, google.displayName),
            null,
          )
        }
      } else {
        SignInOutcome(null, WearSignInModel.unexpected("signInWithPlatform"))
      }
    }
  }

  private fun signInWithPassword(complete: (String?, String?) -> Unit) {
    val request = GetCredentialRequest.Builder().addCredentialOption(GetPasswordOption()).build()
    getCredential("signInWithPassword", request, complete) { credential ->
      if (credential is PasswordCredential) {
        SignInOutcome(WearSignInModel.passwordJson(credential.id, credential.password), null)
      } else {
        SignInOutcome(null, WearSignInModel.unexpected("signInWithPassword"))
      }
    }
  }

  private fun failureOf(error: GetCredentialException): WearSignInModel.Failure = when (error) {
    is GetCredentialCancellationException -> WearSignInModel.Failure.CANCELLED
    is NoCredentialException -> WearSignInModel.Failure.NO_CREDENTIAL
    is GetCredentialProviderConfigurationException, is GetCredentialUnsupportedException ->
      WearSignInModel.Failure.NO_PROVIDER
    is GetCredentialInterruptedException -> WearSignInModel.Failure.INTERRUPTED
    else -> WearSignInModel.Failure.OTHER
  }

  /** One Credential Manager request in the activity's scope; \`read\` turns the credential into the result. */
  private fun getCredential(
    method: String,
    request: GetCredentialRequest,
    complete: (String?, String?) -> Unit,
    read: (Credential) -> SignInOutcome,
  ) {
    if (credentialCall != null) {
      complete(null, WearSignInModel.inProgress(method))
      return
    }
    val host = activity()
    if (host == null) {
      complete(null, WearSignInModel.closing(method))
      return
    }
    val manager = credentialManager()
    if (manager == null) {
      complete(null, WearSignInModel.noProvider(method))
      return
    }
    val call = Call(method, complete)
    credentialCall = call
    credentialJob = host.lifecycleScope.launch {
      val outcome = try {
        read(manager.getCredential(host, request).credential)
      } catch (e: CancellationException) {
        finishCredential(call, SignInOutcome(null, WearSignInModel.cancelled(method)))
        throw e
      } catch (e: GetCredentialException) {
        SignInOutcome(null, WearSignInModel.credentialError(method, failureOf(e), e.javaClass.simpleName))
      } catch (e: Exception) {
        SignInOutcome(null, WearSignInModel.failed(method, e.javaClass.simpleName))
      }
      finishCredential(call, outcome)
    }
  }

  private fun finishCredential(call: Call, outcome: SignInOutcome) {
    if (credentialCall !== call) return
    credentialCall = null
    credentialJob = null
    call.complete(outcome.result, outcome.error)
  }

  private fun signOut(complete: (String?, String?) -> Unit) {
    val host = activity()
    val manager = credentialManager()
    if (host == null || manager == null) {
      // Nothing is kept for the app without Credential Manager.
      complete(null, null)
      return
    }
    host.lifecycleScope.launch {
      try {
        manager.clearCredentialState(ClearCredentialStateRequest())
        complete(null, null)
      } catch (e: CancellationException) {
        complete(null, WearSignInModel.closing("signOut"))
        throw e
      } catch (e: Exception) {
        complete(null, WearSignInModel.failed("signOut", e.javaClass.simpleName))
      }
    }
  }

  // ---- OAuth with the browser step on the phone ----

  private fun bytes(count: Int): ByteArray = ByteArray(count).also { random.nextBytes(it) }

  private fun signInWithWeb(args: JSONObject, complete: (String?, String?) -> Unit) {
    if (webCall != null) {
      complete(null, WearSignInModel.inProgress("signInWithWeb"))
      return
    }
    val parsed = WearSignInModel.parseWeb(args)
    if (parsed == null) {
      complete(null, WearSignInModel.invalid("signInWithWeb"))
      return
    }
    // The provider's host is held to network.allow like a fetch (WearRuntime.kt).
    val blocked = WearSignInModel.hostNotAllowed(parsed.authorizationUrl, WEAR_NETWORK_ALLOW)
    if (blocked != null) {
      complete(null, blocked)
      return
    }
    val verifier = WearSignInModel.verifier(bytes(WearSignInModel.VERIFIER_BYTES))
    val state = WearSignInModel.base64Url(bytes(WearSignInModel.STATE_BYTES))
    val request = try {
      OAuthRequest.Builder(context)
        .setAuthProviderUrl(Uri.parse(WearSignInModel.providerUrl(parsed.authorizationUrl, state, parsed.scope)))
        .setCodeChallenge(CodeChallenge(CodeVerifier(verifier)))
        .setClientId(parsed.clientId)
        .build()
    } catch (e: IllegalArgumentException) {
      complete(null, WearSignInModel.invalid("signInWithWeb"))
      return
    }
    // The library fixes the redirect (wear.googleapis.com/3p_auth/<package>);
    // the server's token exchange needs the one this request used.
    val redirectUri = request.redirectUrl
    val call = Call("signInWithWeb", complete)
    val client = RemoteAuthClient.create(context)
    webCall = call
    webClient = client
    try {
      client.sendAuthorizationRequest(request, mainExecutor, object : RemoteAuthClient.Callback() {
        override fun onAuthorizationResponse(request: OAuthRequest, response: OAuthResponse) {
          val outcome = if (response.errorCode != RemoteAuthClient.NO_ERROR) {
            SignInOutcome(null, WearSignInModel.remoteError(response.errorCode))
          } else {
            WearSignInModel.webOutcome(response.responseUrl?.toString(), state, verifier, redirectUri)
          }
          finishWeb(call, outcome)
        }

        override fun onAuthorizationError(request: OAuthRequest, errorCode: Int) {
          finishWeb(call, SignInOutcome(null, WearSignInModel.remoteError(errorCode)))
        }
      })
    } catch (e: Exception) {
      finishWeb(call, SignInOutcome(null, WearSignInModel.failed("signInWithWeb", e.javaClass.simpleName)))
    }
  }

  private fun finishWeb(call: Call, outcome: SignInOutcome) {
    if (webCall !== call) return
    webCall = null
    webClient?.close()
    webClient = null
    call.complete(outcome.result, outcome.error)
  }
}
`
