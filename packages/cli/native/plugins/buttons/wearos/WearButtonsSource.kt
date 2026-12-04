package wearjs.shell

import android.content.Context
import android.view.KeyEvent
import androidx.wear.input.WearableButtons

/**
 * The Buttons plugin: lists the multifunction buttons and, while the script
 * captures them, turns their presses into `press` events. The activity asks
 * onKey first for each key; false leaves the key to the primary action and
 * the system.
 */
class WearButtonsSource(
  private val context: Context,
  private val emit: (String, String) -> Unit,
) {
  @Volatile private var capture = false

  fun handle(method: String, argsJson: String, complete: WearCompletion) {
    when (method) {
      "getButtons" -> complete(WearResult.json(WearButtonsModel.buttonsJson(buttons())))
      "setCapture" -> {
        capture = try {
          org.json.JSONObject(argsJson).optBoolean("capture", false)
        } catch (e: Exception) {
          false
        }
        complete(WearResult.ok)
      }
      else -> complete(WearResult.fail(WearErrorCode.NOT_IMPLEMENTED, "Buttons.$method is not supported"))
    }
  }

  /** The buttons this watch has, with the system's description of where each sits. */
  private fun buttons(): List<Pair<Int, String?>> =
    WearButtonsModel.KEYCODES.mapNotNull { keyCode ->
      WearableButtons.getButtonInfo(context, keyCode)?.let {
        keyCode to WearableButtons.getButtonLabel(context, keyCode)?.toString()
      }
    }

  /** Called by the activity for every key press; true when the script took it. */
  fun onKey(keyCode: Int, event: KeyEvent): Boolean {
    if (!capture || event.repeatCount != 0) return false
    val id = WearButtonsModel.idOf(keyCode) ?: return false
    emit("press", WearButtonsModel.pressJson(id))
    return true
  }

  /** A new script starts without capture. */
  fun detach() {
    capture = false
  }
}
