package com.anythingllm.widgets.runtime

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Encrypts widget secret values with AES-GCM under a non-exportable key in the Android Keystore.
 *
 * The ciphertext is bound to (widget id, secret name, host) as associated data, so a row copied to
 * another widget or re-pointed at another host fails to decrypt instead of leaking the value.
 * Values are never logged; exceptions thrown here carry no value text.
 */
object SecretStore {
    private const val KEYSTORE = "AndroidKeyStore"
    private const val KEY_ALIAS = "anythingllm_widget_secrets_v1"
    private const val TRANSFORMATION = "AES/GCM/NoPadding"
    private const val TAG_BITS = 128

    class Sealed(val ciphertext: ByteArray, val iv: ByteArray)

    fun encrypt(widgetId: String, name: String, host: String, value: String): Sealed {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, key())
        cipher.updateAAD(aad(widgetId, name, host))
        val ciphertext = cipher.doFinal(value.toByteArray(Charsets.UTF_8))
        return Sealed(ciphertext, cipher.iv)
    }

    /** The plain value, or null when it cannot be decrypted (key lost, row tampered with). */
    fun decrypt(widgetId: String, name: String, host: String, ciphertext: ByteArray, iv: ByteArray): String? {
        return try {
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(TAG_BITS, iv))
            cipher.updateAAD(aad(widgetId, name, host))
            String(cipher.doFinal(ciphertext), Charsets.UTF_8)
        } catch (e: Exception) {
            null
        }
    }

    private fun aad(widgetId: String, name: String, host: String): ByteArray =
        "$widgetId\u0000$name\u0000$host".toByteArray(Charsets.UTF_8)

    @Synchronized
    private fun key(): SecretKey {
        val keyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }
        (keyStore.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
        generator.init(
            KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return generator.generateKey()
    }
}
