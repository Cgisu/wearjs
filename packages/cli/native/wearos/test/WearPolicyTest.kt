package wearjs.shell

import java.io.ByteArrayInputStream
import java.io.InputStream
import java.net.URL
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class WearPolicyTest {

  /** The cases every shell and the preview are tested with (native/shared/network-policy-cases.json). */
  private val cases = JSONObject(__WEAR_TOKEN_NETWORK_POLICY_CASES__)

  private fun JSONArray.objects(): List<JSONObject> = (0 until length()).map { getJSONObject(it) }

  private fun JSONArray.strings(): List<String> = (0 until length()).map { getString(it) }

  private fun JSONObject.reason(key: String): String? = if (isNull(key)) null else getString(key)

  @Test
  fun hostsMatchTheAllowListAsInEveryShell() {
    for (case in cases.getJSONArray("hosts").objects()) {
      val host = case.getString("host")
      val allow = case.getJSONArray("allow").strings()
      assertEquals("$host with $allow", case.getBoolean("allowed"), wearHostAllowed(host, allow))
    }
  }

  @Test
  fun aBackslashOrAUserNameBeforeThePathIsRefusedFromTheText() {
    for (case in cases.getJSONArray("forms").objects()) {
      val text = case.getString("text")
      assertEquals(text, case.reason("reason"), wearUrlFormViolation(text))
    }
  }

  /** What the fetch path refuses before connecting: the form of the text, then the parsed URL. */
  private fun requestViolation(text: String, debuggable: Boolean, allow: List<String>): String? =
    wearUrlFormViolation(text) ?: wearNetworkViolation(URL(text), debuggable, allow)

  /** java.net.URL drops a leading "url:", so the user name shows only in the parsed URL. */
  @Test
  fun aUserNameBehindTheUrlPrefixIsRefusedFromTheParsedUrl() {
    for (text in listOf("url:https://user:pass@api.example.com/x", "URL:https://evil.test@api.example.com/")) {
      assertNull(text, wearUrlFormViolation(text))
      assertEquals(text, "URL has a user name or password", requestViolation(text, false, emptyList()))
    }
    assertNull(requestViolation("url:https://api.example.com/x", false, listOf("api.example.com")))
    val redirects = WearRedirects(URL("https://api.example.com/"), "GET", false, emptyList())
    assertEquals(
      "blocked by network policy: URL has a user name or password",
      redirects.follow(302, "url:https://user@api.example.com/x"),
    )
  }

  @Test
  fun aReleaseBuildReachesHttpsOnlyAndADebuggableBuildAlsoLoopback() {
    for (case in cases.getJSONArray("urls").objects()) {
      val url = case.getString("url")
      val allow = case.getJSONArray("allow").strings()
      val debug = if (case.has("wearosDebug")) case.reason("wearosDebug") else case.reason("debug")
      assertEquals("$url in a release build", case.reason("release"), requestViolation(url, false, allow))
      assertEquals("$url in a debuggable build", debug, requestViolation(url, true, allow))
    }
  }

  @Test
  fun credentialsStopAtARedirectThatLeavesTheOrigin() {
    for (case in cases.getJSONArray("redirects").objects()) {
      val redirects = WearRedirects(URL(case.getString("from")), "GET", true, emptyList())
      val location = case.getString("location")
      assertNull(location, redirects.follow(302, location))
      assertEquals(location, case.getBoolean("leavesOrigin"), redirects.dropsCredentials)
      for (name in listOf("Authorization", "cookie", "Proxy-Authorization")) {
        assertEquals("$location: $name", !case.getBoolean("leavesOrigin"), redirects.sends(name))
      }
      assertTrue(redirects.sends("Accept"))
    }
  }

  @Test
  fun aRedirectBackToTheOriginStillSendsNoCredentials() {
    val redirects = WearRedirects(URL("https://api.example.com/a"), "GET", false, emptyList())
    assertNull(redirects.follow(302, "https://cdn.example.com/b"))
    assertNull(redirects.follow(302, "https://api.example.com/c"))
    assertTrue(redirects.dropsCredentials)
    assertEquals(URL("https://api.example.com/c"), redirects.url)
    assertEquals(2, redirects.count)
  }

  @Test
  fun atMostFiveRedirectsAreFollowed() {
    assertEquals(5, WEAR_MAX_REDIRECTS)
    assertEquals(setOf(301, 302, 303, 307, 308), WEAR_REDIRECT_STATUSES)
    val redirects = WearRedirects(URL("https://a.test/"), "GET", false, emptyList())
    repeat(WEAR_MAX_REDIRECTS) { assertNull(redirects.follow(307, "/next")) }
    assertEquals("too many redirects", redirects.follow(307, "/next"))
  }

  @Test
  fun everyRedirectTargetPassesThePolicyFirst() {
    val allow = listOf("api.example.com")
    fun refusal(location: String, debuggable: Boolean = false) =
      WearRedirects(URL("https://api.example.com/a"), "GET", debuggable, allow).follow(302, location)
    assertEquals("blocked by network policy: host evil.test is not in network.allow", refusal("https://evil.test/"))
    assertEquals("blocked by network policy: only https URLs are allowed", refusal("http://api.example.com/"))
    assertEquals("blocked by network policy: only https URLs are allowed", refusal("http://localhost/"))
    assertNull(refusal("http://localhost/", debuggable = true))
    assertEquals("blocked by network policy: URL has a backslash before its path", refusal("//evil.test\\@api.example.com/"))
    assertEquals("blocked by network policy: URL has a backslash before its path", refusal("/\\evil.test/"))
    assertEquals("blocked by network policy: URL has a user name or password", refusal("https://u@api.example.com/"))
    val refused = WearRedirects(URL("https://api.example.com/a"), "GET", false, allow)
    refused.follow(302, "https://evil.test/")
    assertEquals(0, refused.count)
    assertEquals(URL("https://api.example.com/a"), refused.url)
  }

  @Test
  fun aSeeOtherTurnsTheRequestIntoAGetWithoutABody() {
    val post = WearRedirects(URL("https://a.test/"), "post", false, emptyList())
    assertNull(post.follow(307, "/keep"))
    assertEquals("POST", post.method)
    assertFalse(post.dropsBody)
    assertNull(post.follow(303, "/other"))
    assertEquals("GET", post.method)
    assertTrue(post.dropsBody)
    val moved = WearRedirects(URL("https://a.test/"), "PUT", false, emptyList())
    assertNull(moved.follow(301, "/moved"))
    assertEquals("GET", moved.method)
    assertTrue(moved.dropsBody)
    val head = WearRedirects(URL("https://a.test/"), "HEAD", false, emptyList())
    assertNull(head.follow(303, "/other"))
    assertEquals("HEAD", head.method)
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

  @Test
  fun exceptionsHaveTheirCodes() {
    assertEquals(WearErrorCode.PERMISSION_DENIED, wearErrorCodeOf(SecurityException("no")))
    assertEquals(WearErrorCode.CANCELLED, wearErrorCodeOf(java.util.concurrent.CancellationException()))
    assertEquals(WearErrorCode.TIMEOUT, wearErrorCodeOf(java.net.SocketTimeoutException()))
    assertEquals(WearErrorCode.TIMEOUT, wearErrorCodeOf(java.util.concurrent.TimeoutException()))
    assertEquals(WearErrorCode.INVALID_ARGUMENT, wearErrorCodeOf(IllegalArgumentException()))
    assertEquals(WearErrorCode.NATIVE_ERROR, wearErrorCodeOf(IllegalStateException()))
  }

  @Test
  fun aFailureKeepsItsCodeAndMessage() {
    val result = WearResult.fail(WearErrorCode.INVALID_ARGUMENT, "Greeter.greet needs a name")
    assertEquals(
      WearResult.Failure(WearFailure(WearErrorCode.INVALID_ARGUMENT, "Greeter.greet needs a name")),
      result,
    )
    assertEquals(WearResult.Success(null), WearResult.ok)
    assertEquals(WearResult.Success("{}"), WearResult.json("{}"))
  }

  @Test
  fun everyCodeHasItsWireName() {
    assertEquals(
      listOf(
        "CANCELLED", "PERMISSION_DENIED", "UNAVAILABLE", "DISABLED",
        "NOT_IMPLEMENTED", "INVALID_ARGUMENT", "TIMEOUT", "NATIVE_ERROR",
      ),
      WearErrorCode.values().map { it.name },
    )
  }

  @Test
  fun aMismatchIsDescribedFullyInADebuggableBuildOnly() {
    val message = WearLogPolicy.mismatch("bridge", "3", 2)
    assertEquals(
      "wear.js version mismatch: bridge protocol, script 3, shell 2. " +
        "Install one version of every @wearjs package, run \"wear sync\" and build the app again.",
      message,
    )
    assertTrue(WearLogPolicy.mismatch("other", "1", null).contains("shell none."))
    assertEquals(message, WearLogPolicy.incompatible(true, "bridge", message))
    assertEquals("incompatible bridge protocol", WearLogPolicy.incompatible(false, "bridge", message))
  }

  @Test
  fun anUnhandledRejectionIsLoggedWithItsReasonInADebuggableBuildOnly() {
    val report = "Unhandled promise rejection: Error: secret"
    assertEquals("js error: $report", WearLogPolicy.unhandledRejection(true, report))
    assertEquals("js error: unhandled promise rejection", WearLogPolicy.unhandledRejection(false, report))
  }

  @Test
  fun aRenderIsAcknowledgedOnlyAfterItIsApplied() {
    val steps = mutableListOf<String>()
    var main: (() -> Unit)? = null
    wearApplyOnMain(
      post = { task -> main = task },
      current = { true },
      apply = { steps.add("applied") },
      acknowledge = { steps.add("acknowledged") },
    )
    assertEquals(emptyList<String>(), steps)
    main!!.invoke()
    assertEquals(listOf("applied", "acknowledged"), steps)
  }

  @Test
  fun asksForNotificationsOnceFromAndroid13On() {
    assertTrue(wearAsksForNotifications(deviceSdk = 33, held = false, asked = false))
    assertTrue(wearAsksForNotifications(deviceSdk = 37, held = false, asked = false))
    // Before API 33 there is nothing to ask for.
    assertFalse(wearAsksForNotifications(deviceSdk = 32, held = false, asked = false))
    assertFalse(wearAsksForNotifications(deviceSdk = 36, held = true, asked = false))
    // Asked before, by a workout, a session or the notifications plugin: the answer stands.
    assertFalse(wearAsksForNotifications(deviceSdk = 36, held = false, asked = true))
  }

  @Test
  fun aRenderOfAReplacedScriptIsDroppedAndStillAcknowledged() {
    val steps = mutableListOf<String>()
    wearApplyOnMain(
      post = { task -> task() },
      current = { false },
      apply = { steps.add("applied") },
      acknowledge = { steps.add("acknowledged") },
    )
    assertEquals(listOf("acknowledged"), steps)
  }
}
