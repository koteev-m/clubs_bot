package com.example.bot

import org.junit.jupiter.api.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class GuestAcceptanceConfigTest {
    @Test
    fun `stage open uses only explicit demo clubs and no account list`() {
        val policy = guestPublication("OPEN", "99", "12, 15,12", 40, "100", "prod", " STAGING ")
        assertEquals(setOf(12L, 15L), policy.clubIds)
        assertNull(policy.allowedTelegramIds)
        assertEquals(emptySet(), guestPublication("OPEN", "99", null, 40, null, "stage").clubIds)
        assertEquals(emptySet(), guestPublication("OPEN", "99", "12,invalid", 40, null, "stage").clubIds)
    }

    @Test
    fun `stage default and explicit closed mode preserve the account gate`() {
        assertEquals(emptySet(), guestPublication(null, null, null, 40, null, "stage").allowedTelegramIds)
        assertEquals(emptySet(), guestPublication(null, null, null, 40, "100,bad", "staging").allowedTelegramIds)
        val policy = guestPublication("CLOSED", "99", "88", 40, "100, 101,100", "stage")
        assertEquals(setOf(40L), policy.clubIds)
        assertEquals(setOf(100L, 101L), policy.allowedTelegramIds)
    }

    @Test
    fun `public entry publishes only the explicit platform list`() {
        val platform = guestPublication(null, "12,15", "99", 40, null, "prod")
        assertEquals(setOf(12L, 15L), platform.clubIds)
        assertNull(platform.allowedTelegramIds)
        assertEquals(emptySet(), guestPublication("OPEN", null, "99", 40, null, "prod").clubIds)
        assertEquals(emptySet(), guestPublication("typo", "12", null, 40, null, "prod").clubIds)
    }
}
