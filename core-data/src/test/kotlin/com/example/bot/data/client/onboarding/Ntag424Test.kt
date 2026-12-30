package com.example.bot.data.client.onboarding

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Test

class Ntag424Test {
    @Test
    fun officialAn12196EncryptedPiccDataAndTruncatedMac() {
        // NXP AN12196 rev. 2, table 4. Published reference data only, not an enrollment.
        val uid = stationHex.parseHex("04DE5F1EACC040")
        val material = SeasonTagMaterial(1, uid, ByteArray(16), ByteArray(16))
        val picc = stationHex.parseHex("EF963FF7828658A599F3041510671E88")
        val mac = stationHex.parseHex("94EED9EE65337086")
        assertEquals(61, Ntag424.counter(material, picc, mac))
        assertFalse(material.valid())
        assertNull(Ntag424.counter(material, picc, mac.reversedArray()))
        assertNull(Ntag424.counter(material, picc.reversedArray(), mac))
        assertNull(Ntag424.counter(material, picc, ByteArray(0)))
        uid[0] = 0
        assertNull(Ntag424.counter(material, picc, mac))
    }
}
