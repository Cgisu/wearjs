package wearjs.shell

import java.io.File
import java.nio.file.Files
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WearNotificationsStoreTest {

  private fun notification(id: String, at: Long = 1_000, priority: String = "default") =
    WearNotification(id, "Title " + id, "", at, priority, emptyList(), JSONObject())

  private fun tempFile(): File =
    File(Files.createTempDirectory("wear-notifications").toFile(), "wearjs/notifications.json")

  @Test
  fun parsesTheCompleteShapeTheScriptSends() {
    val json = JSONObject(
      """{"id":"stretch","title":"Time","body":"Two minutes","at":1700000000000,"priority":"high",
      "actions":[{"id":"snooze","title":"Snooze"}],"data":{"minutes":10}}""",
    )
    val parsed = WearNotification.fromJson(json)!!
    assertEquals("stretch", parsed.id)
    assertEquals("Two minutes", parsed.body)
    assertEquals(1_700_000_000_000L, parsed.at)
    assertEquals("high", parsed.priority)
    assertEquals(1, parsed.actions.size)
    assertEquals("snooze", parsed.actions[0].id)
    assertEquals("Snooze", parsed.actions[0].title)
    assertEquals(10, parsed.data.getInt("minutes"))
    val back = parsed.toJson()
    assertEquals("stretch", back.getString("id"))
    assertEquals(1_700_000_000_000L, back.getLong("at"))
    assertEquals("snooze", back.getJSONArray("actions").getJSONObject(0).getString("id"))
    assertEquals(10, back.getJSONObject("data").getInt("minutes"))
  }

  @Test
  fun fillsDefaultsAndRejectsWhatIsNotANotification() {
    val minimal = WearNotification.fromJson(JSONObject("""{"id":"a","title":"A","priority":"loud"}"""))!!
    assertEquals("", minimal.body)
    assertEquals(0L, minimal.at)
    assertEquals("default", minimal.priority)
    assertTrue(minimal.actions.isEmpty())
    assertEquals(0, minimal.data.length())
    assertNull(WearNotification.fromJson(null))
    assertNull(WearNotification.fromJson(JSONObject("""{"title":"A"}""")))
    assertNull(WearNotification.fromJson(JSONObject("""{"id":"a"}""")))
    assertNull(WearNotification.fromJson(JSONObject("""{"id":"a","title":"A","actions":[{"id":"x"}]}""")))
  }

  @Test
  fun choosesTheChannelOfAPriority() {
    assertEquals("wearjs_low", WearNotificationKeys.channelFor("low"))
    assertEquals("wearjs_default", WearNotificationKeys.channelFor("default"))
    assertEquals("wearjs_high", WearNotificationKeys.channelFor("high"))
  }

  @Test
  fun keepsOnlyLaterNotificationsAndReplacesById() {
    val store = WearNotificationsStore(null)
    store.replace(listOf(notification("a", 5_000), notification("b", 2_000), notification("c", 100)), 1_000)
    assertEquals(listOf("b", "a"), store.pending.map { it.id })
    store.replace(listOf(notification("a", 1_500)), 1_000)
    assertEquals(listOf("a", "b"), store.pending.map { it.id })
    assertEquals(1_500L, store.get("a")!!.at)
    // Scheduling an id for now replaces the pending one and shows it.
    store.replace(listOf(notification("a", 0)), 1_000)
    assertNull(store.get("a"))
  }

  @Test
  fun sortsEarliestFirstAndBreaksTiesById() {
    val store = WearNotificationsStore(null, listOf(notification("z", 3_000), notification("b", 2_000), notification("a", 2_000)))
    assertEquals(listOf("a", "b", "z"), store.pending.map { it.id })
  }

  @Test
  fun reportsWhatIsDue() {
    val store = WearNotificationsStore(null, listOf(notification("a", 2_000), notification("b", 3_000), notification("c", 4_000)))
    assertEquals(listOf("a", "b"), store.due(3_000).map { it.id })
    assertTrue(store.due(1_999).isEmpty())
  }

  @Test
  fun removesAndTakes() {
    val store = WearNotificationsStore(null, listOf(notification("a", 2_000), notification("b", 3_000), notification("c", 4_000)))
    assertEquals(listOf("a", "c"), store.remove(listOf("a", "c", "missing")).map { it.id })
    assertEquals(listOf("b"), store.pending.map { it.id })
    assertNull(store.take("a"))
    assertEquals("b", store.take("b")!!.id)
    assertTrue(store.pending.isEmpty())
  }

  @Test
  fun limitsPendingNotificationsToSixtyFour() {
    val full = (1..64).map { notification("n" + it, 10_000L + it) }
    val store = WearNotificationsStore(null, full)
    assertFalse(store.exceedsLimit(listOf(notification("n1", 20_000)), 1_000))
    assertTrue(store.exceedsLimit(listOf(notification("extra", 20_000)), 1_000))
    // A notification shown now does not count.
    assertFalse(store.exceedsLimit(listOf(notification("extra", 0)), 1_000))
    assertFalse(store.exceedsLimit(listOf(notification("extra", 1_000)), 1_000))
    // Replacing a pending one with a notification for now frees a slot.
    assertFalse(store.exceedsLimit(listOf(notification("n1", 0), notification("extra", 20_000)), 1_000))
    assertEquals(
      "Notifications.schedule failed: at most 64 notifications can be pending",
      WearNotificationsStore.PENDING_LIMIT_MESSAGE,
    )
  }

  @Test
  fun savesAtomicallyAndLoadsAgain() {
    val file = tempFile()
    val store = WearNotificationsStore(file)
    store.replace(listOf(notification("b", 3_000), notification("a", 2_000, "low")), 1_000)
    store.save()
    assertTrue(file.isFile)
    assertFalse(File(file.parentFile, "notifications.json.tmp").exists())
    val loaded = WearNotificationsStore.load(file)
    assertEquals(listOf("a", "b"), loaded.pending.map { it.id })
    assertEquals("low", loaded.get("a")!!.priority)
    loaded.remove(listOf("a"))
    loaded.save()
    assertEquals(listOf("b"), WearNotificationsStore.load(file).pending.map { it.id })
  }

  @Test
  fun aMissingOrDamagedFileIsEmpty() {
    val file = tempFile()
    assertTrue(WearNotificationsStore.load(file).pending.isEmpty())
    file.parentFile!!.mkdirs()
    file.writeText("{not json")
    assertTrue(WearNotificationsStore.load(file).pending.isEmpty())
    file.writeText("""{"notifications":[{"id":"ok","title":"T","at":5},{"title":"no id"}]}""")
    assertEquals(listOf("ok"), WearNotificationsStore.load(file).pending.map { it.id })
  }

  @Test
  fun bufferHoldsTwentyChoicesAndDropsTheOldest() {
    val buffer = NotificationChoiceBuffer()
    for (i in 1..25) buffer.add(NotificationChoice("n" + i, "tap", JSONObject()))
    val taken = buffer.take()
    assertEquals(20, taken.size)
    assertEquals("n6", taken.first().id)
    assertEquals("n25", taken.last().id)
    assertTrue(buffer.take().isEmpty())
  }

  @Test
  fun aChoiceCarriesItsIdActionAndData() {
    val json = NotificationChoice("stretch", "snooze", JSONObject().put("minutes", 10)).toJson()
    assertEquals("stretch", json.getString("id"))
    assertEquals("snooze", json.getString("actionId"))
    assertEquals(10, json.getJSONObject("data").getInt("minutes"))
    assertNotNull(json.optJSONObject("data"))
  }

  @Test
  fun aChoiceIsTakenOnlyWithThisInstallsSecret() {
    val secret = WearNotificationSecret.create()
    assertEquals(64, secret.length)
    assertTrue(secret.all { it in '0'..'9' || it in 'a'..'f' })
    assertTrue(WearNotificationSecret.matches(secret, secret))
    assertTrue(WearNotificationSecret.matches(secret, String(secret.toCharArray())))
    assertFalse(WearNotificationSecret.matches(secret, null))
    assertFalse(WearNotificationSecret.matches(secret, ""))
    assertFalse(WearNotificationSecret.matches(secret, secret.dropLast(1)))
    assertFalse(WearNotificationSecret.matches(secret, secret.dropLast(1) + (if (secret.last() == 'a') "b" else "a")))
    assertFalse(WearNotificationSecret.matches(null, secret))
    assertFalse(WearNotificationSecret.matches("", ""))
    // Every install has its own.
    assertFalse(WearNotificationSecret.matches(secret, WearNotificationSecret.create()))
  }
}
