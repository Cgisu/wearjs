package wearjs.shell

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Parses a payload as written; it must parse. */
private fun parse(json: String): RenderPayload = RenderPayload.parse(json)!!

/** The nodes of a body without their keys. */
private val RenderPayload.nodes: List<BodyNode> get() = body.map { it.node }
private val BodyNode.Card.nodes: List<BodyNode> get() = body.map { it.node }

class RenderTreeParseTest {

  @Test
  fun parsesEveryNodeType() {
    val json = RenderTreeCases.everyNodeType
    val payload = parse(json)

    assertEquals(1, payload.version)
    assertTrue(payload.canGoBack)
    assertEquals("Home", payload.title)
    assertEquals(15, payload.body.size)
    assertTrue(payload.nodes[0] is BodyNode.Text)
    assertTrue(payload.nodes[1] is BodyNode.Metric)
    assertTrue(payload.nodes[2] is BodyNode.ListView)
    assertTrue(payload.nodes[3] is BodyNode.Button)
    assertTrue(payload.nodes[4] is BodyNode.ProgressRing)
    assertTrue(payload.nodes[5] is BodyNode.Toggle)
    assertTrue(payload.nodes[6] is BodyNode.SectionHeader)
    assertTrue(payload.nodes[7] is BodyNode.Divider)
    assertTrue(payload.nodes[8] is BodyNode.Spacer)
    assertTrue(payload.nodes[9] is BodyNode.Icon)
    assertTrue(payload.nodes[10] is BodyNode.Image)
    assertTrue(payload.nodes[11] is BodyNode.Slider)
    assertTrue(payload.nodes[12] is BodyNode.Stepper)
    assertTrue(payload.nodes[13] is BodyNode.Chip)
    val input = payload.nodes[14] as BodyNode.Input
    assertEquals("Easy pace", input.value)
    assertEquals("Add a note", input.placeholder)
    assertEquals("Note", input.label)
    assertEquals(80, input.maxLength)
    assertEquals("h7", input.onChange)

    val slider = payload.nodes[11] as BodyNode.Slider
    assertEquals(0.4, slider.value, 0.0)
    assertEquals(0.0, slider.min!!, 0.0)
    assertEquals(1.0, slider.max!!, 0.0)
    assertEquals(0.1, slider.step!!, 0.0)
    assertEquals("Volume", slider.label)
    assertEquals("accent", slider.color)
    assertEquals("h4", slider.onChange)
    val stepper = payload.nodes[12] as BodyNode.Stepper
    assertEquals(3.0, stepper.value, 0.0)
    assertEquals(10.0, stepper.max!!, 0.0)
    assertEquals("Sets", stepper.label)
    assertEquals("reps", stepper.unit)
    assertEquals("h5", stepper.onChange)
    val chip = payload.nodes[13] as BodyNode.Chip
    assertEquals("Run", chip.label)
    assertTrue(chip.selected)
    assertEquals("heart", chip.icon)
    assertEquals("h6", chip.onTap)

    val image = payload.nodes[10] as BodyNode.Image
    assertEquals("assets/route.png", image.src)
    assertEquals("Route", image.alt)
    assertEquals(80, image.height)
    assertEquals("cover", image.fit)
    assertEquals(12, image.radius)

    val icon = payload.nodes[9] as BodyNode.Icon
    assertEquals("heart", icon.name)
    assertEquals("critical", icon.color)
    assertEquals("large", icon.size)

    val rows = payload.nodes[2] as BodyNode.ListView
    assertEquals("home", rows.items[0].icon)
    val button = payload.nodes[3] as BodyNode.Button
    assertEquals("play", button.icon)
    assertTrue(button.primaryAction)

    val metric = payload.nodes[1] as BodyNode.Metric
    assertEquals("HR", metric.label)
    assertEquals("72", metric.value)
    assertEquals("bpm", metric.unit)
    assertEquals("accent", metric.color)

    val toggle = payload.nodes[5] as BodyNode.Toggle
    assertTrue(toggle.value)
    assertEquals("h3", toggle.onChange)
  }

  @Test
  fun controlPropsAreOptionalAndAMissingBoundStaysNull() {
    val json = RenderTreeCases.controlDefaults
    val payload = parse(json)

    val slider = payload.nodes[0] as BodyNode.Slider
    assertNull(slider.min)
    assertNull(slider.max)
    assertNull(slider.step)
    assertNull(slider.label)
    assertNull(slider.color)
    val open = payload.nodes[1] as BodyNode.Stepper
    assertNull(open.min)
    assertNull(open.max)
    assertNull(open.step)
    assertNull(open.unit)
    val above = payload.nodes[2] as BodyNode.Stepper
    assertNull(above.min)
    assertEquals(9.0, above.max!!, 0.0)
    val chip = payload.nodes[3] as BodyNode.Chip
    assertEquals(false, chip.selected)
    assertNull(chip.icon)
    assertEquals(false, ((payload.nodes[4] as BodyNode.Card).nodes[0] as BodyNode.Chip).selected)
    val input = payload.nodes[5] as BodyNode.Input
    assertEquals("", input.value)
    assertNull(input.placeholder)
    assertNull(input.label)
    assertNull(input.maxLength)
    assertEquals("h6", input.onChange)
  }

  /** The text an input sends follows the table every renderer runs. */
  @Test
  fun inputTextsFollowTheSharedTable() {
    val table = org.json.JSONArray(RenderTreeCases.inputTexts)
    assertTrue(table.length() > 5)
    for (index in 0 until table.length()) {
      val entry = table.getJSONObject(index)
      val maxLength = if (entry.isNull("maxLength")) null else entry.getInt("maxLength")
      assertEquals(entry.getString("name"), entry.getString("sends"), inputText(entry.getString("text"), maxLength))
    }
  }

  /**
   * The result of the system's remote input reaches the input node the model
   * noted at the launch: a confirmed text is sent once, with the handler and
   * render of the latest payload, as inputText makes it; a cancel, a payload
   * without the node, or a result without a launch sends nothing.
   */
  @Test
  fun aConfirmedInputIsSentOnceAndACancelSendsNothing() {
    fun screen(renderId: Int, withInput: Boolean = true) = parse(
      "{\"version\": 1, \"canGoBack\": false, \"renderId\": $renderId, \"depth\": 0, \"screen\": {\"body\": [" +
        (if (withInput) "{\"type\": \"input\", \"key\": \"note\", \"maxLength\": 4, \"value\": \"\", \"onChange\": \"k:note#onChange\"}" else "") +
        "]}}"
    )
    val sent = mutableListOf<Triple<String, String?, Int?>>()
    val model = RenderModel().apply { onAction = { id, value, render -> sent.add(Triple(id, value, render)) } }
    model.update(screen(3))
    model.beginInput(listOf("k:note"))
    // A render while the input is open: the result goes with the latest one.
    model.update(screen(4))
    model.finishInput("Easy\npace")
    assertEquals(listOf(Triple("k:note#onChange", "Easy", 4)), sent)
    // A result without a launch sends nothing.
    model.finishInput("again")
    assertEquals(1, sent.size)
    model.beginInput(listOf("k:note"))
    model.finishInput(null)
    assertEquals(1, sent.size)
    model.beginInput(listOf("k:note"))
    model.finishInput("")
    assertEquals(Triple("k:note#onChange", "", 4), sent.last())
    model.beginInput(listOf("k:note"))
    model.update(screen(5, withInput = false))
    model.finishInput("gone")
    assertEquals(2, sent.size)
  }

  /**
   * A result that reaches a recreated activity: its model is a new one, so the
   * input comes from saved state, as its level and identity path. The text
   * waits for the first render of the restarted script and goes with that
   * render's handler and id when it still holds the node at that level;
   * nothing is sent when it does not.
   */
  @Test
  fun anInputResultAfterARecreatedActivityGoesToTheFirstRenderThatHoldsTheNode() {
    fun screen(renderId: Int, depth: Int = 1, withInput: Boolean = true) = parse(
      "{\"version\": 1, \"canGoBack\": true, \"renderId\": $renderId, \"depth\": $depth, \"screen\": {\"body\": [" +
        "{\"type\": \"text\", \"value\": \"Pace\"}," +
        (
          if (withInput) {
            "{\"type\": \"card\", \"key\": \"run\", \"body\": [{\"type\": \"input\", \"key\": \"note\", " +
              "\"maxLength\": 20, \"value\": \"\", \"onChange\": \"k:run/note#onChange\"}]}"
          } else {
            "{\"type\": \"divider\"}"
          }
        ) +
        "]}}"
    )
    val before = RenderModel()
    before.update(screen(7))
    val opened = before.beginInput(listOf("k:run", "k:note"))!!
    val saved = OpenSurface.fromSaved(opened.toSaved())
    assertEquals(OpenSurface(1, listOf("k:run", "k:note")), saved)

    fun recreated(): Pair<RenderModel, MutableList<Triple<String, String?, Int?>>> {
      val sent = mutableListOf<Triple<String, String?, Int?>>()
      return RenderModel().apply { onAction = { id, value, render -> sent.add(Triple(id, value, render)) } } to sent
    }

    // The restored screen holds the node: the text goes with the first render, once.
    val (restored, sentRestored) = recreated()
    restored.finishInput("Easy\npace", saved)
    assertTrue(sentRestored.isEmpty())
    restored.update(screen(1))
    assertEquals(listOf(Triple("k:run/note#onChange", "Easy pace", 1)), sentRestored)
    restored.update(screen(2))
    assertEquals(1, sentRestored.size)

    // The script started at its first screen (no snapshot): another level, nothing is sent.
    val (fresh, sentFresh) = recreated()
    fresh.finishInput("Easy", saved)
    fresh.update(screen(1, depth = 0))
    fresh.update(screen(2))
    assertTrue(sentFresh.isEmpty())

    // The screen at that level no longer holds the node: nothing is sent.
    val (changed, sentChanged) = recreated()
    changed.finishInput("Easy", saved)
    changed.update(screen(1, withInput = false))
    assertTrue(sentChanged.isEmpty())

    // A cancel sends nothing, and a script that a reload replaces takes no waiting text.
    val (cancelled, sentCancelled) = recreated()
    cancelled.finishInput(null, saved)
    cancelled.update(screen(1))
    val (reloaded, sentReloaded) = recreated()
    reloaded.finishInput("Easy", saved)
    reloaded.forgetHeld()
    reloaded.update(screen(1))
    assertTrue(sentCancelled.isEmpty() && sentReloaded.isEmpty())

    // Saved values that are not an open input.
    assertNull(OpenSurface.fromSaved(null))
    assertNull(OpenSurface.fromSaved(arrayListOf("1")))
    assertNull(OpenSurface.fromSaved(arrayListOf("-1", "k:note")))
    assertNull(OpenSurface.fromSaved(arrayListOf("x", "k:note")))
    assertNull(OpenSurface.fromSaved(listOf(1, "k:note")))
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
    val json = RenderTreeCases.primaryActionInCard
    val payload = parse(json)
    assertEquals("h2", RenderModel.primaryActionOf(payload.body)?.onTap)
    val none = parse(RenderTreeCases.noPrimaryAction)
    assertNull(RenderModel.primaryActionOf(none.body))
  }

  @Test
  fun iconPropsAreOptionalAndAnUnknownNameStillParses() {
    val json = RenderTreeCases.iconDefaults
    val payload = parse(json)

    val plain = payload.nodes[0] as BodyNode.Icon
    assertNull(plain.color)
    assertNull(plain.size)
    // The name is not validated by the parser; the renderer shows it as unsupported.
    assertEquals("somethingNew", (payload.nodes[1] as BodyNode.Icon).name)
    assertNull((payload.nodes[2] as BodyNode.Button).icon)
    assertEquals(false, (payload.nodes[2] as BodyNode.Button).primaryAction)
    val entry = (payload.nodes[3] as BodyNode.ListView).items[0]
    assertNull(entry.icon)
    assertEquals("d", entry.detail)
    val nested = (payload.nodes[4] as BodyNode.Card).nodes[0] as BodyNode.Icon
    assertEquals("bell", nested.name)
    assertEquals("accent", nested.color)
  }

  @Test
  fun imagePropsAreOptionalAndItsSourceIsNotCheckedByTheParser() {
    val json = RenderTreeCases.imageDefaults
    val payload = parse(json)

    val plain = payload.nodes[0] as BodyNode.Image
    assertEquals("assets/a.jpg", plain.src)
    assertNull(plain.alt)
    assertNull(plain.height)
    assertNull(plain.fit)
    assertNull(plain.radius)
    // The parser keeps the source as written; the renderer checks it before opening a file.
    assertEquals("../outside.png", (payload.nodes[1] as BodyNode.Image).src)
    assertEquals(40, (payload.nodes[1] as BodyNode.Image).height)
    val nested = (payload.nodes[2] as BodyNode.Card).nodes[0] as BodyNode.Image
    assertEquals("", nested.alt)
  }

  @Test
  fun imageSourceRuleAcceptsOnlyBundledPaths() {
    val accepted = RenderTreeCases.imageSrcAccepted
    val rejected = RenderTreeCases.imageSrcRejected
    for (src in accepted) assertTrue("accepted: " + src, ImageSource.isValid(src))
    for (src in rejected) assertTrue("rejected: " + src, !ImageSource.isValid(src))
  }

  @Test
  fun parsesNestedCardChildrenRecursively() {
    val json = RenderTreeCases.nestedCard
    val payload = parse(json)

    val card = payload.nodes[0] as BodyNode.Card
    assertEquals(2, card.nodes.size)
    assertTrue(card.nodes[0] is BodyNode.Metric)
    assertTrue(card.nodes[1] is BodyNode.Toggle)
    // The nested toggle's handler survived the recursion.
    assertEquals("h1", (card.nodes[1] as BodyNode.Toggle).onChange)
  }

  @Test
  fun parsesThemeOverrides() {
    val json = RenderTreeCases.themeOverrides
    val payload = parse(json)
    assertEquals("#ff8c42", payload.theme["accent"])
    assertEquals("#f0645a", payload.theme["critical"])
  }

  @Test
  fun unknownNodeTypeBecomesUnknownForForwardCompatibility() {
    val json = RenderTreeCases.unknownNodeType
    val payload = parse(json)
    assertTrue(payload.nodes[0] is BodyNode.Unknown)
    assertEquals("somethingNew", (payload.nodes[0] as BodyNode.Unknown).type)
  }

  @Test
  fun parsesRenderIdAndDepth() {
    val minimal = parse(RenderTreeCases.minimal)
    assertEquals(1, minimal.renderId)
    assertEquals(0, minimal.depth)
    val both = parse(RenderTreeCases.withRenderIdAndDepth)
    assertEquals(3, both.renderId)
    assertEquals(1, both.depth)
  }

  /** Every payload of the current schema carries both; there is no drawing path without a stack depth. */
  @Test
  fun aPayloadWithoutRenderIdOrDepthDoesNotDecode() {
    assertNull(RenderPayload.parse(RenderTreeCases.withoutRenderIdOrDepth))
    assertNull(RenderPayload.parse(RenderTreeCases.withoutDepth))
    assertNull(RenderPayload.parse(RenderTreeCases.withoutRenderId))
  }

  @Test
  fun cacheLevelsKeepsOnePayloadPerDepth() {
    fun at(depth: Int, title: String) = RenderPayload(1, title, emptyList(), depth != 0, renderId = 1, depth = depth)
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

    // A negative depth is the root: the cache holds that payload alone.
    assertEquals(listOf("negative"), RenderPayload.cacheLevels(levels, at(-1, "negative")).map { it.title })
  }

  @Test
  fun newerVersionThatCannotBeParsedStillReportsItsVersion() {
    val payload = parse(RenderTreeCases.newerVersionReshaped)
    assertEquals(2, payload.version)
    assertFalse(payload.matchesSchema)
    assertTrue(payload.body.isEmpty())
  }

  /** The schema version must equal the shell's: an older one is a mismatch as well, whether or not the payload parses. */
  @Test
  fun onlyTheShellsSchemaVersionMatches() {
    val current = WearGenerated.SCHEMA_VERSION
    assertTrue(parse(RenderTreeCases.minimal).matchesSchema)
    val older = RenderPayload.parse(
      """{"version": ${current - 1}, "canGoBack": false, "renderId": 1, "depth": 0, "screen": {"body": []}}"""
    )!!
    assertFalse(older.matchesSchema)
    val olderReshaped = RenderPayload.parse("""{"version": ${current - 1}, "screen": "reshaped"}""")!!
    assertEquals(current - 1, olderReshaped.version)
    assertFalse(olderReshaped.matchesSchema)
    // A payload of the shell's own version that does not parse is an error, not a mismatch.
    assertNull(RenderPayload.parse("""{"version": $current, "screen": "reshaped"}"""))

    // The model records a payload of another version as a schema mismatch, draws
    // nothing, and keeps the first mismatch: later payloads are dropped.
    val model = RenderModel()
    model.update(older)
    assertEquals("schema", model.incompatibleProtocol.value)
    assertNull(model.payload.value)
    assertEquals(
      WearLogPolicy.mismatch("schema", (current - 1).toString(), current),
      model.incompatibleLine,
    )
    model.update(parse(RenderTreeCases.minimal))
    assertNull(model.payload.value)
    assertTrue(model.levels.value.isEmpty())
  }

  @Test
  fun mismatchTexts() {
    val sentence = WearLogPolicy.mismatch("schema", "2", 1)
    assertEquals(
      "wear.js version mismatch: schema protocol, script 2, shell 1. Install one version of every " +
        "@wearjs package, run \"wear sync\" and build the app again.",
      sentence,
    )
    assertEquals(sentence, RenderModel.mismatchText(true, sentence))
    assertEquals("This app cannot start. Update or reinstall it.", RenderModel.mismatchText(false, sentence))
  }

  /**
   * Keys as the payload gives them: a valid key is kept; an empty key, a key
   * longer than 64 UTF-16 units and a key that is not a string are ignored
   * without failing the node. A repeated key is kept by the parser and made
   * unique by rowIdentities.
   */
  @Test
  fun decodesNodeKeys() {
    val json = RenderTreeCases.keyedNodes
    val payload = parse(json)
    val longest = "b".repeat(64)
    // 32 characters of two UTF-16 units each: 64 units, the longest key.
    val runners = "\uD83C\uDFC3".repeat(32)

    assertEquals(
      listOf("start", null, "start", null, null, null, "runs", "settings", longest, runners, null),
      payload.body.map { it.key },
    )
    assertEquals("wrong type", (payload.nodes[5] as BodyNode.Text).value)
    assertEquals(
      listOf(
        "k:start", "i:1", "i:2", "i:3", "i:4", "i:5", "k:runs", "k:settings", "k:" + longest,
        "k:" + runners, "i:10",
      ),
      rowIdentities(payload.body.map { it.key }),
    )
    // A repeated list entry id is identified by its position.
    val list = payload.nodes[6] as BodyNode.ListView
    assertEquals(listOf("k:x", "k:y", "i:2"), itemIdentities(list.items))
    val card = payload.nodes[7] as BodyNode.Card
    assertEquals(listOf("volume", null), card.body.map { it.key })
    assertEquals(listOf("k:volume", "i:1"), identified(card.body).map { it.identity })
    assertEquals("k:settings/volume#onChange", (card.nodes[0] as BodyNode.Toggle).onChange)

    // The items of the screen's lazy list: the title first, then one item per
    // entry of the top-level list.
    assertEquals(
      listOf(
        "wear:title", "k:start", "i:1", "i:2", "i:3", "i:4", "i:5",
        "k:runs/k:x", "k:runs/k:y", "k:runs/i:2", "k:settings", "k:" + longest, "k:" + runners, "i:10",
      ),
      screenRows(payload).map { it.identity },
    )

    // A node is found by the identities from the body down to it, the
    // address of a surface over the screen.
    val volume = listOf("k:settings", "k:volume")
    assertEquals(card.nodes[0], RenderModel.nodeAt(payload.body, volume))
    assertEquals(BodyNode.Divider, RenderModel.nodeAt(payload.body, listOf("k:settings", "i:1")))
    assertEquals("unkeyed", (RenderModel.nodeAt(payload.body, listOf("i:1")) as BodyNode.Text).value)
    assertNull(RenderModel.nodeAt(payload.body, listOf("k:settings", "k:missing")))
    assertNull(RenderModel.nodeAt(payload.body, listOf("k:start", "i:0")))
    assertNull(RenderModel.nodeAt(payload.body, emptyList()))

    // The surface stays open while the payloads of its level hold its node, and
    // closes for another level or a payload without it; while it is open the
    // screen's primary action does not run.
    val model = RenderModel()
    model.update(payload)
    model.openSurface(volume)
    assertEquals(OpenSurface(0, volume), model.surface.value)
    assertFalse(model.runPrimaryAction())
    // Only a node with a surface of its own keeps one open; a toggle has none.
    model.update(parse(json))
    assertNull(model.surface.value)
    model.openSurface(volume)
    model.closeSurface()
    assertNull(model.surface.value)
  }

  /**
   * Dimmed hints as the payload gives them: "hide" on any node, "placeholder"
   * on a text or a metric; any other value, or a placeholder on another node,
   * is ignored without failing the node. dimmedNode draws "--" in place of the
   * value of a text or a metric with the placeholder hint.
   */
  @Test
  fun decodesDimmedHints() {
    val payload = parse(RenderTreeCases.dimmedNodes)
    assertEquals(
      listOf("placeholder", "placeholder", "hide", null, null, null, "hide", null, "hide", "hide", null),
      payload.body.map { it.dimmed },
    )
    // A node of an unknown type keeps `hide`; a refused child keeps its hint.
    assertEquals(BodyNode.Unknown("future"), payload.nodes[9])
    val row = payload.nodes[10] as BodyNode.Row
    assertEquals(
      listOf("text" to "hide", "list in row" to "hide"),
      layoutChildren("row", identified(row.body)).map { it.node.typeName to it.dimmed },
    )
    val card = payload.nodes[7] as BodyNode.Card
    assertEquals(listOf("hide"), identified(card.body).map { it.dimmed })
    assertEquals(BodyNode.Text("--", null, null), dimmedNode(payload.nodes[0], "placeholder"))
    assertEquals(BodyNode.Metric("HR", "--", "bpm", null), dimmedNode(payload.nodes[1], "placeholder"))
    assertEquals(payload.nodes[0], dimmedNode(payload.nodes[0], "hide"))
    assertEquals(payload.nodes[2], dimmedNode(payload.nodes[2], "placeholder"))
    // The entries of a list at the top of the body carry the list's hint.
    assertEquals(
      listOf("hide"),
      screenRows(payload).filterIsInstance<ScreenRow.Entry>().map { it.dimmed },
    )
  }

  /**
   * Motion hints as the payload gives them: "value" on a text or a metric is
   * kept only where the node and every container above it are identified by
   * their keys. Any other value, another node, a node without a key, a
   * repeated key, or a container without a key drops the hint without
   * failing the node. The dimmed placeholder keeps the hint: a change is
   * measured by the payload's value.
   */
  @Test
  fun keepsMotionHintsOnKeyedPathsOnly() {
    val nodes = parse(RenderTreeCases.animatedNodes).nodes
    fun hint(node: BodyNode): String? = when (node) {
      is BodyNode.Text -> node.animate
      is BodyNode.Metric -> node.animate
      else -> null
    }
    assertEquals(listOf("value", "value", null, null, null, null, null, null, null), nodes.map(::hint))
    assertEquals(BodyNode.Metric("Laps", "3", null, null, "value"), nodes[0])
    assertTrue(nodes[5] is BodyNode.ProgressRing)
    val stats = (nodes[6] as BodyNode.Card).body
    assertEquals("value", hint(stats[0].node))
    assertNull(hint((stats[1].node as BodyNode.Row).body[0].node))
    assertNull(hint((nodes[7] as BodyNode.Card).body[0].node))
    assertEquals(BodyNode.Text("--", null, null, "value"), dimmedNode(nodes[1], "placeholder"))
  }

  /** When a change is drawn with motion ([WearAnimationGate]), from the shared table. */
  @Test
  fun motionFollowsTheSharedTable() {
    val cases = org.json.JSONArray(RenderTreeCases.motionGates)
    assertTrue(cases.length() >= 10)
    for (index in 0 until cases.length()) {
      val entry = cases.getJSONObject(index)
      val name = entry.getString("name")
      val previous = if (entry.isNull("previousDepth")) null else entry.getInt("previousDepth")
      val moves = WearAnimationGate.payloadMoves(previous, entry.getInt("depth"), entry.getBoolean("echo"))
      assertEquals(name, entry.getBoolean("payloadMoves"), moves)
      assertEquals(
        name,
        entry.getBoolean("moves"),
        WearAnimationGate.allows(moves, entry.getBoolean("dimmed"), entry.getBoolean("wasDimmed"), entry.getBoolean("reduceMotion")),
      )
    }
  }

  @Test
  fun identitiesAreUniqueAcrossAScreen() {
    assertEquals(emptyList<String>(), rowIdentities(emptyList()))
    assertEquals(listOf("i:0", "i:1"), rowIdentities(listOf(null, null)))
    // A key that looks like a positional identity stays a key.
    assertEquals(listOf("k:i:1", "i:1"), rowIdentities(listOf("i:1", null)))
    // A node keyed "a/k:b" and entry "b" of a list keyed "a" compose the same
    // identity; the second one becomes positional.
    assertEquals(listOf("k:a/k:b", "k:a", "r:2"), uniqueIdentities(listOf("k:a/k:b", "k:a", "k:a/k:b")))

    // The same on a screen's lazy list, where a repeated key would throw.
    val colliding = """{
      "version": 1,
      "canGoBack": false,
      "renderId": 1,
      "depth": 0,
      "screen": {"body": [
        {"type": "list", "key": "l", "items": [{"id": "m", "label": "M"}], "onSelect": "h1"},
        {"type": "text", "value": "same text as the entry identity", "key": "l/k:m"},
        {"type": "chip", "label": "A", "key": "c1", "onTap": "h2"},
        {"type": "chip", "label": "B", "key": "c2", "onTap": "h3"},
        {"type": "chip", "label": "C", "onTap": "h4"}
      ]}
    }"""
    val rows = screenRows(RenderPayload.parse(colliding)!!)
    assertEquals(listOf("k:l/k:m", "r:1", "k:c1"), rows.map { it.identity })
    // Consecutive chips are one row; each chip keeps its own identity inside it.
    val chips = rows[2] as ScreenRow.Run
    assertEquals(listOf("k:c1", "k:c2", "i:4"), chips.nodes.map { it.identity })
  }

  @Test
  fun parsesAStackWithItsTokensAndWhatItCannotHold() {
    val payload = parse(RenderTreeCases.stackNodes)
    assertEquals(listOf("k:group", "i:1"), identified(payload.body).map { it.identity })
    val group = payload.nodes[0] as BodyNode.Stack
    assertEquals("small", group.gap)
    assertEquals("start", group.align)
    val children = identified(group.body)
    assertEquals(listOf("i:0", "i:1", "k:b", "i:3", "i:4", "i:5", "i:6"), children.map { it.identity })
    // A child the stack cannot hold is drawn as unsupported, under its identity.
    val drawn = layoutChildren("stack", children)
    assertEquals(
      listOf("text", "chip", "chip", "button", "card in stack", "stack in stack", "list in stack"),
      drawn.map { it.node.typeName },
    )
    assertEquals(children.map { it.identity }, drawn.map { it.identity })
    // A container without rules draws every child as it is.
    assertEquals("card", layoutChildren("card", children).map { it.node.typeName }[4])
    // The primary action inside a stack is found.
    assertEquals("h3", RenderModel.primaryActionOf(payload.body)?.onTap)
    val plain = payload.nodes[1] as BodyNode.Stack
    assertEquals(1, plain.body.size)
    assertNull(plain.gap)
    assertNull(plain.align)
  }

  @Test
  fun parsesRowsAndWhatTheyCannotHold() {
    val payload = parse(RenderTreeCases.rowNodes)
    assertEquals(
      listOf("k:controls", "i:1", "i:2", "i:3", "i:4"),
      identified(payload.body).map { it.identity },
    )
    val controls = payload.nodes[0] as BodyNode.Row
    assertEquals("large", controls.gap)
    assertEquals("top", controls.align)
    assertEquals("start", controls.arrange)
    assertEquals(listOf("k:pause", "i:1", "k:end"), identified(controls.body).map { it.identity })
    val end = controls.body[2].node as BodyNode.Button
    assertEquals("k:controls/end#onTap", end.onTap)
    assertEquals("destructive", end.role)
    assertEquals("stop", end.icon)
    assertTrue(end.iconOnly)
    assertTrue(isGlyphButton(controls.body[0].node))
    // The primary action inside a row is found.
    assertEquals("k:controls/end#onTap", RenderModel.primaryActionOf(payload.body)?.onTap)
    val drawn = { index: Int ->
      layoutChildren("row", identified((payload.nodes[index] as BodyNode.Row).body)).map { it.node.typeName }
    }
    assertEquals(listOf("button", "spacer", "button"), drawn(0))
    assertEquals(listOf("metric", "toggle in row", "image in row"), drawn(1))
    // After its third node besides spacers, one placeholder stands for the rest.
    assertEquals(listOf("text", "spacer", "text", "text", "2 more nodes in row"), drawn(2))
    // Three buttons when one shows its label: the third is refused.
    assertEquals(listOf("button", "button", "button in row"), drawn(3))
    assertEquals(listOf("stack", "image"), drawn(4))
    val last = payload.nodes[4] as BodyNode.Row
    assertNull(last.gap)
    assertNull(last.align)
    assertNull(last.arrange)
    val inner = last.body[0].node as BodyNode.Stack
    assertEquals(
      listOf("text", "button in stack", "image"),
      layoutChildren("stack", identified(inner.body), inRow = true).map { it.node.typeName },
    )
  }

  @Test
  fun parsesTheLayoutScreens() {
    val payload = parse(RenderTreeCases.layoutScreens)
    assertEquals(
      listOf("row", "progressRing", "row", "stack", "row", "row", "row", "card"),
      payload.nodes.map { it.typeName },
    )
    assertEquals(
      listOf("i:0", "i:1", "k:controls", "i:3", "k:transport", "i:5", "i:6", "i:7"),
      identified(payload.body).map { it.identity },
    )
    assertEquals("k:transport/play#onTap", RenderModel.primaryActionOf(payload.body)?.onTap)
    for (node in payload.nodes) {
      if (node is BodyNode.Row) {
        assertEquals(
          node.body.map { it.node.typeName },
          layoutChildren("row", identified(node.body)).map { it.node.typeName },
        )
      }
    }
    val status = (payload.nodes[7] as BodyNode.Card).nodes[0] as BodyNode.Row
    assertEquals("small", status.gap)
    assertEquals("start", status.arrange)
    assertEquals(listOf("icon", "text", "spacer", "text"), status.body.map { it.node.typeName })
  }

  @Test
  fun parsesPickerForms() {
    val payload = parse(RenderTreeCases.pickerForms)
    assertEquals(
      listOf("k:sport", "k:minutes", "i:2", "i:3", "k:level", "i:5"),
      identified(payload.body).map { it.identity },
    )
    val sport = payload.nodes[0] as BodyNode.Picker
    assertEquals("Sport", sport.label)
    assertEquals(listOf("run", "swim", "row"), sport.options?.map { it.id })
    assertEquals(listOf("Run", "Swim", "Row"), sport.options?.map { it.label })
    assertNull(sport.min)
    assertNull(sport.max)
    assertNull(sport.step)
    assertNull(sport.minDigits)
    assertNull(sport.unit)
    assertEquals("swim", sport.value)
    assertFalse(sport.wrap)
    assertEquals("k:sport#onChange", sport.onChange)
    val minutes = payload.nodes[1] as BodyNode.Picker
    assertNull(minutes.options)
    assertEquals(0.0, minutes.min!!, 0.0)
    assertEquals(59.0, minutes.max!!, 0.0)
    assertEquals(2, minutes.minDigits)
    assertEquals("min", minutes.unit)
    assertEquals("5", minutes.value)
    // Wear OS honours wrap: the picker repeats its values.
    assertTrue(minutes.wrap)
    assertEquals(0.5, (payload.nodes[2] as BodyNode.Picker).step!!, 0.0)
    // A value that is not an option is found nowhere; the picker shows the first one.
    assertNull(PickerColumn.of(payload.nodes[3] as BodyNode.Picker).indexOf("gone"))
    // Inside a card a picker keeps its key path, and the surface finds it there.
    val level = payload.nodes[4] as BodyNode.Card
    assertEquals(listOf("k:value"), identified(level.body).map { it.identity })
    assertEquals("k:level/value#onChange", (level.nodes[0] as BodyNode.Picker).onChange)
    assertEquals(level.nodes[0], RenderModel.nodeAt(payload.body, listOf("k:level", "k:value")))
    // A row cannot hold a picker.
    val row = payload.nodes[5] as BodyNode.Row
    assertEquals(listOf("picker in row"), layoutChildren("row", identified(row.body)).map { it.node.typeName })

    // A picker's surface stays open while its level's payloads hold it; any
    // other node, and a picker without values, has no surface.
    val model = RenderModel()
    model.update(payload)
    model.openSurface(listOf("k:sport"))
    model.update(parse(RenderTreeCases.pickerForms))
    assertEquals(OpenSurface(0, listOf("k:sport")), model.surface.value)
    assertFalse(model.runPrimaryAction())
    // A payload without the picker, or of another level, closes the surface.
    model.update(parse(RenderTreeCases.minimal))
    assertNull(model.surface.value)
    model.update(payload)
    model.openSurface(listOf("k:sport"))
    model.update(parse(RenderTreeCases.withRenderIdAndDepth))
    assertNull(model.surface.value)
    assertTrue(RenderModel.opensSurface(level.nodes[0]))
    assertFalse(RenderModel.opensSurface(row))
    assertFalse(RenderModel.opensSurface(sport.copy(options = emptyList())))
  }

  @Test
  fun parsesPickerGroups() {
    val payload = parse(RenderTreeCases.pickerGroups)
    val time = payload.nodes[0] as BodyNode.PickerGroup
    assertEquals("Duration", time.label)
    assertEquals(":", time.separator)
    assertEquals(listOf("k:h", "k:m", "k:s"), identified(time.body).map { it.identity })
    assertEquals("k:time/m#onChange", (time.body[1].node as BodyNode.Picker).onChange)
    assertTrue((time.body[1].node as BodyNode.Picker).wrap)
    val pace = payload.nodes[1] as BodyNode.PickerGroup
    assertNull(pace.separator)
    assertEquals(
      listOf("text in pickerGroup", "picker", "picker", "2 more nodes in pickerGroup"),
      layoutChildren("pickerGroup", identified(pace.body)).map { it.node.typeName },
    )
    // The surface of a group holds its pickers with values; a group without any has none.
    assertEquals(listOf("k:h", "k:m", "k:s"), RenderModel.groupPickers(time).map { it.first })
    assertEquals(listOf("i:1", "i:2"), RenderModel.groupPickers(pace).map { it.first })
    assertTrue(RenderModel.opensSurface(time))
    assertFalse(RenderModel.opensSurface(payload.nodes[2]))
    assertEquals(time.body[2].node, RenderModel.nodeAt(payload.body, listOf("k:time", "k:s")))
    // The field shows the values joined by the separator, and draws the
    // children the group cannot hold as unsupported; a picker without values
    // keeps its place.
    assertEquals("1:30:00", RenderModel.groupFieldText(time))
    assertEquals(emptyList<String>(), RenderModel.groupUnsupported(time))
    assertEquals("5 0", RenderModel.groupFieldText(pace))
    assertEquals(
      listOf("text in pickerGroup", "2 more nodes in pickerGroup"),
      RenderModel.groupUnsupported(pace),
    )
    val hours = time.body[0].node as BodyNode.Picker
    val withEmpty = BodyNode.PickerGroup(
      "Empty part",
      ":",
      listOf(KeyedNode(null, hours), KeyedNode(null, hours.copy(min = null, max = null, options = emptyList()))),
    )
    assertEquals("1:", RenderModel.groupFieldText(withEmpty))
    assertEquals(listOf("i:0"), RenderModel.groupPickers(withEmpty).map { it.first })
  }

  @Test
  fun pickerColumnsFollowTheSharedTable() {
    val table = org.json.JSONArray(RenderTreeCases.pickerColumns)
    assertTrue(table.length() > 5)
    for (index in 0 until table.length()) {
      val entry = table.getJSONObject(index)
      val name = entry.getString("name")
      val screen = org.json.JSONObject().put("body", org.json.JSONArray().put(entry.getJSONObject("picker")))
      val wrapped = org.json.JSONObject()
        .put("version", 1).put("canGoBack", false).put("renderId", 1).put("depth", 0).put("screen", screen)
      val column = PickerColumn.of(parse(wrapped.toString()).nodes[0] as BodyNode.Picker)
      assertEquals(name, entry.getInt("count"), column.count)
      val rows = { key: String ->
        entry.getJSONArray(key).let { list -> (0 until list.length()).map { list.getJSONArray(it) } }
      }
      for (pair in rows("texts")) assertEquals(name, pair.getString(1), column.text(pair.getInt(0)))
      for (pair in rows("values")) assertEquals(name, pair.getString(1), column.value(pair.getInt(0)))
      for (pair in rows("indexOf")) {
        assertEquals(name, if (pair.isNull(1)) null else pair.getInt(1), column.indexOf(pair.getString(0)))
      }
      for (triple in rows("sends")) {
        assertEquals(
          name,
          if (triple.isNull(2)) null else triple.getString(2),
          column.sends(triple.getInt(0), triple.getString(1)),
        )
      }
    }
  }

  @Test
  fun rowPlanFollowsTheSharedTable() {
    val cases = org.json.JSONArray(RenderTreeCases.rowPlans)
    assertTrue(cases.length() > 10)
    for (index in 0 until cases.length()) {
      val entry = cases.getJSONObject(index)
      val childrenJson = entry.getJSONArray("children")
      val children = (0 until childrenJson.length()).map {
        val child = childrenJson.getJSONObject(it)
        RowChild(child.optDouble("width", 0.0), child.optBoolean("spacer", false))
      }
      val plan = rowPlan(entry.getDouble("width"), entry.getDouble("gap"), entry.getString("arrange"), children)
      val expected = if (entry.isNull("slots")) {
        null
      } else {
        val slots = entry.getJSONArray("slots")
        (0 until slots.length()).map { slots.getJSONArray(it).let { slot -> listOf(slot.getDouble(0), slot.getDouble(1)) } }
      }
      assertEquals(entry.getString("name"), expected, plan?.map { listOf(it.x, it.width) })
    }
    assertEquals(listOf(RowSlot(0.0, 100.0)), rowPlan(100.0, 4.0, null, listOf(RowChild(30.0, false))))
  }

  @Test
  fun paragraphAlignFollowsTheSharedTable() {
    val cases = org.json.JSONArray(RenderTreeCases.paragraphAligns)
    assertTrue(cases.length() > 10)
    for (index in 0 until cases.length()) {
      val entry = cases.getJSONObject(index)
      val name = entry.getString("name")
      val own = ownDirection(entry.getString("text"))
      assertEquals(name, if (entry.isNull("direction")) null else entry.getString("direction"), own)
      assertEquals(
        name,
        entry.getString("side"),
        lineAlign(entry.getString("align"), entry.getString("layout"), own, entry.getInt("lines")),
      )
    }
    assertEquals(3, PARAGRAPH_LINES)
  }

  @Test
  fun malformedJsonParsesToNull() {
    assertNull(RenderPayload.parse(RenderTreeCases.notJson))
    assertNull(RenderPayload.parse(RenderTreeCases.emptyObject))
  }
}
