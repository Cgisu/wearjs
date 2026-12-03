package wearjs.shell

import java.io.ByteArrayInputStream
import java.io.InputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class WearPolicyTest {

  @Test
  fun anEmptyAllowListAllowsEveryHost() {
    assertTrue(wearHostAllowed("anything.test", emptyList()))
  }

  @Test
  fun exactEntriesMatchOnlyExactly() {
    assertTrue(wearHostAllowed("api.example.com", listOf("api.example.com")))
    assertFalse(wearHostAllowed("x.api.example.com", listOf("api.example.com")))
    assertFalse(wearHostAllowed("example.com", listOf("api.example.com")))
  }

  @Test
  fun wildcardsMatchSubdomainsButNotTheBareDomainOrLookalikes() {
    val allow = listOf("*.example.com")
    assertTrue(wearHostAllowed("a.example.com", allow))
    assertTrue(wearHostAllowed("a.b.example.com", allow))
    assertFalse(wearHostAllowed("example.com", allow))
    assertFalse(wearHostAllowed("evilexample.com", allow))
    assertFalse(wearHostAllowed("example.com.evil.test", allow))
  }

  @Test
  fun caseAndATrailingDotAreIgnored() {
    assertTrue(wearHostAllowed("API.Example.com.", listOf("api.example.com")))
  }

  @Test
  fun aBodyWithinTheLimitIsRead() {
    val text = "é".repeat(5)
    assertEquals(text, wearReadBody(ByteArrayInputStream(text.toByteArray()), -1, 10))
    assertEquals("", wearReadBody(null, -1, 10))
  }

  @Test
  fun aBodyOverTheLimitFailsWithTheLimitInTheMessage() {
    val error = assertThrows(WearFetchTooLarge::class.java) {
      wearReadBody(ByteArrayInputStream(ByteArray(11)), -1, 10)
    }
    assertEquals("response body exceeds the 10 bytes fetch limit", error.message)
  }

  @Test
  fun anAnnouncedLengthOverTheLimitFailsBeforeReading() {
    var read = false
    var closed = false
    val stream = object : InputStream() {
      override fun read(): Int {
        read = true
        return -1
      }
      override fun close() {
        closed = true
      }
    }
    assertThrows(WearFetchTooLarge::class.java) { wearReadBody(stream, 11, 10) }
    assertFalse(read)
    assertTrue(closed)
  }

  @Test
  fun theDefaultLimitIsEightMegabytes() {
    assertEquals(8 * 1024 * 1024, WEAR_MAX_FETCH_BODY_BYTES)
    assertEquals("response body exceeds the 8 MB fetch limit", wearFetchLimitMessage(WEAR_MAX_FETCH_BODY_BYTES))
    val body = ByteArray(WEAR_MAX_FETCH_BODY_BYTES) { 'a'.code.toByte() }
    assertEquals(WEAR_MAX_FETCH_BODY_BYTES, wearReadBody(ByteArrayInputStream(body), -1).length)
    assertThrows(WearFetchTooLarge::class.java) {
      wearReadBody(ByteArrayInputStream(ByteArray(WEAR_MAX_FETCH_BODY_BYTES + 1)), -1)
    }
  }

  @Test
  fun aReleaseBuildLogsNoScriptText() {
    assertEquals("hello", WearLogPolicy.console(true, "hello"))
    assertNull(WearLogPolicy.console(false, "hello"))
    assertEquals("js error in app.js: secret", WearLogPolicy.error(true, "app.js", "secret"))
    assertEquals("js error in app.js", WearLogPolicy.error(false, "app.js", "secret"))
    assertEquals("image assets/a.png: missing", WearLogPolicy.image(true, "assets/a.png", "missing"))
    assertNull(WearLogPolicy.image(false, "assets/a.png", "missing"))
    assertEquals("first render after 42 ms", WearLogPolicy.firstRender(true, 42))
    assertNull(WearLogPolicy.firstRender(false, 42))
  }

  @Test
  fun theCacheKeepsTheMostRecentlyUsedValues() {
    val cache = WearLruCache<String, Int>(2)
    cache["a"] = 1
    cache["b"] = 2
    assertEquals(1, cache["a"])
    cache["c"] = 3
    assertNull(cache["b"])
    assertEquals(1, cache["a"])
    assertEquals(3, cache["c"])
    assertEquals(2, cache.size)
    assertEquals(__WEAR_TOKEN_IMAGE_CACHE_CAPACITY__, WearLruCache<String, Int>().capacity)
  }
__WEAR_TOKEN_WEAR_ERRORS_TESTS__}
