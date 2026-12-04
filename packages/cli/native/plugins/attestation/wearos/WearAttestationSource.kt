package wearjs.shell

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

  fun handle(method: String, argsJson: String, complete: WearCompletion) {
    val args = try { JSONObject(argsJson) } catch (e: Exception) { JSONObject() }
    main.post {
      if (stopped) {
        complete(WearResult.Failure(WearAttestationModel.closing(method)))
        return@post
      }
      when (method) {
        "getAvailability" -> complete(WearResult.json(WearAttestationModel.availabilityJson(integrityManager() != null)))
        "prepare" -> prepare(args, complete)
        "assert" -> requestAssertion(args, complete)
        // App Attest keys and DeviceCheck tokens exist on watchOS only.
        "createKey", "attestKey", "getDeviceToken" -> complete(WearResult.Failure(WearAttestationModel.notAvailable(method)))
        else -> complete(WearResult.fail(WearErrorCode.NOT_IMPLEMENTED, "Attestation.$method is not supported"))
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

  private fun prepare(args: JSONObject, complete: WearCompletion) {
    // Twenty digits pass the JavaScript check and can still exceed a Long.
    val number = WearAttestationModel.projectDigits(args)?.let { WearAttestationModel.projectNumber(it) }
    if (number == null) {
      complete(WearResult.Failure(WearAttestationModel.invalid("prepare")))
      return
    }
    val id = calls.add("prepare", complete)
    startPrepare(number, { calls.settle(id, WearResult.ok) }) { code ->
      calls.settle(id, WearResult.Failure(WearAttestationModel.failure("prepare", code)))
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

  private fun requestAssertion(args: JSONObject, complete: WearCompletion) {
    val clientData = WearAttestationModel.clientData(args)
    if (clientData == null) {
      complete(WearResult.Failure(WearAttestationModel.invalid("assert")))
      return
    }
    if (provider == null) {
      complete(WearResult.Failure(WearAttestationModel.NOT_PREPARED))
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
