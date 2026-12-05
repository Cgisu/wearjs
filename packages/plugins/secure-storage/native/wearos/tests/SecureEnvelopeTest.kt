package wearjs.shell

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** AES-256-GCM with a key held in memory, standing in for the keystore key. */
private class SoftwareCipher(
  private val key: SecretKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey(),
) : SecureCipher {
  override fun encrypt(plaintext: ByteArray, associatedData: ByteArray): SealedBytes {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, key)
    cipher.updateAAD(associatedData)
    return SealedBytes(cipher.iv, cipher.doFinal(plaintext))
  }

  override fun decrypt(iv: ByteArray, ciphertext: ByteArray, associatedData: ByteArray): ByteArray {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
    cipher.updateAAD(associatedData)
    return cipher.doFinal(ciphertext)
  }
}

class SecureEnvelopeTest {
  private val cipher = SoftwareCipher()

  private fun raw(encoded: String): ByteArray = Base64.getDecoder().decode(encoded)
  private fun encode(bytes: ByteArray): String = Base64.getEncoder().encodeToString(bytes)

  @Test
  fun roundTripsValues() {
    for (value in listOf("", "token", "café 世界", "😀", "x".repeat(4096))) {
      assertEquals(value, SecureEnvelope.open(cipher, "k", SecureEnvelope.seal(cipher, "k", value)))
    }
  }

  @Test
  fun laysOutVersionIvAndCiphertextWithTag() {
    val bytes = raw(SecureEnvelope.seal(cipher, "k", "abc"))
    assertEquals(SecureEnvelope.VERSION, bytes[0].toInt())
    assertEquals(1 + SecureEnvelope.IV_SIZE + 3 + SecureEnvelope.TAG_SIZE, bytes.size)
  }

  @Test
  fun usesAFreshIvForEachSeal() {
    val first = raw(SecureEnvelope.seal(cipher, "k", "abc"))
    val second = raw(SecureEnvelope.seal(cipher, "k", "abc"))
    assertNotEquals(
      first.copyOfRange(1, 1 + SecureEnvelope.IV_SIZE).toList(),
      second.copyOfRange(1, 1 + SecureEnvelope.IV_SIZE).toList(),
    )
  }

  @Test
  fun bindsTheValueToItsKey() {
    val sealed = SecureEnvelope.seal(cipher, "first", "secret")
    assertThrows(SecureEnvelopeException::class.java) { SecureEnvelope.open(cipher, "second", sealed) }
  }

  @Test
  fun bindsTheAssociatedDataToTheVersionAndTheKey() {
    val data = SecureEnvelope.associatedData("k")
    assertArrayEquals(byteArrayOf(SecureEnvelope.VERSION.toByte(), 'k'.code.toByte()), data)
  }

  @Test
  fun rejectsAValueSealedByAnotherKey() {
    val sealed = SecureEnvelope.seal(SoftwareCipher(), "k", "secret")
    assertThrows(SecureEnvelopeException::class.java) { SecureEnvelope.open(cipher, "k", sealed) }
  }

  @Test
  fun rejectsATruncatedEnvelope() {
    val bytes = raw(SecureEnvelope.seal(cipher, "k", "secret"))
    for (length in listOf(0, 1, 1 + SecureEnvelope.IV_SIZE, 1 + SecureEnvelope.IV_SIZE + SecureEnvelope.TAG_SIZE - 1)) {
      assertThrows(SecureEnvelopeException::class.java) {
        SecureEnvelope.open(cipher, "k", encode(bytes.copyOfRange(0, length)))
      }
    }
    // Long enough to look complete, but missing the end of the tag.
    assertThrows(SecureEnvelopeException::class.java) {
      SecureEnvelope.open(cipher, "k", encode(bytes.copyOfRange(0, bytes.size - 1)))
    }
  }

  @Test
  fun rejectsAModifiedEnvelope() {
    val bytes = raw(SecureEnvelope.seal(cipher, "k", "secret"))
    // The IV, the ciphertext, and the tag.
    for (index in listOf(1, 1 + SecureEnvelope.IV_SIZE, bytes.size - 1)) {
      val changed = bytes.copyOf()
      changed[index] = (changed[index].toInt() xor 1).toByte()
      assertThrows(SecureEnvelopeException::class.java) { SecureEnvelope.open(cipher, "k", encode(changed)) }
    }
  }

  @Test
  fun rejectsAnUnknownVersionByte() {
    val bytes = raw(SecureEnvelope.seal(cipher, "k", "secret"))
    for (version in listOf(0, 2, 255)) {
      val changed = bytes.copyOf()
      changed[0] = version.toByte()
      val error = assertThrows(SecureEnvelopeException::class.java) {
        SecureEnvelope.open(cipher, "k", encode(changed))
      }
      assertTrue(error.message!!.contains("unsupported version"))
    }
  }

  @Test
  fun rejectsTextThatIsNotBase64() {
    assertThrows(SecureEnvelopeException::class.java) { SecureEnvelope.open(cipher, "k", "not base64!") }
  }

  @Test
  fun rejectsACipherThatReturnsAnIvOfTheWrongSize() {
    val short = object : SecureCipher {
      override fun encrypt(plaintext: ByteArray, associatedData: ByteArray) =
        SealedBytes(ByteArray(8), plaintext)
      override fun decrypt(iv: ByteArray, ciphertext: ByteArray, associatedData: ByteArray) = ciphertext
    }
    assertThrows(SecureEnvelopeException::class.java) { SecureEnvelope.seal(short, "k", "v") }
  }
}
