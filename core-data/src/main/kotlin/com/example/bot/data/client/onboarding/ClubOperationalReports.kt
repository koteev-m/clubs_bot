package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.READ_REPORTS
import com.example.bot.data.client.assignments.managerPermissions
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.DateTimeException
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.ChronoUnit

internal class ClubOperationalReports(
    private val session: OnboardingSession,
    private val clubId: Long,
) {
    private val sql get() = session.sql

    fun operations(body: JsonObject): JsonObject {
        body.only(listOf("period", "from", "to", "comparisonClubId", "promoterId"))
        val client = session.requireClubGrant(clubId, lockClient = false)
        val access = scope(client)
        val available = if (access == Access.CLUB) emptyList() else comparisonClubs(client, access)
        val comparisonId = body["comparisonClubId"]?.let { body.id("comparisonClubId") }
        val comparison = comparisonId?.let { id -> available.singleOrNull { it.long("id") == id } }
        val snapshot = session.now
        val report = report(client, clubId, body, snapshot, access == Access.CLUB)
        return buildJsonObject {
            report.forEach { (key, value) -> put(key, value) }
            put("clientId", client.toString())
            with(ClubPromoterOutcomes(session, client, clubId)) { putOutcomes(body, snapshot) }
            put(
                "comparisonClubs",
                JsonArray(
                    available.map {
                        buildJsonObject {
                            put("id", it["id"])
                            put("name", it["name"])
                        }
                    },
                ),
            )
            if (comparison != null) {
                put("comparison", report(client, comparison.long("id"), body, snapshot))
            } else if (comparisonId != null) {
                put("comparisonUnavailable", true)
            }
        }
    }

    fun financial(): JsonObject {
        val client = session.requireClubGrant(clubId)
        if (!ClubReportAccess(session, clubId).granted(client)) fail("not_found")
        return buildJsonObject {
            put("clubId", clubId.toString())
            put("reports", BusinessOverview(session).closedReports(clubId))
        }
    }

    private fun scope(client: Long): Access =
        when {
            session.businessOwnerRef(client, clubId) != null -> Access.OWNER
            READ_REPORTS in session.managerPermissions(client, clubId) -> Access.NETWORK
            session.hasClubGrant(client, clubId, READ_OPERATIONAL_REPORTS) -> Access.CLUB
            else -> fail("not_found")
        }

    private fun comparisonClubs(
        client: Long,
        access: Access,
    ): List<DbRow> =
        sql
            .rows(
                "SELECT c.id,c.name FROM client_clubs cc JOIN clubs c ON c.id=cc.club_id " +
                    "WHERE cc.client_id=? AND cc.club_id<>? ORDER BY c.name,c.id",
                client,
                clubId,
            ).filter {
                val id = it.long("id")
                if (access == Access.OWNER) {
                    session.businessOwnerRef(client, id) != null
                } else {
                    READ_REPORTS in session.managerPermissions(client, id)
                }
            }

    private fun report(
        client: Long,
        id: Long,
        body: JsonObject,
        now: Instant,
        includeLegacyDenials: Boolean = false,
    ): JsonObject {
        val club = session.calendarClub(id)
        val timezone = checkNotNull(club["timezone"])
        val query = ClubNightReport(sql, client, id, timezone, now)
        val selected = query.select(body)
        return buildJsonObject {
            put("clubId", id.toString())
            put("clubName", club["name"])
            put("timezone", timezone)
            val capacity =
                sql.row(
                    "SELECT COUNT(ht.id) AS tables, SUM(ht.capacity) AS places FROM halls h " +
                        "JOIN hall_tables ht ON ht.hall_id=h.id WHERE h.club_id=? AND h.is_active=TRUE " +
                        "AND ht.is_active=TRUE",
                    id,
                )
            put("configuredTables", capacity?.long("tables"))
            put("configuredPlaces", capacity?.get("places")?.toLong() ?: 0)
            put("summary", selected.summary())
            put("nights", JsonArray(selected.nights.map { it.view(includeLegacyDenials) }))
            selected.period?.let { put("previousPeriod", query.range(it.prior()).summary()) }
        }
    }

    private enum class Access { OWNER, NETWORK, CLUB }
}

private class ClubNightReport(
    private val sql: OnboardingSql,
    private val client: Long,
    private val clubId: Long,
    private val timezone: String,
    private val now: Instant,
) {
    private val facts = ClubOperationalMetrics(sql, clubId)
    private val current by lazy {
        sql.rows(
            NIGHT_QUERY + " AND n.start_at<=? AND n.end_at>? ORDER BY n.start_at DESC LIMIT 2",
            client,
            clubId,
            now,
            now,
        )
    }

    fun select(body: JsonObject): OperationalPeriod =
        when (body.string("period")) {
            "current" -> read(current, null)
            "previous" ->
                read(
                    sql.rows(
                        NIGHT_QUERY + " AND n.end_at<=? ORDER BY n.end_at DESC,n.id DESC LIMIT 1",
                        client,
                        clubId,
                        now,
                    ),
                    null,
                )
            else -> range(ClubReportPeriod.resolve(body, operatingDate()))
        }

    fun range(period: ClubReportPeriod): OperationalPeriod =
        read(
            sql.rows(
                NIGHT_QUERY + " AND n.business_date BETWEEN ? AND ? AND n.start_at<=? " +
                    "ORDER BY n.business_date DESC,n.id",
                client,
                clubId,
                period.from,
                period.to,
                now,
            ),
            period,
        )

    private fun operatingDate(): LocalDate =
        current.singleOrNull()?.get("business_date")?.let(LocalDate::parse)
            ?: now.atZone(ZoneId.of(timezone)).toLocalDate()

    private fun read(
        rows: List<DbRow>,
        period: ClubReportPeriod?,
    ): OperationalPeriod =
        OperationalPeriod(
            period,
            rows.map { row ->
                val id = row.long("id")
                val eventId = row["event_id"]?.toLong()
                val night = eventId?.let { sql.verifiedLinkedCanonicalNight(clubId, it, timezone) }
                val metrics =
                    if (night?.id == id && (period != null || rows.size == 1)) {
                        facts.read(night, checkNotNull(eventId))
                    } else {
                        null
                    }
                OperationalNight(
                    id.toString(),
                    checkNotNull(row["business_date"]),
                    row.instant("end_at") > now,
                    metrics,
                )
            },
        )

    private companion object {
        const val NIGHT_QUERY =
            "SELECT n.id,n.business_date,n.end_at,l.event_id FROM club_operational_nights n " +
                "LEFT JOIN canonical_night_event_links l ON l.club_id=n.club_id AND l.canonical_night_id=n.id " +
                "WHERE n.client_id=? AND n.club_id=? AND n.status='SCHEDULED'"
    }
}

private data class OperationalNight(
    val id: String,
    val businessDate: String,
    val preliminary: Boolean,
    val metrics: Map<String, Long>?,
) {
    fun view(includeLegacyDenials: Boolean): JsonObject =
        buildJsonObject {
            put("id", id)
            put("businessDate", businessDate)
            put("preliminary", preliminary)
            val exposed = if (includeLegacyDenials) metrics else metrics?.minus("denials")
            put("metrics", exposed?.operationalMetrics() ?: JsonNull)
        }
}

private data class OperationalPeriod(
    val period: ClubReportPeriod?,
    val nights: List<OperationalNight>,
) {
    fun summary(): JsonObject {
        val totals = mutableMapOf<String, Long>()
        val verified = nights.filter { it.metrics != null }
        verified.forEach { night ->
            checkNotNull(night.metrics).forEach { (key, value) -> totals.merge(key, value, Long::plus) }
        }
        return buildJsonObject {
            put("from", period?.from?.toString() ?: nights.minOfOrNull { it.businessDate })
            put("to", period?.to?.toString() ?: nights.maxOfOrNull { it.businessDate })
            put("nights", nights.size)
            put("verifiedNights", verified.size)
            put("preliminary", nights.any { it.preliminary })
            put("metrics", totals.takeIf { it.isNotEmpty() }?.minus("denials")?.operationalMetrics() ?: JsonNull)
        }
    }
}

private fun ClubReportPeriod.prior(): ClubReportPeriod {
    val days = ChronoUnit.DAYS.between(from, to) + 1
    return try {
        ClubReportPeriod(from.minusDays(days), from.minusDays(1))
    } catch (_: DateTimeException) {
        fail("validation_error")
    }
}
