package wearjs.shell

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption

/**
 * The decisions about a snapshot the JS app saved for a relaunch. Nothing here
 * touches an Android class, so the decisions run in local JVM tests.
 */
object WearSnapshot {
  /** The layout of the file; a different value is not read. */
  const val LAYOUT_VERSION = 1

  /** A file larger than this is not read (the app saves at most 256 kB). */
  const val MAX_FILE_BYTES = 300_000L

  /** The most navigation levels whose scroll positions are kept. */
  const val MAX_SCROLL_LEVELS = 64

  /** The file's content: the snapshot with the time, the app's version and build, and the scroll positions. */
  fun encode(
    snapshot: String,
    maxAgeSeconds: Double,
    nowMillis: Long,
    version: String,
    build: String,
    scroll: List<ScrollPosition?> = emptyList(),
  ): String? {
    if (snapshot.isEmpty() || !(maxAgeSeconds > 0) || maxAgeSeconds.isInfinite()) return null
    val positions = JSONArray()
    for (position in scroll.take(MAX_SCROLL_LEVELS)) {
      if (position == null) {
        positions.put(JSONObject.NULL)
      } else {
        positions.put(JSONArray().put(position.index).put(position.offset))
      }
    }
    return JSONObject()
      .put("v", LAYOUT_VERSION)
      .put("savedAt", nowMillis)
      .put("maxAgeSeconds", maxAgeSeconds)
      .put("version", version)
      .put("build", build)
      .put("snapshot", snapshot)
      .put("scroll", positions)
      .toString()
  }

  /**
   * The snapshot and its scroll positions when the file is readable, no older
   * than its window, not from the future, and written by this version and
   * build; otherwise null. Positions that cannot be read are dropped on their
   * own: the snapshot is still returned.
   */
  fun acceptRestored(text: String, nowMillis: Long, version: String, build: String): Restored? {
    return try {
      val envelope = JSONObject(text)
      if (envelope.getInt("v") != LAYOUT_VERSION) return null
      if (envelope.getString("version") != version || envelope.getString("build") != build) return null
      val maxAgeSeconds = envelope.getDouble("maxAgeSeconds")
      val snapshot = envelope.getString("snapshot")
      if (snapshot.isEmpty() || !(maxAgeSeconds > 0) || maxAgeSeconds.isInfinite()) return null
      val ageMillis = nowMillis - envelope.getLong("savedAt")
      if (ageMillis >= 0 && ageMillis <= maxAgeSeconds * 1000) Restored(snapshot, readScroll(envelope)) else null
    } catch (error: Exception) {
      null
    }
  }

  /** The snapshot text alone; see [acceptRestored]. */
  fun accept(text: String, nowMillis: Long, version: String, build: String): String? =
    acceptRestored(text, nowMillis, version, build)?.snapshot

  /**
   * The positions of the envelope: one entry per level, [index, offset] or
   * null. A file without them (written by an earlier shell), a field of
   * another shape, or too many levels gives none; one malformed entry is
   * unknown on its own.
   */
  private fun readScroll(envelope: JSONObject): List<ScrollPosition?> {
    return try {
      val array = envelope.optJSONArray("scroll") ?: return emptyList()
      if (array.length() > MAX_SCROLL_LEVELS) return emptyList()
      (0 until array.length()).map { level ->
        val pair = array.optJSONArray(level)
        val index = (pair?.opt(0) as? Number)?.toDouble()
        val offset = (pair?.opt(1) as? Number)?.toDouble()
        if (pair == null || pair.length() != 2 || index == null || offset == null) null
        else if (index < 0 || index != Math.floor(index) || index > Int.MAX_VALUE) null
        else if (offset != Math.floor(offset) || Math.abs(offset) > MAX_SCROLL_OFFSET) null
        else ScrollPosition(index.toInt(), offset.toInt())
      }
    } catch (error: Exception) {
      emptyList()
    }
  }

  private const val MAX_SCROLL_OFFSET = 1_000_000.0

  /**
   * The script that defines __WEAR_RESTORE__ from the snapshot text. The text
   * travels as a string literal and is parsed inside try, so malformed content
   * defines nothing and is never run as code.
   */
  fun restoreScript(text: String): String {
    val quoted = JSONObject.quote(text).replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
    return "try { globalThis.__WEAR_RESTORE__ = JSON.parse(" + quoted + ") } catch (e) {}"
  }
}

/** What a readable, current file holds: the script's snapshot and, per navigation level, its scroll position. */
data class Restored(val snapshot: String, val scroll: List<ScrollPosition?>)

/**
 * Where a list was scrolled to: the item closest to the centre of the screen
 * (an index among the list's items) and its offset, as
 * ScalingLazyListState.centerItemIndex and centerItemScrollOffset report them.
 */
data class ScrollPosition(val index: Int, val offset: Int)

/**
 * The scroll position of each navigation level. The UI records into it as a
 * list scrolls, the engine thread reads it when a snapshot is saved, and a
 * restored launch fills it from the file; it is a plain object, so recording a
 * position never recomposes anything.
 */
class WearScrollStore {
  private val recorded = HashMap<Int, ScrollPosition>()
  private val restored = HashMap<Int, ScrollPosition>()

  @Synchronized
  fun record(level: Int, position: ScrollPosition) {
    recorded[level] = position
  }

  /** Takes the positions of a restored launch, one per level (null: none). */
  @Synchronized
  fun restore(positions: List<ScrollPosition?>) {
    restored.clear()
    positions.forEachIndexed { level, position -> if (position != null) restored[level] = position }
  }

  /**
   * The saved position of a level, once: a later call returns null. A position
   * whose item the list no longer has ([itemCount] items now) is dropped, and
   * the list starts at the top.
   */
  @Synchronized
  fun take(level: Int, itemCount: Int): ScrollPosition? {
    val position = restored.remove(level) ?: return null
    return if (position.index < itemCount) position else null
  }

  /** Levels above [levelsAbove] were popped: their positions are gone. */
  @Synchronized
  fun forget(levelsAbove: Int) {
    recorded.keys.removeAll { it > levelsAbove }
    restored.keys.removeAll { it > levelsAbove }
  }

  /**
   * One entry per level up to the highest known, null where unknown. A saved
   * position that has not been applied yet is kept as it was.
   */
  @Synchronized
  fun positions(): List<ScrollPosition?> {
    val highest = (recorded.keys + restored.keys).maxOrNull() ?: return emptyList()
    return (0..minOf(highest, WearSnapshot.MAX_SCROLL_LEVELS - 1)).map { restored[it] ?: recorded[it] }
  }
}

/**
 * The snapshot file: one file, written atomically and read once. The shell
 * puts it in the directory that is not backed up or transferred to another
 * device. [clock] gives the time in milliseconds and [log] receives what went
 * wrong; both are injected so tests need no Android classes.
 */
class WearSnapshotFile(
  private val file: File,
  private val clock: () -> Long,
  private val log: (String) -> Unit,
) {
  /** Replaces the file in one step, so a reader sees the old or the new content. */
  fun save(
    snapshot: String,
    maxAgeSeconds: Double,
    version: String,
    build: String,
    scroll: List<ScrollPosition?> = emptyList(),
  ): Boolean {
    val content = WearSnapshot.encode(snapshot, maxAgeSeconds, clock(), version, build, scroll) ?: return false
    return try {
      val directory = file.parentFile ?: return false
      directory.mkdirs()
      val temporary = File(directory, file.name + ".tmp")
      temporary.writeText(content, Charsets.UTF_8)
      Files.move(temporary.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE)
      true
    } catch (error: Exception) {
      log("could not write the snapshot: " + error.message)
      false
    }
  }

  /**
   * Reads the file and deletes it, whatever it holds, so a snapshot that makes
   * the app fail cannot do so twice. Returns the snapshot and its positions when it fits.
   */
  fun takeRestored(version: String, build: String): Restored? {
    if (!file.exists()) return null
    val text = try {
      if (file.length() > WearSnapshot.MAX_FILE_BYTES) null else file.readText(Charsets.UTF_8)
    } catch (error: Exception) {
      log("could not read the snapshot: " + error.message)
      null
    }
    remove()
    if (text == null) return null
    val restored = WearSnapshot.acceptRestored(text, clock(), version, build)
    if (restored == null) log("the saved snapshot was not used")
    return restored
  }

  /** The snapshot text alone; see [takeRestored]. */
  fun take(version: String, build: String): String? = takeRestored(version, build)?.snapshot

  fun remove() {
    try {
      file.delete()
      File(file.parentFile, file.name + ".tmp").delete()
    } catch (error: Exception) {
      log("could not remove the snapshot: " + error.message)
    }
  }
}
