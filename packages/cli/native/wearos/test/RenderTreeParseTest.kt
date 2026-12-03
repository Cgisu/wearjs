package wearjs.shell

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RenderTreeParseTest {

  @Test
  fun parsesEveryNodeType() {
    val json = """__WEAR_TOKEN_CASE_EVERY_NODE_TYPE__"""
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
    val json = """__WEAR_TOKEN_CASE_CONTROL_DEFAULTS__"""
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
    val json = """__WEAR_TOKEN_CASE_PRIMARY_ACTION_IN_CARD__"""
    val payload = RenderPayload.parse(json)!!
    assertEquals("h2", RenderModel.primaryActionOf(payload.body)?.onTap)
    val none = RenderPayload.parse("""__WEAR_TOKEN_CASE_NO_PRIMARY_ACTION__""")!!
    assertNull(RenderModel.primaryActionOf(none.body))
  }

  @Test
  fun iconPropsAreOptionalAndAnUnknownNameStillParses() {
    val json = """__WEAR_TOKEN_CASE_ICON_DEFAULTS__"""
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
    val json = """__WEAR_TOKEN_CASE_IMAGE_DEFAULTS__"""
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
__WEAR_TOKEN_IMAGE_SRC_ACCEPTED__
    )
    val rejected = listOf(
__WEAR_TOKEN_IMAGE_SRC_REJECTED__
    )
    for (src in accepted) assertTrue("accepted: " + src, ImageSource.isValid(src))
    for (src in rejected) assertTrue("rejected: " + src, !ImageSource.isValid(src))
  }

  @Test
  fun parsesNestedCardChildrenRecursively() {
    val json = """__WEAR_TOKEN_CASE_NESTED_CARD__"""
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
    val json = """__WEAR_TOKEN_CASE_THEME_OVERRIDES__"""
    val payload = RenderPayload.parse(json)!!
    assertEquals("#ff8c42", payload.theme["accent"])
    assertEquals("#f0645a", payload.theme["critical"])
  }

  @Test
  fun unknownNodeTypeBecomesUnknownForForwardCompatibility() {
    val json = """__WEAR_TOKEN_CASE_UNKNOWN_NODE_TYPE__"""
    val payload = RenderPayload.parse(json)!!
    assertTrue(payload.body[0] is BodyNode.Unknown)
    assertEquals("somethingNew", (payload.body[0] as BodyNode.Unknown).type)
  }

  @Test
  fun parsesRenderIdWhenPresentAndNullWhenAbsent() {
    val withId = RenderPayload.parse(
      """__WEAR_TOKEN_RAW_CASE_WITH_RENDER_ID__"""
    )!!
    assertEquals(7, withId.renderId)

    val without = RenderPayload.parse(
      """__WEAR_TOKEN_RAW_CASE_MINIMAL__"""
    )!!
    assertNull(without.renderId)
  }

  @Test
  fun parsesDepthWhenPresentAndNullWhenAbsent() {
    val deep = RenderPayload.parse(
      """__WEAR_TOKEN_RAW_CASE_WITH_DEPTH__"""
    )!!
    assertEquals(2, deep.depth)

    val without = RenderPayload.parse(
      """__WEAR_TOKEN_RAW_CASE_MINIMAL__"""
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
    val payload = RenderPayload.parse("""__WEAR_TOKEN_RAW_CASE_NEWER_VERSION_RESHAPED__""")!!
    assertEquals(2, payload.version)
    assertTrue(payload.version > RenderPayload.SUPPORTED_VERSION)
    assertTrue(payload.body.isEmpty())
  }

  @Test
  fun malformedJsonParsesToNull() {
    assertNull(RenderPayload.parse("__WEAR_TOKEN_RAW_CASE_NOT_JSON__"))
    assertNull(RenderPayload.parse("__WEAR_TOKEN_RAW_CASE_EMPTY_OBJECT__"))
  }
}
