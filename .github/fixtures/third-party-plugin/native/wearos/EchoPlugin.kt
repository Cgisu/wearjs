package com.example.wearecho

import androidx.collection.ArrayMap
import org.json.JSONObject
import wearjs.shell.WearErrorCode
import wearjs.shell.WearResult
import wearjs.shell.WearRuntime

/**
 * The Echo plugin of the third-party fixture: `Echo.say({ text })` answers
 * `{ text }`, and any other method fails with `NOT_IMPLEMENTED`. It keeps the
 * texts it was given in an androidx.collection map, the one library the
 * fixture declares.
 */
object EchoPlugin {
  private val said = ArrayMap<String, Int>()

  fun register(runtime: WearRuntime) {
    runtime.registerPlugin("Echo") { method, argsJson, complete ->
      if (method != "say") {
        complete(WearResult.fail(WearErrorCode.NOT_IMPLEMENTED, "Echo.$method is not supported"))
        return@registerPlugin
      }
      val text = try { JSONObject(argsJson).opt("text") as? String } catch (e: Exception) { null }
      if (text == null) {
        complete(WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "Echo.say needs a text"))
        return@registerPlugin
      }
      synchronized(said) { said[text] = (said[text] ?: 0) + 1 }
      complete(WearResult.json(JSONObject().put("text", text).toString()))
    }
  }
}
