package wearjs.shell

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The always-on display on the JVM: the renders the model draws while
 * dimmed, what a resume tells the script, and which renders may draw their
 * changes with motion.
 */
class WearDisplayTest {
  // Payloads that differ in their render id: the model's state keeps a value equal to the one it holds.
  private fun payload(renderId: Int): RenderPayload =
    RenderPayload.parse("""{"version": 1, "canGoBack": false, "renderId": $renderId, "depth": 0, "screen": {"body": []}}""")!!

  private val first = payload(1)
  private val second = payload(2)
  private val third = payload(3)
  private val dimmed = WearDimmed(burnIn = false, lowBit = false)

  private fun at(depth: Int, renderId: Int): RenderPayload = RenderPayload.parse(
    """{"version": 1, "canGoBack": ${depth > 0}, "renderId": $renderId, "depth": $depth, "screen": {"body": []}}""",
  )!!

  /**
   * A render moves ([RenderModel.moves]) when it redraws the screen drawn
   * before it, at the same depth; the first render, a push, a pop, and the
   * render after an action that carries a control's value draw at once.
   */
  @Test
  fun aRenderMovesOnlyWhenItRedrawsTheSameScreenWithoutAControlsChange() {
    val model = RenderModel()
    model.update(at(0, 1))
    assertFalse(model.moves.value)
    model.update(at(0, 2))
    assertTrue(model.moves.value)
    model.update(at(1, 3))
    assertFalse(model.moves.value)
    model.update(at(1, 4))
    assertTrue(model.moves.value)
    model.send("__back")
    model.update(at(0, 5))
    assertFalse(model.moves.value)
    // A control's value, then a tap without one.
    model.send("k:volume#onChange", "4", 5)
    model.update(at(0, 6))
    assertFalse(model.moves.value)
    model.send("k:start#onTap", null, 6)
    model.update(at(0, 7))
    assertTrue(model.moves.value)
    // A chip's tap is a control's change.
    model.send("k:chip#onTap", null, 7, echoes = true)
    model.update(at(0, 8))
    assertFalse(model.moves.value)
    model.update(at(0, 9))
    assertTrue(model.moves.value)
  }

  @Test
  fun drawsTheFirstRenderAtOnceOnADimmedScreen() {
    val model = RenderModel()
    model.dimmed.value = dimmed
    model.update(first)
    assertSame(first, model.payload.value)
  }

  @Test
  fun drawsTheRendersOfTheDimmingAndHoldsTheLaterOnesUntilTheUpdate() {
    val model = RenderModel()
    model.update(first)
    // enterDimmed: the renders of onDim and onPause are drawn at once.
    model.dimmed.value = dimmed
    val generation = model.passRenders()
    model.update(second)
    assertSame(second, model.payload.value)
    model.holdRenders(generation)
    // Later renders wait for the ambient update; the latest one is drawn.
    model.update(third)
    model.update(first)
    assertSame(second, model.payload.value)
    model.drawHeld()
    assertSame(first, model.payload.value)
    // Nothing held: the update draws nothing new.
    model.drawHeld()
    assertSame(first, model.payload.value)
  }

  @Test
  fun anAmbientUpdateBeforeTheRenderOfOnDimDoesNotHoldIt() {
    val model = RenderModel()
    model.update(first)
    model.dimmed.value = dimmed
    val generation = model.passRenders()
    model.drawHeld()
    model.update(second)
    assertSame(second, model.payload.value)
    model.holdRenders(generation)
    model.update(third)
    assertSame(second, model.payload.value)
  }

  @Test
  fun theHoldOfAnEarlierDimmingLeavesALaterOnePassing() {
    val model = RenderModel()
    model.update(first)
    model.dimmed.value = dimmed
    val earlier = model.passRenders()
    // The screen is on again and dims again before the earlier hold reaches the main thread.
    model.dimmed.value = null
    model.drawHeld()
    model.dimmed.value = dimmed
    val later = model.passRenders()
    model.holdRenders(earlier)
    model.update(second)
    assertSame(second, model.payload.value)
    model.holdRenders(later)
    model.update(third)
    assertSame(second, model.payload.value)
  }

  @Test
  fun drawsTheHeldRenderWhenTheScreenIsOnAgain() {
    val model = RenderModel()
    model.update(first)
    model.dimmed.value = dimmed
    model.update(second)
    assertSame(first, model.payload.value)
    // exitDimmed: the screen is on, the held render is drawn, and later ones at once.
    model.dimmed.value = null
    model.drawHeld()
    assertSame(second, model.payload.value)
    model.update(third)
    assertSame(third, model.payload.value)
  }

  @Test
  fun forgetsTheHeldRenderOfAScriptThatIsGone() {
    val model = RenderModel()
    model.update(first)
    model.dimmed.value = dimmed
    model.update(second)
    // A reload or the end of the activity: the old script's render is not drawn.
    model.forgetHeld()
    model.drawHeld()
    assertSame(first, model.payload.value)
  }

  @Test
  fun aResumeWakesAScreenTheSystemNoLongerDims() {
    assertEquals(WearResumeStep.ACTIVE, wearResumeStep(dimmed = false, systemDimmed = false, systemAmbient = false))
    assertEquals(WearResumeStep.ACTIVE, wearResumeStep(dimmed = false, systemDimmed = false, systemAmbient = null))
    // Dimmed by the system, no onExitAmbient came (the activity stopped meanwhile), not ambient now.
    assertEquals(WearResumeStep.WAKE, wearResumeStep(dimmed = true, systemDimmed = true, systemAmbient = false))
    // Still ambient: the screen stays dimmed and the phase inactive.
    assertEquals(WearResumeStep.STAY_DIMMED, wearResumeStep(dimmed = true, systemDimmed = true, systemAmbient = true))
    // Dimmed by the development channel: only the channel turns it on again.
    assertEquals(WearResumeStep.STAY_DIMMED, wearResumeStep(dimmed = true, systemDimmed = false, systemAmbient = false))
    assertEquals(WearResumeStep.STAY_DIMMED, wearResumeStep(dimmed = true, systemDimmed = false, systemAmbient = null))
  }

  @Test
  fun observesAmbientModeWithTheAlwaysOnDisplayOrOnWearOs6AtTarget36() {
    // display.alwaysOn on: on every watch and target level.
    assertTrue(wearObservesAmbient(alwaysOn = true, deviceSdk = 30, targetSdk = 35))
    assertTrue(wearObservesAmbient(alwaysOn = true, deviceSdk = 36, targetSdk = 35))
    // Off: a Wear OS 6 watch keeps an app that targets API 36 visible while dimmed.
    assertTrue(wearObservesAmbient(alwaysOn = false, deviceSdk = 36, targetSdk = 36))
    assertTrue(wearObservesAmbient(alwaysOn = false, deviceSdk = 37, targetSdk = 37))
    // Off on an earlier watch, or for an app that targets API 35: an observer would turn the always-on display on.
    assertFalse(wearObservesAmbient(alwaysOn = false, deviceSdk = 35, targetSdk = 36))
    assertFalse(wearObservesAmbient(alwaysOn = false, deviceSdk = 36, targetSdk = 35))
    assertFalse(wearObservesAmbient(alwaysOn = false, deviceSdk = 30, targetSdk = 36))
  }
}
