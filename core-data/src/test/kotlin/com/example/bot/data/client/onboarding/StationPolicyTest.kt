package com.example.bot.data.client.onboarding

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNotNull
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.attribute.PosixFilePermissions
import java.security.SecureRandom
import java.time.Instant

class StationPolicyTest {
    private val date =
        SeasonDate(
            "84",
            "90",
            "2026-12-29",
            "Заря",
            "Europe/Moscow",
            "2026-12-29T19:00:00Z",
            "2026-12-30T03:00:00Z",
            null,
        )

    @Test
    fun overnightIntervalsUseTheClubClockWithAnExclusiveClosingTime() {
        val policy = StationPolicy("Бар", from = "23:15", until = "03:10")
        val start = Instant.parse("2026-12-29T20:15:00Z")
        val close = Instant.parse("2026-12-30T00:10:00Z")
        assertEquals(StationWindow(start, close), policy.window(date, date.begins))
        assertEquals(start, policy.window(date, close.minusNanos(1))?.start)
        assertNull(policy.window(date, close))
        assertNull(policy.copy(events = listOf("6")).window(date, start))
        assertNull(policy.copy(from = "06:10", until = "21:00").window(date, start))
        assertEquals(date.ends, policy.copy(until = "12:00").window(date, start)?.end)
        assertEquals(date.begins, policy.copy(from = "19:00").window(date, start)?.start)
    }

    @Test
    fun selectedEventFollowsOnlyItsCanonicalNightAfterAReschedule() {
        val custom = StationPolicy("Диджей", events = listOf(date.event))
        val saved = StationSchedule.capture(custom, listOf(date))
        val moved = date.copy(event = "111", start = "2026-12-29T21:00:00Z")
        val another = date.copy(event = "112")
        val foreign = date.copy(night = "91")
        assertEquals(listOf("111"), saved.effective(SeasonCalendar(listOf(moved, foreign)))?.events)
        assertNull(saved.effective(SeasonCalendar(listOf(foreign))))
        assertNull(saved.effective(SeasonCalendar(listOf(moved, another))))
        assertNull(saved.effective(SeasonCalendar(emptyList())))
        assertEquals(custom, saved.effective(SeasonCalendar(listOf(date, another))))
        val every = StationPolicy("Все события")
        assertEquals(every, StationSchedule.capture(every, emptyList()).effective(SeasonCalendar(listOf(moved))))
    }

    @Test
    fun rejectsInvalidDevicePolicyBeforeStorage() {
        val rule = StationPolicy("Лаунж")
        listOf(20, 45, 120).forEach { rule.copy(seconds = it).validate(listOf(date)) }
        listOf(
            rule.copy(seconds = 19),
            rule.copy(seconds = 121),
            rule.copy(from = "12:00"),
            rule.copy(from = "24:00", until = "00:20"),
            rule.copy(from = "00:00", until = "00:00"),
            rule.copy(name = " "),
            rule.copy(name = "a".repeat(49)),
            rule.copy(events = listOf("42")),
            rule.copy(events = listOf("84", "84")),
        ).forEach { p -> assertThrows(OnboardingFailure::class.java) { p.validate(listOf(date)) } }
    }

    @Test
    fun originFitsTheTagAndHasNoPathOrCredentials() {
        val tall = ("a".repeat(50) + ".").repeat(3) + "invalid"
        listOf(
            "http://pass.invalid",
            "https://test.invalid:443",
            "https://bad@pass.invalid",
            "https://pass.invalid/run",
            "https://pass.invalid?query",
            "https://127.0.0.1",
            "https://$tall",
        ).forEach {
            assertFalse(SeasonDevices(it, "season_bot").configured)
        }
        assertTrue(SeasonDevices("https://pass.invalid", "season_bot").configured)
        assertFalse(SeasonDevices("https://pass.invalid", null).configured)
        assertFalse(SeasonDevices("https://pass.invalid", "season_bot").reader)
    }

    @Test
    fun onlyReadOnlyPerTagMaterialNotTheSimulatorIsAccepted(
        @TempDir root: Path,
    ) {
        if (!Files.getFileStore(root).supportsFileAttributeView("posix")) return
        val folder = Files.createDirectory(root.resolve("test-only"))
        val handle = stationSecret()
        val file = folder.resolve("$handle.sdm")
        val vault = MountedTags(folder)
        val random = SecureRandom()

        fun fixture(n: Int) = stationHex.formatHex(ByteArray(n).also(random::nextBytes))
        val entry = "NC424-AES-1 FIELD $handle 1 04${fixture(6)} ${fixture(16)} ${fixture(16)}"

        fun permissions(
            path: Path,
            value: String,
        ) = Files.setPosixFilePermissions(path, PosixFilePermissions.fromString(value))
        try {
            Files.writeString(file, entry)
            permissions(file, "r--------")
            permissions(folder, "r-x------")
            assertNotNull(vault.load(handle))
            permissions(file, "r--r-----")
            assertNull(vault.load(handle))
            permissions(folder, "rwx------")
            assertNull(vault.load(handle))
            for (invalid in listOf(
                entry.replace("FIELD", "TEST"),
                entry.replace(" 1 04", " 1 00"),
                entry.replace(handle, stationSecret()),
                entry.substringBeforeLast(" ") + " " + "0".repeat(32),
            )) {
                permissions(file, "rw-------")
                Files.writeString(file, invalid)
                permissions(file, "r--------")
                permissions(folder, "r-x------")
                assertNull(vault.load(handle))
                permissions(folder, "rwx------")
            }
        } finally {
            permissions(folder, "rwx------")
        }
    }
}
