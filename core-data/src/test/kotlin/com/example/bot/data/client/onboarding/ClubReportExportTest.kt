package com.example.bot.data.client.onboarding

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test

class ClubReportExportTest {
    @Test
    fun `CSV neutralizes formula prefixes without turning quoted data into new cells`() {
        assertEquals("\"'=1+1\"", csvText("=1+1"))
        assertEquals("\"' \u200B＋1\"", csvText("\t\u200B＋1"))
        assertEquals("\"' －1\"", csvText("\n－1"))
        assertEquals("\"'＠sample\"", csvText("＠sample"))
        assertEquals("\"Текст;\"\"строка\"\"\"", csvText("Текст;\"строка\""))
        assertEquals("\"'1234567890123456\"", csvText("1234567890123456"))
    }
}
