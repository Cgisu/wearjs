package wearjs.shell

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

  private class Call(val method: String, val complete: WearCompletion)

  /** signInWithPlatform and signInWithPassword share the Credential Manager sheet. */
  private var credentialCall: Call? = null
  private var credentialJob: Job? = null
  private var webCall: Call? = null
  private var webClient: RemoteAuthClient? = null
  private var stopped = false

  fun handle(method: String, argsJson: String, complete: WearCompletion) {
    val args = try { JSONObject(argsJson) } catch (e: Exception) { JSONObject() }
    main.post {
      if (stopped) {
        complete(WearResult.Failure(WearSignInModel.closing(method)))
        return@post
      }
      when (method) {
        "getAvailability" -> complete(WearResult.json(WearSignInModel.availabilityJson(credentialManager() != null)))
        "signInWithPlatform" -> signInWithGoogle(args, complete)
        "getCredentialState" -> complete(WearResult.Failure(WearSignInModel.CREDENTIAL_STATE_NOT_AVAILABLE))
        "signInWithPassword" -> signInWithPassword(complete)
        "signInWithWeb" -> signInWithWeb(args, complete)
        "signOut" -> signOut(complete)
        else -> complete(WearResult.fail(WearErrorCode.NOT_IMPLEMENTED, "SignIn.$method is not supported"))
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
      call.complete(WearResult.Failure(WearSignInModel.cancelled(call.method)))
    }
    credentialJob?.cancel()
    credentialJob = null
    webCall?.let { call ->
      webCall = null
      call.complete(WearResult.Failure(WearSignInModel.cancelled(call.method)))
    }
    webClient?.close()
    webClient = null
  }

  private fun credentialManager(): CredentialManager? =
    try { CredentialManager.create(context) } catch (e: Exception) { null }

  // ---- Credential Manager ----

  private fun signInWithGoogle(args: JSONObject, complete: WearCompletion) {
    val parsed = WearSignInModel.parsePlatform(args)
    val serverClientId = parsed.serverClientId
    if (serverClientId == null) {
      complete(WearResult.Failure(WearSignInModel.NEEDS_SERVER_CLIENT_ID))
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
          WearResult.Failure(WearSignInModel.NO_SUBJECT)
        } else {
          WearResult.json(WearSignInModel.googleResultJson(userId, google.idToken, google.id, google.displayName))
        }
      } else {
        WearResult.Failure(WearSignInModel.unexpected("signInWithPlatform"))
      }
    }
  }

  private fun signInWithPassword(complete: WearCompletion) {
    val request = GetCredentialRequest.Builder().addCredentialOption(GetPasswordOption()).build()
    getCredential("signInWithPassword", request, complete) { credential ->
      if (credential is PasswordCredential) {
        WearResult.json(WearSignInModel.passwordJson(credential.id, credential.password))
      } else {
        WearResult.Failure(WearSignInModel.unexpected("signInWithPassword"))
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

  /** One Credential Manager request in the activity's scope; `read` turns the credential into the result. */
  private fun getCredential(
    method: String,
    request: GetCredentialRequest,
    complete: WearCompletion,
    read: (Credential) -> WearResult,
  ) {
    if (credentialCall != null) {
      complete(WearResult.Failure(WearSignInModel.inProgress(method)))
      return
    }
    val host = activity()
    if (host == null) {
      complete(WearResult.Failure(WearSignInModel.closing(method)))
      return
    }
    val manager = credentialManager()
    if (manager == null) {
      complete(WearResult.Failure(WearSignInModel.noProvider(method)))
      return
    }
    val call = Call(method, complete)
    credentialCall = call
    credentialJob = host.lifecycleScope.launch {
      val outcome = try {
        read(manager.getCredential(host, request).credential)
      } catch (e: CancellationException) {
        finishCredential(call, WearResult.Failure(WearSignInModel.cancelled(method)))
        throw e
      } catch (e: GetCredentialException) {
        WearResult.Failure(WearSignInModel.credentialError(method, failureOf(e), e.javaClass.simpleName))
      } catch (e: Exception) {
        WearResult.Failure(WearSignInModel.failed(method, e.javaClass.simpleName))
      }
      finishCredential(call, outcome)
    }
  }

  private fun finishCredential(call: Call, outcome: WearResult) {
    if (credentialCall !== call) return
    credentialCall = null
    credentialJob = null
    call.complete(outcome)
  }

  private fun signOut(complete: WearCompletion) {
    val host = activity()
    val manager = credentialManager()
    if (host == null || manager == null) {
      // Nothing is kept for the app without Credential Manager.
      complete(WearResult.ok)
      return
    }
    host.lifecycleScope.launch {
      try {
        manager.clearCredentialState(ClearCredentialStateRequest())
        complete(WearResult.ok)
      } catch (e: CancellationException) {
        complete(WearResult.Failure(WearSignInModel.closing("signOut")))
        throw e
      } catch (e: Exception) {
        complete(WearResult.Failure(WearSignInModel.failed("signOut", e.javaClass.simpleName)))
      }
    }
  }

  // ---- OAuth with the browser step on the phone ----

  private fun bytes(count: Int): ByteArray = ByteArray(count).also { random.nextBytes(it) }

  private fun signInWithWeb(args: JSONObject, complete: WearCompletion) {
    if (webCall != null) {
      complete(WearResult.Failure(WearSignInModel.inProgress("signInWithWeb")))
      return
    }
    val parsed = WearSignInModel.parseWeb(args)
    if (parsed == null) {
      complete(WearResult.Failure(WearSignInModel.invalid("signInWithWeb")))
      return
    }
    // The provider's host is held to network.allow like a fetch (WearRuntime.kt).
    val blocked = WearSignInModel.hostNotAllowed(parsed.authorizationUrl, WearGenerated.NETWORK_ALLOW)
    if (blocked != null) {
      complete(WearResult.Failure(blocked))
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
      complete(WearResult.Failure(WearSignInModel.invalid("signInWithWeb")))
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
            WearResult.Failure(WearSignInModel.remoteError(response.errorCode))
          } else {
            WearSignInModel.webOutcome(response.responseUrl?.toString(), state, verifier, redirectUri)
          }
          finishWeb(call, outcome)
        }

        override fun onAuthorizationError(request: OAuthRequest, errorCode: Int) {
          finishWeb(call, WearResult.Failure(WearSignInModel.remoteError(errorCode)))
        }
      })
    } catch (e: Exception) {
      finishWeb(call, WearResult.Failure(WearSignInModel.failed("signInWithWeb", e.javaClass.simpleName)))
    }
  }

  private fun finishWeb(call: Call, outcome: WearResult) {
    if (webCall !== call) return
    webCall = null
    webClient?.close()
    webClient = null
    call.complete(outcome)
  }
}
