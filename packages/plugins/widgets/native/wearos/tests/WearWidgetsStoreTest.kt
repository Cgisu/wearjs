package wearjs.shell

import java.io.File
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** The widgets' file and its rules, and when a widget is redrawn. */
class WearWidgetsStoreTest {
  @get:Rule val folder = TemporaryFolder()

  private val file get() = File(folder.root, "wearjs/widgets.json")
  private val store get() = WearWidgetsStore(file)
  private val declared = WearWidgetContent("declared", text = "0")

  private fun entry(id: String, template: WearWidgetTemplate, route: String? = null, params: String = "{}") =
    WearWidgetEntry(id, id, template, 0, 0, "", null, route, params, declared)

  @Test fun showsTheDeclaredContentUntilTheAppPublishes() {
    val water = entry("water", WearWidgetTemplate.PROGRESS)
    assertEquals(declared, store.contentOf(water))
    val content = WearWidgetContent("Water", text = "4 of 8", progress = 0.5)
    assertEquals(WearWidgetsStore.Change.STORED, store.set("water", content))
    assertEquals(content, store.contentOf(water))
    assertEquals(WearWidgetsStore.Change.UNCHANGED, store.set("water", content))
    assertEquals(WearWidgetsStore.Change.STORED, store.set("water", null))
    assertEquals(declared, store.contentOf(water))
  }

  @Test fun keepsTheOtherWidgets() {
    val steps = WearWidgetContent("Steps", text = "6,240", unit = "steps")
    store.set("steps", steps)
    store.set("tea", WearWidgetContent("Tea", endsAt = 1798872912000, done = "Ready"))
    assertEquals(steps, store.read()["steps"])
    assertEquals(1798872912000, store.read()["tea"]?.endsAt)
  }

  @Test fun showsTheDeclaredContentForContentOfAnotherTemplate() {
    store.set("water", WearWidgetContent("Water", text = "4"))
    assertEquals(declared, store.contentOf(entry("water", WearWidgetTemplate.PROGRESS)))
    assertEquals(declared, store.contentOf(entry("water", WearWidgetTemplate.COUNTDOWN)))
    assertEquals("Water", store.contentOf(entry("water", WearWidgetTemplate.VALUE)).label)
  }

  @Test fun readsNothingFromAnotherFormatOrABrokenFile() {
    file.parentFile!!.mkdirs()
    for (text in listOf("", "{", """{"format":2,"widgets":{"water":{"label":"L","text":"T"}}}""", """{"format":1,"widgets":[]}""")) {
      file.writeText(text)
      assertEquals(emptyMap<String, WearWidgetContent>(), store.read())
    }
    assertEquals(WearWidgetsStore.Change.STORED, store.set("water", declared))
    assertEquals(1, store.read().size)
  }

  @Test fun failsWhenTheFileCannotBeWritten() {
    folder.newFile("wearjs")
    assertEquals(WearWidgetsStore.Change.FAILED, store.set("water", declared))
  }

  @Test fun readsTheContentOfACall() {
    assertEquals(
      WearWidgetContent("Water", text = "4 of 8", progress = 0.5),
      WearWidgetContent.from(JSONObject("""{"label":"Water","text":"4 of 8","progress":0.5}""")),
    )
    assertNull(WearWidgetContent.from(JSONObject("""{"text":"4"}""")))
    assertNull(WearWidgetContent.from(JSONObject("""{"label":4}""")))
    assertNull(WearWidgetContent.from(null))
  }

  @Test fun aTapIsAnOpenRequestOfTheDeclaredRoute() {
    val request = JSONObject(entry("water", WearWidgetTemplate.VALUE, "day", """{"offset":-1}""").openRequest()!!)
    assertEquals("surface", request.getString("source"))
    assertEquals("day", request.getString("route"))
    assertEquals(-1, request.getJSONObject("params").getInt("offset"))
    assertEquals("water", request.getJSONObject("detail").getString("widget"))
    assertEquals(false, JSONObject(entry("water", WearWidgetTemplate.VALUE).openRequest()!!).has("route"))
  }

  private var clock = 0L
  private val drawn = mutableListOf<String>()
  private fun redraws() = WearWidgetRedraws({ clock }, drawn::add)

  @Test fun redrawsOnceWhenTheAppLeavesTheFront() {
    val redraws = redraws()
    repeat(3) { assertNull(redraws.changed("water")) }
    redraws.changed("steps")
    assertEquals(emptyList<String>(), drawn)
    redraws.phase("inactive")
    assertEquals(listOf("water", "steps"), drawn)
    redraws.phase("background")
    assertEquals(2, drawn.size)
  }

  @Test fun redrawsAtMostEveryFiveMinutesInTheBackground() {
    val redraws = redraws()
    redraws.phase("background")
    assertNull(redraws.changed("water"))
    assertEquals(listOf("water"), drawn)
    clock = 60_000
    assertEquals(240_000L, redraws.changed("water"))
    assertNull(redraws.changed("steps").takeIf { it != 240_000L })
    assertEquals(listOf("water", "steps"), drawn)
    clock = 300_000
    assertNull(redraws.due())
    assertEquals(listOf("water", "steps", "water"), drawn)
  }

  @Test fun countsInMinutesForAWatchThatCannotCount() {
    val now = 1_000_000L
    val end = now + 150_000
    val steps = WearWidgetMinutes.steps(now, end)
    assertEquals(
      listOf(
        WearWidgetMinute(3, 0, end - 120_000),
        WearWidgetMinute(2, end - 120_000, end - 60_000),
        WearWidgetMinute(1, end - 60_000, end),
      ),
      steps,
    )
    assertEquals(0L, WearWidgetMinutes.freshness(now, end))
    assertEquals(emptyList<WearWidgetMinute>(), WearWidgetMinutes.steps(end, end))
  }

  @Test fun asksAgainDuringALongCountdown() {
    val end = 90 * 60_000L
    val steps = WearWidgetMinutes.steps(0, end)
    assertEquals(60, steps.size)
    assertEquals(90L, steps.first().minutes)
    assertEquals(WearWidgetMinute(31, end - 31 * 60_000, end), steps.last())
    assertEquals(30 * 60_000L, WearWidgetMinutes.freshness(0, end))
  }
}
