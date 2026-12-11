package wearjs.shell

import java.io.File
import java.io.IOException
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import org.json.JSONArray
import org.json.JSONObject

/** Names shared by the handler, the receivers and the activity. */
object WearNotificationKeys {
  const val SCHEME = "wearjs-notification"
  const val EXTRA_ID = "wearjs.notification.id"
  const val EXTRA_ACTION = "wearjs.notification.action"
  const val EXTRA_DATA = "wearjs.notification.data"
  const val EXTRA_SECRET = "wearjs.notification.secret"
  const val TAP = "tap"
  const val CHANNEL_LOW = "wearjs_low"
  const val CHANNEL_DEFAULT = "wearjs_default"
  const val CHANNEL_HIGH = "wearjs_high"

  /** The channel of a priority: low, default or high. */
  fun channelFor(priority: String): String =
    when (priority) {
      "low" -> CHANNEL_LOW
      "high" -> CHANNEL_HIGH
      else -> CHANNEL_DEFAULT
    }
}

/**
 * The screen a choice opens: `{ route, params? }` as the JS plugin checked it,
 * or null for anything else (a route that is not a string of 1 to 64
 * characters, params that are not an object).
 */
fun notificationOpen(json: JSONObject?): JSONObject? {
  if (json == null) return null
  val route = json.opt("route")
  if (route !is String || route.isEmpty() || route.length > 64) return null
  val place = JSONObject().put("route", route)
  if (json.has("params")) place.put("params", json.optJSONObject("params") ?: return null)
  return place
}

/** A button: its id, its title and the screen it opens, if any. */
class NotificationButton(val id: String, val title: String, val open: JSONObject? = null)

/** A notification in the complete shape the JS plugin sends. */
class WearNotification(
  val id: String,
  val title: String,
  val body: String,
  /** Epoch milliseconds; 0 for "now". */
  val at: Long,
  val priority: String,
  val actions: List<NotificationButton>,
  val data: JSONObject,
  /** The screen a tap opens, and a button without its own; null for none. */
  val open: JSONObject? = null,
) {
  fun toJson(): JSONObject {
    val buttons = JSONArray()
    for (action in actions) {
      val button = JSONObject().put("id", action.id).put("title", action.title)
      action.open?.let { button.put("open", it) }
      buttons.put(button)
    }
    val json = JSONObject()
      .put("id", id)
      .put("title", title)
      .put("body", body)
      .put("at", at)
      .put("priority", priority)
      .put("actions", buttons)
      .put("data", data)
    open?.let { json.put("open", it) }
    return json
  }

  /** The screen a choice opens: the chosen button's, else the notification's. */
  fun openFor(actionId: String): JSONObject? = actions.firstOrNull { it.id == actionId }?.open ?: open

  companion object {
    private val PRIORITIES = setOf("low", "default", "high")

    /** Null when the value is not a notification (no id or no title). */
    fun fromJson(json: JSONObject?): WearNotification? {
      if (json == null) return null
      val id = json.optString("id", "")
      val title = json.optString("title", "")
      if (id.isEmpty() || title.isEmpty()) return null
      val priority = json.optString("priority", "default")
      val buttons = ArrayList<NotificationButton>()
      val listed = json.optJSONArray("actions")
      if (listed != null) {
        for (i in 0 until listed.length()) {
          val action = listed.optJSONObject(i) ?: return null
          val actionId = action.optString("id", "")
          val actionTitle = action.optString("title", "")
          if (actionId.isEmpty() || actionTitle.isEmpty()) return null
          buttons.add(NotificationButton(actionId, actionTitle, notificationOpen(action.optJSONObject("open"))))
        }
      }
      return WearNotification(
        id,
        title,
        json.optString("body", ""),
        json.optLong("at", 0L),
        if (priority in PRIORITIES) priority else "default",
        buttons,
        json.optJSONObject("data") ?: JSONObject(),
        notificationOpen(json.optJSONObject("open")),
      )
    }
  }
}

/** The notifications scheduled for later, kept in a file so they outlive the process. */
class WearNotificationsStore(private val file: File?, initial: List<WearNotification> = emptyList()) {
  private val items = ArrayList<WearNotification>(initial)

  /** Scheduled and not yet shown, earliest first (ties by id). */
  val pending: List<WearNotification>
    get() = items.sortedWith(compareBy<WearNotification>({ it.at }, { it.id }))

  fun get(id: String): WearNotification? = items.firstOrNull { it.id == id }

  /** The pending notifications whose time has come. */
  fun due(now: Long): List<WearNotification> = pending.filter { it.at <= now }

  /**
   * Whether scheduling `incoming` would leave more than the limit pending:
   * the pending ones that are not replaced, plus the incoming ones that are
   * for later. Notifications shown now do not count.
   */
  fun exceedsLimit(incoming: List<WearNotification>, now: Long): Boolean {
    val ids = incoming.map { it.id }.toSet()
    val kept = items.count { it.id !in ids }
    return kept + incoming.count { it.at > now } > MAX_PENDING
  }

  /** Replaces the notifications with the same ids; only the ones for later are kept. */
  fun replace(incoming: List<WearNotification>, now: Long) {
    val ids = incoming.map { it.id }.toSet()
    items.removeAll { it.id in ids }
    items.addAll(incoming.filter { it.at > now })
  }

  /** Removes the ids; returns what was removed. */
  fun remove(ids: Collection<String>): List<WearNotification> {
    val removed = items.filter { it.id in ids }
    items.removeAll { it.id in ids }
    return removed
  }

  /** Removes one notification and returns it, or null when it is not pending. */
  fun take(id: String): WearNotification? = remove(listOf(id)).firstOrNull()

  fun serialize(): String {
    val list = JSONArray()
    for (notification in pending) list.put(notification.toJson())
    return JSONObject().put("notifications", list).toString()
  }

  /** Writes to a temporary file in the same directory, then renames it over the real one. */
  @Throws(IOException::class)
  fun save() {
    val target = file ?: return
    val directory = target.absoluteFile.parentFile
    if (directory != null && !directory.isDirectory && !directory.mkdirs()) {
      throw IOException("cannot create " + directory)
    }
    val temporary = File(directory, target.name + ".tmp")
    temporary.writeText(serialize(), Charsets.UTF_8)
    try {
      Files.move(temporary.toPath(), target.toPath(), StandardCopyOption.ATOMIC_MOVE)
    } catch (error: AtomicMoveNotSupportedException) {
      Files.move(temporary.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING)
    }
  }

  companion object {
    const val MAX_PENDING = 64

    /** Reads the file; a missing or damaged file is an empty list. */
    fun load(file: File): WearNotificationsStore {
      val list = ArrayList<WearNotification>()
      try {
        if (file.isFile) {
          val array = JSONObject(file.readText(Charsets.UTF_8)).optJSONArray("notifications")
          if (array != null) {
            for (i in 0 until array.length()) {
              WearNotification.fromJson(array.optJSONObject(i))?.let { list.add(it) }
            }
          }
        }
      } catch (error: Exception) {
        list.clear()
      }
      return WearNotificationsStore(file, list)
    }
  }
}

/** What the user chose on a notification: the id, `tap` or an action id, and the data. */
class NotificationChoice(val id: String, val actionId: String, val data: JSONObject) {
  fun toJson(): JSONObject = JSONObject().put("id", id).put("actionId", actionId).put("data", data)
}

/** The chosen actions waiting for the script: at most `limit`, the oldest dropped. */
class NotificationChoiceBuffer(private val limit: Int = 20) {
  private val items = ArrayList<NotificationChoice>()

  @Synchronized
  fun add(choice: NotificationChoice) {
    items.add(choice)
    while (items.size > limit) items.removeAt(0)
  }

  /** Oldest first; the buffer is empty afterwards. */
  @Synchronized
  fun take(): List<NotificationChoice> {
    val taken = ArrayList(items)
    items.clear()
    return taken
  }
}
