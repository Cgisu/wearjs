/**
 * Local JVM unit tests for the Wear OS render-tree parser, generated into
 * the shell so `gradle testDebugUnitTest` verifies the JSON → BodyNode
 * contract without an emulator. This is the native counterpart to the
 * @wearjs/ui serializer tests: the two ends of the render-tree schema.
 */
import { SHELL_PACKAGE } from './wearos-kotlin'

export const renderTreeParseTestKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RenderTreeParseTest {

  @Test
  fun parsesEveryNodeType() {
    val json = """{
      "version": 1,
      "canGoBack": true,
      "screen": {
        "title": "Home",
        "body": [
          {"type": "text", "value": "hi", "color": "muted"},
          {"type": "metric", "label": "HR", "value": "72", "unit": "bpm", "color": "accent"},
          {"type": "list", "items": [{"id": "a", "label": "A"}], "onSelect": "h1"},
          {"type": "button", "label": "Go", "onTap": "h2", "role": "primary"},
          {"type": "progressRing", "value": 0.5, "label": "g", "color": "positive"},
          {"type": "toggle", "label": "Alerts", "value": true, "onChange": "h3"},
          {"type": "sectionHeader", "label": "Section"},
          {"type": "divider"},
          {"type": "spacer"}
        ]
      }
    }"""
    val payload = RenderPayload.parse(json)!!

    assertEquals(1, payload.version)
    assertTrue(payload.canGoBack)
    assertEquals("Home", payload.title)
    assertEquals(9, payload.body.size)
    assertTrue(payload.body[0] is BodyNode.Text)
    assertTrue(payload.body[1] is BodyNode.Metric)
    assertTrue(payload.body[2] is BodyNode.ListView)
    assertTrue(payload.body[3] is BodyNode.Button)
    assertTrue(payload.body[4] is BodyNode.ProgressRing)
    assertTrue(payload.body[5] is BodyNode.Toggle)
    assertTrue(payload.body[6] is BodyNode.SectionHeader)
    assertTrue(payload.body[7] is BodyNode.Divider)
    assertTrue(payload.body[8] is BodyNode.Spacer)

    val metric = payload.body[1] as BodyNode.Metric
    assertEquals("HR", metric.label)
    assertEquals("72", metric.value)
    assertEquals("bpm", metric.unit)
    assertEquals("accent", metric.color)

    val toggle = payload.body[5] as BodyNode.Toggle
    assertTrue(toggle.value)
    assertEquals("h3", toggle.onChange)
  }

  @Test
  fun parsesNestedCardChildrenRecursively() {
    val json = """{
      "version": 1,
      "canGoBack": false,
      "screen": {"body": [
        {"type": "card", "body": [
          {"type": "metric", "label": "HR", "value": "72"},
          {"type": "toggle", "label": "A", "value": false, "onChange": "h1"}
        ]}
      ]}
    }"""
    val payload = RenderPayload.parse(json)!!

    val card = payload.body[0] as BodyNode.Card
    assertEquals(2, card.body.size)
    assertTrue(card.body[0] is BodyNode.Metric)
    assertTrue(card.body[1] is BodyNode.Toggle)
    // The nested toggle's handler survived the recursion.
    assertEquals("h1", (card.body[1] as BodyNode.Toggle).onChange)
  }

  @Test
  fun parsesThemeOverrides() {
    val json = """{
      "version": 1,
      "canGoBack": false,
      "theme": {"accent": "#ff8c42", "critical": "#f0645a"},
      "screen": {"body": []}
    }"""
    val payload = RenderPayload.parse(json)!!
    assertEquals("#ff8c42", payload.theme["accent"])
    assertEquals("#f0645a", payload.theme["critical"])
  }

  @Test
  fun unknownNodeTypeBecomesUnknownForForwardCompatibility() {
    val json = """{
      "version": 2,
      "canGoBack": false,
      "screen": {"body": [{"type": "somethingNew"}]}
    }"""
    val payload = RenderPayload.parse(json)!!
    assertTrue(payload.body[0] is BodyNode.Unknown)
    assertEquals("somethingNew", (payload.body[0] as BodyNode.Unknown).type)
  }

  @Test
  fun parsesRenderIdWhenPresentAndNullWhenAbsent() {
    val withId = RenderPayload.parse(
      """{"version": 1, "canGoBack": false, "renderId": 7, "screen": {"body": []}}"""
    )!!
    assertEquals(7, withId.renderId)

    val without = RenderPayload.parse(
      """{"version": 1, "canGoBack": false, "screen": {"body": []}}"""
    )!!
    assertNull(without.renderId)
  }

  @Test
  fun parsesDepthWhenPresentAndNullWhenAbsent() {
    val deep = RenderPayload.parse(
      """{"version": 1, "canGoBack": true, "depth": 2, "screen": {"body": []}}"""
    )!!
    assertEquals(2, deep.depth)

    val without = RenderPayload.parse(
      """{"version": 1, "canGoBack": false, "screen": {"body": []}}"""
    )!!
    assertNull(without.depth)
  }

  @Test
  fun cacheLevelsKeepsOnePayloadPerDepth() {
    fun at(depth: Int?, title: String) = RenderPayload(1, title, emptyList(), depth != 0, depth = depth)
    val root = at(0, "root")
    val pushed = at(1, "pushed")
    val deeper = at(2, "deeper")

    var levels = RenderPayload.cacheLevels(emptyList(), root)
    assertEquals(listOf("root"), levels.map { it.title })
    levels = RenderPayload.cacheLevels(levels, pushed)
    levels = RenderPayload.cacheLevels(levels, deeper)
    assertEquals(listOf("root", "pushed", "deeper"), levels.map { it.title })

    // A re-render of a covered level replaces it and drops the levels above.
    levels = RenderPayload.cacheLevels(levels, at(1, "pushed again"))
    assertEquals(listOf("root", "pushed again"), levels.map { it.title })

    // Missing lower levels are filled so indexing stays safe.
    levels = RenderPayload.cacheLevels(emptyList(), deeper)
    assertEquals(3, levels.size)
    assertEquals("deeper", levels[0].title)

    assertTrue(RenderPayload.cacheLevels(levels, at(null, "legacy")).isEmpty())
  }

  @Test
  fun newerVersionThatCannotBeParsedStillReportsItsVersion() {
    val payload = RenderPayload.parse("""{"version": 2, "screen": "reshaped"}""")!!
    assertEquals(2, payload.version)
    assertTrue(payload.version > RenderPayload.SUPPORTED_VERSION)
    assertTrue(payload.body.isEmpty())
  }

  @Test
  fun malformedJsonParsesToNull() {
    assertNull(RenderPayload.parse("not json at all"))
    assertNull(RenderPayload.parse("{}"))
  }
}
`

/**
 * On-device interaction test — the one that catches "taps never reach JS."
 * It launches the real app (Rhino evaluating the bundled JS, rendered by
 * Compose) and taps a control, asserting the tap round-trips through the
 * bridge to JS and back to a new screen. Runs on an emulator/device via
 * `gradle connectedDebugAndroidTest`, not the JVM unit lane.
 *
 * Like create-react-app's App.test.js, it targets the starter app's
 * navigation (Outdoor Run → Workout detail); adapt it when you change the
 * app's screens.
 */
export const renderInteractionTestKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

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
`
