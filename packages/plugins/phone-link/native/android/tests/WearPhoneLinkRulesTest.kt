package wearjs.phone

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class WearPhoneLinkRulesTest {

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
