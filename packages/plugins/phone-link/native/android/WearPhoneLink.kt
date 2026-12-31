package wearjs.phone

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
import wearjs.shell.PhoneLinkNode
import wearjs.shell.WearPhoneLinkCodec
import wearjs.shell.WearPhoneLinkInbox

/**
 * The phone side of PhoneLink. A message or a context of the watch arrives
 * through WearPhoneLinkService, which the Data Layer starts when the app is
 * closed and calls while it is open too, so those are not listened for a
 * second time here. The live listener of start() follows the watch's
 * reachability. The callbacks run on the main thread. Every message from
 * the watch, live or queued, goes to onMessage; while it is null the
 * messages wait in a persisted inbox keyed by id (100 at most) and are
 * handed over, in id order, when it is set. A message that was handed over
 * or acknowledged is no longer stored; the latest one stays in memory, for a
 * screen that opens later, and the latest context in preferences.
 * Without onMessage, onQueued tells that a message is waiting: takeQueued
 * gives the waiting messages and ackQueued removes those handled. A failure
 * is a WearPhoneLinkError: a code and the message of the PhoneLink failure table.
 */
object WearPhoneLink {
  private const val PREFS = "wear_phone_link"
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
  /** Called on the main thread when a message waits in the inbox because onMessage is null. */
  var onQueued: (() -> Unit)? = null
  var onContext: ((JSONObject) -> Unit)? = null
  var onReachabilityChange: ((Boolean) -> Unit)? = null

  /** The latest message this process received from the watch, and the latest context, or null. */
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

  /** Sends a message to the watch; `done` gets null on delivery, or the failure. */
  fun sendMessage(message: JSONObject, done: (WearPhoneLinkError?) -> Unit) {
    val app = appContext
    val problem = WearPhoneLinkRules.payloadFailure("send", message)
    if (app == null || problem != null) {
      done(problem ?: WearPhoneLinkRules.notStarted("send"))
      return
    }
    val bytes = WearPhoneLinkCodec.encode(message)
    watchNodes(app) { nodes, failure ->
      val node = WearPhoneLinkCodec.chooseNode(nodes)
      if (node == null && failure != null) {
        done(WearPhoneLinkError.fail(WearErrorCode.NATIVE_ERROR, "PhoneLink.send failed: $failure"))
      } else if (node == null) {
        done(WearPhoneLinkError.fail(WearErrorCode.UNAVAILABLE, "PhoneLink.send failed: the watch is not reachable"))
      } else {
        Wearable.getMessageClient(app).sendMessage(node.id, WearPhoneLinkCodec.MESSAGE_PATH, bytes)
          .addOnSuccessListener { done(null) }
          .addOnFailureListener {
            done(WearPhoneLinkError.fail(WearErrorCode.NATIVE_ERROR, "PhoneLink.send failed: ${it.message ?: "the message was not sent"}"))
          }
      }
    }
  }

  /** [sendMessage] with the failure's message only. */
  fun send(message: JSONObject, done: (String?) -> Unit) = sendMessage(message) { done(it?.message) }

  /**
   * Queues a message for the watch: a data item the Data Layer keeps until
   * the watch connects. `done` gets null once it is queued, or the failure.
   */
  fun transferMessage(message: JSONObject, done: (WearPhoneLinkError?) -> Unit) {
    val app = appContext
    val problem = WearPhoneLinkRules.payloadFailure("transfer", message)
    if (app == null || problem != null) {
      done(problem ?: WearPhoneLinkRules.notStarted("transfer"))
      return
    }
    val path = WearPhoneLinkCodec.queuePath(WearPhoneLinkCodec.QUEUE_PHONE_PATH, WearPhoneLinkCodec.newQueueId())
    val request = PutDataMapRequest.create(path)
    request.dataMap.putString(WearPhoneLinkCodec.CONTEXT_KEY, message.toString())
    Wearable.getDataClient(app).putDataItem(request.asPutDataRequest().setUrgent())
      .addOnSuccessListener { done(null) }
      .addOnFailureListener {
        done(WearPhoneLinkError.fail(WearErrorCode.NATIVE_ERROR, "PhoneLink.transfer failed: ${it.message ?: "the message was not queued"}"))
      }
  }

  /** [transferMessage] with the failure's message only. */
  fun transfer(message: JSONObject, done: (String?) -> Unit) = transferMessage(message) { done(it?.message) }

  /** Publishes the phone's context for the watch; the watch sees the latest one. */
  fun publishContext(context: JSONObject, done: (WearPhoneLinkError?) -> Unit) {
    val app = appContext
    val problem = WearPhoneLinkRules.payloadFailure("updateContext", context)
    if (app == null || problem != null) {
      done(problem ?: WearPhoneLinkRules.notStarted("updateContext"))
      return
    }
    val request = PutDataMapRequest.create(WearPhoneLinkCodec.PHONE_CONTEXT_PATH)
    request.dataMap.putString(WearPhoneLinkCodec.CONTEXT_KEY, context.toString())
    Wearable.getDataClient(app).putDataItem(request.asPutDataRequest().setUrgent())
      .addOnSuccessListener { done(null) }
      .addOnFailureListener {
        done(WearPhoneLinkError.fail(WearErrorCode.NATIVE_ERROR, "PhoneLink.updateContext failed: ${it.message ?: "the context was not stored"}"))
      }
  }

  /** [publishContext] with the failure's message only. */
  fun updateContext(context: JSONObject, done: (String?) -> Unit = {}) = publishContext(context) { done(it?.message) }

  /**
   * The messages waiting in the inbox, in the order they were sent; empty
   * before start(). Nothing is removed until ackQueued, so a message whose
   * handling did not finish is taken again.
   */
  fun takeQueued(): List<WearPhoneLinkQueued> {
    val app = appContext ?: return emptyList()
    val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    return synchronized(inboxLock) { WearPhoneLinkRules.queued(WearPhoneLinkInbox.fromJson(prefs.getString(KEY_INBOX, null))) }
  }

  /** Removes handled messages from the inbox; ids it does not hold are ignored. */
  fun ackQueued(ids: Collection<String>) {
    val app = appContext ?: return
    val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    synchronized(inboxLock) {
      val inbox = WearPhoneLinkInbox.fromJson(prefs.getString(KEY_INBOX, null))
      if (inbox.remove(ids)) prefs.edit().putString(KEY_INBOX, inbox.toJson()).apply()
    }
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
    // An item whose message could not be written stays; start() reads it again.
    if (id != null && message != null && !accept(app, id, message)) return
    Wearable.getDataClient(app).deleteDataItems(uri)
  }

  /** Writes the message to the inbox, then hands the inbox over. False when it could not be written. */
  private fun accept(app: Context, id: String, message: JSONObject): Boolean {
    appContext = app.applicationContext
    val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    lastMessage = message
    var written = false
    val added = synchronized(inboxLock) {
      val inbox = WearPhoneLinkInbox.fromJson(prefs.getString(KEY_INBOX, null))
      val stored = inbox.add(id, message.toString())
      written = prefs.edit().putString(KEY_INBOX, inbox.toJson()).commit()
      stored
    }
    main.post {
      if (onMessage != null) drain(app) else if (added) onQueued?.invoke()
    }
    return written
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
