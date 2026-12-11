package wearjs.shell

import java.io.File
import java.io.IOException
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import org.json.JSONObject

/** The notification a push data message carries, in `data["wearjs"]`. */
object WearPushPayload {
  const val KEY = "wearjs"

  /**
   * `{ id, title, body?, priority?, data?, open? }` as a notification to show
   * now: no time and no buttons. Null for anything else, including damaged JSON.
   */
  fun parse(raw: String?): WearNotification? {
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
      WearNotification.fromJson(shown)
    } catch (error: Exception) {
      null
    }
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

  /** Writes to a temporary file in the same directory, then renames it over the real one. */
  @Throws(IOException::class)
  fun write(file: File, token: String, topic: String, updated: Long) {
    val directory = file.absoluteFile.parentFile
    if (directory != null && !directory.isDirectory && !directory.mkdirs()) {
      throw IOException("cannot create " + directory)
    }
    val temporary = File(directory, file.name + ".tmp")
    temporary.writeText(toJson(token, topic, updated), Charsets.UTF_8)
    try {
      Files.move(temporary.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE)
    } catch (error: AtomicMoveNotSupportedException) {
      Files.move(temporary.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING)
    }
  }
}
