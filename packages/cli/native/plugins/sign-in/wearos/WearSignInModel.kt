package wearjs.shell

import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.security.MessageDigest
import java.util.Base64
import org.json.JSONObject

/** The arguments of signInWithPlatform; `serverClientId` is null when missing. */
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
    return if (wearHostAllowed(host, allow)) null else "SignIn.signInWithWeb: host ${host.lowercase()} is not in network.allow"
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
   * The provider URL with `state` and `scope` appended; RemoteAuthClient's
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
   * The `sub` claim of a JWT, read from its payload without checking the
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
