package wearjs.shell

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The straight scroll indicator of a square screen (RenderModel.kt): where its
 * thumb is and how much of the track it covers, read from the visible part of
 * the list as the curved indicator of a round screen reads it, and the parts
 * of the bar.
 */
class WearScrollIndicatorTest {

  /** A list of [total] items in a 384 px viewport, 42 px of padding before and after it. */
  private fun window(
    total: Int,
    first: Int,
    firstTop: Double,
    firstSize: Double,
    last: Int,
    lastTop: Double,
    lastSize: Double,
  ) = ScrollWindow(total, 384.0, first, firstTop, firstSize, last, lastTop, lastSize, 42.0, 42.0)

  @Test
  fun theThumbIsAtTheTopAtTheStartOfTheList() {
    // Item 0 starts at the viewport's top with the padding before it; item 3
    // shows 42 of its 80 px at the bottom.
    val start = window(10, 0, -150.0, 80.0, 3, 150.0, 80.0)
    assertEquals(0.0, start.firstFraction, 1e-9)
    assertEquals(3.525, start.lastFraction, 1e-9)
    assertEquals(0.0, scrollThumbPosition(start), 1e-9)
    assertEquals(0.3525, scrollThumbSize(start), 1e-9)
  }

  @Test
  fun aListFitsWhileItsItemsAndThePaddingAboveThemAreNoTallerThanTheViewport() {
    // Two items, 300 px from the first one's top to the last one's bottom.
    val short = window(2, 0, -150.0, 80.0, 1, 70.0, 80.0)
    assertTrue(short.fits(84.0))
    assertFalse(short.fits(85.0))
    // Scrolled, the same list still fits.
    assertTrue(window(2, 0, -190.0, 80.0, 1, 30.0, 80.0).fits(84.0))
    // An item out of view at either end.
    assertFalse(window(3, 0, -150.0, 80.0, 1, 70.0, 80.0).fits(0.0))
    assertFalse(window(3, 1, -150.0, 80.0, 2, 70.0, 80.0).fits(0.0))
  }

  @Test
  fun theThumbIsAtTheBottomAtTheEndOfTheList() {
    // The last item ends with the padding after it at the viewport's bottom;
    // 38 of item 6's 80 px are above the viewport.
    val end = window(10, 6, -230.0, 80.0, 9, 100.0, 50.0)
    assertEquals(6.475, end.firstFraction, 1e-9)
    assertEquals(10.0, end.lastFraction, 1e-9)
    assertEquals(1.0, scrollThumbPosition(end), 1e-9)
    assertEquals(0.3525, scrollThumbSize(end), 1e-9)
  }

  @Test
  fun theThumbIsBetweenInTheMiddle() {
    // Half of item 2 above the viewport, half of item 5 in it.
    val middle = window(10, 2, -232.0, 80.0, 5, 152.0, 80.0)
    assertEquals(2.5, middle.firstFraction, 1e-9)
    assertEquals(5.5, middle.lastFraction, 1e-9)
    assertEquals(2.5 / 7, scrollThumbPosition(middle), 1e-9)
    assertEquals(0.3, scrollThumbSize(middle), 1e-9)
  }

  @Test
  fun theThumbCoversThreeToSevenTenthsOfTheTrack() {
    // Two items, both whole: all of the list is visible.
    assertEquals(SCROLL_THUMB_MAX, scrollThumbSize(window(2, 0, -100.0, 50.0, 1, 0.0, 50.0)), 1e-9)
    // A hundred items, three and a half of them visible.
    assertEquals(SCROLL_THUMB_MIN, scrollThumbSize(window(100, 40, -192.0, 100.0, 43, 142.0, 100.0)), 1e-9)
  }

  @Test
  fun anItemWhollyInsideTheViewportCountsAsWhole() {
    // The last item ends 100 px above the viewport's bottom: it counts as 1, not more.
    assertEquals(4.0, window(10, 0, -150.0, 80.0, 3, 12.0, 80.0).lastFraction, 1e-9)
  }

  @Test
  fun theBarIsATrackAndAThumbAGapApart() {
    // 58 dp in all: a 50 dp track and a gap of 8 dp (a 5 dp width and 3 dp).
    val top = straightBar(58.0, 8.0, 0.0, 0.3)
    assertEquals(BarPart(0.0, 0.0, false, 0.0), top[0])
    assertEquals(4.0, top[1].from, 1e-9)
    assertEquals(13.4, top[1].to, 1e-9)
    assertEquals(true, top[1].thumb)
    assertEquals(21.4, top[2].from, 1e-9)
    assertEquals(54.0, top[2].to, 1e-9)
    // At the end of the list the thumb is at the bottom.
    val bottom = straightBar(58.0, 8.0, 1.0, 0.3)
    assertEquals(4.0, bottom[0].from, 1e-9)
    assertEquals(36.6, bottom[0].to, 1e-9)
    assertEquals(44.6, bottom[1].from, 1e-9)
    assertEquals(54.0, bottom[1].to, 1e-9)
    assertEquals(0.0, bottom[2].strength, 1e-9)
  }

  @Test
  fun aTrackShorterThanTheGapIsADot() {
    val bar = straightBar(58.0, 8.0, 0.05, 0.3)
    assertEquals(1.015, bar[0].from, 1e-9)
    assertEquals(bar[0].from, bar[0].to, 1e-9)
    assertEquals(2.03 / 8, bar[0].strength, 1e-9)
    assertEquals(1.0, bar[1].strength, 1e-9)
  }
}
