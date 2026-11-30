package com.example.bot

import org.junit.jupiter.api.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class GuestAcceptanceConfigTest {
    @Test
    fun `every stage alias fails closed without a valid list`() {
        assertEquals(emptySet(), guestAcceptanceAllowlist(null, "stage"))
        assertEquals(emptySet(), guestAcceptanceAllowlist(null, "prod", " STAGING "))
        assertEquals(emptySet(), guestAcceptanceAllowlist("123,bad", "stage"))
        assertEquals(emptySet(), guestAcceptanceAllowlist("123,", "stage"))
        assertEquals(setOf(123L, 456L), guestAcceptanceAllowlist("123, 456,123", "stage"))
        assertNull(guestAcceptanceAllowlist(null, "prod"))
        assertEquals(emptySet(), guestAcceptanceAllowlist("", "prod"))
    }
}
