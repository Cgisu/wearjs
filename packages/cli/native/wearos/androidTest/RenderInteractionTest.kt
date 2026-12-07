package wearjs.shell

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performRotaryScrollInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeRight
import androidx.compose.ui.test.swipeUp
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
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
    // The JS app renders asynchronously (the engine runs on a thread of its own).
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

/**
 * The picker on a screen drawn from a payload, without the app's script: the
 * field opens the picker on a surface of its own, confirm sends one action
 * for a changed value and none for the payload's, and back, the swipe and a
 * payload without the field close the surface without an action. Actions are
 * read from the model.
 */
@RunWith(AndroidJUnit4::class)
class PickerSurfaceTest {

  @get:Rule
  val compose = createAndroidComposeRule<ComponentActivity>()

  private val sent = mutableListOf<Triple<String, String?, Int?>>()
  private val model = RenderModel().apply { onAction = { id, value, render -> sent.add(Triple(id, value, render)) } }

  private fun payload(value: String, renderId: Int, withField: Boolean = true): String {
    val field = """{"type": "picker", "key": "m", "label": "Minutes", "min": 0, "max": 59,
      "minDigits": 2, "wrap": true, "value": "$value", "onChange": "k:m#onChange"},"""
    return """{
      "version": 1, "canGoBack": false, "renderId": $renderId, "depth": 0,
      "screen": {"title": "Timer", "body": [
        ${if (withField) field else ""}
        {"type": "text", "value": "Rest"}
      ]}
    }"""
  }

  private fun show(json: String) {
    compose.runOnUiThread { model.update(RenderPayload.parse(json)!!) }
    compose.waitForIdle()
  }

  private fun surfaceShown() =
    compose.onAllNodesWithTag("wear-picker-surface:Minutes").fetchSemanticsNodes().isNotEmpty()

  @Before
  fun drawTheScreen() {
    // The content is set first, then a payload is shown and the field opened.
    compose.setContent { RenderTreeScreen(model) }
    show(payload("5", renderId = 3))
    compose.onNodeWithTag("wear-picker:Minutes").performClick()
    compose.waitForIdle()
    assertTrue(surfaceShown())
  }

  // The picker is turned by rotary input, in one rotation of 240 px.
  @OptIn(ExperimentalTestApi::class)
  @Test
  fun confirmSendsTheChosenValueOnce() {
    compose.onNodeWithTag("wear-picker-surface:Minutes").performRotaryScrollInput {
      rotateToScrollVertically(240f)
    }
    compose.waitForIdle()
    compose.onNodeWithTag("wear-picker-confirm").performClick()
    compose.waitForIdle()
    assertEquals(1, sent.size)
    assertEquals("k:m#onChange", sent[0].first)
    assertNotEquals("5", sent[0].second)
    assertEquals(3, sent[0].third)
    assertNull(model.surface.value)
  }

  @Test
  fun confirmWithoutATurnSendsNothing() {
    compose.onNodeWithTag("wear-picker-confirm").performClick()
    compose.waitForIdle()
    assertTrue(sent.isEmpty())
    assertNull(model.surface.value)
  }

  // Rotary input injection is marked experimental in the Compose test API.
  @OptIn(ExperimentalTestApi::class)
  @Test
  fun theCrownTurnsTheOpenPicker() {
    compose.onNodeWithTag("wear-picker-surface:Minutes").performRotaryScrollInput {
      rotateToScrollVertically(240f)
    }
    compose.waitForIdle()
    compose.onNodeWithTag("wear-picker-confirm").performClick()
    compose.waitForIdle()
    assertEquals(1, sent.size)
    assertNotEquals("5", sent[0].second)
  }

  @Test
  fun backClosesTheSurfaceWithoutAnAction() {
    compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
    compose.waitForIdle()
    assertNull(model.surface.value)
    assertTrue(sent.isEmpty())
    compose.onNodeWithTag("wear-picker:Minutes").assertIsDisplayed()
  }

  @Test
  fun theSwipeClosesTheSurfaceWithoutAnAction() {
    compose.onNodeWithTag("wear-picker-surface:Minutes").performTouchInput { swipeRight() }
    compose.waitForIdle()
    assertNull(model.surface.value)
    assertTrue(sent.isEmpty())
    compose.onNodeWithTag("wear-picker:Minutes").assertIsDisplayed()
  }

  @Test
  fun aPayloadWithTheFieldKeepsTheSurfaceAndOneWithoutItClosesIt() {
    show(payload("7", renderId = 4))
    assertNotNull(model.surface.value)
    assertTrue(surfaceShown())
    show(payload("7", renderId = 5, withField = false))
    assertNull(model.surface.value)
    assertTrue(sent.isEmpty())
  }
}
