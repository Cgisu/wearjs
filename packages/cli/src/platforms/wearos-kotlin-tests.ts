/**
 * Local JVM unit tests for the Wear OS render-tree parser, generated into
 * the shell so `gradle testDebugUnitTest` verifies the JSON → BodyNode
 * contract without an emulator. This is the native counterpart to the
 * @wearjs/ui serializer tests: the two ends of the render-tree schema.
 */
import { IMAGE_SRC_CASES } from '../assets'
import { pathIcons } from './icon-table'
import { SHELL_PACKAGE } from './wearos-kotlin'

/** A Kotlin string literal for a path of the image rule table ($ and non-ASCII characters escaped). */
const kotlinLiteral = (text: string): string =>
  JSON.stringify(text)
    .replace(/\$/g, '\\$')
    .replace(/[\u0080-\uffff]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)

/**
 * Builds every custom icon vector on the JVM, so a path that Compose's parser
 * rejects fails `gradle testDebugUnitTest` instead of crashing on a watch.
 */
export const wearIconsTestKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import androidx.compose.ui.unit.dp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class WearIconsTest {

  @Test
  fun buildsEveryCustomVector() {
    val expected = listOf(${pathIcons.map(({ name }) => `"${name}"`).join(', ')})
    assertEquals(expected, WearIcons.all.keys.toList())
    for ((name, vector) in WearIcons.all) {
      val built = vector()
      assertEquals(name, built.name)
      assertEquals(24.dp, built.defaultWidth)
      assertEquals(24.dp, built.defaultHeight)
      assertEquals(24f, built.viewportWidth, 0f)
      assertEquals(24f, built.viewportHeight, 0f)
      assertEquals("one path for $name", 1, built.root.size)
    }
  }

  @Test
  fun buildsEachVectorOnce() {
    for ((name, vector) in WearIcons.all) {
      assertTrue("$name is cached", vector() === vector())
    }
  }
}
`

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
          {"type": "list", "items": [{"id": "a", "label": "A", "icon": "home"}], "onSelect": "h1"},
          {"type": "button", "label": "Go", "onTap": "h2", "role": "primary", "icon": "play", "primaryAction": true},
          {"type": "progressRing", "value": 0.5, "label": "g", "color": "positive"},
          {"type": "toggle", "label": "Alerts", "value": true, "onChange": "h3"},
          {"type": "sectionHeader", "label": "Section"},
          {"type": "divider"},
          {"type": "spacer"},
          {"type": "icon", "name": "heart", "color": "critical", "size": "large"},
          {"type": "image", "src": "assets/route.png", "alt": "Route", "height": 80, "fit": "cover", "radius": 12},
          {"type": "slider", "value": 0.4, "min": 0, "max": 1, "step": 0.1, "label": "Volume", "color": "accent", "onChange": "h4"},
          {"type": "stepper", "value": 3, "min": 0, "max": 10, "step": 1, "label": "Sets", "unit": "reps", "onChange": "h5"},
          {"type": "chip", "label": "Run", "selected": true, "icon": "heart", "onTap": "h6"}
        ]
      }
    }"""
    val payload = RenderPayload.parse(json)!!

    assertEquals(1, payload.version)
    assertTrue(payload.canGoBack)
    assertEquals("Home", payload.title)
    assertEquals(14, payload.body.size)
    assertTrue(payload.body[0] is BodyNode.Text)
    assertTrue(payload.body[1] is BodyNode.Metric)
    assertTrue(payload.body[2] is BodyNode.ListView)
    assertTrue(payload.body[3] is BodyNode.Button)
    assertTrue(payload.body[4] is BodyNode.ProgressRing)
    assertTrue(payload.body[5] is BodyNode.Toggle)
    assertTrue(payload.body[6] is BodyNode.SectionHeader)
    assertTrue(payload.body[7] is BodyNode.Divider)
    assertTrue(payload.body[8] is BodyNode.Spacer)
    assertTrue(payload.body[9] is BodyNode.Icon)
    assertTrue(payload.body[10] is BodyNode.Image)
    assertTrue(payload.body[11] is BodyNode.Slider)
    assertTrue(payload.body[12] is BodyNode.Stepper)
    assertTrue(payload.body[13] is BodyNode.Chip)

    val slider = payload.body[11] as BodyNode.Slider
    assertEquals(0.4, slider.value, 0.0)
    assertEquals(0.0, slider.min!!, 0.0)
    assertEquals(1.0, slider.max!!, 0.0)
    assertEquals(0.1, slider.step!!, 0.0)
    assertEquals("Volume", slider.label)
    assertEquals("accent", slider.color)
    assertEquals("h4", slider.onChange)
    val stepper = payload.body[12] as BodyNode.Stepper
    assertEquals(3.0, stepper.value, 0.0)
    assertEquals(10.0, stepper.max!!, 0.0)
    assertEquals("Sets", stepper.label)
    assertEquals("reps", stepper.unit)
    assertEquals("h5", stepper.onChange)
    val chip = payload.body[13] as BodyNode.Chip
    assertEquals("Run", chip.label)
    assertTrue(chip.selected)
    assertEquals("heart", chip.icon)
    assertEquals("h6", chip.onTap)

    val image = payload.body[10] as BodyNode.Image
    assertEquals("assets/route.png", image.src)
    assertEquals("Route", image.alt)
    assertEquals(80, image.height)
    assertEquals("cover", image.fit)
    assertEquals(12, image.radius)

    val icon = payload.body[9] as BodyNode.Icon
    assertEquals("heart", icon.name)
    assertEquals("critical", icon.color)
    assertEquals("large", icon.size)

    val rows = payload.body[2] as BodyNode.ListView
    assertEquals("home", rows.items[0].icon)
    val button = payload.body[3] as BodyNode.Button
    assertEquals("play", button.icon)
    assertTrue(button.primaryAction)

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
  fun controlPropsAreOptionalAndAMissingBoundStaysNull() {
    val json = """{
      "version": 1,
      "canGoBack": false,
      "screen": {"body": [
        {"type": "slider", "value": 0.5, "onChange": "h1"},
        {"type": "stepper", "value": 5, "onChange": "h2"},
        {"type": "stepper", "value": 5, "max": 9, "onChange": "h3"},
        {"type": "chip", "label": "A", "onTap": "h4"},
        {"type": "card", "body": [{"type": "chip", "label": "B", "selected": false, "onTap": "h5"}]}
      ]}
    }"""
    val payload = RenderPayload.parse(json)!!

    val slider = payload.body[0] as BodyNode.Slider
    assertNull(slider.min)
    assertNull(slider.max)
    assertNull(slider.step)
    assertNull(slider.label)
    assertNull(slider.color)
    val open = payload.body[1] as BodyNode.Stepper
    assertNull(open.min)
    assertNull(open.max)
    assertNull(open.step)
    assertNull(open.unit)
    val above = payload.body[2] as BodyNode.Stepper
    assertNull(above.min)
    assertEquals(9.0, above.max!!, 0.0)
    val chip = payload.body[3] as BodyNode.Chip
    assertEquals(false, chip.selected)
    assertNull(chip.icon)
    assertEquals(false, ((payload.body[4] as BodyNode.Card).body[0] as BodyNode.Chip).selected)
  }

  @Test
  fun sliderGridCountsStepsWithTolerance() {
    val tenths = StepGrid.forSlider(null, null, null)
    assertEquals(10, tenths.highest)
    assertEquals(0.1, tenths.step, 0.0)
    assertEquals(3, StepGrid.forSlider(0.0, 0.3, 0.1).highest)
    // 0..1 by 0.3 ends at 0.9; 1..13 by 5 ends at 11.
    assertEquals(3, StepGrid.forSlider(0.0, 1.0, 0.3).highest)
    assertEquals("0.9", StepGrid.forSlider(0.0, 1.0, 0.3).text(3))
    val five = StepGrid.forSlider(1.0, 13.0, 5.0)
    assertEquals(2, five.highest)
    assertEquals("11", five.text(2))
    assertEquals(2, five.indexOf(13.0))
  }

  @Test
  fun gridValuesAreSentWithoutDrift() {
    val tenths = StepGrid.forSlider(0.0, 1.0, 0.1)
    val expected = listOf("0", "0.1", "0.2", "0.3", "0.4", "0.5", "0.6", "0.7", "0.8", "0.9", "1")
    for (k in 0..10) assertEquals(expected[k], tenths.text(k))
    assertEquals("0.3", tenths.text(3))
    assertEquals("-0.3", StepGrid.forSlider(-1.0, 1.0, 0.1).text(7))
    assertEquals("-1", StepGrid.forSlider(-1.0, 0.0, 0.25).text(0))
    assertEquals("-0.75", StepGrid.forSlider(-1.0, 0.0, 0.25).text(1))
    assertEquals("0", StepGrid.forSlider(-1.0, 0.0, 0.25).text(4))
    assertEquals("100", StepGrid.forSlider(0.0, 100.0, 5.0).text(20))
    assertEquals("0.000001", StepGrid.forSlider(0.0, 1.0, 0.000001).text(1))
  }

  @Test
  fun indexOfSnapsAndClamps() {
    val tenths = StepGrid.forSlider(0.0, 1.0, 0.1)
    assertEquals(3, tenths.indexOf(0.30000000000000004))
    assertEquals(3, tenths.indexOf(0.34))
    assertEquals(4, tenths.indexOf(0.36))
    assertEquals(0, tenths.indexOf(-5.0))
    assertEquals(10, tenths.indexOf(5.0))
    assertEquals(10, StepGrid.forSlider(-50.0, 50.0, 5.0).indexOf(0.0))
  }

  @Test
  fun stepperGridAnchorsAtMinOrAtTheValue() {
    val bounded = StepGrid.forStepper(3.0, 0.0, 10.0, null)
    assertEquals(0, bounded.lowest)
    assertEquals(10, bounded.highest)
    assertEquals(3, bounded.indexOf(3.0))
    assertEquals("4", bounded.text(4))
    val open = StepGrid.forStepper(0.1, null, null, 0.1)
    assertNull(open.lowest)
    assertNull(open.highest)
    assertEquals(0, open.indexOf(0.1))
    assertEquals("0.3", open.text(2))
    assertEquals("0", open.text(-1))
    assertEquals("-0.1", open.text(-2))
    val below = StepGrid.forStepper(5.0, null, 8.0, null)
    assertEquals(3, below.highest)
    assertEquals("8", below.text(3))
    val stopped = StepGrid.forStepper(0.0, 0.0, 10.0, 4.0)
    assertEquals(2, stopped.highest)
  }

  @Test
  fun displayTextHasNoExponentAndNoTrailingZeros() {
    assertEquals("5", StepGrid.display(5.0))
    assertEquals("0.3", StepGrid.display(0.30000000000000004))
    assertEquals("100", StepGrid.display(100.0))
    assertEquals("0.00001", StepGrid.display(1.0E-5))
    assertEquals("0", StepGrid.display(-0.0))
    assertEquals("-2.5", StepGrid.display(-2.5))
  }

  @Test
  fun thePrimaryActionIsFoundAlsoInsideACard() {
    val json = """{
      "version": 1,
      "canGoBack": false,
      "screen": {"body": [
        {"type": "button", "label": "Plain", "onTap": "h1"},
        {"type": "card", "body": [{"type": "button", "label": "Go", "onTap": "h2", "primaryAction": true}]}
      ]}
    }"""
    val payload = RenderPayload.parse(json)!!
    assertEquals("h2", RenderModel.primaryActionOf(payload.body)?.onTap)
    val none = RenderPayload.parse("""{"version": 1, "canGoBack": false, "screen": {"body": [
      {"type": "button", "label": "Plain", "onTap": "h1"}]}}""")!!
    assertNull(RenderModel.primaryActionOf(none.body))
  }

  @Test
  fun iconPropsAreOptionalAndAnUnknownNameStillParses() {
    val json = """{
      "version": 1,
      "canGoBack": false,
      "screen": {"body": [
        {"type": "icon", "name": "heart"},
        {"type": "icon", "name": "somethingNew", "size": "small"},
        {"type": "button", "label": "Go", "onTap": "h1"},
        {"type": "list", "items": [{"id": "a", "label": "A", "detail": "d"}]},
        {"type": "card", "body": [{"type": "icon", "name": "bell", "color": "accent"}]}
      ]}
    }"""
    val payload = RenderPayload.parse(json)!!

    val plain = payload.body[0] as BodyNode.Icon
    assertNull(plain.color)
    assertNull(plain.size)
    // The name is not validated by the parser; the renderer shows it as unsupported.
    assertEquals("somethingNew", (payload.body[1] as BodyNode.Icon).name)
    assertNull((payload.body[2] as BodyNode.Button).icon)
    assertEquals(false, (payload.body[2] as BodyNode.Button).primaryAction)
    val entry = (payload.body[3] as BodyNode.ListView).items[0]
    assertNull(entry.icon)
    assertEquals("d", entry.detail)
    val nested = (payload.body[4] as BodyNode.Card).body[0] as BodyNode.Icon
    assertEquals("bell", nested.name)
    assertEquals("accent", nested.color)
  }

  @Test
  fun imagePropsAreOptionalAndItsSourceIsNotCheckedByTheParser() {
    val json = """{
      "version": 1,
      "canGoBack": false,
      "screen": {"body": [
        {"type": "image", "src": "assets/a.jpg"},
        {"type": "image", "src": "../outside.png", "height": 40},
        {"type": "card", "body": [{"type": "image", "src": "assets/b.png", "alt": ""}]}
      ]}
    }"""
    val payload = RenderPayload.parse(json)!!

    val plain = payload.body[0] as BodyNode.Image
    assertEquals("assets/a.jpg", plain.src)
    assertNull(plain.alt)
    assertNull(plain.height)
    assertNull(plain.fit)
    assertNull(plain.radius)
    // The parser keeps the source as written; the renderer checks it before opening a file.
    assertEquals("../outside.png", (payload.body[1] as BodyNode.Image).src)
    assertEquals(40, (payload.body[1] as BodyNode.Image).height)
    val nested = (payload.body[2] as BodyNode.Card).body[0] as BodyNode.Image
    assertEquals("", nested.alt)
  }

  @Test
  fun imageSourceRuleAcceptsOnlyBundledPaths() {
    val accepted = listOf(
${IMAGE_SRC_CASES.accepted.map(src => `      ${kotlinLiteral(src)},`).join('\n')}
    )
    val rejected = listOf(
${IMAGE_SRC_CASES.rejected.map(src => `      ${kotlinLiteral(src)},`).join('\n')}
    )
    for (src in accepted) assertTrue("accepted: " + src, ImageSource.isValid(src))
    for (src in rejected) assertTrue("rejected: " + src, !ImageSource.isValid(src))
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

/** Relative path of the channel's JVM tests: the debug unit-test source set, where the channel exists. */
export const devChannelTestPath = (packagePath: string): string =>
  `app/src/testDebug/java/${packagePath}/WearDevChannelTest.kt`

/**
 * JVM tests for the development channel of debug builds. The pure parts
 * (URLs, hello body, back-off, outbox, command parsing) run directly; the
 * threaded flow runs against a scripted DevHttp, so no device or server is
 * needed (`gradle testDebugUnitTest`).
 */
export const devChannelTestKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

class WearDevChannelTest {

  @Test
  fun buildsUrlsWithTheTokenFirstAndEncodedValues() {
    assertEquals(
      "http://10.0.2.2:5173/__wear/device/events?token=a+b%26c&session=s%2F1",
      DevProtocol.url(
        "http://10.0.2.2:5173/",
        DevProtocol.EVENTS,
        "a b&c",
        listOf("session" to "s/1"),
      ),
    )
    assertEquals(
      "http://127.0.0.1:9/__wear/device/commands?token=t&session=x&wait=25",
      DevProtocol.url(
        "http://127.0.0.1:9",
        DevProtocol.COMMANDS,
        "t",
        listOf("session" to "x", "wait" to "25"),
      ),
    )
  }

  @Test
  fun helloBodyNamesTheClientTheAppAndTheProtocol() {
    val body = JSONObject(DevProtocol.helloBody("client-1", "com.example.app", "Test Watch"))
    assertEquals("client-1", body.getString("clientId"))
    assertEquals("wearos", body.getString("platform"))
    assertEquals("com.example.app", body.getString("appId"))
    assertEquals("Test Watch", body.getString("name"))
    assertEquals(1, body.getInt("protocolVersion"))
    assertFalse(body.has("bundle"))
  }

  @Test
  fun helloBodyNamesTheLoadedBuildOnlyAfterAReload() {
    val body = JSONObject(DevProtocol.helloBody("client-1", "com.example.app", "Test Watch", "7"))
    assertEquals("7", body.getString("bundle"))
    assertEquals("client-1", body.getString("clientId"))
  }

  @Test
  fun backoffDoublesFromOneSecondToFifteenAndResets() {
    val backoff = DevBackoff()
    assertEquals(listOf(1000L, 2000L, 4000L, 8000L, 15000L, 15000L), List(6) { backoff.next() })
    backoff.reset()
    assertEquals(1000L, backoff.next())
  }

  @Test
  fun outboxKeepsTheNewestBatchesInOrder() {
    val outbox = DevOutbox(3)
    assertEquals(0, outbox.add("1"))
    assertEquals(0, outbox.add("2"))
    assertEquals(0, outbox.add("3"))
    assertEquals(1, outbox.add("4"))
    assertEquals(3, outbox.size())
    assertEquals("2", outbox.peek())
    outbox.removeIfHead("2")
    assertEquals("3", outbox.peek())
    outbox.clear()
    assertTrue(outbox.isEmpty())
  }

  @Test
  fun outboxHoldsAtMostOneHundredBatchesInTheChannel() {
    val outbox = DevOutbox(100)
    for (index in 1..150) outbox.add(index.toString())
    assertEquals(100, outbox.size())
    assertEquals("51", outbox.peek())
  }

  @Test
  fun parsesCommandAnswers() {
    assertNull(DevProtocol.parseCommands("[]"))
    assertNull(DevProtocol.parseCommands(""))
    assertNull(DevProtocol.parseCommands("not json"))
    assertNull(DevProtocol.parseCommands("{}"))
    assertEquals("""[{"type":"back"}]""", DevProtocol.parseCommands("""[ {"type": "back"} ]"""))
  }

  @Test
  fun splitsAnAnswerIntoCommandsAndInstructionsInOrder() {
    val items = DevItems.parse(
      """[{"type":"a"},{"channel":"reload","bundle":"3"},{"type":"b"},{"type":"c"}]""",
    )
    assertEquals(
      listOf(
        DevItem.Commands("""[{"type":"a"}]"""),
        DevItem.Reload("3"),
        DevItem.Commands("""[{"type":"b"},{"type":"c"}]"""),
      ),
      items,
    )
  }

  @Test
  fun anAnswerWithoutInstructionsIsOneCommandsItem() {
    assertEquals(
      listOf(DevItem.Commands("""[{"type":"back"},{"type":"requestSnapshot"}]""")),
      DevItems.parse("""[{"type":"back"},{"type":"requestSnapshot"}]"""),
    )
    assertEquals(emptyList<DevItem>(), DevItems.parse("[]"))
    assertEquals(emptyList<DevItem>(), DevItems.parse("not json"))
  }

  @Test
  fun refusesInstructionsItDoesNotActOn() {
    val items = DevItems.parse(
      """[{"channel":"other"},{"channel":"reload"},{"channel":"reload","bundle":"../x"},{"channel":"reload","bundle":""}]""",
    )
    assertEquals(4, items.size)
    assertTrue(items.all { it is DevItem.Ignored })
  }

  @Test
  fun bundleIdsAreShortAndMadeOfSafeCharacters() {
    assertTrue(DevItems.isBundleId("12"))
    assertTrue(DevItems.isBundleId("a-b_C9"))
    assertFalse(DevItems.isBundleId(""))
    assertFalse(DevItems.isBundleId("a/b"))
    assertFalse(DevItems.isBundleId("a.js"))
    assertFalse(DevItems.isBundleId("x".repeat(33)))
  }

  @Test
  fun aDevelopmentBuildLoadsAtMostEightMegabytes() {
    assertEquals(8 * 1024 * 1024, DevProtocol.MAX_BUNDLE_BYTES)
    val text = "x".repeat(100)
    assertEquals(text, UrlConnectionHttp.readBounded(text.byteInputStream(), 100))
    assertThrows(IOException::class.java) { UrlConnectionHttp.readBounded(text.byteInputStream(), 99) }
  }

  @Test
  fun readsTheBundleHeaderWhateverItsCase() {
    val response = DevHttpResponse(200, "", mapOf("x-wear-bundle-id" to "7"))
    assertEquals("7", response.header("X-Wear-Bundle-Id"))
    assertNull(DevHttpResponse(200, "").header("X-Wear-Bundle-Id"))
  }

  @Test
  fun parsesSessionAnswers() {
    assertEquals("s1", DevProtocol.parseSessionId("""{"sessionId":"s1","pollMs":25000}"""))
    assertNull(DevProtocol.parseSessionId("{}"))
    assertNull(DevProtocol.parseSessionId("oops"))
  }

  @Test
  fun configNeedsAServerAndATokenAndKeepsTheClientId() {
    assertNull(DevChannelConfig.fromExtras(null, null, null))
    assertNull(DevChannelConfig.fromExtras("http://10.0.2.2:5173", null, "c"))
    assertNull(DevChannelConfig.fromExtras("", "t", "c"))
    assertNull(DevChannelConfig.fromExtras("ftp://10.0.2.2", "t", "c"))
    val config = DevChannelConfig.fromExtras("http://10.0.2.2:5173/", "t", "c", { "generated" })!!
    assertEquals("http://10.0.2.2:5173", config.server)
    assertEquals("t", config.token)
    assertEquals("c", config.clientId)
    assertEquals(
      "generated",
      DevChannelConfig.fromExtras("https://host", "t", null, { "generated" })!!.clientId,
    )
  }

  /** Answers like the dev server: one session, events accepted, one command, then a poll that waits. */
  private class ScriptedHttp : DevHttp {
    val requests = LinkedBlockingQueue<String>()
    private val released = CountDownLatch(1)
    @Volatile private var commandServed = false

    override fun request(method: String, url: String, body: String?, readTimeoutMs: Int): DevHttpResponse {
      requests.add(method + " " + url + (if (body != null) " " + body else ""))
      if (url.contains("/__wear/device/hello")) {
        return DevHttpResponse(200, """{"sessionId":"s1","pollMs":25000}""")
      }
      if (url.contains("/__wear/device/events")) {
        return DevHttpResponse(200, "")
      }
      if (!commandServed) {
        commandServed = true
        return DevHttpResponse(200, """[{"type":"back"}]""")
      }
      released.await()
      throw IOException("cancelled")
    }

    override fun cancel() {
      released.countDown()
    }
  }

  @Test
  fun registersPostsInOrderDeliversCommandsAndStops() {
    val http = ScriptedHttp()
    val delivered = LinkedBlockingQueue<String>()
    val config = DevChannelConfig("http://10.0.2.2:5173", "tok", "client-1")
    val channel = WearDevChannel(config, "com.example.app", "Test Watch", http) { delivered.add(it) }
    channel.begin()
    channel.post("[1]")
    channel.post("[2]")

    assertEquals("""[{"type":"back"}]""", delivered.poll(5, TimeUnit.SECONDS))

    // The two threads race, so wait until both the events and a poll were seen.
    val seen = ArrayList<String>()
    while (seen.count { it.contains("/events") } < 2 || seen.none { it.startsWith("GET ") }) {
      seen.add(http.requests.poll(5, TimeUnit.SECONDS) ?: throw AssertionError("timed out"))
    }
    channel.stop()

    val hello = seen.first { it.contains("/hello") }
    assertTrue(hello.startsWith("POST http://10.0.2.2:5173/__wear/device/hello?token=tok "))
    assertEquals("client-1", JSONObject(hello.substringAfter("token=tok ")).getString("clientId"))
    val events = seen.filter { it.contains("/events") }
    assertEquals(
      listOf(
        "POST http://10.0.2.2:5173/__wear/device/events?token=tok&session=s1 [1]",
        "POST http://10.0.2.2:5173/__wear/device/events?token=tok&session=s1 [2]",
      ),
      events,
    )
    assertTrue(seen.any { it.startsWith("GET ") && it.endsWith("&session=s1&wait=25") })
    channel.post("[3]")
    assertFalse(http.requests.any { it.endsWith(" [3]") })
  }

  /** Serves a poll that mixes a command with a reload, then the bundle route. */
  private class ReloadHttp(private val bundleId: String) : DevHttp {
    val requests = LinkedBlockingQueue<String>()
    private val released = CountDownLatch(1)
    @Volatile private var served = false

    override fun request(method: String, url: String, body: String?, readTimeoutMs: Int): DevHttpResponse {
      requests.add(method + " " + url + (if (body != null) " " + body else ""))
      if (url.contains("/__wear/device/hello")) return DevHttpResponse(200, """{"sessionId":"s1","pollMs":25000}""")
      if (url.contains("/__wear/device/events")) return DevHttpResponse(200, "")
      if (url.contains("/__wear/device/bundle")) {
        return DevHttpResponse(200, "var app = 1", mapOf("x-wear-bundle-id" to bundleId))
      }
      if (!served) {
        served = true
        return DevHttpResponse(200, """[{"type":"back"},{"channel":"reload","bundle":"2"},{"type":"requestSnapshot"}]""")
      }
      released.await()
      throw IOException("cancelled")
    }

    override fun cancel() {
      released.countDown()
    }
  }

  @Test
  fun keepsInstructionsAwayFromJavaScriptAndLoadsTheNamedBuild() {
    val http = ReloadHttp("2")
    val delivered = LinkedBlockingQueue<String>()
    val loaded = LinkedBlockingQueue<String>()
    val config = DevChannelConfig("http://10.0.2.2:5173", "tok", "client-1")
    val notes = LinkedBlockingQueue<String>()
    val channel = WearDevChannel(
      config, "com.example.app", "Test Watch", http,
      { source, build -> loaded.add(build + ":" + source) },
      note = { _, message -> notes.add(message) },
    ) { delivered.add(it) }
    channel.begin()

    assertEquals("""[{"type":"back"}]""", delivered.poll(5, TimeUnit.SECONDS))
    assertEquals("2:var app = 1", loaded.poll(5, TimeUnit.SECONDS))
    assertEquals("""[{"type":"requestSnapshot"}]""", delivered.poll(5, TimeUnit.SECONDS))
    channel.stop()
    assertTrue(notes.any { it.contains("loading build 2") })
    assertTrue(http.requests.any { it.startsWith("GET ") && it.contains("/__wear/device/bundle?token=tok&session=s1") })
  }

  @Test
  fun theHelloAfterAReloadNamesTheLoadedBuild() {
    val http = ReloadHttp("2")
    val loaded = LinkedBlockingQueue<String>()
    val notes = LinkedBlockingQueue<String>()
    val config = DevChannelConfig("http://10.0.2.2:5173", "tok", "client-1")
    val channel = WearDevChannel(
      config, "com.example.app", "Test Watch", http,
      { source, build -> loaded.add(build + ":" + source) },
      note = { _, message -> notes.add(message) },
    ) { }
    channel.begin()
    assertEquals("2:var app = 1", loaded.poll(5, TimeUnit.SECONDS))
    channel.restarting()
    val hellos = ArrayList<String>()
    while (hellos.size < 2) {
      val request = http.requests.poll(5, TimeUnit.SECONDS) ?: throw AssertionError("timed out")
      if (request.contains("/__wear/device/hello")) hellos.add(request)
    }
    channel.stop()
    assertFalse(JSONObject(hellos[0].substringAfter("token=tok ")).has("bundle"))
    assertEquals("2", JSONObject(hellos[1].substringAfter("token=tok ")).getString("bundle"))
  }

  @Test
  fun doesNotLoadABundleThatIsNotTheBuildTheInstructionNames() {
    val http = ReloadHttp("3")
    val delivered = LinkedBlockingQueue<String>()
    val loaded = LinkedBlockingQueue<String>()
    val config = DevChannelConfig("http://10.0.2.2:5173", "tok", "client-1")
    val notes = LinkedBlockingQueue<String>()
    val channel = WearDevChannel(
      config, "com.example.app", "Test Watch", http,
      { source, build -> loaded.add(build + ":" + source) },
      note = { _, message -> notes.add(message) },
    ) { delivered.add(it) }
    channel.begin()

    assertEquals("""[{"type":"back"}]""", delivered.poll(5, TimeUnit.SECONDS))
    assertEquals("""[{"type":"requestSnapshot"}]""", delivered.poll(5, TimeUnit.SECONDS))
    channel.stop()
    assertNull(loaded.poll())
    assertTrue(notes.any { it.contains("skipped build 2; the server holds build 3") })
  }

  @Test
  fun sayingHelloAgainAfterARestartDoesNotAskForASnapshot() {
    val http = ScriptedHttp()
    val delivered = LinkedBlockingQueue<String>()
    val config = DevChannelConfig("http://10.0.2.2:5173", "tok", "client-1")
    val channel = WearDevChannel(config, "com.example.app", "Test Watch", http) { delivered.add(it) }
    channel.begin()
    assertEquals("""[{"type":"back"}]""", delivered.poll(5, TimeUnit.SECONDS))
    channel.post("[1]")
    channel.restarting()
    channel.post("[2]")
    val seen = ArrayList<String>()
    while (seen.count { it.contains("/hello") } < 2 || seen.none { it.endsWith(" [2]") }) {
      seen.add(http.requests.poll(5, TimeUnit.SECONDS) ?: throw AssertionError("timed out"))
    }
    channel.stop()
    assertNull(delivered.poll(200, TimeUnit.MILLISECONDS))
    // The new script's events follow the second hello, never precede it.
    val hellos = seen.withIndex().filter { it.value.contains("/hello") }.map { it.index }
    assertTrue(hellos.size >= 2)
    assertTrue(seen.indexOfFirst { it.endsWith(" [2]") } > hellos[1])
  }
}
`

/**
 * JVM tests for the SecureStorage envelope, run against a software AES-GCM
 * key (`gradle testDebugUnitTest`). The Android Keystore itself needs a device.
 */
export const secureEnvelopeTestKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** AES-256-GCM with a key held in memory, standing in for the keystore key. */
private class SoftwareCipher(
  private val key: SecretKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey(),
) : SecureCipher {
  override fun encrypt(plaintext: ByteArray, associatedData: ByteArray): SealedBytes {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, key)
    cipher.updateAAD(associatedData)
    return SealedBytes(cipher.iv, cipher.doFinal(plaintext))
  }

  override fun decrypt(iv: ByteArray, ciphertext: ByteArray, associatedData: ByteArray): ByteArray {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
    cipher.updateAAD(associatedData)
    return cipher.doFinal(ciphertext)
  }
}

class SecureEnvelopeTest {
  private val cipher = SoftwareCipher()

  private fun raw(encoded: String): ByteArray = Base64.getDecoder().decode(encoded)
  private fun encode(bytes: ByteArray): String = Base64.getEncoder().encodeToString(bytes)

  @Test
  fun roundTripsValues() {
    for (value in listOf("", "token", "café 世界", "😀", "x".repeat(4096))) {
      assertEquals(value, SecureEnvelope.open(cipher, "k", SecureEnvelope.seal(cipher, "k", value)))
    }
  }

  @Test
  fun laysOutVersionIvAndCiphertextWithTag() {
    val bytes = raw(SecureEnvelope.seal(cipher, "k", "abc"))
    assertEquals(SecureEnvelope.VERSION, bytes[0].toInt())
    assertEquals(1 + SecureEnvelope.IV_SIZE + 3 + SecureEnvelope.TAG_SIZE, bytes.size)
  }

  @Test
  fun usesAFreshIvForEachSeal() {
    val first = raw(SecureEnvelope.seal(cipher, "k", "abc"))
    val second = raw(SecureEnvelope.seal(cipher, "k", "abc"))
    assertNotEquals(
      first.copyOfRange(1, 1 + SecureEnvelope.IV_SIZE).toList(),
      second.copyOfRange(1, 1 + SecureEnvelope.IV_SIZE).toList(),
    )
  }

  @Test
  fun bindsTheValueToItsKey() {
    val sealed = SecureEnvelope.seal(cipher, "first", "secret")
    assertThrows(SecureEnvelopeException::class.java) { SecureEnvelope.open(cipher, "second", sealed) }
  }

  @Test
  fun bindsTheAssociatedDataToTheVersionAndTheKey() {
    val data = SecureEnvelope.associatedData("k")
    assertArrayEquals(byteArrayOf(SecureEnvelope.VERSION.toByte(), 'k'.code.toByte()), data)
  }

  @Test
  fun rejectsAValueSealedByAnotherKey() {
    val sealed = SecureEnvelope.seal(SoftwareCipher(), "k", "secret")
    assertThrows(SecureEnvelopeException::class.java) { SecureEnvelope.open(cipher, "k", sealed) }
  }

  @Test
  fun rejectsATruncatedEnvelope() {
    val bytes = raw(SecureEnvelope.seal(cipher, "k", "secret"))
    for (length in listOf(0, 1, 1 + SecureEnvelope.IV_SIZE, 1 + SecureEnvelope.IV_SIZE + SecureEnvelope.TAG_SIZE - 1)) {
      assertThrows(SecureEnvelopeException::class.java) {
        SecureEnvelope.open(cipher, "k", encode(bytes.copyOfRange(0, length)))
      }
    }
    // Long enough to look complete, but missing the end of the tag.
    assertThrows(SecureEnvelopeException::class.java) {
      SecureEnvelope.open(cipher, "k", encode(bytes.copyOfRange(0, bytes.size - 1)))
    }
  }

  @Test
  fun rejectsAModifiedEnvelope() {
    val bytes = raw(SecureEnvelope.seal(cipher, "k", "secret"))
    // The IV, the ciphertext, and the tag.
    for (index in listOf(1, 1 + SecureEnvelope.IV_SIZE, bytes.size - 1)) {
      val changed = bytes.copyOf()
      changed[index] = (changed[index].toInt() xor 1).toByte()
      assertThrows(SecureEnvelopeException::class.java) { SecureEnvelope.open(cipher, "k", encode(changed)) }
    }
  }

  @Test
  fun rejectsAnUnknownVersionByte() {
    val bytes = raw(SecureEnvelope.seal(cipher, "k", "secret"))
    for (version in listOf(0, 2, 255)) {
      val changed = bytes.copyOf()
      changed[0] = version.toByte()
      val error = assertThrows(SecureEnvelopeException::class.java) {
        SecureEnvelope.open(cipher, "k", encode(changed))
      }
      assertTrue(error.message!!.contains("unsupported version"))
    }
  }

  @Test
  fun rejectsTextThatIsNotBase64() {
    assertThrows(SecureEnvelopeException::class.java) { SecureEnvelope.open(cipher, "k", "not base64!") }
  }

  @Test
  fun rejectsACipherThatReturnsAnIvOfTheWrongSize() {
    val short = object : SecureCipher {
      override fun encrypt(plaintext: ByteArray, associatedData: ByteArray) =
        SealedBytes(ByteArray(8), plaintext)
      override fun decrypt(iv: ByteArray, ciphertext: ByteArray, associatedData: ByteArray) = ciphertext
    }
    assertThrows(SecureEnvelopeException::class.java) { SecureEnvelope.seal(short, "k", "v") }
  }
}
`

/** JVM tests for the snapshot decisions and file handling (\`gradle testDebugUnitTest\`). */
export const wearSnapshotTestKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/** The snapshot decisions and the file handling, on the JVM with a fake clock and a log sink. */
class WearSnapshotTest {
  @get:Rule val folder = TemporaryFolder()

  private var now = 1_000_000L
  private val logged = mutableListOf<String>()
  private val text = "{\\"v\\":1,\\"state\\":{\\"n\\":1},\\"stack\\":[{\\"screenId\\":\\"home\\",\\"params\\":{}}],\\"maxAgeSeconds\\":600}"

  private fun store(): WearSnapshotFile =
    WearSnapshotFile(File(folder.root, "wear/snapshot.json"), { now }, { logged.add(it) })

  private fun envelope(savedAt: Long = now, maxAge: Double = 600.0, version: String = "1.0.0", build: String = "3"): String =
    WearSnapshot.encode(text, maxAge, savedAt, version, build)!!

  @Test
  fun acceptsAFreshSnapshotOfTheSameVersionAndBuild() {
    assertEquals(text, WearSnapshot.accept(envelope(), now + 1000, "1.0.0", "3"))
  }

  @Test
  fun acceptsUpToTheEdgeOfTheWindowAndNotBeyond() {
    assertEquals(text, WearSnapshot.accept(envelope(maxAge = 60.0), now + 60_000, "1.0.0", "3"))
    assertNull(WearSnapshot.accept(envelope(maxAge = 60.0), now + 60_001, "1.0.0", "3"))
  }

  @Test
  fun rejectsASnapshotFromTheFuture() {
    assertNull(WearSnapshot.accept(envelope(savedAt = now + 5000), now, "1.0.0", "3"))
  }

  @Test
  fun rejectsAnotherVersionOrBuild() {
    assertNull(WearSnapshot.accept(envelope(), now, "1.0.1", "3"))
    assertNull(WearSnapshot.accept(envelope(), now, "1.0.0", "4"))
  }

  @Test
  fun rejectsMalformedContent() {
    for (bad in listOf("", "not json", "{}", "[]", "{\\"v\\":2}", "{\\"v\\":1,\\"savedAt\\":\\"x\\"}")) {
      assertNull(bad, WearSnapshot.accept(bad, now, "1.0.0", "3"))
    }
    val wrongLayout = envelope().replace("\\"v\\":1", "\\"v\\":9")
    assertNull(WearSnapshot.accept(wrongLayout, now, "1.0.0", "3"))
  }

  @Test
  fun refusesToEncodeWithoutASnapshotOrAWindow() {
    assertNull(WearSnapshot.encode("", 600.0, now, "1", "1"))
    assertNull(WearSnapshot.encode(text, 0.0, now, "1", "1"))
    assertNull(WearSnapshot.encode(text, Double.NaN, now, "1", "1"))
    assertNull(WearSnapshot.encode(text, Double.POSITIVE_INFINITY, now, "1", "1"))
  }

  @Test
  fun savesAndTakesOnceThenTheFileIsGone() {
    val files = store()
    assertTrue(files.save(text, 600.0, "1.0.0", "3"))
    now += 5000
    assertEquals(text, files.take("1.0.0", "3"))
    assertNull(files.take("1.0.0", "3"))
    assertFalse(File(folder.root, "wear/snapshot.json").exists())
  }

  @Test
  fun deletesAFileItDoesNotUse() {
    val files = store()
    files.save(text, 10.0, "1.0.0", "3")
    now += 11_000
    assertNull(files.take("1.0.0", "3"))
    assertFalse(File(folder.root, "wear/snapshot.json").exists())
    assertTrue(logged.isNotEmpty())
  }

  @Test
  fun deletesAMalformedFileAndAnOversizedOne() {
    val file = File(folder.root, "wear/snapshot.json")
    File(folder.root, "wear").mkdirs()
    file.writeText("garbage")
    assertNull(store().take("1.0.0", "3"))
    assertFalse(file.exists())
    file.writeText("x".repeat((WearSnapshot.MAX_FILE_BYTES + 1).toInt()))
    assertNull(store().take("1.0.0", "3"))
    assertFalse(file.exists())
  }

  @Test
  fun savingReplacesTheEarlierFileAndLeavesNoTemporaryFile() {
    val files = store()
    files.save("first", 600.0, "1.0.0", "3")
    files.save(text, 600.0, "1.0.0", "3")
    assertEquals(listOf("snapshot.json"), File(folder.root, "wear").list()!!.toList())
    assertEquals(text, files.take("1.0.0", "3"))
  }

  @Test
  fun removeDeletesTheFile() {
    val files = store()
    files.save(text, 600.0, "1.0.0", "3")
    files.remove()
    assertNull(files.take("1.0.0", "3"))
  }

  @Test
  fun reportsAWriteThatFailsThroughTheSink() {
    val blocker = File(folder.root, "blocked")
    blocker.writeText("a file where a directory is needed")
    val files = WearSnapshotFile(File(blocker, "snapshot.json"), { now }, { logged.add(it) })
    assertFalse(files.save(text, 600.0, "1.0.0", "3"))
    assertTrue(logged.any { it.contains("could not write") })
  }

  private val positions = listOf(ScrollPosition(4, 12), null, ScrollPosition(1, -3))

  @Test
  fun scrollPositionsRoundTripBesideTheSnapshot() {
    val file = WearSnapshot.encode(text, 600.0, now, "1.0.0", "3", positions)!!
    val restored = WearSnapshot.acceptRestored(file, now, "1.0.0", "3")!!
    assertEquals(text, restored.snapshot)
    assertEquals(positions, restored.scroll)
    // Beside the script's snapshot, not inside it.
    assertTrue(org.json.JSONObject(file).has("scroll"))
    assertEquals(text, org.json.JSONObject(file).getString("snapshot"))
  }

  @Test
  fun aFileWrittenBeforePositionsWereKeptStillRestoresTheSnapshot() {
    val old = org.json.JSONObject(envelope()).apply { remove("scroll") }.toString()
    val restored = WearSnapshot.acceptRestored(old, now, "1.0.0", "3")!!
    assertEquals(text, restored.snapshot)
    assertEquals(emptyList<ScrollPosition?>(), restored.scroll)
    assertEquals(text, WearSnapshot.accept(old, now, "1.0.0", "3"))
  }

  @Test
  fun malformedPositionsAreIgnoredWithoutLosingTheSnapshot() {
    for (bad in listOf("\\"x\\"", "7", "{}", "[[1]]", "[[1,2,3]]", "[[\\"a\\",1]]", "[[-1,0]]", "[[1.5,0]]", "[[1,0.5]]", "[[1,99999999]]", "[true]")) {
      val file = org.json.JSONObject(envelope()).put("scroll", org.json.JSONTokener(bad).nextValue()).toString()
      val restored = WearSnapshot.acceptRestored(file, now, "1.0.0", "3")!!
      assertEquals(bad, text, restored.snapshot)
      assertTrue(bad, restored.scroll.all { it == null })
    }
    val tooMany = org.json.JSONObject(envelope()).put("scroll", org.json.JSONArray(List(WearSnapshot.MAX_SCROLL_LEVELS + 1) { listOf(1, 0) })).toString()
    assertEquals(emptyList<ScrollPosition?>(), WearSnapshot.acceptRestored(tooMany, now, "1.0.0", "3")!!.scroll)
    // One bad entry is unknown on its own.
    val mixed = org.json.JSONObject(envelope()).put("scroll", org.json.JSONArray("[[2,5],\\"x\\",[3,0]]")).toString()
    assertEquals(listOf(ScrollPosition(2, 5), null, ScrollPosition(3, 0)), WearSnapshot.acceptRestored(mixed, now, "1.0.0", "3")!!.scroll)
  }

  @Test
  fun positionsFollowTheAgeVersionBuildAndOneUseRules() {
    val files = store()
    assertTrue(files.save(text, 60.0, "1.0.0", "3", positions))
    now += 61_000
    assertNull(files.takeRestored("1.0.0", "3"))
    assertTrue(files.save(text, 60.0, "1.0.0", "3", positions))
    assertNull(files.takeRestored("1.0.1", "3"))
    assertTrue(files.save(text, 60.0, "1.0.0", "3", positions))
    assertEquals(positions, files.takeRestored("1.0.0", "3")!!.scroll)
    assertNull(files.takeRestored("1.0.0", "3"))
  }

  @Test
  fun aSavedPositionIsTakenOnceAndOnlyWhileTheItemExists() {
    val scroll = WearScrollStore()
    scroll.restore(listOf(ScrollPosition(4, 12), null, ScrollPosition(9, 0)))
    assertEquals(ScrollPosition(4, 12), scroll.take(0, 10))
    assertNull(scroll.take(0, 10))
    assertNull(scroll.take(1, 10))
    // The screen has fewer items now: the list starts at the top.
    assertNull(scroll.take(2, 9))
    assertNull(scroll.take(2, 10))
  }

  @Test
  fun theStoreReportsRecordedPositionsAndKeepsUnappliedOnes() {
    val scroll = WearScrollStore()
    assertEquals(emptyList<ScrollPosition?>(), scroll.positions())
    scroll.restore(listOf(ScrollPosition(5, 0), null, null))
    scroll.record(1, ScrollPosition(2, 7))
    assertEquals(listOf(ScrollPosition(5, 0), ScrollPosition(2, 7)), scroll.positions())
    scroll.take(0, 10)
    scroll.record(0, ScrollPosition(6, 1))
    scroll.record(3, ScrollPosition(1, 0))
    assertEquals(listOf(ScrollPosition(6, 1), ScrollPosition(2, 7), null, ScrollPosition(1, 0)), scroll.positions())
    scroll.forget(1)
    assertEquals(listOf(ScrollPosition(6, 1), ScrollPosition(2, 7)), scroll.positions())
  }

  @Test
  fun theRestoreScriptCarriesTheTextAsAStringLiteral() {
    val script = WearSnapshot.restoreScript("{\\"a\\":\\"line\\u2028end\\"}")
    assertTrue(script.startsWith("try { globalThis.__WEAR_RESTORE__ = JSON.parse(\\""))
    assertTrue(script.endsWith(") } catch (e) {}"))
    assertFalse(script.contains("\\u2028"))
  }
}
`
