package wearjs.shell

import java.io.File
import java.nio.file.Files
import java.util.Random
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WearPhoneLinkCodecTest {

  /** A message whose JSON is exactly `bytes` long, made of `filler` (of `width` bytes) repeated. */
  private fun messageOfSize(bytes: Int, filler: String = "x", width: Int = 1): JSONObject {
    // {"a":""} is 8 bytes.
    val message = JSONObject().put("a", filler.repeat((bytes - 8) / width))
    assertEquals(bytes, WearPhoneLinkCodec.encode(message).size)
    return message
  }

  @Test
  fun pathsAndCapabilitiesAreTheWireFormat() {
    assertEquals("/wearjs/message", WearPhoneLinkCodec.MESSAGE_PATH)
    assertEquals("/wearjs/context/watch", WearPhoneLinkCodec.WATCH_CONTEXT_PATH)
    assertEquals("/wearjs/context/phone", WearPhoneLinkCodec.PHONE_CONTEXT_PATH)
    assertEquals("wearjs_watch", WearPhoneLinkCodec.WATCH_CAPABILITY)
    assertEquals("wearjs_phone", WearPhoneLinkCodec.PHONE_CAPABILITY)
  }

  @Test
  fun anObjectSurvivesUtf8EncodingWithNullsAndNesting() {
    val original = JSONObject("""{"a":null,"b":{"c":[1,2,{"d":"é€😀"}]},"e":true}""")
    val decoded = WearPhoneLinkCodec.decode(WearPhoneLinkCodec.encode(original))
    assertNotNull(decoded)
    assertEquals(original.toString(), decoded.toString())
    assertTrue(decoded!!.isNull("a"))
    assertEquals(3, decoded.getJSONObject("b").getJSONArray("c").length())
  }

  @Test
  fun bytesAndTextThatAreNotAJsonObjectDecodeToNull() {
    assertNull(WearPhoneLinkCodec.decode(null))
    assertNull(WearPhoneLinkCodec.decode("not json".toByteArray()))
    assertNull(WearPhoneLinkCodec.decode("[1,2]".toByteArray()))
    assertNull(WearPhoneLinkCodec.decodeText(null))
    assertNull(WearPhoneLinkCodec.decodeText(""))
  }

  @Test
  fun aPayloadThatIsNotAnObjectIsRefusedWithTheSameTextAsTheJsPlugin() {
    assertEquals(
      "PhoneLink.send needs a message that is a JSON object",
      WearPhoneLinkCodec.payloadError("send", null),
    )
    assertEquals(
      "PhoneLink.send needs a message that is a JSON object",
      WearPhoneLinkCodec.payloadError("send", JSONObject.NULL),
    )
    assertEquals(
      "PhoneLink.send needs a message that is a JSON object",
      WearPhoneLinkCodec.payloadError("send", JSONArray("[1]")),
    )
    assertEquals(
      "PhoneLink.updateContext needs a context that is a JSON object",
      WearPhoneLinkCodec.payloadError("updateContext", "text"),
    )
  }

  @Test
  fun theLimitIsInBytesOfUtf8JsonAndAnObjectAtTheLimitPasses() {
    assertNull(WearPhoneLinkCodec.payloadError("send", messageOfSize(65536)))
    assertEquals(
      "PhoneLink.send failed: the message is 65537 bytes as JSON; the limit is 65536",
      WearPhoneLinkCodec.payloadError("send", messageOfSize(65537)),
    )
    assertEquals(
      "PhoneLink.updateContext failed: the context is 65537 bytes as JSON; the limit is 65536",
      WearPhoneLinkCodec.payloadError("updateContext", messageOfSize(65537)),
    )
    // Two bytes per character: 32764 of them fill the limit, one more passes it.
    assertNull(WearPhoneLinkCodec.payloadError("send", messageOfSize(65536, "é", 2)))
    assertEquals(
      "PhoneLink.send failed: the message is 65538 bytes as JSON; the limit is 65536",
      WearPhoneLinkCodec.payloadError("send", messageOfSize(65538, "é", 2)),
    )
  }

  @Test
  fun aNearbyNodeIsChosenBeforeOthersAndNoNodeGivesNull() {
    val far = PhoneLinkNode("far", false)
    val near = PhoneLinkNode("near", true)
    assertEquals("near", WearPhoneLinkCodec.chooseNode(listOf(far, near))!!.id)
    assertEquals("far", WearPhoneLinkCodec.chooseNode(listOf(far, PhoneLinkNode("other", false)))!!.id)
    assertNull(WearPhoneLinkCodec.chooseNode(emptyList()))
  }

  @Test
  fun reachabilityIsAnObjectWithOneBoolean() {
    assertEquals("""{"reachable":true}""", WearPhoneLinkCodec.reachabilityJson(true))
    assertEquals("""{"reachable":false}""", WearPhoneLinkCodec.reachabilityJson(false))
  }

  @Test
  fun theUnreachableAnswerIsTheSameTextAsOnWatchOs() {
    assertEquals("PhoneLink.send failed: the phone is not reachable", WearPhoneLinkCodec.UNREACHABLE)
  }

  @Test
  fun aTransferUsesTheMessageTextsOfTheJsPlugin() {
    assertEquals(
      "PhoneLink.transfer needs a message that is a JSON object",
      WearPhoneLinkCodec.payloadError("transfer", null),
    )
    assertNull(WearPhoneLinkCodec.payloadError("transfer", messageOfSize(65536)))
    assertEquals(
      "PhoneLink.transfer failed: the message is 65537 bytes as JSON; the limit is 65536",
      WearPhoneLinkCodec.payloadError("transfer", messageOfSize(65537)),
    )
  }

  @Test
  fun aQueueIdIsThirteenDigitsOfMillisecondsAndEightHexDigits() {
    val id = WearPhoneLinkCodec.newQueueId(1_700_000_000_123L, Random(7))
    assertTrue(id, Regex("[0-9]{13}-[0-9a-f]{8}").matches(id))
    assertEquals("1700000000123", id.substring(0, 13))
    assertTrue(WearPhoneLinkCodec.isQueueId(id))
    val fixed = object : Random() {
      override fun nextInt(): Int = 0xABCD
    }
    assertEquals("0000000000007-0000abcd", WearPhoneLinkCodec.newQueueId(7L, fixed))
    // The top bit of the random number makes neither a sign nor a longer suffix.
    val negative = object : Random() {
      override fun nextInt(): Int = -1
    }
    assertEquals("0000000000007-ffffffff", WearPhoneLinkCodec.newQueueId(7L, negative))
    assertTrue(WearPhoneLinkCodec.isQueueId(WearPhoneLinkCodec.newQueueId()))
    assertFalse(WearPhoneLinkCodec.isQueueId("1700000000123-ABCDEF12"))
    assertFalse(WearPhoneLinkCodec.isQueueId("170000000012-abcdef12"))
    assertFalse(WearPhoneLinkCodec.isQueueId("1700000000123-abcdef1"))
  }

  @Test
  fun idsSortInSendOrder() {
    val ids = listOf(
      WearPhoneLinkCodec.newQueueId(1_700_000_000_000L, Random(1)),
      WearPhoneLinkCodec.newQueueId(1_700_000_000_001L, Random(2)),
      WearPhoneLinkCodec.newQueueId(1_700_000_000_999L, Random(3)),
      WearPhoneLinkCodec.newQueueId(1_700_000_001_000L, Random(4)),
    )
    assertEquals(ids, ids.shuffled(Random(9)).sorted())
  }

  @Test
  fun aQueuedPathCarriesTheIdAsItsLastSegment() {
    val id = "1700000000123-abcdef12"
    val path = WearPhoneLinkCodec.queuePath(WearPhoneLinkCodec.QUEUE_PHONE_PATH, id)
    assertEquals("/wearjs/queue/phone/1700000000123-abcdef12", path)
    assertEquals(id, WearPhoneLinkCodec.queueIdOf(path, WearPhoneLinkCodec.QUEUE_PHONE_PATH))
    assertNull(WearPhoneLinkCodec.queueIdOf(path, WearPhoneLinkCodec.QUEUE_WATCH_PATH))
    assertNull(WearPhoneLinkCodec.queueIdOf("/wearjs/queue/phone", WearPhoneLinkCodec.QUEUE_PHONE_PATH))
    assertNull(WearPhoneLinkCodec.queueIdOf("/wearjs/queue/phone/not-an-id", WearPhoneLinkCodec.QUEUE_PHONE_PATH))
    assertNull(WearPhoneLinkCodec.queueIdOf(null, WearPhoneLinkCodec.QUEUE_PHONE_PATH))
    assertTrue(WearPhoneLinkCodec.isUnder("/wearjs/queue/watch/x", WearPhoneLinkCodec.QUEUE_WATCH_PATH))
    assertFalse(WearPhoneLinkCodec.isUnder("/wearjs/queue/watchful", WearPhoneLinkCodec.QUEUE_WATCH_PATH))
    assertEquals("/wearjs/queue/phone", WearPhoneLinkCodec.QUEUE_PHONE_PATH)
    assertEquals("/wearjs/queue/watch", WearPhoneLinkCodec.QUEUE_WATCH_PATH)
  }
}

class WearPhoneLinkInboxTest {

  private fun id(n: Int): String = String.format("%013d-%08x", 1_700_000_000_000L + n, n)

  private fun message(n: Int): String = JSONObject().put("n", n).toString()

  @Test
  fun aDuplicateIdIsIgnored() {
    val inbox = WearPhoneLinkInbox()
    assertTrue(inbox.add(id(1), message(1)))
    assertFalse(inbox.add(id(1), message(2)))
    assertEquals(1, inbox.size)
    assertEquals(message(1), inbox.entries()[0].second)
  }

  @Test
  fun entriesComeBackInIdOrderWhateverTheArrivalOrder() {
    val inbox = WearPhoneLinkInbox()
    for (n in listOf(3, 1, 2)) inbox.add(id(n), message(n))
    assertEquals(listOf(id(1), id(2), id(3)), inbox.entries().map { it.first })
    val messages = JSONObject(inbox.messagesJson()).getJSONArray("messages")
    assertEquals(3, messages.length())
    assertEquals(id(1), messages.getJSONObject(0).getString("id"))
    assertEquals(1, messages.getJSONObject(0).getJSONObject("message").getInt("n"))
    assertEquals(3, messages.getJSONObject(2).getJSONObject("message").getInt("n"))
  }

  @Test
  fun theLowestIdsAreDroppedBeyondTheCap() {
    val inbox = WearPhoneLinkInbox()
    for (n in 1..105) inbox.add(id(n), "{}")
    assertEquals(100, inbox.size)
    assertFalse(inbox.contains(id(5)))
    assertTrue(inbox.contains(id(6)))
    assertTrue(inbox.contains(id(105)))
    val small = WearPhoneLinkInbox(2)
    for (n in 1..3) small.add(id(n), "{}")
    assertEquals(listOf(id(2), id(3)), small.entries().map { it.first })
  }

  @Test
  fun anAckRemovesTheIdsAndIgnoresUnknownOnes() {
    val inbox = WearPhoneLinkInbox()
    for (n in 1..3) inbox.add(id(n), "{}")
    assertTrue(inbox.remove(listOf(id(1), id(3), "unknown")))
    assertEquals(listOf(id(2)), inbox.entries().map { it.first })
    assertFalse(inbox.remove(listOf("unknown")))
    assertEquals(1, inbox.size)
  }

  @Test
  fun theJsonFormRoundTrips() {
    val inbox = WearPhoneLinkInbox()
    inbox.add(id(2), JSONObject().put("b", "é😀").toString())
    inbox.add(id(1), JSONObject().put("a", JSONObject.NULL).toString())
    val again = WearPhoneLinkInbox.fromJson(inbox.toJson())
    assertEquals(inbox.entries(), again.entries())
    assertEquals(listOf(id(1), id(2)), again.entries().map { it.first })
  }

  @Test
  fun aCorruptFormIsTreatedAsEmpty() {
    for (text in listOf(null, "", "not json", "[1,2]", "{\"truncated\":")) {
      assertEquals(0, WearPhoneLinkInbox.fromJson(text).size)
    }
    // Entries that are not text are skipped; the rest is kept.
    val partial = WearPhoneLinkInbox.fromJson(JSONObject().put(id(1), "{}").put(id(2), 5).toString())
    assertEquals(listOf(id(1)), partial.entries().map { it.first })
  }

  @Test
  fun theFileKeepsTheInboxAcrossInstancesAndReplacesItAtomically() {
    val dir = Files.createTempDirectory("inbox").toFile()
    try {
      val file = File(dir, "wearjs/phone-link-inbox.json")
      val first = WearPhoneLinkInboxFile(file)
      assertEquals(InboxResult.ADDED, first.add(id(2), message(2)))
      assertEquals(InboxResult.ADDED, first.add(id(1), message(1)))
      assertEquals(InboxResult.DUPLICATE, WearPhoneLinkInboxFile(file).add(id(1), message(9)))
      assertFalse(File(file.parentFile, "phone-link-inbox.json.tmp").exists())
      val read = WearPhoneLinkInboxFile(file).snapshot()
      assertEquals(listOf(id(1), id(2)), read.entries().map { it.first })
      assertEquals(message(1), read.entries()[0].second)
      first.remove(listOf(id(1), "unknown"))
      assertEquals(listOf(id(2)), WearPhoneLinkInboxFile(file).snapshot().entries().map { it.first })
      file.writeText("{corrupt")
      assertEquals(0, first.snapshot().size)
      assertEquals(InboxResult.ADDED, first.add(id(3), "{}"))
      assertEquals(listOf(id(3)), first.snapshot().entries().map { it.first })
    } finally {
      dir.deleteRecursively()
    }
  }

  @Test
  fun theFileKeepsAtMostOneHundred() {
    val dir = Files.createTempDirectory("inbox").toFile()
    try {
      val inbox = WearPhoneLinkInboxFile(File(dir, "inbox.json"))
      for (n in 1..101) inbox.add(id(n), "{}")
      val ids = inbox.snapshot().entries().map { it.first }
      assertEquals(100, ids.size)
      assertEquals(id(2), ids.first())
    } finally {
      dir.deleteRecursively()
    }
  }
}
