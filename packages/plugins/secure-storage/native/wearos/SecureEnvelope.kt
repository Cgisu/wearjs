package wearjs.shell

import java.util.Base64

/** An IV and the ciphertext (with its tag) produced by one encryption. */
class SealedBytes(val iv: ByteArray, val ciphertext: ByteArray)

/** The cipher operations the envelope needs; the shell implements them with the Android Keystore. */
interface SecureCipher {
  /** Encrypts with a fresh random IV chosen by the cipher, binding `associatedData`. */
  fun encrypt(plaintext: ByteArray, associatedData: ByteArray): SealedBytes

  /** Decrypts and authenticates; throws when the data, IV, or associated data do not match. */
  fun decrypt(iv: ByteArray, ciphertext: ByteArray, associatedData: ByteArray): ByteArray
}

/** A stored value that cannot be turned back into text. The message says why. */
class SecureEnvelopeException(message: String, cause: Throwable? = null) : Exception(message, cause)

object SecureEnvelope {
  const val VERSION = 1
  const val IV_SIZE = 12
  const val TAG_SIZE = 16

  fun associatedData(key: String): ByteArray = byteArrayOf(VERSION.toByte()) + key.toByteArray(Charsets.UTF_8)

  fun seal(cipher: SecureCipher, key: String, value: String): String {
    val sealed = cipher.encrypt(value.toByteArray(Charsets.UTF_8), associatedData(key))
    if (sealed.iv.size != IV_SIZE) {
      throw SecureEnvelopeException("the cipher returned an IV of ${sealed.iv.size} bytes, expected $IV_SIZE")
    }
    val bytes = byteArrayOf(VERSION.toByte()) + sealed.iv + sealed.ciphertext
    return Base64.getEncoder().encodeToString(bytes)
  }

  fun open(cipher: SecureCipher, key: String, encoded: String): String {
    val bytes = try {
      Base64.getDecoder().decode(encoded)
    } catch (e: IllegalArgumentException) {
      throw SecureEnvelopeException("the stored value is not valid Base64", e)
    }
    if (bytes.size < 1 + IV_SIZE + TAG_SIZE) {
      throw SecureEnvelopeException("the stored value is too short (${bytes.size} bytes)")
    }
    if (bytes[0].toInt() != VERSION) {
      throw SecureEnvelopeException("the stored value has unsupported version ${bytes[0].toInt() and 0xff}")
    }
    val iv = bytes.copyOfRange(1, 1 + IV_SIZE)
    val ciphertext = bytes.copyOfRange(1 + IV_SIZE, bytes.size)
    val plain = try {
      cipher.decrypt(iv, ciphertext, associatedData(key))
    } catch (e: Exception) {
      throw SecureEnvelopeException(
        "decryption failed (the key may have been lost, for example after a restore, or the value was modified)",
        e,
      )
    }
    return String(plain, Charsets.UTF_8)
  }
}
