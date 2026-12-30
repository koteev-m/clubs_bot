package com.example.bot.data.client.onboarding

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import java.time.LocalDate
import java.time.ZoneId
import java.util.UUID

class RewardRulesTest {
    private val zone = ZoneId.of("Europe/Moscow")
    private val first = LocalDate.of(2026, 12, 30)
    private val starts = first.atStartOfDay(zone).toInstant()
    private val terms =
        RewardTerms(
            1,
            3,
            "Гость",
            "Условия",
            listOf(RewardItem("Форма", "product", 100), RewardItem("Зал", "service")),
            7,
            60,
            1,
            listOf(3),
            "22:00",
            "04:00",
            "Холл",
            "После входа",
        )
    private val offer = RewardOffer(UUID.randomUUID(), 1, null, terms, "LIVE", starts)

    private fun right(
        person: Int,
        state: RewardState,
    ) = RewardRight(
        UUID.randomUUID(),
        offer.id,
        person.toLong(),
        1,
        "1-1-3",
        "1:1",
        true,
        starts,
        starts,
        starts.plusSeconds(86400),
        1,
        first,
        state = state,
        item = 0,
    )

    @Test
    fun oneUnitMovesBetweenBuckets() {
        val delivered = (1..58).map { right(it, RewardState.DELIVERED) }
        val reserved = (59..75).map { right(it, RewardState.RESERVED) }
        val stock = offer.line(0, 100, delivered + reserved, starts)
        assertEquals(25, stock.free)
        assertEquals(58, stock.delivered)
        assertEquals(17, stock.reserved)
        for (state in listOf(RewardState.HANDOFF, RewardState.REVIEW, RewardState.DELIVERED)) {
            val next = delivered + reserved.drop(1) + reserved.first().copy(state = state)
            val updated = offer.line(0, 100, next, starts)
            assertEquals(25, updated.free)
            assertEquals(16, updated.reserved)
            assertEquals(if (state == RewardState.DELIVERED) 59 else 58, updated.delivered)
            assertThrows(OnboardingFailure::class.java) { updated.adjust(74) }
            updated.adjust(75)
        }
    }

    @Test
    fun specificPromiseStaysFundedEvenWhileUnchosenVoidedOrInReview() {
        val exact = terms.copy(items = terms.items.take(1), guarantee = 3)
        exact.validateOffer(false)
        val guaranteed = offer.copy(terms = exact)
        assertEquals(97, guaranteed.line(0, 100, emptyList(), starts).free)
        RewardState.entries.filter { it != RewardState.EXPIRED }.forEach { state ->
            val list = listOf(right(1, state))
            assertEquals(97, guaranteed.line(0, 100, list, starts).free)
        }
        assertEquals(98, guaranteed.line(0, 100, listOf(right(1, RewardState.EXPIRED)), starts).free)
        assertThrows(OnboardingFailure::class.java) { exact.copy(guarantee = 101).validateOffer(false) }
        assertThrows(OnboardingFailure::class.java) { exact.copy(guarantee = null).validateOffer(false) }
        assertThrows(OnboardingFailure::class.java) {
            terms.copy(items = listOf(RewardItem("Приз", "product"))).validateOffer(false)
        }
        for (kind in listOf("service", "privilege", "invitation")) {
            terms.copy(items = listOf(RewardItem("Приз", kind))).validateOffer(false)
        }
    }

    @Test
    fun overnightPickupUsesClubHoursAndTheOpeningWeekday() {
        assertFalse(terms.inHours(starts, zone))
        assertTrue(terms.inHours(first.atTime(22, 0).atZone(zone).toInstant(), zone))
        assertTrue(
            terms.inHours(
                first
                    .plusDays(1)
                    .atTime(3, 59)
                    .atZone(zone)
                    .toInstant(),
                zone,
            ),
        )
        assertFalse(
            terms.inHours(
                first
                    .plusDays(1)
                    .atTime(4, 0)
                    .atZone(zone)
                    .toInstant(),
                zone,
            ),
        )
    }

    private val nights =
        (0L..8L).map { index ->
            val date = first.plusDays(index)
            val start = date.atStartOfDay(zone)
            SeasonDate(
                "$index",
                "$index",
                date.toString(),
                "День",
                zone.id,
                start.toInstant().toString(),
                start.plusHours(12).toInstant().toString(),
                start.plusHours(3).toInstant().toString(),
            )
        }

    private val goal =
        SeasonRule(
            "count",
            "Гость",
            "",
            "local",
            "range",
            nights.first().date,
            nights.last().date,
            1,
            nights.map { it.event },
            nights.first().event,
            "visit",
            null,
            false,
            listOf(SeasonStep(1, "badge", "Участник", 14)),
        )

    @Test
    fun latestAdmissibleCheckInDeterminesWhetherPickupCanOpenInTime() {
        val friday = nights[2]
        val opening = friday.day.atTime(22, 0).atZone(zone)
        val nightsHeld =
            listOf(
                friday.copy(
                    start = opening.toInstant().toString(),
                    end = opening.plusHours(8).toInstant().toString(),
                    early = opening.plusHours(1).toInstant().toString(),
                ),
            )
        val early = goal.copy(kind = "early")
        val late = terms.copy(step = 1, days = 1, weekdays = listOf(6), from = "23:30")
        late.checkPickup(nightsHeld, goal)
        assertThrows(OnboardingFailure::class.java) { late.checkPickup(nightsHeld, early) }
        assertThrows(OnboardingFailure::class.java) { late.copy(from = "23:00").checkPickup(nightsHeld, early) }
        late.copy(from = "22:59").checkPickup(nightsHeld, early)
        late.checkPickup(nightsHeld, early.copy(cutoff = "23:45"))
    }

    @Test
    fun weeklyPickupRequiresARealCompletionWeekInsideTheVisitWindow() {
        val calendar =
            listOf(10, 11, 16, 17).map { day ->
                val date = LocalDate.of(2027, 1, day)
                val start = date.atTime(20, 0).atZone(zone)
                nights.first().copy(
                    event = day.toString(),
                    night = day.toString(),
                    date = date.toString(),
                    start = start.toInstant().toString(),
                    end = start.plusHours(3).toInstant().toString(),
                    early = null,
                )
            }
        val weekly =
            goal.copy(
                kind = "weekly",
                start = calendar.first().date,
                end = calendar.last().date,
                events = calendar.map { it.event },
                launch = calendar.first().event,
                period = "window",
                window = 2,
                steps = listOf(goal.steps.single().copy(count = 2)),
            )
        val selected = weekly.schedule(calendar, starts)
        val sunday = terms.copy(step = 2, days = 1, weekdays = listOf(7), from = "21:00", until = "22:00")
        val failure = assertThrows(OnboardingFailure::class.java) { sunday.checkPickup(selected, weekly) }
        assertEquals("reward_pickup", failure.code)
        sunday.copy(weekdays = listOf(2)).checkPickup(selected, weekly)
        sunday.checkPickup(selected, weekly.copy(window = 8))
        // A simple two-night task, unlike a weekly one, can finish on Saturday and Sunday.
        sunday.checkPickup(selected, weekly.copy(kind = "count"))
    }

    @Test
    fun collectionMustOpenWhileARightCanStillBeUsed() {
        val limited = terms.copy(step = 1, days = 1, weekdays = listOf(6))
        assertThrows(OnboardingFailure::class.java) { limited.checkPickup(nights.take(1), goal) }
        limited.checkPickup(nights.take(5), goal)
        val saturday =
            first
                .plusDays(3)
                .atTime(22, 0)
                .atZone(zone)
                .toInstant()
        assertEquals(saturday, limited.opening(starts, zone))
        val overnight = saturday.plusSeconds(5 * 3600L)
        assertEquals(overnight, limited.opening(overnight, zone))
        val sunday = saturday.plusSeconds(2 * 3600L)
        val allDay = limited.copy(weekdays = listOf(7), from = "16:00", until = "16:00")
        assertEquals(sunday, allDay.opening(starts, zone))
        val berlin = ZoneId.of("Europe/Berlin")
        val short = allDay.copy(from = "02:30", until = "04:00")
        val gap = java.time.Instant.parse("2027-03-28T00:00:00Z")
        assertEquals(gap.plusSeconds(3600), short.opening(gap, berlin))
    }

    private fun visit(
        index: Int,
        time: Long = 10200,
        self: Boolean = false,
    ) = SeasonFact(
        "$index",
        "$index",
        nights[index].begins.plusSeconds(time).toString(),
        time <= 10800,
        "${index + 1}",
        "1",
        if (self) "self" else "visit",
        listOf(1, 2),
    )

    private fun program(
        kind: String,
        count: Int,
        revision: Long = 1,
        from: Int = 0,
        source: String = "visit",
    ): SeasonEdition {
        val selected = if (kind == "series") listOf(nights[0], nights[2], nights[3]) else nights.drop(from)
        val rule =
            SeasonRule(
                kind,
                "Цель",
                "",
                "star",
                if (kind == "series") "rolling" else "range",
                selected.first().date,
                selected.last().date,
                2,
                selected.map { it.event },
                selected.first().event,
                source,
                if (kind == "early") "03:00" else null,
                false,
                listOf(SeasonStep(count, "badge", "Знак", 14)),
            )
        return SeasonEdition(revision, rule, selected)
    }

    private fun trace(
        facts: List<SeasonFact>,
        vararg editions: SeasonEdition,
    ): SeasonAttendance {
        val result = SeasonAttendance(facts)
        SeasonProgress(nights, facts, emptyList(), nights.last().ends, attendance = result).evaluate(editions.toList())
        return result
    }

    @Test
    fun sameThreeAdmissionsInEveryOrderAndLegacyWindowRemainDistinct() {
        val series = program("series", 2)
        val prior = series.copy(rule = series.rule.copy(period = "window"))
        val days = listOf(0, 2, 3)
        for (first in days) {
            for (second in days - first) {
                val facts = listOf(first, second, (days - first - second).single()).map { visit(it) }
                val earned = trace(facts, series).completed.values.single()
                assertEquals("3:1,4:1", earned.evidence)
                assertEquals("2027-01-02", earned.night.date)
                assertTrue(trace(facts, prior).completed.isEmpty())
            }
        }
        assertEquals(1, trace(listOf(visit(0, self = true), visit(2), visit(3)), series).completed.size)
        assertTrue(trace(listOf(visit(0), visit(2)), series).completed.isEmpty())
    }

    @Test
    fun everyFactOfTheStepMustBePersonalAndCutoffIsInclusive() {
        val early = program("early", 2)
        val game = visit(1, self = true)
        val personal = listOf(visit(0, 10799), visit(1, 10800))
        assertEquals(1, trace(personal, early).completed.size)
        assertTrue(trace(listOf(visit(0), game), early).completed.isEmpty())
        assertTrue(trace(listOf(visit(0), visit(1, 10801)), early).completed.isEmpty())
        val collection = trace(listOf(visit(0), game), program("pick", 2, source = "either"))
        assertTrue(collection.completed.isEmpty())
        assertEquals(1, collection.finishes[1L]?.size)
    }

    @Test
    fun noVisitIsBorrowedAcrossCarriedAndRepeatedRounds() {
        val old = program("count", 3)
        val next = program("count", 5, 2, 2)
        val facts = (0..7).map { visit(it) }
        val grants = trace(facts, old, next).completed.values
        assertEquals(listOf(3, 5), grants.map { it.threshold })
        assertEquals(8, grants.flatMap { it.visits }.distinct().size)
        val repeat = old.copy(rule = old.rule.copy(repeat = true))
        val cycles = trace(facts, repeat).completed.values
        assertEquals(listOf(1, 2), cycles.map { it.cycle })
        assertEquals(6, cycles.flatMap { it.visits }.distinct().size)
    }
}
