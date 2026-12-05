package wearjs.shell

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
