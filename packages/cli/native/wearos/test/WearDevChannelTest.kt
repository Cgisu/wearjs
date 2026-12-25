package wearjs.shell

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

class WearDevChannelTest {

  @Test
  fun buildsUrlsWithTheTokenFirstAndEncodedValues() {
    assertEquals(
      "http://10.0.2.2:5173/__wear/device/events?token=a+b%26c&session=s%2F1",
      DevProtocol.url(
        "http://10.0.2.2:5173/",
        DevProtocol.EVENTS,
        "a b&c",
        listOf("session" to "s/1"),
      ),
    )
    assertEquals(
      "http://127.0.0.1:9/__wear/device/commands?token=t&session=x&wait=25",
      DevProtocol.url(
        "http://127.0.0.1:9",
        DevProtocol.COMMANDS,
        "t",
        listOf("session" to "x", "wait" to "25"),
      ),
    )
  }

  @Test
  fun helloBodyNamesTheClientTheAppAndTheProtocol() {
    val body = JSONObject(DevProtocol.helloBody("client-1", "com.example.app", "Test Watch"))
    assertEquals("client-1", body.getString("clientId"))
    assertEquals("wearos", body.getString("platform"))
    assertEquals("com.example.app", body.getString("appId"))
    assertEquals("Test Watch", body.getString("name"))
    assertEquals(WearGenerated.DEVTOOLS_VERSION, body.getInt("protocolVersion"))
    assertEquals(WEAR_SHELL_FINGERPRINT, body.getString("shell"))
    assertTrue(Regex("[0-9a-f]{16}").matches(body.getString("shell")))
    assertFalse(body.has("bundle"))
  }

  @Test
  fun helloBodyNamesTheLoadedBuildOnlyAfterAReload() {
    val body = JSONObject(DevProtocol.helloBody("client-1", "com.example.app", "Test Watch", "7"))
    assertEquals("7", body.getString("bundle"))
    assertEquals("client-1", body.getString("clientId"))
  }

  @Test
  fun backoffDoublesFromOneSecondToFifteenAndResets() {
    val backoff = DevBackoff()
    assertEquals(listOf(1000L, 2000L, 4000L, 8000L, 15000L, 15000L), List(6) { backoff.next() })
    backoff.reset()
    assertEquals(1000L, backoff.next())
  }

  @Test
  fun outboxKeepsTheNewestBatchesInOrder() {
    val outbox = DevOutbox(3)
    assertEquals(0, outbox.add("1"))
    assertEquals(0, outbox.add("2"))
    assertEquals(0, outbox.add("3"))
    assertEquals(1, outbox.add("4"))
    assertEquals(3, outbox.size())
    assertEquals("2", outbox.peek())
    outbox.removeIfHead("2")
    assertEquals("3", outbox.peek())
    outbox.clear()
    assertTrue(outbox.isEmpty())
  }

  @Test
  fun outboxHoldsAtMostOneHundredBatchesInTheChannel() {
    val outbox = DevOutbox(100)
    for (index in 1..150) outbox.add(index.toString())
    assertEquals(100, outbox.size())
    assertEquals("51", outbox.peek())
  }

  @Test
  fun parsesCommandAnswers() {
    assertNull(DevProtocol.parseCommands("[]"))
    assertNull(DevProtocol.parseCommands(""))
    assertNull(DevProtocol.parseCommands("not json"))
    assertNull(DevProtocol.parseCommands("{}"))
    assertEquals("""[{"type":"back"}]""", DevProtocol.parseCommands("""[ {"type": "back"} ]"""))
  }

  @Test
  fun splitsAnAnswerIntoCommandsAndInstructionsInOrder() {
    val items = DevItems.parse(
      """[{"type":"a"},{"channel":"reload","bundle":"3"},{"type":"b"},{"type":"c"}]""",
    )
    assertEquals(
      listOf(
        DevItem.Commands("""[{"type":"a"}]"""),
        DevItem.Reload("3"),
        DevItem.Commands("""[{"type":"b"},{"type":"c"}]"""),
      ),
      items,
    )
  }

  @Test
  fun aReloadOfATestRunKeepsTheSnapshot() {
    assertEquals(
      listOf(DevItem.Reload("4", keepSnapshot = true), DevItem.Reload("5")),
      DevItems.parse(
        """[{"channel":"reload","bundle":"4","keepSnapshot":true},{"channel":"reload","bundle":"5"}]""",
      ),
    )
    assertFalse(DevItem.Reload("5").keepSnapshot)
  }

  @Test
  fun anAnswerWithoutInstructionsIsOneCommandsItem() {
    assertEquals(
      listOf(DevItem.Commands("""[{"type":"back"},{"type":"requestSnapshot"}]""")),
      DevItems.parse("""[{"type":"back"},{"type":"requestSnapshot"}]"""),
    )
    assertEquals(emptyList<DevItem>(), DevItems.parse("[]"))
    assertEquals(emptyList<DevItem>(), DevItems.parse("not json"))
  }

  @Test
  fun aDisplayInstructionDimsTheScreenOrTurnsItOn() {
    assertEquals(
      listOf(
        DevItem.Display(true),
        DevItem.Commands("""[{"type":"back"}]"""),
        DevItem.Display(false),
        DevItem.Ignored("display without a state of dimmed or on"),
      ),
      DevItems.parse(
        """[{"channel":"display","state":"dimmed"},{"type":"back"},{"channel":"display","state":"on"},{"channel":"display","state":"dark"}]""",
      ),
    )
  }

  @Test
  fun theDisplayEventCarriesTheStateAndTheDetailsOfTheDimmedScreen() {
    fun text(args: List<WearArg>) = args.map { (it as WearArg.Str).value }
    assertEquals(listOf("Ui", "display", """{"state":"on"}"""), text(wearDisplayEvent(null)))
    assertEquals(
      listOf("Ui", "display", """{"state":"dimmed","updates":"minute","burnIn":true,"lowBit":false}"""),
      text(wearDisplayEvent(WearDimmed(burnIn = true, lowBit = false))),
    )
  }

  @Test
  fun refusesInstructionsItDoesNotActOn() {
    val items = DevItems.parse(
      """[{"channel":"other"},{"channel":"reload"},{"channel":"reload","bundle":"../x"},{"channel":"reload","bundle":""}]""",
    )
    assertEquals(4, items.size)
    assertTrue(items.all { it is DevItem.Ignored })
  }

  @Test
  fun bundleIdsAreShortAndMadeOfSafeCharacters() {
    assertTrue(DevItems.isBundleId("12"))
    assertTrue(DevItems.isBundleId("a-b_C9"))
    assertFalse(DevItems.isBundleId(""))
    assertFalse(DevItems.isBundleId("a/b"))
    assertFalse(DevItems.isBundleId("a.js"))
    assertFalse(DevItems.isBundleId("x".repeat(33)))
  }

  @Test
  fun aDevelopmentBuildLoadsAtMostEightMegabytes() {
    assertEquals(8 * 1024 * 1024, DevProtocol.MAX_BUNDLE_BYTES)
    val text = "x".repeat(100)
    assertEquals(text, UrlConnectionHttp.readBounded(text.byteInputStream(), 100))
    assertThrows(IOException::class.java) { UrlConnectionHttp.readBounded(text.byteInputStream(), 99) }
  }

  @Test
  fun readsTheBundleHeaderWhateverItsCase() {
    val response = DevHttpResponse(200, "", mapOf("x-wear-bundle-id" to "7"))
    assertEquals("7", response.header("X-Wear-Bundle-Id"))
    assertNull(DevHttpResponse(200, "").header("X-Wear-Bundle-Id"))
  }

  @Test
  fun parsesSessionAnswers() {
    assertEquals("s1", DevProtocol.parseSessionId("""{"sessionId":"s1","pollMs":25000}"""))
    assertNull(DevProtocol.parseSessionId("{}"))
    assertNull(DevProtocol.parseSessionId("oops"))
  }

  @Test
  fun configNeedsAServerAndATokenAndKeepsTheClientId() {
    assertNull(DevChannelConfig.from(null, null, null))
    assertNull(DevChannelConfig.from("http://10.0.2.2:5173", null, "c"))
    assertNull(DevChannelConfig.from("", "t", "c"))
    assertNull(DevChannelConfig.from("ftp://10.0.2.2", "t", "c"))
    val config = DevChannelConfig.from("http://10.0.2.2:5173/", "t", "c", { "generated" })!!
    assertEquals("http://10.0.2.2:5173", config.server)
    assertEquals("t", config.token)
    assertEquals("c", config.clientId)
    assertEquals(
      "generated",
      DevChannelConfig.from("https://host", "t", null, { "generated" })!!.clientId,
    )
  }

  @Test
  fun theChannelFileHoldsKeyValueLines() {
    val config = DevChannelConfig.parse("server=http://127.0.0.1:5173\ntoken=abc\nclient=dev-1\n")!!
    assertEquals(DevChannelConfig("http://127.0.0.1:5173", "abc", "dev-1"), config)
    assertNull(DevChannelConfig.parse("server=http://127.0.0.1:5173\n"))
    assertNull(DevChannelConfig.parse("not a channel"))
  }

  @Test
  fun theChannelFileIsReadOnceAndDeleted() {
    val directory = java.nio.file.Files.createTempDirectory("wear-dev").toFile()
    try {
      val file = java.io.File(directory, DevChannelConfig.FILE_NAME)
      assertNull(DevChannelConfig.take(directory))
      file.writeText("server=http://10.0.2.2:5173\ntoken=t\nclient=c\n")
      assertEquals(DevChannelConfig("http://10.0.2.2:5173", "t", "c"), DevChannelConfig.take(directory))
      assertFalse(file.exists())
      assertNull(DevChannelConfig.take(directory))
      // A malformed or oversized file is deleted too, and starts no channel.
      file.writeText("token=t\n")
      assertNull(DevChannelConfig.take(directory))
      assertFalse(file.exists())
      file.writeText("server=http://10.0.2.2:5173\ntoken=" + "t".repeat(DevChannelConfig.MAX_FILE_BYTES) + "\n")
      assertNull(DevChannelConfig.take(directory))
      assertFalse(file.exists())
    } finally {
      directory.deleteRecursively()
    }
  }

  /** Answers like the dev server: one session, events accepted, one command, then a poll that waits. */
  private class ScriptedHttp : DevHttp {
    val requests = LinkedBlockingQueue<String>()
    private val released = CountDownLatch(1)
    @Volatile private var commandServed = false

    override fun request(method: String, url: String, body: String?, readTimeoutMs: Int): DevHttpResponse {
      requests.add(method + " " + url + (if (body != null) " " + body else ""))
      if (url.contains("/__wear/device/hello")) {
        return DevHttpResponse(200, """{"sessionId":"s1","pollMs":25000}""")
      }
      if (url.contains("/__wear/device/events")) {
        return DevHttpResponse(200, "")
      }
      if (!commandServed) {
        commandServed = true
        return DevHttpResponse(200, """[{"type":"back"}]""")
      }
      released.await()
      throw IOException("cancelled")
    }

    override fun cancel() {
      released.countDown()
    }
  }

  @Test
  fun registersPostsInOrderDeliversCommandsAndStops() {
    val http = ScriptedHttp()
    val delivered = LinkedBlockingQueue<String>()
    val config = DevChannelConfig("http://10.0.2.2:5173", "tok", "client-1")
    val channel = WearDevChannel(config, "com.example.app", "Test Watch", http) { delivered.add(it) }
    channel.begin()
    channel.post("[1]")
    channel.post("[2]")

    assertEquals("""[{"type":"back"}]""", delivered.poll(5, TimeUnit.SECONDS))

    // The two threads race, so wait until both the events and a poll were seen.
    val seen = ArrayList<String>()
    while (seen.count { it.contains("/events") } < 2 || seen.none { it.startsWith("GET ") }) {
      seen.add(http.requests.poll(5, TimeUnit.SECONDS) ?: throw AssertionError("timed out"))
    }
    channel.stop()

    val hello = seen.first { it.contains("/hello") }
    assertTrue(hello.startsWith("POST http://10.0.2.2:5173/__wear/device/hello?token=tok "))
    assertEquals("client-1", JSONObject(hello.substringAfter("token=tok ")).getString("clientId"))
    val events = seen.filter { it.contains("/events") }
    assertEquals(
      listOf(
        "POST http://10.0.2.2:5173/__wear/device/events?token=tok&session=s1 [1]",
        "POST http://10.0.2.2:5173/__wear/device/events?token=tok&session=s1 [2]",
      ),
      events,
    )
    assertTrue(seen.any { it.startsWith("GET ") && it.endsWith("&session=s1&wait=25") })
    channel.post("[3]")
    assertFalse(http.requests.any { it.endsWith(" [3]") })
  }

  /** Serves a poll that mixes a command with a reload, then the bundle route. */
  private class ReloadHttp(
    private val bundleId: String,
    private val instruction: String = """{"channel":"reload","bundle":"2"}""",
  ) : DevHttp {
    val requests = LinkedBlockingQueue<String>()
    private val released = CountDownLatch(1)
    @Volatile private var served = false

    override fun request(method: String, url: String, body: String?, readTimeoutMs: Int): DevHttpResponse {
      requests.add(method + " " + url + (if (body != null) " " + body else ""))
      if (url.contains("/__wear/device/hello")) return DevHttpResponse(200, """{"sessionId":"s1","pollMs":25000}""")
      if (url.contains("/__wear/device/events")) return DevHttpResponse(200, "")
      if (url.contains("/__wear/device/bundle")) {
        return DevHttpResponse(200, "var app = 1", mapOf("x-wear-bundle-id" to bundleId))
      }
      if (!served) {
        served = true
        return DevHttpResponse(200, """[{"type":"back"},$instruction,{"type":"requestSnapshot"}]""")
      }
      released.await()
      throw IOException("cancelled")
    }

    override fun cancel() {
      released.countDown()
    }
  }

  @Test
  fun handsKeepSnapshotOfTheInstructionToTheReload() {
    val http = ReloadHttp("2", """{"channel":"reload","bundle":"2","keepSnapshot":true}""")
    val loaded = LinkedBlockingQueue<String>()
    val config = DevChannelConfig("http://10.0.2.2:5173", "tok", "client-1")
    val channel = WearDevChannel(
      config, "com.example.app", "Test Watch", http,
      { source, build, keepSnapshot -> loaded.add(build + ":" + source + (if (keepSnapshot) ":keep" else "")) },
      note = { _, _ -> },
    ) { }
    channel.begin()
    assertEquals("2:var app = 1:keep", loaded.poll(5, TimeUnit.SECONDS))
    channel.stop()
  }

  @Test
  fun keepsInstructionsAwayFromJavaScriptAndLoadsTheNamedBuild() {
    val http = ReloadHttp("2")
    val delivered = LinkedBlockingQueue<String>()
    val loaded = LinkedBlockingQueue<String>()
    val config = DevChannelConfig("http://10.0.2.2:5173", "tok", "client-1")
    val notes = LinkedBlockingQueue<String>()
    val channel = WearDevChannel(
      config, "com.example.app", "Test Watch", http,
      { source, build, keepSnapshot -> loaded.add(build + ":" + source + (if (keepSnapshot) ":keep" else "")) },
      note = { _, message -> notes.add(message) },
    ) { delivered.add(it) }
    channel.begin()

    assertEquals("""[{"type":"back"}]""", delivered.poll(5, TimeUnit.SECONDS))
    assertEquals("2:var app = 1", loaded.poll(5, TimeUnit.SECONDS))
    assertEquals("""[{"type":"requestSnapshot"}]""", delivered.poll(5, TimeUnit.SECONDS))
    channel.stop()
    assertTrue(notes.any { it.contains("loading build 2") })
    assertTrue(http.requests.any { it.startsWith("GET ") && it.contains("/__wear/device/bundle?token=tok&session=s1") })
  }

  @Test
  fun theHelloAfterAReloadNamesTheLoadedBuild() {
    val http = ReloadHttp("2")
    val loaded = LinkedBlockingQueue<String>()
    val notes = LinkedBlockingQueue<String>()
    val config = DevChannelConfig("http://10.0.2.2:5173", "tok", "client-1")
    val channel = WearDevChannel(
      config, "com.example.app", "Test Watch", http,
      { source, build, keepSnapshot -> loaded.add(build + ":" + source + (if (keepSnapshot) ":keep" else "")) },
      note = { _, message -> notes.add(message) },
    ) { }
    channel.begin()
    assertEquals("2:var app = 1", loaded.poll(5, TimeUnit.SECONDS))
    channel.restarting()
    val hellos = ArrayList<String>()
    while (hellos.size < 2) {
      val request = http.requests.poll(5, TimeUnit.SECONDS) ?: throw AssertionError("timed out")
      if (request.contains("/__wear/device/hello")) hellos.add(request)
    }
    channel.stop()
    assertFalse(JSONObject(hellos[0].substringAfter("token=tok ")).has("bundle"))
    assertEquals("2", JSONObject(hellos[1].substringAfter("token=tok ")).getString("bundle"))
  }

  @Test
  fun doesNotLoadABundleThatIsNotTheBuildTheInstructionNames() {
    val http = ReloadHttp("3")
    val delivered = LinkedBlockingQueue<String>()
    val loaded = LinkedBlockingQueue<String>()
    val config = DevChannelConfig("http://10.0.2.2:5173", "tok", "client-1")
    val notes = LinkedBlockingQueue<String>()
    val channel = WearDevChannel(
      config, "com.example.app", "Test Watch", http,
      { source, build, keepSnapshot -> loaded.add(build + ":" + source + (if (keepSnapshot) ":keep" else "")) },
      note = { _, message -> notes.add(message) },
    ) { delivered.add(it) }
    channel.begin()

    assertEquals("""[{"type":"back"}]""", delivered.poll(5, TimeUnit.SECONDS))
    assertEquals("""[{"type":"requestSnapshot"}]""", delivered.poll(5, TimeUnit.SECONDS))
    channel.stop()
    assertNull(loaded.poll())
    assertTrue(notes.any { it.contains("skipped build 2; the server holds build 3") })
  }

  @Test
  fun sayingHelloAgainAfterARestartDoesNotAskForASnapshot() {
    val http = ScriptedHttp()
    val delivered = LinkedBlockingQueue<String>()
    val config = DevChannelConfig("http://10.0.2.2:5173", "tok", "client-1")
    val channel = WearDevChannel(config, "com.example.app", "Test Watch", http) { delivered.add(it) }
    channel.begin()
    assertEquals("""[{"type":"back"}]""", delivered.poll(5, TimeUnit.SECONDS))
    channel.post("[1]")
    channel.restarting()
    channel.post("[2]")
    val seen = ArrayList<String>()
    while (seen.count { it.contains("/hello") } < 2 || seen.none { it.endsWith(" [2]") }) {
      seen.add(http.requests.poll(5, TimeUnit.SECONDS) ?: throw AssertionError("timed out"))
    }
    channel.stop()
    assertNull(delivered.poll(200, TimeUnit.MILLISECONDS))
    // The new script's events follow the second hello, never precede it.
    val hellos = seen.withIndex().filter { it.value.contains("/hello") }.map { it.index }
    assertTrue(hellos.size >= 2)
    assertTrue(seen.indexOfFirst { it.endsWith(" [2]") } > hellos[1])
  }

  @Test
  fun aFailureBudgetCountsFailuresInARowAndStartsAgainAfterASuccess() {
    assertEquals(8, DevFailures.MAX_FAILURES)
    val failures = DevFailures(3)
    assertFalse(failures.fail())
    assertFalse(failures.fail())
    failures.reset()
    assertFalse(failures.fail())
    assertFalse(failures.fail())
    assertTrue(failures.fail())
  }

  /**
   * Plays a dev server that went away and a listener that took its port: the
   * first [failing] answers of [failingRoute] are failures ([status], or no
   * answer at all when it is null); after them every hello is answered, and
   * every poll with a reload whose bundle the listener serves.
   */
  private class GoneServerHttp(
    private val failingRoute: String,
    private val failing: Int,
    private val status: Int? = null,
    private val helloFirst: Boolean = true,
  ) : DevHttp {
    val requests = LinkedBlockingQueue<String>()
    @Volatile private var failed = 0
    @Volatile private var helloServed = false

    override fun request(method: String, url: String, body: String?, readTimeoutMs: Int): DevHttpResponse {
      requests.add(method + " " + url.substringBefore('?'))
      if (helloFirst && url.contains("/__wear/device/hello") && !helloServed) {
        helloServed = true
        return DevHttpResponse(200, """{"sessionId":"s1","pollMs":25000}""")
      }
      if (url.contains(failingRoute) && failed < failing) {
        failed++
        if (status == null) throw IOException("connection refused")
        return DevHttpResponse(status, "")
      }
      if (url.contains("/__wear/device/hello")) return DevHttpResponse(200, """{"sessionId":"s2","pollMs":25000}""")
      if (url.contains("/__wear/device/bundle")) {
        return DevHttpResponse(200, "var taken = 1", mapOf("x-wear-bundle-id" to "9"))
      }
      if (url.contains("/__wear/device/commands")) return DevHttpResponse(200, """[{"channel":"reload","bundle":"9"}]""")
      return DevHttpResponse(204, "")
    }

    override fun cancel() {}
  }

  /** Starts a channel on [http] with short waits; returns what it loaded, noted and whether it gave up. */
  private fun runGoneServer(http: GoneServerHttp): Triple<LinkedBlockingQueue<String>, LinkedBlockingQueue<String>, CountDownLatch> {
    val loaded = LinkedBlockingQueue<String>()
    val notes = LinkedBlockingQueue<String>()
    val gaveUp = CountDownLatch(1)
    val channel = WearDevChannel(
      DevChannelConfig("http://127.0.0.1:5173", "tok", "client-1"), "com.example.app", "Test Watch", http,
      { _, build, _ -> loaded.add(build) },
      note = { _, message -> notes.add(message) },
      newBackoff = { DevBackoff(1, 1) },
      onGiveUp = { gaveUp.countDown() },
    ) { }
    channel.begin()
    assertTrue("the channel did not give up", gaveUp.await(5, TimeUnit.SECONDS))
    Thread.sleep(200)
    channel.stop()
    return Triple(loaded, notes, gaveUp)
  }

  @Test
  fun aServerThatStopsAnsweringPollsEndsTheChannelBeforeAnotherListenerIsHeard() {
    val http = GoneServerHttp("/__wear/device/commands", DevFailures.MAX_FAILURES)
    val (loaded, notes) = runGoneServer(http)
    assertNull(loaded.poll())
    val polls = http.requests.count { it.endsWith("/__wear/device/commands") }
    assertEquals(DevFailures.MAX_FAILURES, polls)
    assertFalse(http.requests.any { it.endsWith("/__wear/device/bundle") })
    assertTrue(notes.any { it.contains("dev channel stopped: the dev server did not answer 8 requests in a row") })
  }

  @Test
  fun helloFailuresInARowEndTheChannel() {
    val http = GoneServerHttp("/__wear/device/hello", DevFailures.MAX_FAILURES, status = 403, helloFirst = false)
    val (loaded) = runGoneServer(http)
    assertNull(loaded.poll())
    assertEquals(DevFailures.MAX_FAILURES, http.requests.count { it.endsWith("/__wear/device/hello") })
    assertFalse(http.requests.any { it.endsWith("/__wear/device/commands") })
  }

  @Test
  fun aServerThatNoLongerKnowsTheSessionEndsTheChannelWithoutAnotherHello() {
    val http = GoneServerHttp("/__wear/device/commands", 1, status = 404)
    val (loaded, notes) = runGoneServer(http)
    assertNull(loaded.poll())
    assertEquals(1, http.requests.count { it.endsWith("/__wear/device/hello") })
    assertTrue(notes.any { it.contains("does not know this app's session") })
  }

  @Test
  fun fewerFailuresThanTheBudgetAreRetried() {
    val http = GoneServerHttp("/__wear/device/commands", DevFailures.MAX_FAILURES - 1)
    val loaded = LinkedBlockingQueue<String>()
    val gaveUp = CountDownLatch(1)
    val channel = WearDevChannel(
      DevChannelConfig("http://127.0.0.1:5173", "tok", "client-1"), "com.example.app", "Test Watch", http,
      { _, build, _ -> loaded.add(build) },
      note = { _, _ -> },
      newBackoff = { DevBackoff(1, 1) },
      onGiveUp = { gaveUp.countDown() },
    ) { }
    channel.begin()
    assertEquals("9", loaded.poll(5, TimeUnit.SECONDS))
    channel.stop()
    assertEquals(1L, gaveUp.count)
  }

  @Test
  fun aChannelThatGaveUpForgetsTheSettingsOfTheProcess() {
    val directory = java.nio.file.Files.createTempDirectory("wear-dev").toFile()
    try {
      java.io.File(directory, DevChannelConfig.FILE_NAME).writeText("server=http://127.0.0.1:5173\ntoken=t\nclient=c\n")
      val config = WearDevChannel.settings(directory)!!
      // The file is read once; the process keeps its settings.
      assertFalse(java.io.File(directory, DevChannelConfig.FILE_NAME).exists())
      assertSame(config, WearDevChannel.settings(directory))
      WearDevChannel.forget(config)
      assertNull(WearDevChannel.settings(directory))
      // A new channel file still starts a channel.
      java.io.File(directory, DevChannelConfig.FILE_NAME).writeText("server=http://127.0.0.1:5174\ntoken=u\nclient=c\n")
      val next = WearDevChannel.settings(directory)!!
      assertEquals("http://127.0.0.1:5174", next.server)
      // Forgetting an older channel's settings keeps the newer ones.
      WearDevChannel.forget(config)
      assertSame(next, WearDevChannel.settings(directory))
      WearDevChannel.forget(next)
      assertNull(WearDevChannel.settings(directory))
    } finally {
      directory.deleteRecursively()
    }
  }

  @Test
  fun aReloadInFrontPausesTheOldScriptFirstAndTellsTheNewOneLast() {
    val steps = mutableListOf<String>()
    val error = reloadScript(
      "active",
      leaveFront = { steps.add("leave") },
      replace = { steps.add("replace") },
      offerSnapshot = { steps.add("offer") },
      evaluate = {
        steps.add("evaluate")
        null
      },
    ) { steps.add("tell $it") }
    assertNull(error)
    assertEquals(listOf("leave", "replace", "offer", "evaluate", "tell active"), steps)
  }

  @Test
  fun aReloadAwayFromTheFrontDoesNotPauseTheOldScriptAgain() {
    // The old script ran onPause and saved when the app left the front.
    for (phase in listOf("inactive", "background", null)) {
      val steps = mutableListOf<String>()
      val error = reloadScript(
        phase,
        leaveFront = { steps.add("leave") },
        replace = { steps.add("replace") },
        offerSnapshot = { steps.add("offer") },
        evaluate = {
          steps.add("evaluate")
          null
        },
      ) { steps.add("tell $it") }
      assertNull(error)
      val told = if (phase != null) listOf("tell $phase") else emptyList()
      assertEquals(listOf("replace", "offer", "evaluate") + told, steps)
    }
  }

  @Test
  fun aScriptThatDidNotLoadOrAShellWithoutAPhaseTellsNothing() {
    val told = mutableListOf<String>()
    val error = reloadScript(
      "active",
      leaveFront = {},
      replace = {},
      offerSnapshot = {},
      evaluate = { "the new build is broken" },
    ) { told.add(it) }
    assertEquals("the new build is broken", error)
    assertNull(reloadScript(null, {}, {}, {}, { null }) { told.add(it) })
    assertEquals(emptyList<String>(), told)
  }
}
