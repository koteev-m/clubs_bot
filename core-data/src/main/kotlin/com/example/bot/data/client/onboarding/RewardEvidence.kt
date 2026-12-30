package com.example.bot.data.client.onboarding

import java.time.Instant
import java.time.LocalDate
import java.util.UUID

internal data class RewardVisit(
    val fact: SeasonFact,
    val date: LocalDate,
)

internal data class AwardCandidate(
    val user: Long,
    val admission: SeriesAdmission,
)

/** Same canonical entries as My nights. Read in sets; no per-guest passport access. */
internal class RewardEvidence(
    private val ledger: RewardLedger,
) {
    private val sql get() = ledger.sql
    private val club get() = ledger.club
    val visits: Map<Long, List<RewardVisit>> by lazy {
        sql
            .rows(
                "SELECT v.id,v.user_id,v.event_id,n.id AS night_id,n.business_date," +
                    "v.first_checkin_at,v.is_early,v.guest_admission_version " +
                    "$HISTORY_FROM WHERE v.club_id=? AND $VERIFIED_ENTRY AND v.guest_admission_voided_at IS NULL " +
                    "AND v.first_checkin_at<=? ORDER BY v.first_checkin_at,v.id",
                club,
                ledger.now,
            ).groupBy({ it.long("user_id") }) {
                val fact =
                    SeasonFact(
                        it.long("event_id").toString(),
                        it.long("night_id").toString(),
                        it.instant("first_checkin_at").toString(),
                        it.active("is_early"),
                        it.long("id").toString(),
                        it.long("guest_admission_version").toString(),
                    )
                RewardVisit(fact, LocalDate.parse(it["business_date"]))
            }
    }

    private data class Passport(
        val facts: List<SeasonFact>,
        val issued: Map<String, Boolean>,
    )

    private val passports by lazy {
        val history =
            sql
                .rows(
                    "SELECT user_id,award_key,valid FROM season_passport_awards WHERE club_id=?",
                    club,
                ).groupBy { it.long("user_id") }
        val prior = ledger.rights.values.groupBy { it.user }
        val played =
            sql
                .rows("$GAME_RECEIPTS ORDER BY g.recorded_at,t.point_id", club)
                .groupBy({ it.long("user_id") }, { it.playedFact() })
        val scheduled =
            (ledger.program.calendar + ledger.program.editions.flatMap { it.original })
                .mapTo(mutableSetOf()) { it.event }
        (visits.keys + played.keys)
            .mapNotNull { person ->
                val all = visits[person].orEmpty().map { it.fact } + played[person].orEmpty()
                val facts = all.filter { it.event in scheduled }
                if (facts.isEmpty()) return@mapNotNull null
                val issued =
                    history[person]
                        .orEmpty()
                        .associate {
                            checkNotNull(it["award_key"]) to it.active("valid")
                        }.toMutableMap()
                prior[person]?.forEach { issued.putIfAbsent(it.key, it.confirmed) }
                person to Passport(facts, issued)
            }.toMap()
    }

    val people by lazy {
        passports.mapValues { (_, passport) -> ledger.program.attendance(passport.facts, passport.issued) }
    }

    private val windows by lazy {
        sql
            .rows(
                "SELECT offer_id,after_state,fact_at FROM reward_history WHERE club_id=? " +
                    "AND operation IN ('publish','pause','resume','end') ORDER BY seq",
                club,
            ).groupBy { it.uuid("offer_id") }
    }

    private fun active(
        offer: UUID,
        at: Instant,
    ): Boolean = windows[offer]?.lastOrNull { it.instant("fact_at") <= at }?.get("after_state") == "LIVE"

    /** No late visit can create a usable promise after the last possible
     * expiry. A stopped campaign cannot be silently reopened by changing its design. */
    fun accrualEnd(offer: RewardOffer): Instant {
        val goal = ledger.program.editions.single { it.revision == offer.terms.edition }
        val schedule = SeasonCalendar(ledger.program.calendar)
        val last = goal.original.maxOf { maxOf(it.ends, schedule.resolve(it)?.ends ?: it.ends) }
        val stopped = windows[offer.id]?.lastOrNull { it["after_state"] == "ENDED" }?.instant("fact_at")
        return minOf(stopped ?: last, last)
    }

    fun awaiting(offer: RewardOffer): Boolean =
        ledger.now < accrualEnd(offer).atZone(ledger.zone).plusDays(offer.terms.days.toLong()).toInstant()

    // A digital achievement can finish during a pause of just this offer.
    // Replay its step over eligible facts, keeping the dates as slots: missing
    // one in a strict series must still break that series. Previous editions
    // retain their own facts, and facts committed to a successor stay there.
    private fun eligibleTrack(
        person: Long,
        offer: RewardOffer,
        track: SeasonAttendance,
    ): SeasonAttendance {
        if (windows[offer.id].orEmpty().none { it["after_state"] == "PAUSED" }) return track
        val passport = passports.getValue(person)
        val revision = offer.terms.edition
        val versions = ledger.program.editions
        val kind = versions.single { it.revision == revision }.rule.kind
        val later =
            versions
                .filter { it.revision > revision && it.rule.kind == kind }
                .flatMap { track.participation[it.revision].orEmpty() }
                .mapTo(hashSetOf()) { it.night }
        return ledger.program.attendance(passport.facts, passport.issued) { edition, fact ->
            edition.revision != revision || (fact.night !in later && active(offer.id, fact.time))
        }
    }

    fun candidates(offer: RewardOffer): List<AwardCandidate> {
        val starts = offer.starts ?: return emptyList()
        val terms = offer.terms
        return people
            .flatMap { (person, track) ->
                eligibleTrack(person, offer, track)
                    .completed.values
                    .filter { grant ->
                        grant.edition == terms.edition &&
                            grant.threshold == terms.step &&
                            grant.visits.all { it.time >= starts && active(offer.id, it.time) }
                    }.map { AwardCandidate(person, it) }
            }.sortedWith(compareBy({ it.admission.earned }, { it.user }, { it.admission.cycle }))
    }

    /** Final fence for the actual admission rows used by this hand-off. A concurrently
     * corrected visit can never be silently accepted based on a previously read screen. */
    fun verify(right: RewardRight) {
        val expected =
            right.basis.split(",").associate {
                it.substringBefore(":").toLong() to it.substringAfter(":").toLong()
            }
        val placeholders = expected.keys.joinToString { "?" }
        val current =
            sql
                .rowsWithArguments(
                    "SELECT v.id,v.guest_admission_version FROM club_visits v WHERE v.club_id=? AND v.user_id=? " +
                        "AND $VERIFIED_ENTRY AND v.guest_admission_voided_at IS NULL " +
                        "AND v.id IN ($placeholders) ORDER BY v.id" + sql.updateLock(),
                    listOf(ledger.club, right.user) + expected.keys,
                ).associate { it.long("id") to it.long("guest_admission_version") }
        if (current != expected || !right.confirmed) fail("version_conflict")
    }
}
