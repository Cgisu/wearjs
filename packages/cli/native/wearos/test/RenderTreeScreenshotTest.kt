package wearjs.shell

import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.View
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.ProvidedValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.wear.compose.foundation.LocalReduceMotion
import androidx.wear.compose.material3.TimeSource
import androidx.wear.compose.material3.onehandedgesture.OneHandedGestureAction
import androidx.wear.compose.material3.onehandedgesture.OneHandedGestureConfiguration
import androidx.wear.compose.material3.onehandedgesture.OneHandedGesturePriority
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.captureRoboImage
import java.lang.reflect.Proxy
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Screenshots of the render-tree screen, drawn on the JVM: Robolectric runs
 * Compose with the platform's native graphics, and Roborazzi records each
 * screen and compares it with its reference image in
 * `app/src/testDebug/screenshots/`, as the screenshot tests of the Wear OS
 * documentation do (developer.android.com/training/wearables/compose/screen-size).
 * Each screen is drawn on a 192 dp round watch, a 192 dp square one and a
 * 226 dp round one; the dimmed screen, a scrolled and a restored list, a
 * right-to-left layout, a paragraph that reads against the layout direction
 * and a large font scale on the 192 dp round one. Each payload has one to four nodes, so that every node is on the
 * screen. The round one also checks motion with the test clock held
 * (developer.android.com/develop/ui/compose/animation/testing): which frames
 * the renderer draws between two values, and that it draws none where the
 * screen keeps still. A check of the
 * repository, never written to a project: packages/cli/scripts/screenshots-wearos.mjs
 * runs it in a scratch project, and records the images again with `--record`.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
abstract class RenderTreeScreenshotTest(private val shape: String) {

  @get:Rule
  val compose = createComposeRule()

  /** Draws [json] as the screen on top and compares the screen with its reference image. */
  protected fun capture(
    name: String,
    json: String,
    fontScale: Float = 1f,
    direction: LayoutDirection = LayoutDirection.Ltr,
    act: () -> Unit = {},
    prepare: (RenderModel) -> Unit = {},
  ) {
    val model = show(json, fontScale, direction, prepare)
    act()
    compose.onRoot().captureRoboImage("src/testDebug/screenshots/$shape-$name.png", OPTIONS)
  }

  /** Draws [json] as the screen on top. */
  protected fun show(
    json: String,
    fontScale: Float = 1f,
    direction: LayoutDirection = LayoutDirection.Ltr,
    prepare: (RenderModel) -> Unit = {},
  ): RenderModel {
    val model = RenderModel()
    model.update(RenderPayload.parse(json)!!)
    prepare(model)
    compose.setContent { Watch(fontScale, direction) { RenderTreeScreen(model) } }
    return model
  }

  @Test
  fun text() = capture("text", TEXT)

  @Test
  fun metricAndIcon() = capture("metric-icon", METRIC_ICON)

  @Test
  fun buttons() = capture("buttons", BUTTONS)

  @Test
  fun toggles() = capture("toggles", TOGGLES)

  @Test
  fun slider() = capture("slider", SLIDER)

  @Test
  fun stepper() = capture("stepper", STEPPER)

  @Test
  fun chips() = capture("chips", CHIPS)

  @Test
  fun list() = capture("list", LIST)

  @Test
  fun card() = capture("card", CARD)

  @Test
  fun stack() = capture("stack", STACK)

  @Test
  fun rows() = capture("rows", ROWS)

  @Test
  fun pickers() = capture("pickers", PICKERS)

  @Test
  fun pickerSurface() = capture("picker-surface", PICKERS) { it.openSurface(listOf("k:sport")) }

  @Test
  fun pickerGroupSurface() = capture("picker-group-surface", PICKERS) { it.openSurface(listOf("k:time")) }

  /** An input with a label and a value, one with its placeholder, and one without a label. */
  @Test
  fun inputs() = capture("inputs", INPUTS)

  @Test
  fun fallbacks() = capture("fallbacks", FALLBACKS)

  @Test
  fun mismatch() = capture("mismatch", RenderTreeCases.unknownNodeType)

  companion object {
    /**
     * The share of the pixels that may differ from the reference image, 0.1 %
     * (147 pixels of a 384 px screen): a screen drawn again on the same host
     * is the same to the byte, and text drawn on another host can differ in
     * the edges of its glyphs. One changed word or colour of a title differs
     * in more.
     */
    val OPTIONS = RoborazziOptions(
      compareOptions = RoborazziOptions.CompareOptions(changeThreshold = 0.001f),
    )
  }
}

/** The screens on a 192 dp round watch. */
@Config(sdk = [ROBOLECTRIC_SDK], qualifiers = "w192dp-h192dp-small-notlong-round-watch-xhdpi-keyshidden-nonav")
class RenderTreeScreenshotRoundTest : RenderTreeScreenshotTest("round") {

  @Test
  fun dimmed() = capture("dimmed", DIMMED) { it.dimmed.value = WearDimmed(burnIn = false, lowBit = false) }

  @Test
  fun dimmedLowBit() =
    capture("dimmed-low-bit", DIMMED) { it.dimmed.value = WearDimmed(burnIn = true, lowBit = true) }

  /** On a round screen the scroll indicator is the curved one of Material 3. */
  @Test
  fun theScrollIndicatorIsCurvedOnARoundScreen() {
    show(LIST)
    compose.onNodeWithTag(STRAIGHT_SCROLL_TAG).assertDoesNotExist()
  }

  /** The fields of a picker and of a picker group while dimmed: outlines on black, as buttons are. */
  @Test
  fun dimmedPickers() =
    capture("dimmed-pickers", PICKERS) { it.dimmed.value = WearDimmed(burnIn = false, lowBit = false) }

  /** The slider while dimmed: an outline, its container black, the selected bar toned down and the rest dark grey. */
  @Test
  fun dimmedSlider() =
    capture("dimmed-slider", SLIDER) { it.dimmed.value = WearDimmed(burnIn = false, lowBit = false) }

  /** The inputs while dimmed: outlines, the value in the content colour and the placeholder in the secondary one. */
  @Test
  fun dimmedInputs() =
    capture("dimmed-inputs", INPUTS) { it.dimmed.value = WearDimmed(burnIn = false, lowBit = false) }

  /** The stepper while dimmed: its round buttons are outlines. */
  @Test
  fun dimmedStepper() =
    capture("dimmed-stepper", STEPPER) { it.dimmed.value = WearDimmed(burnIn = false, lowBit = false) }

  /** A card with a metric and a progress ring while dimmed: the ring is drawn still, its track not drawn. */
  @Test
  fun dimmedCard() =
    capture("dimmed-card", CARD) { it.dimmed.value = WearDimmed(burnIn = false, lowBit = false) }

  /** The view the screen is drawn in, once [show] has drawn it. */
  private var screenView: View? = null

  /** The model drawn by a test that opens more than one screen. */
  private val screens = mutableStateOf<RenderModel?>(null)

  /** Where the node under test is in [screenView], in pixels. */
  private var nodeBounds: android.graphics.Rect? = null

  /** A node before a change, a few frames after it, and at rest. */
  private class Frames(val before: Bitmap, val soon: Bitmap, val rest: Bitmap)

  /**
   * Draws [json] with the reduce-motion setting read from [reduceMotion],
   * notes the bounds of the node [target] finds, away from the side edges
   * of the screen (the scroll indicator, which fades on its own, is drawn
   * there), and holds the test clock: from here it advances only when the
   * test says so.
   */
  private fun show(
    json: String,
    target: SemanticsMatcher,
    reduceMotion: MutableState<Boolean>,
    prepare: (RenderModel) -> Unit,
  ): RenderModel {
    val model = RenderModel()
    model.update(RenderPayload.parse(json)!!)
    prepare(model)
    compose.setContent {
      screenView = LocalView.current
      CompositionLocalProvider(LocalReduceMotion provides reduceMotion.value) {
        Watch(1f, LayoutDirection.Ltr) { RenderTreeScreen(model) }
      }
    }
    compose.waitForIdle()
    val bounds = compose.onNode(target).fetchSemanticsNode().boundsInRoot
    val edge = with(compose.density) { 16.dp.toPx() }.toInt()
    val width = screenView!!.width
    nodeBounds = android.graphics.Rect(
      maxOf(bounds.left.toInt(), edge),
      bounds.top.toInt(),
      minOf(bounds.right.toInt(), width - edge),
      bounds.bottom.toInt(),
    )
    compose.mainClock.autoAdvance = false
    return model
  }

  /** Runs [step] on the main thread and lets the change reach composition at the next frame. */
  private fun onMainThread(step: () -> Unit) = compose.runOnUiThread {
    step()
    Snapshot.sendApplyNotifications()
  }

  /**
   * Draws [from] ([show]), changes it to [to] with [change] on the main
   * thread, and returns the node before the change, a tenth of a second
   * after it (a crossfade is under way by then) and once it has come to
   * rest.
   */
  private fun change(
    from: String,
    to: String,
    target: SemanticsMatcher,
    reduceMotion: MutableState<Boolean>,
    prepare: (RenderModel) -> Unit,
    change: (RenderModel, RenderPayload) -> Unit,
  ): Frames {
    val model = show(from, target, reduceMotion, prepare)
    val before = nodeImage()
    onMainThread { change(model, RenderPayload.parse(to)!!) }
    compose.mainClock.advanceTimeByFrame()
    compose.mainClock.advanceTimeBy(100)
    val soon = nodeImage()
    compose.mainClock.advanceTimeBy(5_000)
    return Frames(before, soon, nodeImage())
  }

  /** A progress ring changed from 0.1 to 0.9 ([change]). */
  private fun ringChange(
    reduceMotion: MutableState<Boolean> = mutableStateOf(false),
    prepare: (RenderModel) -> Unit = {},
    change: (RenderModel, RenderPayload) -> Unit = { model, next -> model.update(next) },
  ): Frames = change(ring(0.1), ring(0.9), RING, reduceMotion, prepare, change)

  /** A metric with the motion hint changed from 3 to 4 ([change]); [key] false leaves its key out. */
  private fun metricChange(
    key: Boolean = true,
    reduceMotion: MutableState<Boolean> = mutableStateOf(false),
    prepare: (RenderModel) -> Unit = {},
    change: (RenderModel, RenderPayload) -> Unit = { model, next -> model.update(next) },
  ): Frames = change(laps("3", key), laps("4", key), LAPS, reduceMotion, prepare, change)

  /**
   * The node as it is drawn at this moment of the test clock: the view drawn
   * into a bitmap, which runs each node's drawing with the values it has
   * now, cut to the node's bounds. (captureToImage waits for a frame of its
   * own, which a held clock does not give.)
   */
  private fun nodeImage(): Bitmap = compose.runOnUiThread {
    val view = screenView!!
    val screen = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
    view.draw(Canvas(screen))
    val node = nodeBounds!!
    Bitmap.createBitmap(screen, node.left, node.top, node.width(), node.height())
  }

  /** The node drew the new value (it is not as it was) and drew it at once (no frame in between). */
  private fun assertDrawnAtOnce(frames: Frames) {
    assertFalse(frames.rest.sameAs(frames.before))
    assertTrue(frames.soon.sameAs(frames.rest))
  }

  /** While the screen is on, the ring is the Material 3 indicator, which moves to a new value and stays there. */
  @Test
  fun theRingMovesToANewValueWhileTheScreenIsOn() {
    val reduceMotion = mutableStateOf(false)
    val moved = ringChange(reduceMotion)
    assertFalse(moved.rest.sameAs(moved.before))
    assertFalse(moved.soon.sameAs(moved.rest))
    assertFalse(moved.soon.sameAs(moved.before))
    // At rest it shows the new value: the still ring draws the same.
    onMainThread { reduceMotion.value = true }
    compose.mainClock.advanceTimeByFrame()
    assertTrue(nodeImage().sameAs(moved.rest))
  }

  /** The render after a control's change is drawn at once: the control already shows it. */
  @Test
  fun theRingDrawsANewValueAtOnceAfterAControlsChange() = assertDrawnAtOnce(
    ringChange(
      change = { model, next ->
        model.send("k:volume#onChange", "4", 1)
        model.update(next)
      },
    ),
  )

  /** Content narrower than the screen is centred, also when nothing on the screen is wider. */
  @Test
  fun narrowContentIsCentred() {
    show(ring(0.1), RING, mutableStateOf(false)) {}
    val ring = nodeBounds!!
    assertEquals(screenView!!.width / 2f, (ring.left + ring.right) / 2f, 1f)
  }

  /** While dimmed, the ring draws a new value at once, at the ambient update that draws the held render. */
  @Test
  fun theRingDrawsANewValueAtOnceWhileDimmed() = assertDrawnAtOnce(
    ringChange(
      prepare = { it.dimmed.value = WearDimmed(burnIn = false, lowBit = false) },
      change = { model, next ->
        model.update(next)
        model.drawHeld()
      },
    ),
  )

  /** With the reduce-motion setting on, the ring draws a new value at once. */
  @Test
  fun theRingDrawsANewValueAtOnceWithReduceMotion() =
    assertDrawnAtOnce(ringChange(reduceMotion = mutableStateOf(true)))

  /** The still ring is the indicator's own drawing: at the same value, the two images are the same. */
  @Test
  fun theStillRingLooksLikeTheIndicator() {
    val reduceMotion = mutableStateOf(false)
    show(ring(0.1), RING, reduceMotion) {}
    val indicator = nodeImage()
    onMainThread { reduceMotion.value = true }
    compose.mainClock.advanceTimeByFrame()
    val still = nodeImage()
    assertTrue(still.sameAs(indicator))
    // The ring drew something: not every pixel is the same.
    assertFalse(still.sameAs(Bitmap.createBitmap(still.width, still.height, still.config!!)))
  }

  /**
   * A screen that opens is drawn once its start is settled, which takes a few
   * frames under a tall title. A wearer who scrolls in one of them, as one who
   * turns the crown while the watch wakes, takes the scrolling over: the
   * screen is drawn where they leave it.
   */
  @Test
  fun aScreenScrolledBeforeItsStartIsSettledIsDrawn() {
    fun page(depth: Int, title: String, body: String): RenderPayload = RenderPayload.parse(
      """{"version": 1, "canGoBack": ${depth > 0}, "renderId": ${depth + 1}, "depth": $depth, "screen": {"title": "$title", "body": [$body]}}""",
    )!!
    val rows = (1..30).joinToString(",") { """{"id": "r$it", "label": "Row $it"}""" }
    for (frames in 1..2) {
      val model = RenderModel()
      model.update(page(0, "Home", """{"type": "text", "value": "Home"}"""))
      screens.value = model
      if (frames == 1) {
        compose.setContent {
          screenView = LocalView.current
          key(screens.value) { Watch(1f, LayoutDirection.Ltr) { RenderTreeScreen(screens.value!!) } }
        }
        compose.waitForIdle()
        compose.mainClock.autoAdvance = false
      }
      compose.mainClock.advanceTimeBy(2_000)
      onMainThread {
        model.update(page(1, "A title that takes three lines", """{"type": "list", "items": [$rows]}"""))
      }
      repeat(frames) { compose.mainClock.advanceTimeByFrame() }
      compose.onRoot().performTouchInput {
        down(center)
        moveBy(Offset(0f, -viewConfiguration.touchSlop - 60f))
      }
      repeat(10) {
        compose.mainClock.advanceTimeByFrame()
        compose.onRoot().performTouchInput { moveBy(Offset(0f, -9f)) }
      }
      compose.onRoot().performTouchInput { up() }
      compose.mainClock.advanceTimeBy(5_000)
      val view = screenView!!
      nodeBounds = android.graphics.Rect(view.width / 4, view.height / 4, view.width * 3 / 4, view.height * 3 / 4)
      val middle = nodeImage()
      val pixels = IntArray(middle.width * middle.height)
      middle.getPixels(pixels, 0, middle.width, 0, 0, middle.width, middle.height)
      assertTrue("scrolled in frame $frames: the middle of the screen is empty", pixels.distinct().size > 1)
    }
  }

  /** While the screen is on, a value with the motion hint crossfades to a new one. */
  @Test
  fun aHintedValueCrossfadesWhileTheScreenIsOn() {
    val metric = metricChange()
    assertFalse(metric.rest.sameAs(metric.before))
    assertFalse(metric.soon.sameAs(metric.rest))
    assertFalse(metric.soon.sameAs(metric.before))
  }

  /** While dimmed, a value with the motion hint is drawn at once, at the ambient update. */
  @Test
  fun aHintedValueDrawsAtOnceWhileDimmed() = assertDrawnAtOnce(
    metricChange(
      prepare = { it.dimmed.value = WearDimmed(burnIn = false, lowBit = false) },
      change = { model, next ->
        model.update(next)
        model.drawHeld()
      },
    ),
  )

  /** In the frame the screen comes back on, a value with the motion hint is drawn at once. */
  @Test
  fun aHintedValueDrawsAtOnceInTheFrameTheScreenComesOn() = assertDrawnAtOnce(
    metricChange(
      prepare = { it.dimmed.value = WearDimmed(burnIn = false, lowBit = false) },
      change = { model, next ->
        model.update(next)
        model.dimmed.value = null
        model.drawHeld()
      },
    ),
  )

  /** With the reduce-motion setting on, a value with the motion hint is drawn at once. */
  @Test
  fun aHintedValueDrawsAtOnceWithReduceMotion() =
    assertDrawnAtOnce(metricChange(reduceMotion = mutableStateOf(true)))

  /** The render after a control's change is drawn at once: the control already shows it. */
  @Test
  fun aHintedValueDrawsAtOnceAfterAControlsChange() = assertDrawnAtOnce(
    metricChange(
      change = { model, next ->
        model.send("k:volume#onChange", "4", 1)
        model.update(next)
      },
    ),
  )

  /** A value with the motion hint and no key is drawn at once. */
  @Test
  fun aHintedValueWithoutAKeyDrawsAtOnce() = assertDrawnAtOnce(metricChange(key = false))

  /** The time scrolls away as the list's first item goes under it. */
  @Test
  fun scrolledList() = capture("list-scrolled", LONG_LIST, act = {
    compose.onNode(hasScrollAction()).performSemanticsAction(SemanticsActions.ScrollBy) {
      it(0f, with(compose.density) { 16.dp.toPx() })
    }
  })

  /** A list restored past its first row: the time has scrolled away, as it had before. */
  @Test
  fun restoredList() = capture("list-restored", LONG_LIST, prepare = {
    it.scroll.restore(listOf(ScrollPosition(4, 0)))
  })

  @Test
  fun theTimeIsOnEveryScreenButAnOpenSurface() {
    val model = show(PICKERS)
    compose.onNodeWithTag(TIME_TAG).assertExists()
    compose.onNodeWithTag(DIMMED_TIME_TAG).assertDoesNotExist()
    compose.runOnIdle { model.dimmed.value = WearDimmed(burnIn = false, lowBit = false) }
    compose.onNodeWithTag(DIMMED_TIME_TAG).assertExists()
    compose.onNodeWithTag(TIME_TAG).assertDoesNotExist()
    compose.runOnIdle { model.openSurface(listOf("k:sport")) }
    compose.onNodeWithTag(DIMMED_TIME_TAG).assertExists()
    compose.runOnIdle { model.dimmed.value = null }
    compose.onNodeWithTag(TIME_TAG).assertDoesNotExist()
    compose.onNodeWithTag(DIMMED_TIME_TAG).assertDoesNotExist()
    compose.runOnIdle { model.closeSurface() }
    compose.onNodeWithTag(TIME_TAG).assertExists()
  }

  @Test
  fun rightToLeftRows() = capture("rtl-rows", ROWS, direction = LayoutDirection.Rtl)

  @Test
  fun rightToLeftText() = capture("rtl-text", RTL_TEXT, direction = LayoutDirection.Rtl)

  /** Inputs on a right-to-left screen: a Hebrew label and value, a Hebrew placeholder, and an English value. */
  @Test
  fun rightToLeftInputs() = capture("rtl-inputs", RTL_INPUTS, direction = LayoutDirection.Rtl)

  /** An English paragraph aligns to its own start in a right-to-left layout; two lines align with the layout. */
  @Test
  fun rightToLeftParagraph() = capture("rtl-paragraph", ENGLISH_PARAGRAPH, direction = LayoutDirection.Rtl)

  /** A Hebrew paragraph aligns to its own start in a left-to-right layout; two lines align with the layout. */
  @Test
  fun paragraph() = capture("paragraph", HEBREW_PARAGRAPH)

  @Test
  fun largeFontButtons() = capture("large-font-buttons", BUTTONS, fontScale = LARGE_FONT_SCALE)

  @Test
  fun largeFontText() = capture("large-font-text", TEXT, fontScale = LARGE_FONT_SCALE)
}

/** The screens on a 192 dp square watch. */
@Config(sdk = [ROBOLECTRIC_SDK], qualifiers = "w192dp-h192dp-small-notlong-notround-watch-xhdpi-keyshidden-nonav")
class RenderTreeScreenshotSquareTest : RenderTreeScreenshotTest("square") {

  /** The square qualifier reaches Compose: the configuration is not round. */
  @Test
  fun theSquareQualifierReachesCompose() {
    var round: Boolean? = null
    compose.setContent { round = LocalConfiguration.current.isScreenRound }
    compose.runOnIdle { assertEquals(false, round) }
  }

  /** On a square screen the time is one straight line of text. */
  @Test
  fun theTimeIsATextOnASquareScreen() {
    show(TEXT)
    compose.onNodeWithTag(TIME_TAG).assertExists()
    compose.onNodeWithText("10:08").assertExists()
  }

  /** On a square screen the scroll indicator is a straight bar. */
  @Test
  fun theScrollIndicatorIsStraightOnASquareScreen() {
    show(LIST)
    compose.onNodeWithTag(STRAIGHT_SCROLL_TAG).assertExists()
  }
}

/**
 * The screens on a large round watch: 480 px at 340 dpi, 226 dp, the larger
 * Galaxy Watch 6 in the list of Wear OS devices that the screenshot tests of
 * the Wear OS documentation draw on
 * (developer.android.com/training/wearables/compose/screen-size), above the
 * 225 dp where that page and Material 3 take a screen as large. Rows, lines
 * at a side and round buttons are fitted into a wider circle there.
 */
@Config(sdk = [ROBOLECTRIC_SDK], qualifiers = "w226dp-h226dp-small-notlong-round-watch-340dpi-keyshidden-nonav")
class RenderTreeScreenshotLargeRoundTest : RenderTreeScreenshotTest("large-round") {

  /** The large round qualifier reaches Compose: 226 dp wide and round. */
  @Test
  fun theLargeRoundQualifierReachesCompose() {
    var width: Int? = null
    var round: Boolean? = null
    compose.setContent {
      width = LocalConfiguration.current.screenWidthDp
      round = LocalConfiguration.current.isScreenRound
    }
    compose.runOnIdle {
      assertEquals(226, width)
      assertEquals(true, round)
    }
  }
}

/**
 * The one-handed gesture on a 192 dp round watch. The library registers each
 * gesture with its manager, which hands it to the system on Wear OS 7; the JVM
 * has no such system, so [GestureRecorder] takes the manager's place and runs
 * what the library would run. What a watch makes of a pinch is not covered.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [ROBOLECTRIC_SDK], qualifiers = "w192dp-h192dp-small-notlong-round-watch-xhdpi-keyshidden-nonav")
class RenderTreeScreenshotGestureTest {

  @get:Rule
  val compose = createComposeRule()

  private val gestures = GestureRecorder()

  /** The handler id and the render id of each action sent to the script. */
  private val sent = mutableListOf<Pair<String, Int?>>()

  private fun show(vararg payloads: String): RenderModel {
    val model = RenderModel()
    model.onAction = { handler, _, renderId -> sent += handler to renderId }
    payloads.forEach { model.update(RenderPayload.parse(it)!!) }
    compose.setContent {
      gestures.scope = rememberCoroutineScope()
      CompositionLocalProvider(gestures.provided) {
        Watch(1f, LayoutDirection.Ltr) { RenderTreeScreen(model) }
      }
    }
    compose.waitForIdle()
    return model
  }

  private fun pinch() {
    compose.runOnIdle { gestures.run() }
    compose.waitForIdle()
  }

  /** A render of the screen at [depth]. */
  private fun page(renderId: Int, body: String, depth: Int = 0): String =
    """{"version": 1, "canGoBack": ${depth > 0}, "renderId": $renderId, "depth": $depth, "screen": {"body": [$body]}}"""

  private fun go(handler: String, extra: String = ""): String =
    """{"type": "button", "label": "Go", "onTap": "$handler", "primaryAction": true$extra}"""

  @Test
  fun thePrimaryActionAnswersInEveryFormOfTheButton() {
    val other = """{"type": "button", "label": "Other", "onTap": "h0"}"""
    val model = show(page(1, go("h1") + "," + other))
    assertEquals(listOf("Go"), gestures.answering())
    pinch()
    compose.runOnIdle {
      model.update(RenderPayload.parse(page(2, go("h2", """, "icon": "play", "iconOnly": true""") + "," + other))!!)
    }
    assertEquals(listOf("Go"), gestures.answering())
    pinch()
    compose.runOnIdle {
      model.update(RenderPayload.parse(page(3, """{"type": "row", "body": [${go("h3")}, $other]}"""))!!)
    }
    assertEquals(listOf("Go"), gestures.answering())
    pinch()
    assertEquals(listOf("h1" to 1, "h2" to 2, "h3" to 3), sent)
  }

  /** The button stays and its handler changes with the next render: the gesture runs the one on the screen. */
  @Test
  fun theGestureRunsTheHandlerOfTheScreenAsItIsDrawn() {
    val model = show(page(1, go("h1", """, "key": "go"""")))
    compose.runOnIdle { model.update(RenderPayload.parse(page(2, go("h7", """, "key": "go"""")))!!) }
    pinch()
    assertEquals(listOf("h7" to 2), sent)
  }

  /** The primary-action button asks for its hint when the gesture is available; no other control has one. */
  @Test
  fun thePrimaryActionShowsTheGestureHintWhenTheGestureIsAvailable() {
    show(page(1, go("h1") + """, {"type": "button", "label": "Other", "onTap": "h0"}"""))
    assertEquals(listOf(gestures.configurationOf("Go")), gestures.indicators.distinct())
    assertTrue(gestures.hintsAsked.isEmpty())
    compose.runOnIdle { gestures.available() }
    compose.waitForIdle()
    assertEquals(listOf(gestures.configurationOf("Go")), gestures.hintsAsked.distinct())
    assertTrue("the hint presses nothing", sent.isEmpty())
  }

  @Test
  fun aScreenThatFitsWithoutAPrimaryActionLeavesTheGestureAlone() {
    show(page(1, """{"type": "button", "label": "Other", "onTap": "h1"}"""))
    assertEquals(emptyList<String?>(), gestures.answering())
  }

  /** Without a primary action the gesture scrolls a longer screen, and nothing reaches the script. */
  @Test
  fun aLongScreenWithoutAPrimaryActionScrolls() {
    show(page(1, (1..12).joinToString(",") { """{"type": "text", "value": "Line $it"}""" }))
    compose.onNodeWithText("Line 1").assertIsDisplayed()
    assertEquals(listOf<String?>(null), gestures.answering())
    repeat(2) { pinch() }
    assertFalse(isOnScreen("Line 1"))
    assertTrue(sent.isEmpty())
    assertTrue("the list has no hint of its own", gestures.indicators.isEmpty())
  }

  /** Whether the middle of the node with [text] is on the screen. */
  private fun isOnScreen(text: String): Boolean {
    val node = compose.onAllNodesWithText(text).fetchSemanticsNodes().singleOrNull() ?: return false
    val height = compose.onRoot().fetchSemanticsNode().size.height
    return node.positionInRoot.y + node.size.height / 2f in 0f..height.toFloat()
  }

  /** The list scrolls until the button is on the screen; only then does the gesture press it. */
  @Test
  fun aButtonBelowTheScreenIsScrolledToBeforeItIsPressed() {
    val rows = (1..8).joinToString(",") { """{"type": "text", "value": "Line $it"}""" }
    show(page(1, rows + "," + go("h1")))
    var scrolls = 0
    while (sent.isEmpty() && scrolls < 10) {
      val seen = isOnScreen("Go")
      pinch()
      assertEquals("pressed only while it is on the screen", seen, sent.isNotEmpty())
      if (!seen) scrolls++
    }
    assertTrue("the first gesture scrolls", scrolls > 0)
    assertEquals(listOf("h1" to 1), sent)
  }

  @Test
  fun aDimmedScreenAndAnOpenSurfaceDoNotAnswer() {
    val model = show(page(1, go("h1") + """, {"type": "picker", "key": "sport", "label": "Sport", "value": "run",
      "options": [{"id": "run", "label": "Run"}, {"id": "row", "label": "Row"}], "onChange": "h2"}"""))
    assertEquals(listOf("Go"), gestures.answering())
    compose.runOnIdle { model.dimmed.value = WearDimmed(burnIn = false, lowBit = false) }
    compose.waitForIdle()
    assertEquals(emptyList<String?>(), gestures.answering())
    compose.runOnIdle { model.dimmed.value = null }
    compose.waitForIdle()
    assertEquals(listOf("Go"), gestures.answering())
    compose.runOnIdle { model.openSurface(listOf("k:sport")) }
    compose.waitForIdle()
    assertEquals(emptyList<String?>(), gestures.answering())
    compose.runOnIdle { model.closeSurface() }
    compose.waitForIdle()
    assertEquals(listOf("Go"), gestures.answering())
  }

  /** A back swipe held half way draws the screen below too, and only the one on top answers. */
  @Test
  fun theScreenBelowABackSwipeDoesNotAnswer() {
    show(
      page(1, """{"type": "text", "value": "Below"},""" + go("h1")),
      page(2, """{"type": "text", "value": "Above"},""" + go("h2"), depth = 1),
    )
    compose.onRoot().performTouchInput {
      down(Offset(2f, centerY))
      repeat(8) { moveBy(Offset(width / 16f, 0f)) }
    }
    compose.waitForIdle()
    compose.onNodeWithText("Below").assertExists()
    // Not registered at all, whatever the library takes for the active screen.
    assertEquals(1, gestures.labels().count { it == "Go" })
    assertEquals(listOf("Go"), gestures.answering())
    pinch()
    assertEquals(listOf("h2" to 2), sent)
  }
}

/**
 * Stands in for the gesture manager of Compose for Wear OS: it keeps what is
 * registered and runs the registrations of the highest priority whose screen
 * is active, the rule of the library's own manager. The manager is internal to
 * the library, so it is reached by reflection; a release that moves it fails
 * here.
 */
private class GestureRecorder {
  private class Registered(
    val configuration: OneHandedGestureConfiguration,
    val label: String?,
    val available: () -> Unit,
    val run: suspend (Offset) -> Unit,
    val isActive: () -> Boolean,
  )

  private val registered = mutableListOf<Registered>()
  var scope: CoroutineScope? = null

  /** The configurations that a gesture hint was registered for, and those whose hint was asked to show. */
  val indicators = mutableListOf<OneHandedGestureConfiguration>()
  val hintsAsked = mutableListOf<OneHandedGestureConfiguration>()

  @Suppress("UNCHECKED_CAST")
  val provided: ProvidedValue<*> = run {
    val library = "androidx.wear.compose.material3.onehandedgesture.OneHandedGestureManager"
    val type = Class.forName(library)
    val local = Class.forName(library + "Kt").getMethod("getLocalOneHandedGestureManager").invoke(null)
      as ProvidableCompositionLocal<Any>
    local provides Proxy.newProxyInstance(type.classLoader, arrayOf(type)) { self, method, args ->
      when (method.name) {
        "registerGesture" -> registered += Registered(
          args[2] as OneHandedGestureConfiguration,
          args[4] as String?,
          args[5] as () -> Unit,
          args[6] as suspend (Offset) -> Unit,
          args[7] as () -> Boolean,
        )
        "updateGesture" -> {
          val at = registered.indexOfFirst { it.configuration == args[1] }
          registered[at] = Registered(
            args[2] as OneHandedGestureConfiguration,
            args[4] as String?,
            args[5] as () -> Unit,
            args[6] as suspend (Offset) -> Unit,
            registered[at].isActive,
          )
        }
        // The name carries the suffix that Kotlin adds for an inline class parameter.
        "registerGestureIndicator-SxA4cEA" -> indicators += args[0] as OneHandedGestureConfiguration
        "getRegisteredGestureIndicator" -> hintsAsked += args[0] as OneHandedGestureConfiguration
        "unregisterGesture" -> registered.removeAll { it.configuration == args[1] }
        "hashCode" -> return@newProxyInstance System.identityHashCode(self)
        "equals" -> return@newProxyInstance self === args[0]
      }
      null
    }
  }

  private fun next(): List<Registered> {
    val active = registered.filter { it.isActive() && it.configuration.action == OneHandedGestureAction.Primary }
    val clickable = active.filter { it.configuration.priority == OneHandedGesturePriority.Clickable }
    return clickable.ifEmpty { active }
  }

  /** The configuration that the gesture with [label] was registered with. */
  fun configurationOf(label: String): OneHandedGestureConfiguration =
    registered.single { it.label == label }.configuration

  /** Tells what the next gesture runs that the gesture is available, as the system does. */
  fun available() = next().forEach { it.available() }

  /** The labels of everything registered, also on a screen that is not active. */
  fun labels(): List<String?> = registered.map { it.label }

  /** The labels of what the next gesture runs; null for the list, which has none. */
  fun answering(): List<String?> = next().map { it.label }

  fun run() = next().forEach { scope!!.launch { it.run(Offset.Zero) } }
}


/**
 * The API level the tests run on. Robolectric downloads its Android runtime
 * for the level on the first run: 151 MB for API 34, 207 MB for API 35.
 */
private const val ROBOLECTRIC_SDK = 34

/** A large font scale: the larger of the two that the screenshot sample of the Wear OS documentation draws. */
private const val LARGE_FONT_SCALE = 1.24f

/**
 * The window of the watch: black, as the shell's theme draws it, and cut to
 * a circle on a round screen, so the image shows what the screen shows. The
 * time at the top of the screen is fixed. The font scale and the layout
 * direction are the ones the system gives Compose from its settings and the
 * language (LocalDensity, LocalLayoutDirection).
 */
@Composable
private fun Watch(fontScale: Float, direction: LayoutDirection, content: @Composable () -> Unit) {
  val round = LocalConfiguration.current.isScreenRound
  val density = LocalDensity.current.density
  CompositionLocalProvider(
    LocalWearTimeSource provides FixedTime,
    LocalDensity provides Density(density, fontScale),
    LocalLayoutDirection provides direction,
  ) {
    // Black outside the circle as well: the image shows no frame of its own.
    Box(Modifier.fillMaxSize().background(Color.Black)) {
      Box(
        Modifier.fillMaxSize()
          .then(if (round) Modifier.clip(CircleShape) else Modifier)
          .background(Color.Black),
      ) { content() }
    }
  }
}

/** A clock that always reads 10:08. */
private object FixedTime : TimeSource {
  @Composable
  override fun currentTime(): String = "10:08"
}

/** A payload of the screen at depth 0 with [body], the nodes as JSON. */
private fun screen(title: String?, body: String): String =
  """{"version": 1, "canGoBack": false, "renderId": 1, "depth": 0, "screen": {""" +
    (if (title == null) "" else "\"title\": \"$title\", ") + "\"body\": [$body]}}"

/** A screen with a progress ring at [value] and nothing else. */
private fun ring(value: Double): String =
  screen(null, """{"type": "progressRing", "value": $value, "color": "positive"}""")

/** The progress ring of [ring]. */
private val RING = SemanticsMatcher.keyIsDefined(SemanticsProperties.ProgressBarRangeInfo)

/** A screen with a metric of laps at [value] with the motion hint, keyed when [key]. */
private fun laps(value: String, key: Boolean): String = screen(
  null,
  """{"type": "metric", ${if (key) "\"key\": \"laps\", " else ""}"label": "Laps", "value": "$value", "animate": "value"}""",
)

/** The metric of [laps], its label, value and unit read as one item. */
private val LAPS = hasText("LAPS", substring = true)

/** The screen's title and texts in each role. */
private val TEXT = screen(
  "Run",
  """
  {"type": "text", "value": "Morning run", "role": "title"},
  {"type": "text", "value": "Five laps of the park", "color": "muted"},
  {"type": "text", "value": "Updated at 7:05", "role": "caption", "color": "warning"}
  """,
)

/** A metric with a unit and a large icon. */
private val METRIC_ICON = screen(
  null,
  """
  {"type": "metric", "label": "Pace", "value": "5:26", "unit": "/km", "color": "accent"},
  {"type": "icon", "name": "heart", "color": "critical", "size": "large"}
  """,
)

/** Buttons in each role, with and without a glyph. */
private val BUTTONS = screen(
  null,
  """
  {"type": "button", "label": "Start", "icon": "play", "role": "primary", "onTap": "h1"},
  {"type": "button", "label": "Settings", "onTap": "h2"},
  {"type": "button", "label": "End workout", "icon": "stop", "role": "destructive", "onTap": "h3"}
  """,
)

/** A toggle in each state. */
private val TOGGLES = screen(
  "Alerts",
  """
  {"type": "toggle", "label": "Vibrate", "value": true, "onChange": "h1"},
  {"type": "toggle", "label": "Sound", "value": false, "onChange": "h2"}
  """,
)

/** A slider under the screen's title. */
private val SLIDER = screen(
  "Sound",
  """
  {"type": "slider", "value": 0.4, "min": 0, "max": 1, "step": 0.1, "label": "Volume", "onChange": "h1"}
  """,
)

/** A stepper under the screen's title. */
private val STEPPER = screen(
  "Strength",
  """
  {"type": "stepper", "value": 3, "min": 0, "max": 10, "step": 1, "label": "Sets", "unit": "reps", "onChange": "h1"}
  """,
)

/** A run of chips, one of them selected, under a section header. */
private val CHIPS = screen(
  null,
  """
  {"type": "sectionHeader", "label": "Sport"},
  {"type": "chip", "label": "Run", "selected": true, "icon": "heart", "onTap": "h1"},
  {"type": "chip", "label": "Swim", "onTap": "h2"},
  {"type": "chip", "label": "Row", "onTap": "h3"}
  """,
)

/** A list with glyphs and detail lines. */
private val LIST = screen(
  "Workouts",
  """
  {"type": "list", "items": [
    {"id": "a", "label": "Outdoor run", "detail": "5.2 km", "icon": "home"},
    {"id": "b", "label": "Intervals", "detail": "8 laps", "icon": "timer"}
  ], "onSelect": "h1"}
  """,
)

/** A list longer than the screen, under the screen's title. */
private val LONG_LIST = screen(
  "Workouts",
  """
  {"type": "list", "items": [
    {"id": "a", "label": "Outdoor run", "detail": "5.2 km", "icon": "home"},
    {"id": "b", "label": "Intervals", "detail": "8 laps", "icon": "timer"},
    {"id": "c", "label": "Swim", "detail": "1.5 km"},
    {"id": "d", "label": "Row", "detail": "20 min"}
  ], "onSelect": "h1"}
  """,
)

/** A card with a metric and a progress ring. */
private val CARD = screen(
  null,
  """
  {"type": "card", "body": [
    {"type": "metric", "label": "Heart", "value": "148", "unit": "bpm", "color": "critical"},
    {"type": "progressRing", "value": 0.65, "label": "65%", "color": "positive"}
  ]}
  """,
)

/** A stack aligned to the start, a divider and a spacer. */
private val STACK = screen(
  null,
  """
  {"type": "stack", "align": "start", "gap": "small", "body": [
    {"type": "text", "value": "Night Drive", "role": "title"},
    {"type": "text", "value": "The Lanterns", "role": "caption", "color": "muted"}
  ]},
  {"type": "divider"},
  {"type": "spacer"},
  {"type": "text", "value": "Up next"}
  """,
)

/** Rows: two metrics, three round buttons, and a label and a value at the two ends. */
private val ROWS = screen(
  null,
  """
  {"type": "row", "body": [
    {"type": "metric", "label": "Pace", "value": "5:26", "unit": "/km", "color": "accent"},
    {"type": "metric", "label": "Heart", "value": "148", "unit": "bpm", "color": "critical"}
  ]},
  {"type": "row", "key": "transport", "body": [
    {"type": "button", "key": "prev", "label": "Previous", "icon": "chevron-left", "iconOnly": true, "onTap": "h1"},
    {"type": "button", "key": "play", "label": "Play", "icon": "play", "iconOnly": true, "role": "primary", "onTap": "h2"},
    {"type": "button", "key": "next", "label": "Next", "icon": "chevron-right", "iconOnly": true, "onTap": "h3"}
  ]},
  {"type": "row", "arrange": "start", "body": [
    {"type": "text", "value": "Distance", "color": "muted"},
    {"type": "spacer"},
    {"type": "text", "value": "5.2 km"}
  ]}
  """,
)

/** The fields of a picker and of a picker group, which open their surfaces. */
private val PICKERS = screen(
  null,
  """
  {"type": "picker", "key": "sport", "label": "Sport", "options": [
    {"id": "run", "label": "Run"},
    {"id": "swim", "label": "Swim"},
    {"id": "row", "label": "Row"}
  ], "value": "swim", "onChange": "k:sport#onChange"},
  {"type": "pickerGroup", "key": "time", "label": "Duration", "separator": ":", "body": [
    {"type": "picker", "key": "m", "label": "Minutes", "min": 0, "max": 59, "minDigits": 2, "value": "25", "onChange": "k:time/m#onChange"},
    {"type": "picker", "key": "s", "label": "Seconds", "min": 0, "max": 59, "minDigits": 2, "value": "0", "onChange": "k:time/s#onChange"}
  ]}
  """,
)

/** An input filled, one empty with its placeholder, and one without a label. */
private val INPUTS = screen(
  null,
  """
  {"type": "input", "key": "note", "label": "Note", "placeholder": "Add a note", "value": "Easy pace, then strides", "onChange": "k:note#onChange"},
  {"type": "input", "key": "route", "label": "Route", "placeholder": "Name the route", "value": "", "onChange": "k:route#onChange"},
  {"type": "input", "key": "tag", "placeholder": "Add a tag", "value": "", "onChange": "k:tag#onChange"}
  """,
)

/** Inputs on a right-to-left screen: a Hebrew label and value, a Hebrew placeholder, an English value. */
private val RTL_INPUTS = screen(
  null,
  """
  {"type": "input", "key": "note", "label": "\u05d4\u05e2\u05e8\u05d4", "value": "\u05e7\u05e6\u05d1 \u05e7\u05dc", "onChange": "k:note#onChange"},
  {"type": "input", "key": "route", "label": "\u05de\u05e1\u05dc\u05d5\u05dc", "placeholder": "\u05e9\u05dd \u05d4\u05de\u05e1\u05dc\u05d5\u05dc", "value": "", "onChange": "k:route#onChange"},
  {"type": "input", "key": "tag", "label": "\u05ea\u05d2", "value": "Tempo run", "onChange": "k:tag#onChange"}
  """,
)

/**
 * What the shell draws where it cannot draw a node: a node of an unknown
 * type, an image that is not in the app's assets, an unknown icon.
 */
private val FALLBACKS = screen(
  null,
  """
  {"type": "somethingNew"},
  {"type": "image", "src": "assets/route.png", "alt": "Route", "height": 80},
  {"type": "icon", "name": "no-such-icon"}
  """,
)

/** A workout screen with a placeholder and a hidden node. */
private val DIMMED = screen(
  null,
  """
  {"type": "metric", "label": "Heart", "value": "148", "unit": "bpm", "color": "critical", "dimmed": "placeholder"},
  {"type": "button", "label": "Pause", "icon": "pause", "role": "primary", "onTap": "h1"},
  {"type": "toggle", "label": "Alerts", "value": true, "onChange": "h2", "dimmed": "hide"}
  """,
)

/** Texts in each direction on a right-to-left screen: a Hebrew title, caption and button, and English text. */
private val RTL_TEXT = screen(
  "ריצה",
  """
  {"type": "text", "value": "Morning run"},
  {"type": "stack", "align": "start", "body": [
    {"type": "text", "value": "מרחק", "role": "caption", "color": "muted"},
    {"type": "text", "value": "5.2 km"}
  ]},
  {"type": "button", "label": "התחל", "icon": "play", "role": "primary", "onTap": "h1"}
  """,
)

/**
 * In a stack aligned to the start, an English text of two lines and one of
 * four: on a right-to-left screen the two lines align right, with the
 * layout, and the paragraph aligns left, by its own language.
 */
private val ENGLISH_PARAGRAPH = screen(
  "ריצה",
  """
  {"type": "stack", "align": "start", "body": [
    {"type": "text", "value": "Morning run in the city park", "color": "muted"},
    {"type": "text", "value": "Five laps of the park before work, then a slow mile home along the river."}
  ]}
  """,
)

/**
 * In a stack aligned to the start, a Hebrew text of two lines and one of
 * four: on a left-to-right screen the two lines align left, with the layout,
 * and the paragraph aligns right, by its own language.
 */
private val HEBREW_PARAGRAPH = screen(
  "Run",
  """
  {"type": "stack", "align": "start", "body": [
    {"type": "text", "value": "ריצת בוקר ארוכה בפארק העירוני", "color": "muted"},
    {"type": "text", "value": "חמש הקפות בפארק לפני העבודה, ואחר כך קילומטר איטי הביתה לאורך הנהר."}
  ]}
  """,
)
