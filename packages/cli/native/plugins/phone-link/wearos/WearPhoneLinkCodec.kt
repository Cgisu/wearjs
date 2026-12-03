package wearjs.shell

import java.io.File
import java.io.IOException
import java.util.Locale
import java.util.Random
import java.util.TreeMap
import org.json.JSONException
import org.json.JSONObject

/** A Data Layer node reduced to what the choice of a recipient needs. */
class PhoneLinkNode(val id: String, val isNearby: Boolean)

/** The wire format of PhoneLink on the Wear OS Data Layer. */
object WearPhoneLinkCodec {
  const val MESSAGE_PATH = "/wearjs/message"
  const val WATCH_CONTEXT_PATH = "/wearjs/context/watch"
  const val PHONE_CONTEXT_PATH = "/wearjs/context/phone"
  const val WATCH_CAPABILITY = "wearjs_watch"
  const val PHONE_CAPABILITY = "wearjs_phone"
  /** Queued messages are data items at <prefix>/<id>, one path per message. */
  const val QUEUE_PHONE_PATH = "/wearjs/queue/phone"
  const val QUEUE_WATCH_PATH = "/wearjs/queue/watch"
  /** The most queued messages an inbox keeps. */
  const val MAX_QUEUED = 100
  /** The DataMap key holding a context as JSON text. */
  const val CONTEXT_KEY = "json"
  /** The largest message or context, in bytes of its UTF-8 JSON. */
  const val MAX_PAYLOAD_BYTES = 65536
  const val UNREACHABLE = "PhoneLink.send failed: the phone is not reachable"

  private val ID_FORMAT = Regex("[0-9]{13}-[0-9a-f]{8}")
  private val secureRandom: Random by lazy { java.security.SecureRandom() }

  /**
   * A new id for a queued message: 13 digits of milliseconds since 1970, a
   * dash and 8 lowercase hex digits, so ids sort in send order.
   */
  fun newQueueId(now: Long = System.currentTimeMillis(), random: Random = secureRandom): String {
    val suffix = random.nextInt().toLong() and 0xFFFFFFFFL
    return String.format(Locale.ROOT, "%013d-%08x", now, suffix)
  }

  fun isQueueId(id: String): Boolean = ID_FORMAT.matches(id)

  fun queuePath(prefix: String, id: String): String = "$prefix/$id"

  /** Whether the path is an item under the prefix (the prefix itself is not). */
  fun isUnder(path: String?, prefix: String): Boolean = path != null && path.startsWith("$prefix/")

  /** The id in the last segment of a queued item's path, or null when the path has none. */
  fun queueIdOf(path: String?, prefix: String): String? =
    if (isUnder(path, prefix)) path!!.substring(prefix.length + 1).takeIf { isQueueId(it) } else null

  fun encode(value: JSONObject): ByteArray = value.toString().toByteArray(Charsets.UTF_8)

  /** The JSON object in the bytes, or null when they are not one. */
  fun decode(bytes: ByteArray?): JSONObject? = bytes?.let { decodeText(String(it, Charsets.UTF_8)) }

  /** The JSON object in the text, or null when it is not one. */
  fun decodeText(text: String?): JSONObject? {
    if (text == null) return null
    return try {
      JSONObject(text)
    } catch (error: JSONException) {
      null
    }
  }

  /**
   * Why a call cannot carry `value`, or null when it can. `method` is
   * "send" or "transfer" (a message) or "updateContext" (a context).
   */
  fun payloadError(method: String, value: Any?): String? {
    val what = if (method == "updateContext") "context" else "message"
    if (value !is JSONObject) return "PhoneLink.$method needs a $what that is a JSON object"
    val size = encode(value).size
    if (size > MAX_PAYLOAD_BYTES) {
      return "PhoneLink.$method failed: the $what is $size bytes as JSON; the limit is $MAX_PAYLOAD_BYTES"
    }
    return null
  }

  /** The node a message goes to: a nearby one when there is one, otherwise the first; null without nodes. */
  fun chooseNode(nodes: List<PhoneLinkNode>): PhoneLinkNode? = nodes.firstOrNull { it.isNearby } ?: nodes.firstOrNull()

  /** The data of a reachability answer or event. */
  fun reachabilityJson(reachable: Boolean): String = JSONObject().put("reachable", reachable).toString()
}

/** The result of storing a queued message. */
enum class InboxResult { ADDED, DUPLICATE, FAILED }

/**
 * Queued messages by id: a duplicate id is ignored, order is by id, and at
 * most max are kept (the lowest ids are dropped first). Its JSON form is
 * one object, id to the message's JSON text. Not synchronized.
 */
class WearPhoneLinkInbox(private val max: Int = WearPhoneLinkCodec.MAX_QUEUED) {
  private val items = TreeMap<String, String>()

  val size: Int get() = items.size

  fun contains(id: String): Boolean = items.containsKey(id)

  /** Stores the message; false when the id is already there. */
  fun add(id: String, messageJson: String): Boolean {
    if (items.containsKey(id)) return false
    items[id] = messageJson
    while (items.size > max) items.pollFirstEntry()
    return true
  }

  /** Removes the ids that are there and ignores the rest; true when any was removed. */
  fun remove(ids: Collection<String>): Boolean {
    var changed = false
    for (id in ids) if (items.remove(id) != null) changed = true
    return changed
  }

  /** The id and message text of every entry, in id order. */
  fun entries(): List<Pair<String, String>> = items.map { it.key to it.value }

  /** The answer of takeQueued: { "messages": [ { "id", "message" } ] } in id order. */
  fun messagesJson(): String {
    val list = org.json.JSONArray()
    for ((id, text) in items) {
      val message = WearPhoneLinkCodec.decodeText(text) ?: continue
      list.put(JSONObject().put("id", id).put("message", message))
    }
    return JSONObject().put("messages", list).toString()
  }

  fun toJson(): String {
    val json = JSONObject()
    for ((id, text) in items) json.put(id, text)
    return json.toString()
  }

  companion object {
    /** The inbox in the text; text that is not a JSON object of strings gives an empty one. */
    fun fromJson(text: String?, max: Int = WearPhoneLinkCodec.MAX_QUEUED): WearPhoneLinkInbox {
      val inbox = WearPhoneLinkInbox(max)
      val json = WearPhoneLinkCodec.decodeText(text) ?: return inbox
      for (id in json.keys()) {
        val value = json.opt(id)
        if (value is String) inbox.add(id, value)
      }
      return inbox
    }
  }
}

/**
 * An inbox in a file. Every change reads the file, applies it and writes a
 * temporary file that replaces it, all under one lock shared by the whole
 * process (a service and the app use separate instances).
 */
class WearPhoneLinkInboxFile(private val file: File, private val max: Int = WearPhoneLinkCodec.MAX_QUEUED) {

  private fun load(): WearPhoneLinkInbox {
    val text = try { if (file.exists()) file.readText(Charsets.UTF_8) else null } catch (e: IOException) { null }
    return WearPhoneLinkInbox.fromJson(text, max)
  }

  private fun save(inbox: WearPhoneLinkInbox): Boolean = try {
    val dir = file.absoluteFile.parentFile
    dir?.mkdirs()
    val temp = File(dir, file.name + ".tmp")
    temp.writeText(inbox.toJson(), Charsets.UTF_8)
    temp.renameTo(file)
  } catch (e: IOException) {
    false
  }

  /** Stores the message; a duplicate id changes nothing. */
  fun add(id: String, messageJson: String): InboxResult = synchronized(LOCK) {
    val inbox = load()
    if (inbox.contains(id)) {
      InboxResult.DUPLICATE
    } else {
      inbox.add(id, messageJson)
      if (save(inbox)) InboxResult.ADDED else InboxResult.FAILED
    }
  }

  /** The inbox as it is now. */
  fun snapshot(): WearPhoneLinkInbox = synchronized(LOCK) { load() }

  /** Removes the ids; unknown ids are ignored. */
  fun remove(ids: Collection<String>) {
    synchronized(LOCK) {
      val inbox = load()
      if (inbox.remove(ids)) save(inbox)
    }
  }

  private companion object {
    val LOCK = Any()
  }
}
