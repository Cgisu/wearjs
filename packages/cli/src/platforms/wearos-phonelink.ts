/**
 * Sources of the PhoneLink plugin on Wear OS, generated only when
 * `capabilities.phoneLink` is on: the watch side on the Wearable Data Layer
 * (messages, a context item per side, capability-based reachability), the
 * phone application module that is the other end of the same wire format,
 * the pure codec both sides share and its JVM tests.
 */

import { SHELL_PACKAGE } from './wearos-kotlin'

/** Package of the sources of the phone module; independent of the application id. */
export const PHONE_PACKAGE = 'wearjs.phone'

/** The Data Layer client library; the version that compiles with the shell's Kotlin 1.9. */
export const WEARABLE_VERSION = '20.0.1'

/** Compose BOM of the phone module (Compose 1.7 line, built with Kotlin 1.9). */
export const PHONE_COMPOSE_BOM = '2024.10.01'

/** The service the phone manifest declares, so a message reaches a phone app that is not running. */
export const PHONE_SERVICE = `${PHONE_PACKAGE}.WearPhoneLinkService`

/** The service the watch manifest declares, so a queued message reaches a watch app that is not running. */
export const WATCH_SERVICE = `${SHELL_PACKAGE}.WearPhoneLinkWatchService`

/** The phone module's launcher activity. */
export const PHONE_ACTIVITY = `${PHONE_PACKAGE}.MainActivity`

/** Version codes of the phone app start here, far above the watch app's build number. */
export const PHONE_VERSION_CODE_BASE = 1_000_000_000

/**
 * The codec both sides compile: paths, capability names, the UTF-8 JSON
 * encoding, the payload check (the same limit and texts as the JS plugin),
 * node choice and the reachability value. Pure: org.json only.
 */
export const wearPhoneLinkCodecKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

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
   * Why a call cannot carry \`value\`, or null when it can. \`method\` is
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
`

/** JVM tests of the codec. */
export const wearPhoneLinkCodecTestKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import java.io.File
import java.nio.file.Files
import java.util.Random
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WearPhoneLinkCodecTest {

  /** A message whose JSON is exactly \`bytes\` long, made of \`filler\` (of \`width\` bytes) repeated. */
  private fun messageOfSize(bytes: Int, filler: String = "x", width: Int = 1): JSONObject {
    // {"a":""} is 8 bytes.
    val message = JSONObject().put("a", filler.repeat((bytes - 8) / width))
    assertEquals(bytes, WearPhoneLinkCodec.encode(message).size)
    return message
  }

  @Test
  fun pathsAndCapabilitiesAreTheWireFormat() {
    assertEquals("/wearjs/message", WearPhoneLinkCodec.MESSAGE_PATH)
    assertEquals("/wearjs/context/watch", WearPhoneLinkCodec.WATCH_CONTEXT_PATH)
    assertEquals("/wearjs/context/phone", WearPhoneLinkCodec.PHONE_CONTEXT_PATH)
    assertEquals("wearjs_watch", WearPhoneLinkCodec.WATCH_CAPABILITY)
    assertEquals("wearjs_phone", WearPhoneLinkCodec.PHONE_CAPABILITY)
  }

  @Test
  fun anObjectSurvivesUtf8EncodingWithNullsAndNesting() {
    val original = JSONObject("""{"a":null,"b":{"c":[1,2,{"d":"é€😀"}]},"e":true}""")
    val decoded = WearPhoneLinkCodec.decode(WearPhoneLinkCodec.encode(original))
    assertNotNull(decoded)
    assertEquals(original.toString(), decoded.toString())
    assertTrue(decoded!!.isNull("a"))
    assertEquals(3, decoded.getJSONObject("b").getJSONArray("c").length())
  }

  @Test
  fun bytesAndTextThatAreNotAJsonObjectDecodeToNull() {
    assertNull(WearPhoneLinkCodec.decode(null))
    assertNull(WearPhoneLinkCodec.decode("not json".toByteArray()))
    assertNull(WearPhoneLinkCodec.decode("[1,2]".toByteArray()))
    assertNull(WearPhoneLinkCodec.decodeText(null))
    assertNull(WearPhoneLinkCodec.decodeText(""))
  }

  @Test
  fun aPayloadThatIsNotAnObjectIsRefusedWithTheSameTextAsTheJsPlugin() {
    assertEquals(
      "PhoneLink.send needs a message that is a JSON object",
      WearPhoneLinkCodec.payloadError("send", null),
    )
    assertEquals(
      "PhoneLink.send needs a message that is a JSON object",
      WearPhoneLinkCodec.payloadError("send", JSONObject.NULL),
    )
    assertEquals(
      "PhoneLink.send needs a message that is a JSON object",
      WearPhoneLinkCodec.payloadError("send", JSONArray("[1]")),
    )
    assertEquals(
      "PhoneLink.updateContext needs a context that is a JSON object",
      WearPhoneLinkCodec.payloadError("updateContext", "text"),
    )
  }

  @Test
  fun theLimitIsInBytesOfUtf8JsonAndAnObjectAtTheLimitPasses() {
    assertNull(WearPhoneLinkCodec.payloadError("send", messageOfSize(65536)))
    assertEquals(
      "PhoneLink.send failed: the message is 65537 bytes as JSON; the limit is 65536",
      WearPhoneLinkCodec.payloadError("send", messageOfSize(65537)),
    )
    assertEquals(
      "PhoneLink.updateContext failed: the context is 65537 bytes as JSON; the limit is 65536",
      WearPhoneLinkCodec.payloadError("updateContext", messageOfSize(65537)),
    )
    // Two bytes per character: 32764 of them fill the limit, one more passes it.
    assertNull(WearPhoneLinkCodec.payloadError("send", messageOfSize(65536, "é", 2)))
    assertEquals(
      "PhoneLink.send failed: the message is 65538 bytes as JSON; the limit is 65536",
      WearPhoneLinkCodec.payloadError("send", messageOfSize(65538, "é", 2)),
    )
  }

  @Test
  fun aNearbyNodeIsChosenBeforeOthersAndNoNodeGivesNull() {
    val far = PhoneLinkNode("far", false)
    val near = PhoneLinkNode("near", true)
    assertEquals("near", WearPhoneLinkCodec.chooseNode(listOf(far, near))!!.id)
    assertEquals("far", WearPhoneLinkCodec.chooseNode(listOf(far, PhoneLinkNode("other", false)))!!.id)
    assertNull(WearPhoneLinkCodec.chooseNode(emptyList()))
  }

  @Test
  fun reachabilityIsAnObjectWithOneBoolean() {
    assertEquals("""{"reachable":true}""", WearPhoneLinkCodec.reachabilityJson(true))
    assertEquals("""{"reachable":false}""", WearPhoneLinkCodec.reachabilityJson(false))
  }

  @Test
  fun theUnreachableAnswerIsTheSameTextAsOnWatchOs() {
    assertEquals("PhoneLink.send failed: the phone is not reachable", WearPhoneLinkCodec.UNREACHABLE)
  }

  @Test
  fun aTransferUsesTheMessageTextsOfTheJsPlugin() {
    assertEquals(
      "PhoneLink.transfer needs a message that is a JSON object",
      WearPhoneLinkCodec.payloadError("transfer", null),
    )
    assertNull(WearPhoneLinkCodec.payloadError("transfer", messageOfSize(65536)))
    assertEquals(
      "PhoneLink.transfer failed: the message is 65537 bytes as JSON; the limit is 65536",
      WearPhoneLinkCodec.payloadError("transfer", messageOfSize(65537)),
    )
  }

  @Test
  fun aQueueIdIsThirteenDigitsOfMillisecondsAndEightHexDigits() {
    val id = WearPhoneLinkCodec.newQueueId(1_700_000_000_123L, Random(7))
    assertTrue(id, Regex("[0-9]{13}-[0-9a-f]{8}").matches(id))
    assertEquals("1700000000123", id.substring(0, 13))
    assertTrue(WearPhoneLinkCodec.isQueueId(id))
    val fixed = object : Random() {
      override fun nextInt(): Int = 0xABCD
    }
    assertEquals("0000000000007-0000abcd", WearPhoneLinkCodec.newQueueId(7L, fixed))
    // The top bit of the random number makes neither a sign nor a longer suffix.
    val negative = object : Random() {
      override fun nextInt(): Int = -1
    }
    assertEquals("0000000000007-ffffffff", WearPhoneLinkCodec.newQueueId(7L, negative))
    assertTrue(WearPhoneLinkCodec.isQueueId(WearPhoneLinkCodec.newQueueId()))
    assertFalse(WearPhoneLinkCodec.isQueueId("1700000000123-ABCDEF12"))
    assertFalse(WearPhoneLinkCodec.isQueueId("170000000012-abcdef12"))
    assertFalse(WearPhoneLinkCodec.isQueueId("1700000000123-abcdef1"))
  }

  @Test
  fun idsSortInSendOrder() {
    val ids = listOf(
      WearPhoneLinkCodec.newQueueId(1_700_000_000_000L, Random(1)),
      WearPhoneLinkCodec.newQueueId(1_700_000_000_001L, Random(2)),
      WearPhoneLinkCodec.newQueueId(1_700_000_000_999L, Random(3)),
      WearPhoneLinkCodec.newQueueId(1_700_000_001_000L, Random(4)),
    )
    assertEquals(ids, ids.shuffled(Random(9)).sorted())
  }

  @Test
  fun aQueuedPathCarriesTheIdAsItsLastSegment() {
    val id = "1700000000123-abcdef12"
    val path = WearPhoneLinkCodec.queuePath(WearPhoneLinkCodec.QUEUE_PHONE_PATH, id)
    assertEquals("/wearjs/queue/phone/1700000000123-abcdef12", path)
    assertEquals(id, WearPhoneLinkCodec.queueIdOf(path, WearPhoneLinkCodec.QUEUE_PHONE_PATH))
    assertNull(WearPhoneLinkCodec.queueIdOf(path, WearPhoneLinkCodec.QUEUE_WATCH_PATH))
    assertNull(WearPhoneLinkCodec.queueIdOf("/wearjs/queue/phone", WearPhoneLinkCodec.QUEUE_PHONE_PATH))
    assertNull(WearPhoneLinkCodec.queueIdOf("/wearjs/queue/phone/not-an-id", WearPhoneLinkCodec.QUEUE_PHONE_PATH))
    assertNull(WearPhoneLinkCodec.queueIdOf(null, WearPhoneLinkCodec.QUEUE_PHONE_PATH))
    assertTrue(WearPhoneLinkCodec.isUnder("/wearjs/queue/watch/x", WearPhoneLinkCodec.QUEUE_WATCH_PATH))
    assertFalse(WearPhoneLinkCodec.isUnder("/wearjs/queue/watchful", WearPhoneLinkCodec.QUEUE_WATCH_PATH))
    assertEquals("/wearjs/queue/phone", WearPhoneLinkCodec.QUEUE_PHONE_PATH)
    assertEquals("/wearjs/queue/watch", WearPhoneLinkCodec.QUEUE_WATCH_PATH)
  }
}

class WearPhoneLinkInboxTest {

  private fun id(n: Int): String = String.format("%013d-%08x", 1_700_000_000_000L + n, n)

  private fun message(n: Int): String = JSONObject().put("n", n).toString()

  @Test
  fun aDuplicateIdIsIgnored() {
    val inbox = WearPhoneLinkInbox()
    assertTrue(inbox.add(id(1), message(1)))
    assertFalse(inbox.add(id(1), message(2)))
    assertEquals(1, inbox.size)
    assertEquals(message(1), inbox.entries()[0].second)
  }

  @Test
  fun entriesComeBackInIdOrderWhateverTheArrivalOrder() {
    val inbox = WearPhoneLinkInbox()
    for (n in listOf(3, 1, 2)) inbox.add(id(n), message(n))
    assertEquals(listOf(id(1), id(2), id(3)), inbox.entries().map { it.first })
    val messages = JSONObject(inbox.messagesJson()).getJSONArray("messages")
    assertEquals(3, messages.length())
    assertEquals(id(1), messages.getJSONObject(0).getString("id"))
    assertEquals(1, messages.getJSONObject(0).getJSONObject("message").getInt("n"))
    assertEquals(3, messages.getJSONObject(2).getJSONObject("message").getInt("n"))
  }

  @Test
  fun theLowestIdsAreDroppedBeyondTheCap() {
    val inbox = WearPhoneLinkInbox()
    for (n in 1..105) inbox.add(id(n), "{}")
    assertEquals(100, inbox.size)
    assertFalse(inbox.contains(id(5)))
    assertTrue(inbox.contains(id(6)))
    assertTrue(inbox.contains(id(105)))
    val small = WearPhoneLinkInbox(2)
    for (n in 1..3) small.add(id(n), "{}")
    assertEquals(listOf(id(2), id(3)), small.entries().map { it.first })
  }

  @Test
  fun anAckRemovesTheIdsAndIgnoresUnknownOnes() {
    val inbox = WearPhoneLinkInbox()
    for (n in 1..3) inbox.add(id(n), "{}")
    assertTrue(inbox.remove(listOf(id(1), id(3), "unknown")))
    assertEquals(listOf(id(2)), inbox.entries().map { it.first })
    assertFalse(inbox.remove(listOf("unknown")))
    assertEquals(1, inbox.size)
  }

  @Test
  fun theJsonFormRoundTrips() {
    val inbox = WearPhoneLinkInbox()
    inbox.add(id(2), JSONObject().put("b", "é😀").toString())
    inbox.add(id(1), JSONObject().put("a", JSONObject.NULL).toString())
    val again = WearPhoneLinkInbox.fromJson(inbox.toJson())
    assertEquals(inbox.entries(), again.entries())
    assertEquals(listOf(id(1), id(2)), again.entries().map { it.first })
  }

  @Test
  fun aCorruptFormIsTreatedAsEmpty() {
    for (text in listOf(null, "", "not json", "[1,2]", "{\\"truncated\\":")) {
      assertEquals(0, WearPhoneLinkInbox.fromJson(text).size)
    }
    // Entries that are not text are skipped; the rest is kept.
    val partial = WearPhoneLinkInbox.fromJson(JSONObject().put(id(1), "{}").put(id(2), 5).toString())
    assertEquals(listOf(id(1)), partial.entries().map { it.first })
  }

  @Test
  fun theFileKeepsTheInboxAcrossInstancesAndReplacesItAtomically() {
    val dir = Files.createTempDirectory("inbox").toFile()
    try {
      val file = File(dir, "wearjs/phone-link-inbox.json")
      val first = WearPhoneLinkInboxFile(file)
      assertEquals(InboxResult.ADDED, first.add(id(2), message(2)))
      assertEquals(InboxResult.ADDED, first.add(id(1), message(1)))
      assertEquals(InboxResult.DUPLICATE, WearPhoneLinkInboxFile(file).add(id(1), message(9)))
      assertFalse(File(file.parentFile, "phone-link-inbox.json.tmp").exists())
      val read = WearPhoneLinkInboxFile(file).snapshot()
      assertEquals(listOf(id(1), id(2)), read.entries().map { it.first })
      assertEquals(message(1), read.entries()[0].second)
      first.remove(listOf(id(1), "unknown"))
      assertEquals(listOf(id(2)), WearPhoneLinkInboxFile(file).snapshot().entries().map { it.first })
      file.writeText("{corrupt")
      assertEquals(0, first.snapshot().size)
      assertEquals(InboxResult.ADDED, first.add(id(3), "{}"))
      assertEquals(listOf(id(3)), first.snapshot().entries().map { it.first })
    } finally {
      dir.deleteRecursively()
    }
  }

  @Test
  fun theFileKeepsAtMostOneHundred() {
    val dir = Files.createTempDirectory("inbox").toFile()
    try {
      val inbox = WearPhoneLinkInboxFile(File(dir, "inbox.json"))
      for (n in 1..101) inbox.add(id(n), "{}")
      val ids = inbox.snapshot().entries().map { it.first }
      assertEquals(100, ids.size)
      assertEquals(id(2), ids.first())
    } finally {
      dir.deleteRecursively()
    }
  }
}
`

/** The watch side: the bridge methods and live listeners on the Data Layer. */
export const wearPhoneLinkKt = (
  packageName: string = SHELL_PACKAGE,
): string => `package ${packageName}

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import com.google.android.gms.tasks.Task
import com.google.android.gms.wearable.CapabilityClient
import com.google.android.gms.wearable.CapabilityInfo
import com.google.android.gms.wearable.DataClient
import com.google.android.gms.wearable.DataEvent
import com.google.android.gms.wearable.DataEventBuffer
import com.google.android.gms.wearable.DataItem
import com.google.android.gms.wearable.DataMapItem
import com.google.android.gms.wearable.MessageClient
import com.google.android.gms.wearable.MessageEvent
import com.google.android.gms.wearable.PutDataMapRequest
import com.google.android.gms.wearable.Wearable
import com.google.android.gms.wearable.WearableListenerService
import java.io.File
import org.json.JSONArray
import org.json.JSONObject

/**
 * The PhoneLink plugin on the Wearable Data Layer. Calls go to the phone
 * app that declares the capability \`wearjs_phone\`; the live listeners (a
 * message, the phone's context, a change of reachability) run while the
 * activity is resumed, the pattern the Data Layer documents for a
 * foreground app. Everything runs on the main thread; answers go through
 * the \`complete\` closure of the call and events through \`emit\`.
 */
class WearPhoneLinkSource(
  context: Context,
  private val emit: (event: String, dataJson: String) -> Unit,
  private val log: (String) -> Unit,
) {
  private val main = Handler(Looper.getMainLooper())
  private val messages: MessageClient = Wearable.getMessageClient(context)
  private val data: DataClient = Wearable.getDataClient(context)
  private val capabilities: CapabilityClient = Wearable.getCapabilityClient(context)
  private val inbox = WearPhoneLinkQueue.inbox(context)
  /** Tells the runtime that the inbox has something new; the service calls it too. */
  private val queuedHook: () -> Unit = { main.post { emit("queued", "{}") } }
  private var listening = false
  /** The last reachability seen; null until the first reading. */
  private var lastReachable: Boolean? = null

  private val messageListener = MessageClient.OnMessageReceivedListener { event: MessageEvent ->
    if (event.path == WearPhoneLinkCodec.MESSAGE_PATH) {
      val message = WearPhoneLinkCodec.decode(event.data)
      if (message != null) emit("message", message.toString()) else log("a message from the phone is not a JSON object")
    }
  }

  init {
    WearPhoneLinkQueue.onQueued = queuedHook
  }

  private val dataListener = DataClient.OnDataChangedListener { events: DataEventBuffer ->
    for (event in events) {
      // Deletions (the receivers' clean-up of queued items) are ignored.
      if (event.type == DataEvent.TYPE_CHANGED && event.dataItem.uri.path == WearPhoneLinkCodec.PHONE_CONTEXT_PATH) {
        emitContext(event.dataItem)
      }
    }
  }

  private val capabilityListener = CapabilityClient.OnCapabilityChangedListener { _: CapabilityInfo ->
    // The event lists every node that offers the capability; the reachable ones are asked again.
    phoneNodes { nodes, _ -> setReachable(nodes.isNotEmpty(), announce = true) }
  }

  fun handle(method: String, argsJson: String, complete: (String?, String?) -> Unit) {
    val args = try { JSONObject(argsJson) } catch (e: Exception) { JSONObject() }
    main.post {
      when (method) {
        "send" -> send(args, complete)
        "updateContext" -> updateContext(args, complete)
        "transfer" -> transfer(args, complete)
        "takeQueued" -> complete(inbox.snapshot().messagesJson(), null)
        "ackQueued" -> {
          inbox.remove(idsOf(args))
          complete(null, null)
        }
        "isReachable" -> phoneNodes { nodes, _ ->
          complete(WearPhoneLinkCodec.reachabilityJson(nodes.isNotEmpty()), null)
        }
        else -> complete(null, "PhoneLink.$method is not supported")
      }
    }
  }

  /** The app's phase from the activity: the listeners run while it is resumed. */
  fun onPhase(phase: String) {
    main.post { if (phase == "active") startListening() else stopListening() }
  }

  /** Stops listening for an activity that is going away. */
  fun detach() {
    if (WearPhoneLinkQueue.onQueued === queuedHook) WearPhoneLinkQueue.onQueued = null
    main.post { stopListening() }
  }

  // ---- calls ----

  private fun send(args: JSONObject, complete: (String?, String?) -> Unit) {
    val message = args.opt("message")
    val problem = WearPhoneLinkCodec.payloadError("send", message)
    if (problem != null || message !is JSONObject) {
      complete(null, problem)
      return
    }
    val bytes = WearPhoneLinkCodec.encode(message)
    phoneNodes { nodes, failure ->
      val node = WearPhoneLinkCodec.chooseNode(nodes)
      if (node == null) {
        complete(null, if (failure != null) "PhoneLink.send failed: $failure" else WearPhoneLinkCodec.UNREACHABLE)
      } else {
        messages.sendMessage(node.id, WearPhoneLinkCodec.MESSAGE_PATH, bytes)
          .addOnSuccessListener { complete(null, null) }
          .addOnFailureListener {
            complete(null, WearError.message(WearError.code(it), "PhoneLink.send failed: \${it.message ?: "the message was not sent"}"))
          }
      }
    }
  }

  private fun updateContext(args: JSONObject, complete: (String?, String?) -> Unit) {
    val context = args.opt("context")
    val problem = WearPhoneLinkCodec.payloadError("updateContext", context)
    if (problem != null || context !is JSONObject) {
      complete(null, problem)
      return
    }
    val request = PutDataMapRequest.create(WearPhoneLinkCodec.WATCH_CONTEXT_PATH)
    request.dataMap.putString(WearPhoneLinkCodec.CONTEXT_KEY, context.toString())
    // Urgent: the Data Layer delivers it now rather than in its next batch.
    data.putDataItem(request.asPutDataRequest().setUrgent())
      .addOnSuccessListener { complete(null, null) }
      .addOnFailureListener {
        complete(null, WearError.message(WearError.code(it), "PhoneLink.updateContext failed: \${it.message ?: "the context was not stored"}"))
      }
  }

  /** Queues a message for the phone: a data item the Data Layer keeps until the phone connects. */
  private fun transfer(args: JSONObject, complete: (String?, String?) -> Unit) {
    val message = args.opt("message")
    val problem = WearPhoneLinkCodec.payloadError("transfer", message)
    if (problem != null || message !is JSONObject) {
      complete(null, problem)
      return
    }
    val path = WearPhoneLinkCodec.queuePath(WearPhoneLinkCodec.QUEUE_WATCH_PATH, WearPhoneLinkCodec.newQueueId())
    val request = PutDataMapRequest.create(path)
    request.dataMap.putString(WearPhoneLinkCodec.CONTEXT_KEY, message.toString())
    data.putDataItem(request.asPutDataRequest().setUrgent())
      .addOnSuccessListener { complete(null, null) }
      .addOnFailureListener {
        complete(null, WearError.message(WearError.code(it), "PhoneLink.transfer failed: \${it.message ?: "the message was not queued"}"))
      }
  }

  private fun idsOf(args: JSONObject): List<String> {
    val ids = args.optJSONArray("ids") ?: JSONArray()
    return (0 until ids.length()).mapNotNull { ids.optString(it, "").takeIf { id -> id.isNotEmpty() } }
  }

  // ---- reachability ----

  /** The reachable nodes that offer the phone capability, or an empty list and the reason it failed. */
  private fun phoneNodes(done: (List<PhoneLinkNode>, String?) -> Unit) {
    capabilities.getCapability(WearPhoneLinkCodec.PHONE_CAPABILITY, CapabilityClient.FILTER_REACHABLE)
      .addOnSuccessListener { info -> done(info.nodes.map { PhoneLinkNode(it.id, it.isNearby) }, null) }
      .addOnFailureListener { done(emptyList(), it.message ?: "the phone could not be looked up") }
  }

  private fun setReachable(reachable: Boolean, announce: Boolean) {
    val before = lastReachable
    lastReachable = reachable
    if (announce && before != reachable) emit("reachabilityChange", WearPhoneLinkCodec.reachabilityJson(reachable))
  }

  // ---- live listeners ----

  private fun startListening() {
    if (listening) return
    listening = true
    messages.addListener(messageListener)
    data.addListener(dataListener)
    capabilities.addListener(capabilityListener, WearPhoneLinkCodec.PHONE_CAPABILITY)
    // A change made while the app was closed or paused raises no event now.
    phoneNodes { nodes, _ -> setReachable(nodes.isNotEmpty(), announce = lastReachable != null) }
    readPhoneContext()
    scanQueued()
  }

  private fun stopListening() {
    if (!listening) return
    listening = false
    messages.removeListener(messageListener)
    data.removeListener(dataListener)
    capabilities.removeListener(capabilityListener)
  }

  /** The context the phone published while this app was closed. */
  private fun readPhoneContext() {
    val uri = Uri.Builder()
      .scheme("wear")
      .authority("*")
      .path(WearPhoneLinkCodec.PHONE_CONTEXT_PATH)
      .build()
    data.getDataItems(uri)
      .addOnSuccessListener { buffer ->
        try {
          if (buffer.count > 0) emitContext(buffer[0])
        } finally {
          buffer.release()
        }
      }
      .addOnFailureListener { log("the phone's context could not be read: \${it.message}") }
  }

  /** Queued messages that arrived while no listener ran: into the inbox, then deleted. */
  private fun scanQueued() {
    val uri = Uri.Builder()
      .scheme("wear")
      .authority("*")
      .path(WearPhoneLinkCodec.QUEUE_PHONE_PATH)
      .build()
    data.getDataItems(uri, DataClient.FILTER_PREFIX)
      .addOnSuccessListener { buffer ->
        var added = false
        try {
          for (item in buffer) {
            if (WearPhoneLinkQueue.receive(data, inbox, item)) added = true
          }
        } finally {
          buffer.release()
        }
        if (added) emit("queued", "{}")
      }
      .addOnFailureListener { log("the queued messages could not be read: \${it.message}") }
  }

  private fun emitContext(item: DataItem) {
    val json = DataMapItem.fromDataItem(item).dataMap.getString(WearPhoneLinkCodec.CONTEXT_KEY)
    val context = WearPhoneLinkCodec.decodeText(json)
    if (context != null) emit("context", context.toString()) else log("the phone's context is not a JSON object")
  }
}

/**
 * Queued messages of the phone on the watch, shared by the app and the
 * listener service: the durable inbox file and the hook through which the
 * service tells a running app that something arrived.
 */
object WearPhoneLinkQueue {
  /** Set by the running source; null when no runtime is alive in this process. */
  @Volatile var onQueued: (() -> Unit)? = null

  fun inbox(context: Context): WearPhoneLinkInboxFile =
    WearPhoneLinkInboxFile(File(context.filesDir, "wearjs/phone-link-inbox.json"))

  /**
   * Moves one queued item of the phone into the inbox and deletes the item
   * once it is stored. An item that is not a JSON object is deleted and
   * ignored. True when the message is new in the inbox.
   */
  fun receive(data: DataClient, inbox: WearPhoneLinkInboxFile, item: DataItem): Boolean {
    val uri = item.uri
    val id = WearPhoneLinkCodec.queueIdOf(uri.path, WearPhoneLinkCodec.QUEUE_PHONE_PATH)
    val message = try {
      WearPhoneLinkCodec.decodeText(DataMapItem.fromDataItem(item).dataMap.getString(WearPhoneLinkCodec.CONTEXT_KEY))
    } catch (e: Exception) {
      null
    }
    if (id == null || message == null) {
      data.deleteDataItems(uri)
      return false
    }
    val result = inbox.add(id, message.toString())
    if (result != InboxResult.FAILED) data.deleteDataItems(uri)
    return result == InboxResult.ADDED
  }
}

/**
 * Receives the phone's queued messages while the app is not running: the
 * Data Layer starts the service for a change under the queue path. It only
 * fills the inbox; the JS runtime reads it when it next runs.
 */
class WearPhoneLinkWatchService : WearableListenerService() {

  override fun onDataChanged(events: DataEventBuffer) {
    val data = Wearable.getDataClient(this)
    val inbox = WearPhoneLinkQueue.inbox(this)
    var added = false
    for (event in events) {
      // A deletion is the receiver's own clean-up of an item it has stored.
      if (event.type != DataEvent.TYPE_CHANGED) continue
      if (!WearPhoneLinkCodec.isUnder(event.dataItem.uri.path, WearPhoneLinkCodec.QUEUE_PHONE_PATH)) continue
      if (WearPhoneLinkQueue.receive(data, inbox, event.dataItem)) added = true
    }
    if (added) WearPhoneLinkQueue.onQueued?.invoke()
  }
}
`

/** The watch's capability declaration, so the phone app can find it. */
export const watchWearXml = `<?xml version="1.0" encoding="utf-8"?>
<resources xmlns:tools="http://schemas.android.com/tools"
    tools:keep="@array/android_wear_capabilities">
  <string-array name="android_wear_capabilities" translatable="false">
    <item>wearjs_watch</item>
  </string-array>
</resources>
`

/** The phone's capability declaration, so the watch can find it. */
export const phoneWearXml = `<?xml version="1.0" encoding="utf-8"?>
<resources xmlns:tools="http://schemas.android.com/tools"
    tools:keep="@array/android_wear_capabilities">
  <string-array name="android_wear_capabilities" translatable="false">
    <item>wearjs_phone</item>
  </string-array>
</resources>
`

/** Resource shrinking ignores tools:keep in values files; a raw resource file keeps the array. */
export const keepXml = `<?xml version="1.0" encoding="utf-8"?>
<resources xmlns:tools="http://schemas.android.com/tools"
    tools:keep="@array/android_wear_capabilities" />
`

/** The phone theme: a plain platform theme, no extra library. */
export const phoneThemesXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
  <style name="Theme.Phone" parent="@android:style/Theme.Material.Light.NoActionBar" />
</resources>
`

/** The manifest of the phone module; \`label\` is already escaped for an XML attribute. */
export const phoneManifestXml = (label: string): string => `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

  <application
      android:label="${label}"
      android:icon="@mipmap/ic_launcher"
      android:roundIcon="@mipmap/ic_launcher_round"
      android:theme="@style/Theme.Phone">

    <activity
        android:name="${PHONE_ACTIVITY}"
        android:exported="true">
      <intent-filter>
        <action android:name="android.intent.action.MAIN" />
        <category android:name="android.intent.category.LAUNCHER" />
      </intent-filter>
    </activity>

    <!-- Delivers a message or a context of the watch while the app is not
         running; the Data Layer starts the service for it. -->
    <service
        android:name="${PHONE_SERVICE}"
        android:exported="true">
      <intent-filter>
        <action android:name="com.google.android.gms.wearable.MESSAGE_RECEIVED" />
        <data android:scheme="wear" android:host="*" android:pathPrefix="/wearjs" />
      </intent-filter>
      <intent-filter>
        <action android:name="com.google.android.gms.wearable.DATA_CHANGED" />
        <data android:scheme="wear" android:host="*" android:pathPrefix="/wearjs" />
      </intent-filter>
    </service>
  </application>
</manifest>
`

/** The phone side of the wire format, and the service that receives while the app is closed. */
export const phoneWearPhoneLinkKt = (): string => `package ${PHONE_PACKAGE}

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import com.google.android.gms.wearable.CapabilityClient
import com.google.android.gms.wearable.DataClient
import com.google.android.gms.wearable.DataEvent
import com.google.android.gms.wearable.DataEventBuffer
import com.google.android.gms.wearable.DataItem
import com.google.android.gms.wearable.DataMapItem
import com.google.android.gms.wearable.MessageEvent
import com.google.android.gms.wearable.PutDataMapRequest
import com.google.android.gms.wearable.Wearable
import com.google.android.gms.wearable.WearableListenerService
import org.json.JSONObject

/**
 * The phone side of PhoneLink. A message or a context of the watch arrives
 * through WearPhoneLinkService, which the Data Layer starts when the app is
 * closed and calls while it is open too, so those are not listened for a
 * second time here. The live listener of start() follows the watch's
 * reachability. The callbacks run on the main thread; the latest message
 * and context are kept (in memory and in preferences) for a screen that
 * opens later. Every message from the watch, live or queued, goes to
 * onMessage; while it is null the messages wait in a persisted inbox keyed
 * by id (100 at most) and are handed over, in id order, when it is set.
 */
object WearPhoneLink {
  private const val PREFS = "wear_phone_link"
  private const val KEY_MESSAGE = "message"
  private const val KEY_CONTEXT = "context"
  private const val KEY_INBOX = "inbox"

  private val main = Handler(Looper.getMainLooper())
  private val inboxLock = Any()
  @Volatile private var appContext: Context? = null
  private var listening = false

  /** Receives each message of the watch; setting it hands over what is waiting. */
  var onMessage: ((JSONObject) -> Unit)? = null
    set(value) {
      field = value
      if (value != null) appContext?.let { app -> main.post { drain(app) } }
    }
  var onContext: ((JSONObject) -> Unit)? = null
  var onReachabilityChange: ((Boolean) -> Unit)? = null

  /** The latest message and context received from the watch, or null. */
  @Volatile var lastMessage: JSONObject? = null
    private set
  @Volatile var lastContext: JSONObject? = null
    private set

  private val capabilityListener = CapabilityClient.OnCapabilityChangedListener {
    // The event lists every node that offers the capability; the reachable ones are asked again.
    isReachable { reachable -> main.post { onReachabilityChange?.invoke(reachable) } }
  }

  /** Starts the live listener and loads what was received before; call while the app is in front. */
  fun start(context: Context) {
    val app = context.applicationContext
    appContext = app
    restore(app)
    if (!listening) {
      listening = true
      Wearable.getCapabilityClient(app).addListener(capabilityListener, WearPhoneLinkCodec.WATCH_CAPABILITY)
    }
    readWatchContext(app)
    scanQueued(app)
    main.post { drain(app) }
  }

  /** Queued messages of the watch whose event the service missed: into the inbox, then deleted. */
  private fun scanQueued(app: Context) {
    val uri = Uri.Builder()
      .scheme("wear")
      .authority("*")
      .path(WearPhoneLinkCodec.QUEUE_WATCH_PATH)
      .build()
    Wearable.getDataClient(app).getDataItems(uri, DataClient.FILTER_PREFIX)
      .addOnSuccessListener { buffer ->
        try {
          for (item in buffer) receiveQueued(app, item)
        } finally {
          buffer.release()
        }
      }
  }

  /** Stops the live listener; messages still arrive through the service. */
  fun stop() {
    val app = appContext ?: return
    if (listening) {
      listening = false
      Wearable.getCapabilityClient(app).removeListener(capabilityListener)
    }
  }

  /** Sends a message to the watch; \`done\` gets null on delivery, or the reason it failed. */
  fun send(message: JSONObject, done: (String?) -> Unit) {
    val app = appContext
    val problem = WearPhoneLinkCodec.payloadError("send", message)
    if (app == null || problem != null) {
      done(problem ?: "PhoneLink.send failed: start() has not been called")
      return
    }
    val bytes = WearPhoneLinkCodec.encode(message)
    watchNodes(app) { nodes, failure ->
      val node = WearPhoneLinkCodec.chooseNode(nodes)
      if (node == null) {
        done(if (failure != null) "PhoneLink.send failed: $failure" else "PhoneLink.send failed: the watch is not reachable")
      } else {
        Wearable.getMessageClient(app).sendMessage(node.id, WearPhoneLinkCodec.MESSAGE_PATH, bytes)
          .addOnSuccessListener { done(null) }
          .addOnFailureListener { done("PhoneLink.send failed: \${it.message ?: "the message was not sent"}") }
      }
    }
  }

  /**
   * Queues a message for the watch: a data item the Data Layer keeps until
   * the watch connects. \`done\` gets null once it is queued, or the reason it was not.
   */
  fun transfer(message: JSONObject, done: (String?) -> Unit) {
    val app = appContext
    val problem = WearPhoneLinkCodec.payloadError("transfer", message)
    if (app == null || problem != null) {
      done(problem ?: "PhoneLink.transfer failed: start() has not been called")
      return
    }
    val path = WearPhoneLinkCodec.queuePath(WearPhoneLinkCodec.QUEUE_PHONE_PATH, WearPhoneLinkCodec.newQueueId())
    val request = PutDataMapRequest.create(path)
    request.dataMap.putString(WearPhoneLinkCodec.CONTEXT_KEY, message.toString())
    Wearable.getDataClient(app).putDataItem(request.asPutDataRequest().setUrgent())
      .addOnSuccessListener { done(null) }
      .addOnFailureListener { done("PhoneLink.transfer failed: \${it.message ?: "the message was not queued"}") }
  }

  /** Publishes the phone's context for the watch; the watch sees the latest one. */
  fun updateContext(context: JSONObject, done: (String?) -> Unit = {}) {
    val app = appContext
    val problem = WearPhoneLinkCodec.payloadError("updateContext", context)
    if (app == null || problem != null) {
      done(problem ?: "PhoneLink.updateContext failed: start() has not been called")
      return
    }
    val request = PutDataMapRequest.create(WearPhoneLinkCodec.PHONE_CONTEXT_PATH)
    request.dataMap.putString(WearPhoneLinkCodec.CONTEXT_KEY, context.toString())
    Wearable.getDataClient(app).putDataItem(request.asPutDataRequest().setUrgent())
      .addOnSuccessListener { done(null) }
      .addOnFailureListener { done("PhoneLink.updateContext failed: \${it.message ?: "the context was not stored"}") }
  }

  /** Whether a watch with the app can receive a message now. */
  fun isReachable(done: (Boolean) -> Unit) {
    val app = appContext
    if (app == null) {
      done(false)
      return
    }
    watchNodes(app) { nodes, _ -> done(nodes.isNotEmpty()) }
  }

  private fun watchNodes(app: Context, done: (List<PhoneLinkNode>, String?) -> Unit) {
    Wearable.getCapabilityClient(app)
      .getCapability(WearPhoneLinkCodec.WATCH_CAPABILITY, CapabilityClient.FILTER_REACHABLE)
      .addOnSuccessListener { info -> done(info.nodes.map { PhoneLinkNode(it.id, it.isNearby) }, null) }
      .addOnFailureListener { done(emptyList(), it.message ?: "the watch could not be looked up") }
  }

  /** The context the watch published while the app was closed. */
  private fun readWatchContext(app: Context) {
    val uri = Uri.Builder().scheme("wear").authority("*").path(WearPhoneLinkCodec.WATCH_CONTEXT_PATH).build()
    Wearable.getDataClient(app).getDataItems(uri).addOnSuccessListener { buffer ->
      try {
        if (buffer.count > 0) receiveContext(app, contextOf(buffer[0]))
      } finally {
        buffer.release()
      }
    }
  }

  private fun contextOf(item: DataItem): JSONObject? =
    WearPhoneLinkCodec.decodeText(DataMapItem.fromDataItem(item).dataMap.getString(WearPhoneLinkCodec.CONTEXT_KEY))

  private fun restore(app: Context) {
    val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    if (lastMessage == null) lastMessage = WearPhoneLinkCodec.decodeText(prefs.getString(KEY_MESSAGE, null))
    if (lastContext == null) lastContext = WearPhoneLinkCodec.decodeText(prefs.getString(KEY_CONTEXT, null))
  }

  /** From the service: a live message of the watch (any thread). */
  internal fun receiveMessage(app: Context, bytes: ByteArray?) {
    val message = WearPhoneLinkCodec.decode(bytes) ?: return
    accept(app, WearPhoneLinkCodec.newQueueId(), message)
  }

  /** From the service: a queued message of the watch; the item is deleted once it is stored (any thread). */
  internal fun receiveQueued(app: Context, item: DataItem) {
    val uri = item.uri
    val id = WearPhoneLinkCodec.queueIdOf(uri.path, WearPhoneLinkCodec.QUEUE_WATCH_PATH)
    val message = try {
      WearPhoneLinkCodec.decodeText(DataMapItem.fromDataItem(item).dataMap.getString(WearPhoneLinkCodec.CONTEXT_KEY))
    } catch (e: Exception) {
      null
    }
    if (id != null && message != null) accept(app, id, message)
    Wearable.getDataClient(app).deleteDataItems(uri)
  }

  /** Keeps the message as the latest one and in the inbox, then hands the inbox over. */
  private fun accept(app: Context, id: String, message: JSONObject) {
    appContext = app.applicationContext
    val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    lastMessage = message
    synchronized(inboxLock) {
      val inbox = WearPhoneLinkInbox.fromJson(prefs.getString(KEY_INBOX, null))
      inbox.add(id, message.toString())
      prefs.edit().putString(KEY_MESSAGE, message.toString()).putString(KEY_INBOX, inbox.toJson()).apply()
    }
    main.post { drain(app) }
  }

  /** Hands the waiting messages to onMessage in id order, removing each after it was handed over (main thread). */
  private fun drain(app: Context) {
    val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    while (true) {
      val handler = onMessage ?: return
      val next = synchronized(inboxLock) {
        WearPhoneLinkInbox.fromJson(prefs.getString(KEY_INBOX, null)).entries().firstOrNull()
      } ?: return
      WearPhoneLinkCodec.decodeText(next.second)?.let { handler(it) }
      synchronized(inboxLock) {
        val inbox = WearPhoneLinkInbox.fromJson(prefs.getString(KEY_INBOX, null))
        inbox.remove(listOf(next.first))
        prefs.edit().putString(KEY_INBOX, inbox.toJson()).apply()
      }
    }
  }

  /** From the service or a read: the watch's context (any thread). */
  internal fun receiveContext(app: Context, context: JSONObject?) {
    if (context == null) return
    lastContext = context
    app.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY_CONTEXT, context.toString()).apply()
    main.post { onContext?.invoke(context) }
  }
}

/** Receives the watch's messages and context while the app is not running. */
class WearPhoneLinkService : WearableListenerService() {

  override fun onMessageReceived(event: MessageEvent) {
    if (event.path == WearPhoneLinkCodec.MESSAGE_PATH) WearPhoneLink.receiveMessage(this, event.data)
  }

  override fun onDataChanged(events: DataEventBuffer) {
    for (event in events) {
      // A deletion is the receiver's own clean-up of an item it has stored.
      if (event.type != DataEvent.TYPE_CHANGED) continue
      val path = event.dataItem.uri.path
      if (path == WearPhoneLinkCodec.WATCH_CONTEXT_PATH) {
        val json = DataMapItem.fromDataItem(event.dataItem).dataMap.getString(WearPhoneLinkCodec.CONTEXT_KEY)
        WearPhoneLink.receiveContext(this, WearPhoneLinkCodec.decodeText(json))
      } else if (WearPhoneLinkCodec.isUnder(path, WearPhoneLinkCodec.QUEUE_WATCH_PATH)) {
        WearPhoneLink.receiveQueued(this, event.dataItem)
      }
    }
  }
}
`

/** The sample screen of the phone app; app-owned, generated once. */
export const phoneMainActivityKt = (): string => `package ${PHONE_PACKAGE}

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import org.json.JSONObject

/**
 * The phone end of the PhoneLink sample: whether the watch is reachable, the
 * last message and context it sent, and three buttons that send to it. This
 * file is yours: \`wear sync\` never overwrites it. WearPhoneLink (the managed
 * file next to it) is the API to build on.
 */
class MainActivity : ComponentActivity() {

  private var reachable by mutableStateOf<Boolean?>(null)
  private var lastMessage by mutableStateOf("none yet")
  private var lastContext by mutableStateOf("none yet")
  private var status by mutableStateOf("")

  private fun seconds(): Long = System.currentTimeMillis() / 1000

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    setContent {
      MaterialTheme {
        Surface(modifier = Modifier.fillMaxSize()) {
          Column(
            modifier = Modifier.safeDrawingPadding().padding(24.dp).verticalScroll(rememberScrollState()),
          ) {
            Text("Watch link", style = MaterialTheme.typography.headlineMedium)
            Spacer(Modifier.height(16.dp))
            Text(
              when (reachable) {
                null -> "Watch: checking"
                true -> "Watch: reachable"
                false -> "Watch: not reachable"
              },
            )
            Spacer(Modifier.height(16.dp))
            Text("Last message from the watch", style = MaterialTheme.typography.titleSmall)
            Text(lastMessage)
            Spacer(Modifier.height(16.dp))
            Text("Last context from the watch", style = MaterialTheme.typography.titleSmall)
            Text(lastContext)
            Spacer(Modifier.height(24.dp))
            Button(
              onClick = {
                val message = JSONObject().put("kind", "ping").put("from", "phone").put("at", seconds())
                WearPhoneLink.send(message) { problem -> status = problem ?: "Message sent" }
              },
            ) { Text("Send to watch") }
            Spacer(Modifier.height(8.dp))
            Button(
              onClick = {
                WearPhoneLink.updateContext(JSONObject().put("phoneTime", seconds())) { problem ->
                  status = problem ?: "Context updated"
                }
              },
            ) { Text("Update context") }
            Spacer(Modifier.height(8.dp))
            Button(
              onClick = {
                val message = JSONObject().put("kind", "queued").put("from", "phone").put("at", seconds())
                WearPhoneLink.transfer(message) { problem -> status = problem ?: "Queued" }
              },
            ) { Text("Queue to watch") }
            Spacer(Modifier.height(16.dp))
            Text(status)
          }
        }
      }
    }
  }

  override fun onResume() {
    super.onResume()
    WearPhoneLink.onMessage = { lastMessage = it.toString() }
    WearPhoneLink.onContext = { lastContext = it.toString() }
    WearPhoneLink.onReachabilityChange = { reachable = it }
    WearPhoneLink.start(this)
    WearPhoneLink.lastMessage?.let { lastMessage = it.toString() }
    WearPhoneLink.lastContext?.let { lastContext = it.toString() }
    WearPhoneLink.isReachable { reachable = it }
  }

  override fun onPause() {
    WearPhoneLink.stop()
    WearPhoneLink.onMessage = null
    WearPhoneLink.onContext = null
    WearPhoneLink.onReachabilityChange = null
    super.onPause()
  }
}
`
