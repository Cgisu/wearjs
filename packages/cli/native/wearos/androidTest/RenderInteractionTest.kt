package wearjs.shell

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class RenderInteractionTest {

  @get:Rule
  val compose = createAndroidComposeRule<MainActivity>()

  private fun isVisible(text: String) =
    compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

  private fun awaitText(text: String) {
    compose.waitUntil(timeoutMillis = 20_000) { isVisible(text) }
  }

  // The render tree is a lazy list; off-screen rows aren't composed. Physically
  // scroll (swipe up) until the row appears — robust to nested list layout.
  private fun scrollUntilVisible(text: String) {
    repeat(8) {
      if (isVisible(text)) return
      compose.onNodeWithTag("wearRenderTree").performTouchInput { swipeUp() }
      compose.waitForIdle()
    }
  }

  @Test
  fun tappingAListRowRoundTripsThroughJsToTheDetailScreen() {
    // The JS app renders asynchronously (Rhino on a background thread).
    awaitText("Workouts")

    // Tapping must reach JS (list onSelect -> navigate('detail')) and cause a
    // re-render. If the native tap wiring is broken, this never arrives.
    scrollUntilVisible("Outdoor Run")
    compose.onNodeWithText("Outdoor Run").performClick()
    awaitText("Done")
    compose.onNodeWithText("Done").assertIsDisplayed()

    // And back: the detail's Done button pops to the list via JS app.back(),
    // so the Done control disappears.
    compose.onNodeWithText("Done").performClick()
    compose.waitUntil(timeoutMillis = 20_000) { !isVisible("Done") }
  }
}
