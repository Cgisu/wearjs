package wearjs.shell

import java.nio.file.Files
import java.io.File
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WearPushModelTest {

  @Test
  fun readsTheNotificationOfAPushMessage() {
    val parsed = WearPushPayload.parse(
      """{"id":"msg-1","title":"Goal","body":"Ten thousand steps","priority":"high","data":{"screen":"goal"}}""",
    )!!
    assertEquals("msg-1", parsed.id)
    assertEquals("Goal", parsed.title)
    assertEquals("Ten thousand steps", parsed.body)
    assertEquals("high", parsed.priority)
    assertEquals("goal", parsed.data.getString("screen"))
    assertEquals(0L, parsed.at)
    assertTrue(parsed.actions.isEmpty())
  }

  @Test
  fun fillsDefaultsAndIgnoresTimeAndButtons() {
    val parsed = WearPushPayload.parse(
      """{"id":"a","title":"A","at":99,"actions":[{"id":"x","title":"X"}],"data":"not an object"}""",
    )!!
    assertEquals("", parsed.body)
    assertEquals("default", parsed.priority)
    assertEquals(0L, parsed.at)
    assertTrue(parsed.actions.isEmpty())
    assertEquals(0, parsed.data.length())
  }

  @Test
  fun keepsTheScreenToOpen() {
    val shown = WearPushPayload.parse("""{"id":"p1","title":"Hi","open":{"route":"run","params":{"id":"r7"}}}""")!!
    assertEquals("run", shown.openFor("tap")!!.getString("route"))
    assertEquals("r7", shown.openFor("tap")!!.getJSONObject("params").getString("id"))
    assertEquals(null, WearPushPayload.parse("""{"id":"p2","title":"Hi"}""")!!.open)
  }

  @Test
  fun ignoresWhatIsNotANotification() {
    assertNull(WearPushPayload.parse(null))
    assertNull(WearPushPayload.parse(""))
    assertNull(WearPushPayload.parse("{not json"))
    assertNull(WearPushPayload.parse("[]"))
    assertNull(WearPushPayload.parse("""{"title":"no id"}"""))
    assertNull(WearPushPayload.parse("""{"id":"no title"}"""))
  }

  @Test
  fun writesTheTokenFileAtomically() {
    val file = File(Files.createTempDirectory("wear-push").toFile(), "wearjs/push-token.json")
    WearPushToken.write(file, "token-1", "com.example.watch", 1_700_000_000_000L)
    WearPushToken.write(file, "token-2", "com.example.watch", 1_700_000_000_500L)
    assertFalse(File(file.parentFile, "push-token.json.tmp").exists())
    val json = JSONObject(file.readText())
    assertEquals("token-2", json.getString("token"))
    assertEquals("production", json.getString("environment"))
    assertEquals("com.example.watch", json.getString("topic"))
    assertEquals(1_700_000_000_500L, json.getLong("updated"))
    assertEquals(4, json.length())
  }

  @Test
  fun answersWithTheTokenAndPlatform() {
    val json = JSONObject(WearPushToken.answer("abc"))
    assertEquals("abc", json.getString("token"))
    assertEquals("fcm", json.getString("platform"))
    assertEquals("production", json.getString("environment"))
  }
}
