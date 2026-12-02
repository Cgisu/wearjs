/**
 * Kotlin sources of the Buttons plugin on Wear OS, generated into the shell
 * only when `capabilities.buttons` is on: the pure model (key codes, JSON)
 * with its JVM tests, and the source that reads the buttons through
 * androidx.wear:wear-input
 * (developer.android.com/training/wearables/user-input/physical-buttons).
 */

import { SHELL_PACKAGE } from './wearos-kotlin'

/** The model: no Android classes, so it runs in plain JVM tests (org.json only). */
export const wearButtonsModelKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import org.json.JSONArray
import org.json.JSONObject

object WearButtonsModel {
  /** KeyEvent.KEYCODE_STEM_1..3, the multifunction buttons apps may use. */
  const val KEYCODE_STEM_1 = 265
  const val KEYCODE_STEM_2 = 266
  const val KEYCODE_STEM_3 = 267

  val KEYCODES = listOf(KEYCODE_STEM_1, KEYCODE_STEM_2, KEYCODE_STEM_3)

  /** The plugin's id of a multifunction button, or null for any other key. */
  fun idOf(keyCode: Int): String? = when (keyCode) {
    KEYCODE_STEM_1 -> "stem1"
    KEYCODE_STEM_2 -> "stem2"
    KEYCODE_STEM_3 -> "stem3"
    else -> null
  }

  /** \`{"buttons": [{"id", "label"?}]}\` from (keyCode, label) pairs; unknown keys are skipped. */
  fun buttonsJson(buttons: List<Pair<Int, String?>>): String {
    val list = JSONArray()
    for ((keyCode, label) in buttons) {
      val id = idOf(keyCode) ?: continue
      val entry = JSONObject().put("id", id)
      if (!label.isNullOrBlank()) entry.put("label", label)
      list.put(entry)
    }
    return JSONObject().put("buttons", list).toString()
  }

  fun pressJson(id: String): String = JSONObject().put("button", id).toString()
}
`

export const wearButtonsModelTestKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

class WearButtonsModelTest {

  @Test
  fun theKeyCodesMatchTheMultifunctionButtons() {
    assertEquals(listOf(265, 266, 267), WearButtonsModel.KEYCODES)
    // The platform's constants are compile-time values, so the stub jar has them.
    assertEquals(android.view.KeyEvent.KEYCODE_STEM_1, WearButtonsModel.KEYCODE_STEM_1)
    assertEquals(android.view.KeyEvent.KEYCODE_STEM_2, WearButtonsModel.KEYCODE_STEM_2)
    assertEquals(android.view.KeyEvent.KEYCODE_STEM_3, WearButtonsModel.KEYCODE_STEM_3)
    assertEquals(264, android.view.KeyEvent.KEYCODE_STEM_PRIMARY)
    assertEquals("stem1", WearButtonsModel.idOf(265))
    assertEquals("stem3", WearButtonsModel.idOf(267))
    // KEYCODE_STEM_PRIMARY (264) and the back key (4) belong to the system.
    assertNull(WearButtonsModel.idOf(264))
    assertNull(WearButtonsModel.idOf(4))
  }

  @Test
  fun theListLeavesOutMissingLabelsAndOtherKeys() {
    val json = JSONObject(WearButtonsModel.buttonsJson(listOf(265 to "Top right", 266 to null, 4 to "Back")))
    val buttons = json.getJSONArray("buttons")
    assertEquals(2, buttons.length())
    assertEquals("stem1", buttons.getJSONObject(0).getString("id"))
    assertEquals("Top right", buttons.getJSONObject(0).getString("label"))
    assertFalse(buttons.getJSONObject(1).has("label"))
  }

  @Test
  fun aPressNamesTheButton() {
    assertEquals("stem2", JSONObject(WearButtonsModel.pressJson("stem2")).getString("button"))
  }
}
`

/** The source behind the \`Buttons\` handler. */
export const wearButtonsKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import android.content.Context
import android.view.KeyEvent
import androidx.wear.input.WearableButtons

/**
 * The Buttons plugin: lists the multifunction buttons and, while the script
 * captures them, turns their presses into \`press\` events. The activity asks
 * onKey first for each key; false leaves the key to the primary action and
 * the system.
 */
class WearButtonsSource(
  private val context: Context,
  private val emit: (String, String) -> Unit,
) {
  @Volatile private var capture = false

  fun handle(method: String, argsJson: String, complete: (String?, String?) -> Unit) {
    when (method) {
      "getButtons" -> complete(WearButtonsModel.buttonsJson(buttons()), null)
      "setCapture" -> {
        capture = try {
          org.json.JSONObject(argsJson).optBoolean("capture", false)
        } catch (e: Exception) {
          false
        }
        complete(null, null)
      }
      else -> complete(null, "Buttons.$method is not supported")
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
`
