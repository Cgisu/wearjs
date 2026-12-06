package wearjs.shell

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The fit of a row's children into the width a round screen leaves at their
 * place (roundRoom, roomHeight, fitLine in RenderModel.kt). The watchOS shell
 * has no counterpart: an Apple Watch screen is not round.
 */
class WearRoundEdgeTest {

  @Test
  fun roundRoomNarrowsTowardTheTopAndTheBottom() {
    // A 192 dp round screen: at the centre the room is the width of the list's
    // items, 5.2 % of the width in from each side.
    val middle = roundRoom(192.0, 192.0, 96.0)
    assertEquals(9.98, middle.left, 0.01)
    assertEquals(182.02, middle.right, 0.01)
    // A line whose middle is 72 dp below the centre: the chord there is
    // 127 dp; less the margins, 107 dp, around the centre.
    val low = roundRoom(192.0, 192.0, 168.0)
    assertEquals(107.03, low.width, 0.01)
    assertEquals(96.0, (low.left + low.right) / 2, 1e-9)
    // The same distance above the centre gives the same room.
    assertEquals(low, roundRoom(192.0, 192.0, 24.0))
    // Beyond the circle there is no room.
    assertEquals(0.0, roundRoom(192.0, 192.0, 195.0).width, 1e-9)
  }

  @Test
  fun roomHeightIsNearTheOuterEdge() {
    // A 48 dp round button below the centre: its middle.
    assertEquals(144.0, roomHeight(120.0, 168.0, 96.0, 24.0), 1e-9)
    // A block of three lines, 75 dp tall: 24 dp in from its edge farther from the centre.
    assertEquals(146.0, roomHeight(95.0, 170.0, 96.0, 24.0), 1e-9)
    assertEquals(46.0, roomHeight(22.0, 97.0, 96.0, 24.0), 1e-9)
    // A line shorter than twice the inset: its middle.
    assertEquals(30.0, roomHeight(20.0, 40.0, 96.0, 24.0), 1e-9)
  }

  @Test
  fun fitLineGathersARowIntoTheRoom() {
    // Three 48 dp buttons in equal shares of a 172 dp row, 8 dp apart.
    val transport = rowPlan(172.0, 8.0, null, List(3) { RowChild(48.0, false) })!!
      .map { RowSlot(it.x + (it.width - 48.0) / 2, 48.0) }
    assertEquals(listOf(2.0, 62.0, 122.0), transport.map { it.x })
    // In the middle of the screen the row is inside the room and stays.
    assertEquals(EdgeFit(listOf(2.0, 62.0, 122.0), 1.0), fitLine(transport, 8.0, EdgeRoom(0.0, 172.0)))
    // A room of 164 dp: the space beyond the gap shrinks, the cluster spans the room.
    val gathered = fitLine(transport, 8.0, EdgeRoom(4.0, 168.0))
    assertEquals(1.0, gathered.scale, 1e-9)
    assertEquals(listOf(4.0, 62.0, 120.0), gathered.xs.map { Math.round(it * 1e6) / 1e6 })
    // A room narrower than the cluster (160 dp): the cluster is drawn smaller
    // about the room's centre, and the outer buttons end at its edges.
    val small = fitLine(transport, 8.0, EdgeRoom(26.0, 146.0))
    assertEquals(0.75, small.scale, 1e-9)
    assertEquals(26.0, small.xs[0] + 24.0 - 24.0 * small.scale, 1e-9)
    assertEquals(146.0, small.xs[2] + 24.0 + 24.0 * small.scale, 1e-9)
    assertEquals(62.0, small.xs[1], 1e-9)
    // Never below the least scale, also where there is no room.
    assertEquals(EDGE_MIN_SCALE, fitLine(transport, 8.0, EdgeRoom(80.0, 90.0)).scale, 1e-9)
    assertEquals(EDGE_MIN_SCALE, fitLine(transport, 8.0, EdgeRoom(86.0, 86.0)).scale, 1e-9)
  }

  @Test
  fun fitLineMovesATrailingUnitInward() {
    // A label at the start, a spacer, and a value with its unit at the end.
    val pace = rowPlan(172.0, 8.0, "start", listOf(RowChild(40.0, false), RowChild(0.0, true), RowChild(70.0, false)))!!
    val pieces = listOf(pace[0], pace[2])
    assertEquals(102.0, pieces[1].x, 1e-9)
    // The spacer's space gives way: the value ends at the room's end edge.
    val fit = fitLine(pieces, 8.0, EdgeRoom(20.0, 152.0))
    assertEquals(1.0, fit.scale, 1e-9)
    assertEquals(20.0, fit.xs[0], 1e-9)
    assertEquals(152.0, fit.xs[1] + 70.0, 1e-9)
    // One child that fits is moved as a whole, and one too wide is drawn smaller in the middle.
    assertEquals(EdgeFit(listOf(30.0), 1.0), fitLine(listOf(RowSlot(0.0, 100.0)), 0.0, EdgeRoom(30.0, 142.0)))
    val wide = fitLine(listOf(RowSlot(0.0, 160.0)), 0.0, EdgeRoom(30.0, 142.0))
    assertEquals(0.7, wide.scale, 1e-9)
    assertEquals(86.0 - 80.0, wide.xs[0], 1e-9)
  }
}
