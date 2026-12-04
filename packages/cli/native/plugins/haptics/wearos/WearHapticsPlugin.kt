package wearjs.shell

import android.content.Context
import org.json.JSONObject

/** The Haptics plugin (@wearjs/plugin-haptics): one predefined vibration effect per call. */
object WearHapticsPlugin {
  fun register(runtime: WearRuntime) {
    val context = runtime.context
    runtime.registerPlugin("Haptics") { method, argsJson, complete ->
      if (method != "play") {
        complete(WearResult.fail(WearErrorCode.NOT_IMPLEMENTED, "Haptics.$method is not supported"))
        return@registerPlugin
      }
      val type = try { JSONObject(argsJson).optString("type", "click") } catch (e: Exception) { "click" }
      val vibrator = context.getSystemService(Context.VIBRATOR_SERVICE) as android.os.Vibrator
      val effect = when (type) {
        "success", "start" -> android.os.VibrationEffect.createPredefined(
          android.os.VibrationEffect.EFFECT_CLICK
        )
        "warning", "failure" -> android.os.VibrationEffect.createPredefined(
          android.os.VibrationEffect.EFFECT_DOUBLE_CLICK
        )
        "stop" -> android.os.VibrationEffect.createPredefined(
          android.os.VibrationEffect.EFFECT_HEAVY_CLICK
        )
        else -> android.os.VibrationEffect.createPredefined(
          android.os.VibrationEffect.EFFECT_TICK
        )
      }
      vibrator.vibrate(effect)
      complete(WearResult.ok)
    }
  }
}
