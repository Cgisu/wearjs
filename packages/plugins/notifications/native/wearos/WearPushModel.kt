package wearjs.shell

import java.io.File
import java.io.IOException
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import org.json.JSONArray
import org.json.JSONObject

/** The notification a push data message carries, in `data["wearjs"]`. */
object WearPushPayload {
  const val KEY = "wearjs"

  /**
   * `{ id, title, body?, priority?, data?, open?, category? }` as a notification
   * to show now: no time, and the buttons of the named category among
   * [categories], none for another. Null for anything else, including damaged JSON.
   */
  fun parse(raw: String?, categories: Map<String, List<NotificationButton>> = emptyMap()): WearNotification? {
    if (raw == null) return null
    return try {
      val json = JSONObject(raw)
      val shown = JSONObject()
        .put("id", json.optString("id", ""))
        .put("title", json.optString("title", ""))
        .put("body", json.optString("body", ""))
        .put("priority", json.optString("priority", "default"))
      json.optJSONObject("data")?.let { shown.put("data", it) }
      json.optJSONObject("open")?.let { shown.put("open", it) }
      categories[json.optString("category", "")]?.let { shown.put("actions", WearPushCategories.toJson(it)) }
      WearNotification.fromJson(shown)
    } catch (error: Exception) {
      null
    }
  }
}

/**
 * The buttons of pushed notifications by category name, from the last
 * `registerForPush` that named categories: `files/wearjs/push-categories.json`,
 * `[{ name, actions: [{ id, title, open? }] }]` as the JS plugin checked them.
 */
object WearPushCategories {
  fun file(filesDir: File): File = File(filesDir, "wearjs/push-categories.json")

  /** The categories in [raw]; an entry that is not one is left out, and damaged JSON is none. */
  fun parse(raw: String?): Map<String, List<NotificationButton>> {
    if (raw == null) return emptyMap()
    val list = try { JSONArray(raw) } catch (error: Exception) { return emptyMap() }
    val categories = LinkedHashMap<String, List<NotificationButton>>()
    for (i in 0 until list.length()) {
      val entry = list.optJSONObject(i) ?: continue
      val name = entry.optString("name", "")
      val listed = entry.optJSONArray("actions") ?: continue
      val buttons = (0 until listed.length()).mapNotNull { index ->
        val action = listed.optJSONObject(index) ?: return@mapNotNull null
        val id = action.optString("id", "")
        val title = action.optString("title", "")
        if (id.isEmpty() || title.isEmpty()) null
        else NotificationButton(id, title, notificationOpen(action.optJSONObject("open")))
      }
      if (name.isNotEmpty() && buttons.size == listed.length() && buttons.isNotEmpty()) categories[name] = buttons
    }
    return categories
  }

  fun toJson(buttons: List<NotificationButton>): JSONArray {
    val list = JSONArray()
    for (button in buttons) {
      val json = JSONObject().put("id", button.id).put("title", button.title)
      button.open?.let { json.put("open", it) }
      list.put(json)
    }
    return list
  }

  /** The stored categories; none when the file is missing or damaged. */
  fun read(file: File): Map<String, List<NotificationButton>> {
    if (!file.isFile) return emptyMap()
    return parse(try { file.readText(Charsets.UTF_8) } catch (error: IOException) { null })
  }

  @Throws(IOException::class)
  fun write(file: File, categories: JSONArray) {
    writeAtomically(file, categories.toString())
  }
}

/** `files/wearjs/push-token.json`, rewritten at every registration. */
object WearPushToken {
  const val ENVIRONMENT = "production"

  fun toJson(token: String, topic: String, updated: Long): String =
    JSONObject()
      .put("token", token)
      .put("environment", ENVIRONMENT)
      .put("topic", topic)
      .put("updated", updated)
      .toString()

  /** The answer of `registerForPush`. */
  fun answer(token: String): String =
    JSONObject().put("token", token).put("platform", "fcm").put("environment", ENVIRONMENT).toString()

  @Throws(IOException::class)
  fun write(file: File, token: String, topic: String, updated: Long) {
    writeAtomically(file, toJson(token, topic, updated))
  }
}

/** Writes to a temporary file in the same directory, then renames it over the real one. */
@Throws(IOException::class)
private fun writeAtomically(file: File, text: String) {
  val directory = file.absoluteFile.parentFile
  if (directory != null && !directory.isDirectory && !directory.mkdirs()) {
    throw IOException("cannot create " + directory)
  }
  val temporary = File(directory, file.name + ".tmp")
  temporary.writeText(text, Charsets.UTF_8)
  try {
    Files.move(temporary.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE)
  } catch (error: AtomicMoveNotSupportedException) {
    Files.move(temporary.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING)
  }
}
