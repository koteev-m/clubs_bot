package com.example.bot.data.client.onboarding

import org.bouncycastle.crypto.engines.AESEngine
import org.bouncycastle.crypto.macs.CMac
import org.bouncycastle.crypto.params.KeyParameter
import java.security.MessageDigest
import java.util.HexFormat
import javax.crypto.Cipher
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

internal val stationHex: HexFormat = HexFormat.of()

internal fun stationHash(data: ByteArray): String =
    stationHex.formatHex(MessageDigest.getInstance("SHA-256").digest(data))

internal fun stationHash(value: String): String = stationHash(value.encodeToByteArray())

/**
 * NC424-AES-1. See NT4H2421Gx section 9.3 and AN12196 section 3.4.
 * File 02, C1 / F121. Encrypted PICCData (UID + SDMReadCtr) and empty MAC input.
 * The UID is compared with the commissioned instance, never used as an authentication factor.
 */
internal object Ntag424 {
    const val MAX_COUNTER = 0xFFFFFF
    private const val BLOCK = 16
    private const val UID_END = 8
    private const val COUNTER_END = 11
    private const val HEADER = 0xC7.toByte()
    private val sessionPrefix = stationHex.parseHex("3cc300010080")

    fun counter(
        material: SeasonTagMaterial,
        picc: ByteArray,
        mac: ByteArray,
    ): Int? {
        if (picc.size != BLOCK || mac.size != BLOCK / 2) return null
        val cipher = Cipher.getInstance("AES/CBC/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(material.meta, "AES"), IvParameterSpec(ByteArray(BLOCK)))
        val data = cipher.doFinal(picc)
        val sv = sessionPrefix + data.copyOfRange(1, COUNTER_END)
        val sessionKey = cmac(material.read, sv)
        val full = cmac(sessionKey, byteArrayOf())
        val truncated = ByteArray(BLOCK / 2) { full[it * 2 + 1] }
        val authenticated = MessageDigest.isEqual(truncated, mac)
        val validHeader = data[0] == HEADER
        val bound = MessageDigest.isEqual(data.copyOfRange(1, UID_END), material.uid)
        var count = 0
        for (index in COUNTER_END - 1 downTo UID_END) {
            count = (count shl Byte.SIZE_BITS) or data[index].toUByte().toInt()
        }
        sessionKey.fill(0)
        data.fill(0)
        return count.takeIf { authenticated && bound && validHeader }
    }

    private fun cmac(
        key: ByteArray,
        data: ByteArray,
    ): ByteArray {
        val mac = CMac(AESEngine.newInstance())
        mac.init(KeyParameter(key))
        mac.update(data, 0, data.size)
        return ByteArray(mac.macSize).also { mac.doFinal(it, 0) }
    }
}
