package wearjs.shell

import android.content.Context
import org.json.JSONObject

/** The Storage plugin (@wearjs/plugin-storage): string values in the app's private preferences file "wear". */
object WearStoragePlugin {
  fun register(runtime: WearRuntime) {
    val prefs = runtime.context.getSharedPreferences("wear", Context.MODE_PRIVATE)
    runtime.registerPlugin("Storage") { method, argsJson, complete ->
      val args = try { JSONObject(argsJson) } catch (e: Exception) { JSONObject() }
      // A key and a value are strings, as on watchOS: anything else is refused, not coerced.
      val key = args.opt("key") as? String
      when (method) {
        "get" -> {
          if (key == null) {
            complete(WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "Storage.get needs a key"))
            return@registerPlugin
          }
          val value = prefs.getString(key, null)
          val result = JSONObject()
          result.put("value", value ?: JSONObject.NULL)
          complete(WearResult.json(result.toString()))
        }
        "set" -> {
          val value = args.opt("value") as? String
          if (key == null || value == null) {
            complete(WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "Storage.set needs key and value"))
            return@registerPlugin
          }
          prefs.edit().putString(key, value).apply()
          complete(WearResult.ok)
        }
        "remove" -> {
          if (key == null) {
            complete(WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "Storage.remove needs a key"))
            return@registerPlugin
          }
          prefs.edit().remove(key).apply()
          complete(WearResult.ok)
        }
        "clear" -> {
          prefs.edit().clear().apply()
          complete(WearResult.ok)
        }
        else -> complete(WearResult.fail(WearErrorCode.NOT_IMPLEMENTED, "Storage.$method is not supported"))
      }
    }
  }
}
