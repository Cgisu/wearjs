package wearjs.shell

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

  /** `{"buttons": [{"id", "label"?}]}` from (keyCode, label) pairs; unknown keys are skipped. */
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
