package wearjs.phone.capacitor

import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONObject
import wearjs.phone.WearPhoneLink
import wearjs.phone.WearPhoneLinkError
import wearjs.phone.WearPhoneLinkRules

/**
 * The Capacitor plugin `PhoneLink`: the Android side of the wear.js phone
 * link (WearPhoneLink, native/android) for the
 * `@wearjs/plugin-phone-link/phone` API. The watch's messages wait in the
 * inbox of WearPhoneLink; the API takes them with takeQueued when the
 * `queued` event says they are there, and removes them with ackQueued once
 * its listeners have them. A failure is rejected with the code and the
 * message of the WearPhoneLinkError.
 */
@CapacitorPlugin(name = "PhoneLink")
class WearPhoneLinkCapacitorPlugin : Plugin() {

  override fun load() {
    // onMessage stays null, so every message of the watch waits in the inbox
    // until the API has handed it to its listeners.
    WearPhoneLink.onQueued = { notifyListeners("queued", JSObject()) }
    WearPhoneLink.onContext = { context -> notifyListeners("context", JSObject(context.toString())) }
    WearPhoneLink.onReachabilityChange = { reachable ->
      notifyListeners("reachabilityChange", JSObject().put("reachable", reachable))
    }
    WearPhoneLink.start(context)
  }

  override fun handleOnResume() {
    super.handleOnResume()
    WearPhoneLink.start(context)
  }

  override fun handleOnPause() {
    WearPhoneLink.stop()
    super.handleOnPause()
  }

  private fun PluginCall.fail(failure: WearPhoneLinkError) = reject(failure.message, failure.code.name)

  private fun PluginCall.finish(failure: WearPhoneLinkError?) {
    if (failure == null) resolve() else fail(failure)
  }

  /** The JSON object under [key], or null once the call is rejected with the check's failure. */
  private fun PluginCall.payload(key: String, method: String): JSONObject? {
    val value = data.opt(key)
    if (value is JSONObject) return value
    fail(WearPhoneLinkRules.payloadFailure(method, value)!!)
    return null
  }

  @PluginMethod
  fun send(call: PluginCall) {
    val message = call.payload("message", "send") ?: return
    WearPhoneLink.sendMessage(message) { call.finish(it) }
  }

  @PluginMethod
  fun transfer(call: PluginCall) {
    val message = call.payload("message", "transfer") ?: return
    WearPhoneLink.transferMessage(message) { call.finish(it) }
  }

  @PluginMethod
  fun updateContext(call: PluginCall) {
    val context = call.payload("context", "updateContext") ?: return
    WearPhoneLink.publishContext(context) { call.finish(it) }
  }

  @PluginMethod
  fun isReachable(call: PluginCall) {
    WearPhoneLink.isReachable { reachable -> call.resolve(JSObject().put("reachable", reachable)) }
  }

  @PluginMethod
  fun takeQueued(call: PluginCall) {
    val messages = JSArray()
    for (entry in WearPhoneLink.takeQueued()) {
      messages.put(JSObject().put("id", entry.id).put("message", entry.message))
    }
    call.resolve(JSObject().put("messages", messages))
  }

  @PluginMethod
  fun ackQueued(call: PluginCall) {
    val ids = call.data.optJSONArray("ids")
    val list = if (ids == null) emptyList() else (0 until ids.length()).mapNotNull { ids.optString(it, "").takeIf { id -> id.isNotEmpty() } }
    WearPhoneLink.ackQueued(list)
    call.resolve()
  }
}
