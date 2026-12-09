package wearjs.shell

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
  private val text = "{\"v\":1,\"state\":{\"n\":1},\"stack\":[{\"screenId\":\"home\",\"params\":{}}],\"maxAgeSeconds\":600}"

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
    for (bad in listOf("", "not json", "{}", "[]", "{\"v\":2}", "{\"v\":1,\"savedAt\":\"x\"}")) {
      assertNull(bad, WearSnapshot.accept(bad, now, "1.0.0", "3"))
    }
    val wrongLayout = envelope().replace("\"v\":1", "\"v\":9")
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

  /**
   * The shared table (`scrollPositions` in render-tree-cases.ts), which the
   * watchOS shell's WearSnapshotTests reads too: a bad entry is unknown on its
   * own and the other levels are kept; a field that is not a list gives no
   * positions. The snapshot is kept either way.
   */
  @Test
  fun malformedPositionsAreIgnoredWithoutLosingTheSnapshot() {
    val table = org.json.JSONArray(RenderTreeCases.scrollPositions)
    assertTrue(table.length() > 5)
    for (index in 0 until table.length()) {
      val row = table.getJSONObject(index)
      val name = row.getString("name")
      val field = row.get("wearos")
      val file = org.json.JSONObject(envelope()).put("scroll", field).toString()
      val restored = WearSnapshot.acceptRestored(file, now, "1.0.0", "3")!!
      assertEquals(name, text, restored.snapshot)
      if (row.isNull("known")) {
        assertEquals(name, emptyList<ScrollPosition?>(), restored.scroll)
        continue
      }
      val known = row.getJSONArray("known")
      val written = field as org.json.JSONArray
      assertEquals(name, known.length(), written.length())
      val expected = (0 until known.length()).map { level ->
        if (known.getBoolean(level)) written.getJSONArray(level).let { ScrollPosition(it.getInt(0), it.getInt(1)) } else null
      }
      assertEquals(name, expected, restored.scroll)
    }
    // The offset is Wear OS's own: a fraction or an offset beyond the limit is unknown.
    for (bad in listOf("[[1,0.5],[2,0]]", "[[1,99999999],[2,0]]")) {
      val file = org.json.JSONObject(envelope()).put("scroll", org.json.JSONArray(bad)).toString()
      assertEquals(bad, listOf(null, ScrollPosition(2, 0)), WearSnapshot.acceptRestored(file, now, "1.0.0", "3")!!.scroll)
    }
    val tooMany = org.json.JSONObject(envelope()).put("scroll", org.json.JSONArray(List(WearSnapshot.MAX_SCROLL_LEVELS + 1) { listOf(1, 0) })).toString()
    assertEquals(emptyList<ScrollPosition?>(), WearSnapshot.acceptRestored(tooMany, now, "1.0.0", "3")!!.scroll)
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
}
