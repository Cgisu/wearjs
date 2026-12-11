package wearjs.shell

import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Links of the app's schemes read into open requests, on the JVM (WearLinks.kt). */
class WearLinksTest {
  private val logged = mutableListOf<String>()
  private val owner = Any()
  private val schemes = setOf("myapp", "my-app.dev")

  @Before
  fun setUp() {
    WearOpen.log = { logged.add(it) }
    WearOpen.claim(owner)
    WearOpen.take()
  }

  @After
  fun tearDown() {
    WearOpen.detach(owner)
    WearOpen.take()
  }

  private fun link(url: String) = WearLinks.parse(url, schemes).link

  private fun problem(url: String): String? {
    val parsed = WearLinks.parse(url, schemes)
    assertNull("$url was read as a link", parsed.link)
    return parsed.problem
  }

  @Test
  fun readsTheRouteAndTheParamsAsStrings() {
    val read = link("myapp://open/detail?id=r7&n=2")!!
    assertEquals("detail", read.route)
    assertEquals("r7", read.params.getString("id"))
    assertEquals("2", read.params.get("n"))
    assertEquals(2, read.params.length())
    assertEquals("run", link("my-app.dev://open/run")!!.route)
    assertEquals(0, link("myapp://open/run?")!!.params.length())
  }

  @Test
  fun decodesPercentEscapesAsUtf8AndKeepsAPlus() {
    val read = link("myapp://open/run%20a?q=a%2Bb+c&e=%C3%A9&empty=&flag")!!
    assertEquals("run a", read.route)
    assertEquals("a+b+c", read.params.getString("q"))
    assertEquals("é", read.params.getString("e"))
    assertEquals("", read.params.getString("empty"))
    assertEquals("", read.params.getString("flag"))
  }

  @Test
  fun leavesOutTheFragmentAndEmptyPairs() {
    val read = link("myapp://open/x?a=1&&b=2&#top")!!
    assertEquals("x", read.route)
    assertEquals(listOf("a", "b"), read.params.keys().asSequence().toList().sorted())
    assertEquals("x", link("myapp://open/x#a=1")!!.route)
  }

  @Test
  fun refusesASchemeThatIsNotConfigured() {
    for (url in listOf("other://open/x", "MYAPP://open/x", "https://open/x", "myapp2://open/x", "://open/x", "open/x")) {
      assertEquals(url, "its scheme is not one of this app", problem(url))
    }
  }

  @Test
  fun refusesAHostOtherThanOpen() {
    for (url in listOf("myapp://close/x", "myapp://OPEN/x", "myapp://user@open/x", "myapp://open:80/x", "myapp:///x", "myapp://?a=1")) {
      assertEquals(url, "its host is not \"open\"", problem(url))
    }
  }

  @Test
  fun refusesAMalformedUrl() {
    assertEquals("it is not <scheme>://open/<route>", problem("myapp:open/x"))
    assertEquals("it is not <scheme>://open/<route>", problem("myapp:/open/x"))
    for (url in listOf("myapp://open", "myapp://open/", "myapp://open/a/b", "myapp://open/x/", "myapp://open?x=1")) {
      assertEquals(url, "its path is not one route", problem(url))
    }
    for (url in listOf("myapp://open/%zz", "myapp://open/%4", "myapp://open/%C3", "myapp://open/%FF")) {
      assertEquals(url, "its route is not percent-encoded UTF-8", problem(url))
    }
    assertEquals("a parameter is not percent-encoded UTF-8", problem("myapp://open/x?a=%E2%82"))
    assertEquals("a parameter is not percent-encoded UTF-8", problem("myapp://open/x?%=1"))
    assertEquals("a parameter has no name", problem("myapp://open/x?=1"))
    assertEquals("a parameter is named twice", problem("myapp://open/x?a=1&a=2"))
    assertEquals("it holds a character outside ! to ~", problem("myapp://open/x?a=b c"))
    assertEquals("it holds a character outside ! to ~", problem("myapp://open/é"))
    assertEquals("it holds a character outside ! to ~", problem("myapp://open/x\n"))
    assertEquals("its route is not 1 to 64 characters", problem("myapp://open/" + "r".repeat(65)))
    assertEquals("r".repeat(64), link("myapp://open/" + "r".repeat(64))!!.route)
    val long = "myapp://open/x?a=" + "v".repeat(WearLinks.MAX_URL_LENGTH)
    assertEquals("it is longer than 4096 characters", problem(long))
  }

  @Test
  fun submitsARequestOfTheSourceUrl() {
    val scheme = WearLinks.SCHEMES.first()
    val url = "$scheme://open/detail?id=r7"
    assertTrue(WearLinks.receive(url, fresh = true))
    val value = JSONObject(WearOpen.take()!!)
    assertEquals(1, value.getInt("v"))
    assertEquals("url", value.getString("source"))
    assertEquals("detail", value.getString("route"))
    assertEquals("r7", value.getJSONObject("params").getString("id"))
    assertEquals(url, value.getJSONObject("detail").getString("url"))
    assertEquals(emptyList<String>(), logged)
  }

  @Test
  fun submitsNothingForAnIntentReadBeforeOrALinkThatIsNotOne() {
    val scheme = WearLinks.SCHEMES.first()
    assertFalse(WearLinks.receive("$scheme://open/detail", fresh = false))
    assertFalse(WearLinks.receive(null, fresh = true))
    assertFalse(WearLinks.receive("$scheme://open/a/b?token=secret", fresh = true))
    assertNull(WearOpen.take())
    // The log names the problem and never repeats the URL.
    assertEquals(listOf("ignored a link: it has no URL", "ignored a link: its path is not one route"), logged)
  }

  @Test
  fun takesTheSchemesOfTheConfiguration() {
    assertTrue(WearLinks.SCHEMES.isNotEmpty())
    for (scheme in WearLinks.SCHEMES) {
      assertTrue(scheme, Regex("[a-z][a-z0-9+.-]*").matches(scheme))
    }
  }
}
