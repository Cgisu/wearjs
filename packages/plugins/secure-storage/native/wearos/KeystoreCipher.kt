package wearjs.shell

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class KeystoreCipher(private val alias: String = KEY_ALIAS) : SecureCipher {

  private fun keyStore(): KeyStore = KeyStore.getInstance(PROVIDER).apply { load(null) }

  private fun existingKey(): SecretKey? = keyStore().getKey(alias, null) as SecretKey?

  private fun createKey(): SecretKey {
    val spec = KeyGenParameterSpec.Builder(
      alias,
      KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
    )
      .setKeySize(256)
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      // The keystore chooses every IV; a caller-supplied IV is rejected.
      .setRandomizedEncryptionRequired(true)
      .build()
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER)
    generator.init(spec)
    return generator.generateKey()
  }

  @Synchronized
  override fun encrypt(plaintext: ByteArray, associatedData: ByteArray): SealedBytes {
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.ENCRYPT_MODE, existingKey() ?: createKey())
    cipher.updateAAD(associatedData)
    val ciphertext = cipher.doFinal(plaintext)
    return SealedBytes(cipher.iv, ciphertext)
  }

  override fun decrypt(iv: ByteArray, ciphertext: ByteArray, associatedData: ByteArray): ByteArray {
    // Never create a key here: a new key cannot open values sealed by a lost one.
    val key = existingKey() ?: throw java.security.KeyStoreException("the keystore has no key under alias $alias")
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(SecureEnvelope.TAG_SIZE * 8, iv))
    cipher.updateAAD(associatedData)
    return cipher.doFinal(ciphertext)
  }

  companion object {
    const val PROVIDER = "AndroidKeyStore"
    const val KEY_ALIAS = "wearjs.secure-storage.v1"
    private const val TRANSFORMATION = "AES/GCM/NoPadding"
  }
}
