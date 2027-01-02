package wearjs.shell

import java.io.File
import org.json.JSONObject

/**
 * What a widget shows: texts that are ready, a fraction, an end time. The
 * script makes it from the values the app publishes; for a widget the app
 * has not published to, it is the declared content (WearWidgetsTable).
 */
data class WearWidgetContent(
  val label: String,
  val text: String? = null,
  val unit: String? = null,
  /** From 0 to 1. */
  val progress: Double? = null,
  /** Milliseconds since 1970; 0 for no countdown. */
  val endsAt: Long? = null,
  /** The text while no countdown runs. */
  val done: String? = null,
) {
  fun toJson(): JSONObject = JSONObject()
    .put("label", label)
    .putOpt("text", text)
    .putOpt("unit", unit)
    .putOpt("progress", progress)
    .putOpt("endsAt", endsAt)
    .putOpt("done", done)

  companion object {
    /** The content [value] holds, or null when it is not one. */
    fun from(value: JSONObject?): WearWidgetContent? {
      val label = value?.opt("label") as? String ?: return null
      return WearWidgetContent(
        label = label,
        text = value.opt("text") as? String,
        unit = value.opt("unit") as? String,
        progress = (value.opt("progress") as? Number)?.toDouble(),
        endsAt = (value.opt("endsAt") as? Number)?.toLong(),
        done = value.opt("done") as? String,
      )
    }
  }
}

enum class WearWidgetTemplate { PROGRESS, VALUE, COUNTDOWN }

/** One widget as the app declares it. WearWidgetsTable lists them. */
class WearWidgetEntry(
  val id: String,
  val name: String,
  val template: WearWidgetTemplate,
  /** The drawable of its icon; 0 for none. */
  val icon: Int,
  /** An ARGB color. */
  val tint: Int,
  /** The class names of its services; [tile] is null for a widget without a tile. */
  val complication: String,
  val tile: String?,
  /** The route a tap opens; without one it opens the app. */
  val route: String?,
  /** The params of the route, a JSON object as text. */
  val params: String,
  val placeholder: WearWidgetContent,
) {
  /**
   * Whether [content] has what the template draws. An update of the app can
   * give a widget another template than the one its stored content was made for.
   */
  fun draws(content: WearWidgetContent): Boolean = when (template) {
    WearWidgetTemplate.PROGRESS -> content.text != null && content.progress != null
    WearWidgetTemplate.VALUE -> content.text != null
    WearWidgetTemplate.COUNTDOWN -> content.endsAt != null && content.done != null
  }

  /** The open request of a tap, which the shell reads from the intent (WearOpen). */
  fun openRequest(): String? =
    WearOpen.request("surface", route, JSONObject(params), JSONObject().put("widget", id), null)
}

/**
 * The file the app writes and the tile and complication services read: the
 * content of each widget the app has published to. The services run in the
 * app's process, with or without the activity.
 *
 * `{"format":1,"widgets":{"<id>":{…}}}`, written as a whole.
 */
class WearWidgetsStore(private val file: File) {
  enum class Change { STORED, UNCHANGED, FAILED }

  /** What [entry] shows now. */
  fun contentOf(entry: WearWidgetEntry): WearWidgetContent =
    read()[entry.id]?.takeIf(entry::draws) ?: entry.placeholder

  /**
   * Every stored content; none for a missing file, one that cannot be read
   * and one of another format.
   */
  fun read(): Map<String, WearWidgetContent> = synchronized(LOCK) {
    try {
      val root = JSONObject(file.readText())
      if (root.opt("format") != FORMAT) return emptyMap()
      val widgets = root.getJSONObject("widgets")
      widgets.keys().asSequence()
        .mapNotNull { id -> WearWidgetContent.from(widgets.optJSONObject(id))?.let { id to it } }
        .toMap()
    } catch (error: Exception) {
      emptyMap()
    }
  }

  /** Stores [content] for the widget [id]; null removes what is stored. */
  fun set(id: String, content: WearWidgetContent?): Change = synchronized(LOCK) {
    val widgets = read().toMutableMap()
    if (widgets[id] == content) return Change.UNCHANGED
    if (content == null) widgets.remove(id) else widgets[id] = content
    val root = JSONObject()
    for ((key, value) in widgets) root.put(key, value.toJson())
    try {
      file.parentFile?.mkdirs()
      // Written beside the file and moved over it: a reader sees the old text or the new one.
      val next = File(file.path + ".new")
      next.writeText(JSONObject().put("format", FORMAT).put("widgets", root).toString())
      if (next.renameTo(file)) Change.STORED else Change.FAILED
    } catch (error: java.io.IOException) {
      Change.FAILED
    }
  }

  companion object {
    const val FORMAT = 1
    private val LOCK = Any()

    fun of(context: android.content.Context) = WearWidgetsStore(File(context.filesDir, "wearjs/widgets.json"))
  }
}

/**
 * When the system is asked to draw a widget again. While the app is in
 * front, its tiles and the watch face are not on the screen: the widgets
 * that changed are redrawn once, when it leaves the front. In the background
 * a widget is redrawn at once, and then at most every five minutes, the rate
 * the system allows a complication on average.
 */
class WearWidgetRedraws(private val now: () -> Long, private val redraw: (String) -> Unit) {
  private val waiting = linkedSetOf<String>()
  private val last = mutableMapOf<String, Long>()
  private var front = true

  /** The widget [id] changed. Returns the milliseconds after which to call [due], or null. */
  @Synchronized
  fun changed(id: String): Long? {
    waiting += id
    return if (front) null else due()
  }

  /** The app's phase: `active`, `inactive` or `background`. */
  @Synchronized
  fun phase(name: String) {
    front = name == "active"
    if (front) return
    for (id in waiting) draw(id)
    waiting.clear()
  }

  /** Redraws what may be redrawn now; returns how long the rest has to wait, or null. */
  @Synchronized
  fun due(): Long? {
    if (front) return null
    val ready = waiting.filter { left(it) <= 0 }
    for (id in ready) draw(id)
    waiting -= ready.toSet()
    return waiting.minOfOrNull(::left)
  }

  private fun left(id: String): Long = last[id]?.let { it + INTERVAL_MS - now() } ?: 0

  private fun draw(id: String) {
    last[id] = now()
    redraw(id)
  }

  companion object {
    const val INTERVAL_MS = 5 * 60 * 1000L
  }
}

/** A minute of a countdown, for a watch that cannot count by itself: what is left, and from when to when that is so. */
data class WearWidgetMinute(val minutes: Long, val from: Long, val to: Long)

/** A countdown in whole minutes, rounded up, all times in milliseconds since 1970. */
object WearWidgetMinutes {
  private const val MINUTE = 60_000L

  /** The most steps one answer holds; the watch asks again before they are over. */
  private const val MOST = 60L

  fun steps(now: Long, end: Long): List<WearWidgetMinute> {
    val left = left(now, end)
    val last = (left - MOST + 1).coerceAtLeast(1)
    return (left downTo last).map { minutes ->
      WearWidgetMinute(
        minutes,
        from = if (minutes == left) 0 else end - minutes * MINUTE,
        to = if (minutes == last) end else end - (minutes - 1) * MINUTE,
      )
    }
  }

  /** After how long the watch asks for the tile again; 0 when the steps reach the end. */
  fun freshness(now: Long, end: Long): Long = if (left(now, end) > MOST) MOST / 2 * MINUTE else 0

  private fun left(now: Long, end: Long): Long = if (end <= now) 0 else (end - now + MINUTE - 1) / MINUTE
}
