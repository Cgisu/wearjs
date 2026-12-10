package wearjs.shell

import android.app.Activity
import android.app.RemoteInput
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.contract.ActivityResultContract
import androidx.compose.runtime.CompositionLocalProvider
import androidx.core.app.ActivityOptionsCompat
import androidx.wear.input.RemoteInputIntentHelper
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.StateRestorationTester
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

/**
 * The input field on a screen drawn from a payload, without the app's script.
 * The system's remote input is answered by a registry of the test's own, as
 * the activity result testing guidance does
 * (developer.android.com/training/basics/intents/result#test): the field
 * launches the intent of RemoteInputIntentHelper, a confirmed text is sent
 * once with the handler and render of the latest payload, an empty confirm
 * sends the empty text, and a cancel, or a payload without the field, sends
 * nothing. Actions are read from the model.
 */
@RunWith(AndroidJUnit4::class)
class InputFieldTest {

  @get:Rule
  val compose = createAndroidComposeRule<ComponentActivity>()

  private val sent = mutableListOf<Triple<String, String?, Int?>>()
  private val model = RenderModel().apply { onAction = { id, value, render -> sent.add(Triple(id, value, render)) } }

  /** The intents the field launched, and the request code of the latest one. */
  private val launched = mutableListOf<Intent>()
  private var request: Int? = null

  private val registry = object : ActivityResultRegistry() {
    override fun <I, O> onLaunch(
      requestCode: Int,
      contract: ActivityResultContract<I, O>,
      input: I,
      options: ActivityOptionsCompat?,
    ) {
      launched.add(input as Intent)
      request = requestCode
    }
  }

  private val owner = object : ActivityResultRegistryOwner {
    override val activityResultRegistry: ActivityResultRegistry = registry
  }

  /** Answers the open input as the system's remote input does: with [code] and, for a text, its result. */
  private fun answer(code: Int, text: String?) {
    val data = text?.let { value ->
      Intent().also { intent ->
        RemoteInput.addResultsToIntent(
          arrayOf(RemoteInput.Builder(TextEntry.RESULT_KEY).build()),
          intent,
          Bundle().apply { putCharSequence(TextEntry.RESULT_KEY, value) },
        )
      }
    }
    val open = request ?: error("no input is open")
    compose.runOnUiThread { registry.dispatchResult(open, code, data) }
    compose.waitForIdle()
  }

  private fun payload(renderId: Int, withField: Boolean = true): String {
    val field = """{"type": "input", "key": "note", "label": "Note", "placeholder": "Add a note",
      "maxLength": 20, "value": "", "onChange": "k:note#onChange"},"""
    return """{
      "version": 1, "canGoBack": false, "renderId": $renderId, "depth": 0,
      "screen": {"title": "Run", "body": [
        ${if (withField) field else ""}
        {"type": "text", "value": "Rest"}
      ]}
    }"""
  }

  private fun show(json: String) {
    compose.runOnUiThread { model.update(RenderPayload.parse(json)!!) }
    compose.waitForIdle()
  }

  @Before
  fun openTheInput() {
    compose.setContent {
      CompositionLocalProvider(LocalActivityResultRegistryOwner provides owner) { RenderTreeScreen(model) }
    }
    show(payload(renderId = 3))
    compose.onNodeWithTag("wear-input:Note").performClick()
    compose.waitForIdle()
    assertEquals(1, launched.size)
  }

  @Test
  fun theFieldLaunchesTheSystemRemoteInput() {
    val intent = launched[0]
    assertTrue(RemoteInputIntentHelper.isActionRemoteInput(intent))
    val inputs = RemoteInputIntentHelper.getRemoteInputsExtra(intent) ?: emptyList()
    assertEquals(1, inputs.size)
    assertEquals(TextEntry.RESULT_KEY, inputs[0].resultKey)
    assertEquals("Add a note", inputs[0].label)
    assertTrue(inputs[0].allowFreeFormInput)
    assertEquals("Note", RemoteInputIntentHelper.getTitleExtra(intent))
  }

  @Test
  fun aConfirmedTextIsSentOnceAsOneLine() {
    answer(Activity.RESULT_OK, "Easy\npace")
    assertEquals(listOf(Triple("k:note#onChange", "Easy pace", 3)), sent)
  }

  @Test
  fun anEmptyConfirmSendsTheEmptyText() {
    answer(Activity.RESULT_OK, "")
    assertEquals(listOf(Triple("k:note#onChange", "", 3)), sent)
  }

  @Test
  fun aCancelSendsNothing() {
    answer(Activity.RESULT_CANCELED, null)
    assertTrue(sent.isEmpty())
  }

  @Test
  fun aTextGoesWithTheLatestRenderAndNotToAScreenWithoutTheField() {
    show(payload(renderId = 4))
    answer(Activity.RESULT_OK, "Tempo")
    assertEquals(listOf(Triple("k:note#onChange", "Tempo", 4)), sent)
    compose.onNodeWithTag("wear-input:Note").performClick()
    compose.waitForIdle()
    show(payload(renderId = 5, withField = false))
    answer(Activity.RESULT_OK, "Gone")
    assertEquals(1, sent.size)
  }
}

/**
 * The input field when the activity is recreated while the system's remote
 * input is open: the composition is saved, disposed and set up again with a
 * new model (StateRestorationTester), as a configuration change or the end of
 * the process leaves it. The open input comes back from saved state; the
 * text waits for the first render of the new model and goes with that
 * render's handler and id.
 */
@RunWith(AndroidJUnit4::class)
class InputRecreationTest {

  @get:Rule
  val compose = createAndroidComposeRule<ComponentActivity>()

  private val sent = mutableListOf<Triple<String, String?, Int?>>()
  private var request: Int? = null

  private val registry = object : ActivityResultRegistry() {
    override fun <I, O> onLaunch(
      requestCode: Int,
      contract: ActivityResultContract<I, O>,
      input: I,
      options: ActivityOptionsCompat?,
    ) {
      request = requestCode
    }
  }

  private val owner = object : ActivityResultRegistryOwner {
    override val activityResultRegistry: ActivityResultRegistry = registry
  }

  private fun payload(renderId: Int) = RenderPayload.parse(
    """{
      "version": 1, "canGoBack": true, "renderId": $renderId, "depth": 1,
      "screen": {"title": "Run", "body": [
        {"type": "text", "value": "Rest"},
        {"type": "input", "key": "note", "label": "Note", "value": "", "onChange": "k:note#onChange"}
      ]}
    }""",
  )!!

  @Test
  fun aResultReachesTheFieldAfterTheActivityIsRecreated() {
    val restoration = StateRestorationTester(compose)
    // A plain value: the composition reads the model when it is set up again.
    var model = RenderModel()
    restoration.setContent {
      CompositionLocalProvider(LocalActivityResultRegistryOwner provides owner) { RenderTreeScreen(model) }
    }
    val first = model
    compose.runOnUiThread { first.update(payload(renderId = 8)) }
    compose.waitForIdle()
    compose.onNodeWithTag("wear-input:Note").performClick()
    compose.waitForIdle()
    val open = request ?: error("the field launched no input")

    model = RenderModel().apply { onAction = { id, value, render -> sent.add(Triple(id, value, render)) } }
    restoration.emulateSavedInstanceStateRestore()
    val data = Intent().also { intent ->
      RemoteInput.addResultsToIntent(
        arrayOf(RemoteInput.Builder(TextEntry.RESULT_KEY).build()),
        intent,
        Bundle().apply { putCharSequence(TextEntry.RESULT_KEY, "Tempo") },
      )
    }
    compose.runOnUiThread { registry.dispatchResult(open, Activity.RESULT_OK, data) }
    compose.waitForIdle()
    assertTrue(sent.isEmpty())

    val recreated = model
    compose.runOnUiThread { recreated.update(payload(renderId = 1)) }
    compose.waitForIdle()
    assertEquals(listOf(Triple("k:note#onChange", "Tempo", 1)), sent)
  }
}
