package wearjs.phone

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import wearjs.shell.WearPhoneLinkCodec
import wearjs.shell.WearPhoneLinkInbox

class WearPhoneLinkRulesTest {

  /** A message whose JSON is exactly `bytes` long, made of `filler` (of `width` bytes) repeated. */
  private fun messageOfSize(bytes: Int, filler: String = "x", width: Int = 1): JSONObject {
    // {"a":""} is 8 bytes.
    val message = JSONObject().put("a", filler.repeat((bytes - 8) / width))
    assertEquals(bytes, WearPhoneLinkCodec.encode(message).size)
    return message
  }

  @Test
  fun aNullOrAnArrayIsNotAMessage() {
    for (value in listOf(null, JSONObject.NULL, JSONArray("[1]"))) {
      assertEquals(
        "PhoneLink.send needs a message that is a JSON object",
        WearPhoneLinkRules.payloadFailure("send", value)!!.message,
      )
    }
  }

  @Test
  fun theLimitIsInBytesOfUtf8Json() {
    assertNull(WearPhoneLinkRules.payloadFailure("send", messageOfSize(65536)))
    assertEquals(
      "PhoneLink.updateContext failed: the context is 65537 bytes as JSON; the limit is 65536",
      WearPhoneLinkRules.payloadFailure("updateContext", messageOfSize(65537))!!.message,
    )
    // Two bytes per character: 32764 of them fill the limit, one more passes it.
    assertNull(WearPhoneLinkRules.payloadFailure("send", messageOfSize(65536, "é", 2)))
    assertEquals(
      "PhoneLink.send failed: the message is 65538 bytes as JSON; the limit is 65536",
      WearPhoneLinkRules.payloadFailure("send", messageOfSize(65538, "é", 2))!!.message,
    )
  }

  @Test
  fun aPayloadThatIsNotAnObjectIsAnInvalidArgument() {
    val failure = WearPhoneLinkRules.payloadFailure("send", "text")!!
    assertEquals(WearErrorCode.INVALID_ARGUMENT, failure.code)
    assertEquals("PhoneLink.send needs a message that is a JSON object", failure.message)
    assertEquals(
      "PhoneLink.updateContext needs a context that is a JSON object",
      WearPhoneLinkRules.payloadFailure("updateContext", null)!!.message,
    )
  }

  @Test
  fun aPayloadOverTheLimitNamesItsSize() {
    val limit = WearPhoneLinkCodec.MAX_PAYLOAD_BYTES
    // {"a":""} is 8 bytes.
    val fits = JSONObject().put("a", "x".repeat(limit - 8))
    assertNull(WearPhoneLinkRules.payloadFailure("transfer", fits))
    val over = JSONObject().put("a", "x".repeat(limit - 7))
    val failure = WearPhoneLinkRules.payloadFailure("transfer", over)!!
    assertEquals(WearErrorCode.INVALID_ARGUMENT, failure.code)
    assertEquals(
      "PhoneLink.transfer failed: the message is ${limit + 1} bytes as JSON; the limit is $limit",
      failure.message,
    )
  }

  @Test
  fun aCallBeforeStartIsUnavailable() {
    val failure = WearPhoneLinkRules.notStarted("updateContext")
    assertEquals(WearErrorCode.UNAVAILABLE, failure.code)
    assertEquals("PhoneLink.updateContext failed: start() has not been called", failure.message)
  }

  @Test
  fun theQueuedMessagesComeInIdOrderAndOnlyObjects() {
    val inbox = WearPhoneLinkInbox()
    inbox.add("0000000000002-00000000", """{"n":2}""")
    inbox.add("0000000000001-00000000", """{"n":1}""")
    inbox.add("0000000000003-00000000", "not json")
    val queued = WearPhoneLinkRules.queued(inbox)
    assertEquals(listOf("0000000000001-00000000", "0000000000002-00000000"), queued.map { it.id })
    assertEquals(listOf(1, 2), queued.map { it.message.getInt("n") })
  }
}
