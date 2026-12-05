package wearjs.shell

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
 * app that declares the capability `wearjs_phone`; the live listeners (a
 * message, the phone's context, a change of reachability) run while the
 * activity is resumed, the pattern the Data Layer documents for a
 * foreground app. Everything runs on the main thread; answers go through
 * the `complete` closure of the call and events through `emit`.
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

  fun handle(method: String, argsJson: String, complete: WearCompletion) {
    val args = try { JSONObject(argsJson) } catch (e: Exception) { JSONObject() }
    main.post {
      when (method) {
        "send" -> send(args, complete)
        "updateContext" -> updateContext(args, complete)
        "transfer" -> transfer(args, complete)
        "takeQueued" -> complete(WearResult.json(inbox.snapshot().messagesJson()))
        "ackQueued" -> {
          inbox.remove(idsOf(args))
          complete(WearResult.ok)
        }
        "isReachable" -> phoneNodes { nodes, _ ->
          complete(WearResult.json(WearPhoneLinkCodec.reachabilityJson(nodes.isNotEmpty())))
        }
        else -> complete(WearResult.fail(WearErrorCode.NOT_IMPLEMENTED, "PhoneLink.$method is not supported"))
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

  private fun send(args: JSONObject, complete: WearCompletion) {
    val message = args.opt("message")
    val problem = payloadFailure("send", message)
    if (problem != null || message !is JSONObject) {
      // payloadFailure is null only for a JSON object.
      if (problem != null) complete(WearResult.Failure(problem))
      return
    }
    val bytes = WearPhoneLinkCodec.encode(message)
    phoneNodes { nodes, failure ->
      val node = WearPhoneLinkCodec.chooseNode(nodes)
      if (node == null) {
        if (failure != null) {
          complete(WearResult.fail(WearErrorCode.NATIVE_ERROR, "PhoneLink.send failed: $failure"))
        } else {
          complete(WearResult.fail(WearErrorCode.UNAVAILABLE, "PhoneLink.send failed: the phone is not reachable"))
        }
      } else {
        messages.sendMessage(node.id, WearPhoneLinkCodec.MESSAGE_PATH, bytes)
          .addOnSuccessListener { complete(WearResult.ok) }
          .addOnFailureListener {
            complete(WearResult.fail(wearErrorCodeOf(it), "PhoneLink.send failed: ${it.message ?: "the message was not sent"}"))
          }
      }
    }
  }

  private fun updateContext(args: JSONObject, complete: WearCompletion) {
    val context = args.opt("context")
    val problem = payloadFailure("updateContext", context)
    if (problem != null || context !is JSONObject) {
      // payloadFailure is null only for a JSON object.
      if (problem != null) complete(WearResult.Failure(problem))
      return
    }
    val request = PutDataMapRequest.create(WearPhoneLinkCodec.WATCH_CONTEXT_PATH)
    request.dataMap.putString(WearPhoneLinkCodec.CONTEXT_KEY, context.toString())
    // Urgent: the Data Layer delivers it now rather than in its next batch.
    data.putDataItem(request.asPutDataRequest().setUrgent())
      .addOnSuccessListener { complete(WearResult.ok) }
      .addOnFailureListener {
        complete(WearResult.fail(wearErrorCodeOf(it), "PhoneLink.updateContext failed: ${it.message ?: "the context was not stored"}"))
      }
  }

  /** Queues a message for the phone: a data item the Data Layer keeps until the phone connects. */
  private fun transfer(args: JSONObject, complete: WearCompletion) {
    val message = args.opt("message")
    val problem = payloadFailure("transfer", message)
    if (problem != null || message !is JSONObject) {
      // payloadFailure is null only for a JSON object.
      if (problem != null) complete(WearResult.Failure(problem))
      return
    }
    val path = WearPhoneLinkCodec.queuePath(WearPhoneLinkCodec.QUEUE_WATCH_PATH, WearPhoneLinkCodec.newQueueId())
    val request = PutDataMapRequest.create(path)
    request.dataMap.putString(WearPhoneLinkCodec.CONTEXT_KEY, message.toString())
    data.putDataItem(request.asPutDataRequest().setUrgent())
      .addOnSuccessListener { complete(WearResult.ok) }
      .addOnFailureListener {
        complete(WearResult.fail(wearErrorCodeOf(it), "PhoneLink.transfer failed: ${it.message ?: "the message was not queued"}"))
      }
  }

  /**
   * Why a call cannot carry [value], or null when it can: the texts of
   * WearPhoneLinkCodec.payloadError, which the phone module uses, with their codes.
   */
  private fun payloadFailure(method: String, value: Any?): WearFailure? {
    val what = if (method == "updateContext") "context" else "message"
    if (value !is JSONObject) {
      return WearFailure(WearErrorCode.INVALID_ARGUMENT, "PhoneLink.$method needs a $what that is a JSON object")
    }
    val size = WearPhoneLinkCodec.encode(value).size
    if (size > WearPhoneLinkCodec.MAX_PAYLOAD_BYTES) {
      return WearFailure(
        WearErrorCode.INVALID_ARGUMENT,
        "PhoneLink.$method failed: the $what is $size bytes as JSON; the limit is ${WearPhoneLinkCodec.MAX_PAYLOAD_BYTES}"
      )
    }
    return null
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
      .addOnFailureListener { log("the phone's context could not be read: ${it.message}") }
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
      .addOnFailureListener { log("the queued messages could not be read: ${it.message}") }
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
