package wearjs.phone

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
 * file is yours: `wear sync` never overwrites it. WearPhoneLink (the managed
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
