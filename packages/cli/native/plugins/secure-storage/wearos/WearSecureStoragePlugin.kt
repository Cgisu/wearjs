package wearjs.shell

import android.content.Context
import org.json.JSONObject

/**
 * The SecureStorage plugin (@wearjs/plugin-secure-storage): string values
 * sealed by SecureEnvelope with a key of the Android Keystore, in the
 * preferences file "wear_secure_storage".
 */
object WearSecureStoragePlugin {
  fun register(runtime: WearRuntime) {
    // Values are sealed with an AES-256-GCM key held in the Android Keystore
    // (see KeystoreCipher.kt); the file is excluded from backup by the rules
    // in res/xml (wear_backup_rules.xml, wear_data_extraction_rules.xml).
    val prefs = runtime.context.getSharedPreferences("wear_secure_storage", Context.MODE_PRIVATE)
    val cipher = KeystoreCipher()
    runtime.registerPlugin("SecureStorage") { method, argsJson, complete ->
      // One result per call, so complete runs exactly once on every path.
      val result: WearResult = try {
        secureStorageCall(prefs, cipher, method, argsJson)
      } catch (e: SecureEnvelopeException) {
        WearResult.fail(WearErrorCode.NATIVE_ERROR, "SecureStorage.$method failed: ${e.message}")
      } catch (e: Exception) {
        WearResult.fail(wearErrorCodeOf(e), "SecureStorage.$method failed: ${e.javaClass.simpleName}: ${e.message}")
      }
      complete(result)
    }
  }

  private fun secureStorageCall(
    prefs: android.content.SharedPreferences,
    cipher: SecureCipher,
    method: String,
    argsJson: String,
  ): WearResult {
    val args = try { JSONObject(argsJson) } catch (e: Exception) { JSONObject() }
    val key = args.optString("key", "")
    return when (method) {
      "get" -> {
        if (key.isEmpty()) return WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "SecureStorage.get needs a key")
        val stored = prefs.getString(key, null)
        val result = JSONObject()
        if (stored == null) {
          result.put("value", JSONObject.NULL)
        } else {
          val value = try {
            SecureEnvelope.open(cipher, key, stored)
          } catch (e: SecureEnvelopeException) {
            return WearResult.fail(
              WearErrorCode.NATIVE_ERROR,
              "SecureStorage.get: the stored value for key \"$key\" could not be read: ${e.message}"
            )
          }
          result.put("value", value)
        }
        WearResult.json(result.toString())
      }
      "set" -> {
        if (key.isEmpty() || !args.has("value") || args.get("value") !is String) {
          return WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "SecureStorage.set needs key and value")
        }
        val sealed = SecureEnvelope.seal(cipher, key, args.getString("value"))
        if (!prefs.edit().putString(key, sealed).commit()) {
          return WearResult.fail(WearErrorCode.NATIVE_ERROR, "SecureStorage.set: the value for key \"$key\" could not be written")
        }
        WearResult.ok
      }
      "remove" -> {
        if (key.isEmpty()) return WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "SecureStorage.remove needs a key")
        if (!prefs.edit().remove(key).commit()) {
          return WearResult.fail(WearErrorCode.NATIVE_ERROR, "SecureStorage.remove: key \"$key\" could not be removed")
        }
        WearResult.ok
      }
      "clear" -> {
        if (!prefs.edit().clear().commit()) {
          return WearResult.fail(WearErrorCode.NATIVE_ERROR, "SecureStorage.clear could not write")
        }
        WearResult.ok
      }
      "keys" -> {
        val list = org.json.JSONArray()
        for (stored in prefs.all.keys.sorted()) list.put(stored)
        WearResult.json(JSONObject().put("keys", list).toString())
      }
      else -> WearResult.fail(WearErrorCode.NOT_IMPLEMENTED, "SecureStorage.$method is not supported")
    }
  }
}
