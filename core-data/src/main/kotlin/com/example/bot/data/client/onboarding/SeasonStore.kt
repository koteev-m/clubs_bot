package com.example.bot.data.client.onboarding

import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import java.time.Instant
import java.time.ZoneOffset
import java.time.temporal.ChronoUnit
import java.util.UUID

private const val UPDATE_USER = 3
private const val UPDATE_KEY = 4
private const val INSERT_KEY = 3
private const val INSERT_TIME = 4
private const val INSERT_EXPIRY = 5
private val seasonJson = Json { encodeDefaults = true }

@Serializable
private data class SavedSeason(
    val input: SeasonCommand,
    val dates: List<SeasonDate>,
)

private data class Change(
    val version: Long,
    val author: Long,
    val at: Instant,
    val saved: SavedSeason,
) {
    val command get() = saved.input
}

private fun List<Change>.breaks(): List<SeasonPause> {
    val changes = filter { it.command.action in setOf("pause", "resume") }
    return changes.chunked(2).map { SeasonPause(it.first().at, it.getOrNull(1)?.at) }
}

internal class SeasonStore(
    private val sql: OnboardingSql,
    private val club: Long,
    private val now: Instant,
    private val devices: SeasonDevices = SeasonDevices(),
) {
    private val changes by lazy {
        sql
            .rows(
                "SELECT revision,author_id,recorded_at,command_body FROM " +
                    "season_passport_commands WHERE club_id=? ORDER BY revision",
                club,
            ).map {
                Change(
                    it.long("revision"),
                    it.long("author_id"),
                    it.instant("recorded_at"),
                    seasonJson.decodeFromString(checkNotNull(it["command_body"])),
                )
            }.toMutableList()
    }
    private val revision get() = changes.lastOrNull()?.version ?: 0L
    private val published get() = changes.filter { it.command.action == "publish" }
    val calendar by lazy { loadCalendar() }
    internal val equipment by lazy { devices.forProgram(sql, club, now) }
    private val ways by lazy {
        SeasonWays(calendar, now, sql.stations(club).filter { it.canStart(equipment, now) })
    }
    val paused get() = changes.breaks().any { it.contains(now) }
    val policyRevision get() = changes.lastOrNull { it.command.action != "draft" }?.version ?: 0L
    val editions by lazy {
        published.map { SeasonEdition(it.version, checkNotNull(it.command.rule), it.saved.dates) }
    }
    val stations by lazy { StationManagement(sql, club, now, equipment, calendar) }

    private val schedule by lazy { SeasonCalendar(calendar) }
    private val eventsByEdition by lazy {
        editions.map { it to schedule.effective(it.rule, it.original).events.toSet() }
    }

    private fun visibleRule(change: Change): SeasonRule? =
        change.command.rule?.let {
            schedule.effective(it, change.saved.dates)
        }

    fun enabled(): Boolean =
        sql.seasonPresent &&
            sql.row(
                "SELECT 1 FROM season_passport_commands WHERE club_id=? AND operation='publish' LIMIT 1",
                club,
            ) != null

    fun manage(
        author: Long,
        input: SeasonCommand?,
    ): JsonObject {
        if (!sql.seasonPresent) fail("not_found")
        if (input != null) save(author, input)
        return buildJsonObject {
            put("version", revision)
            put("rollingSeries", true)
            if (sql.rewardsPresent) put("rewards", true)
            put("now", now.toString())
            put("paused", paused)
            put("stations", stations.summary())
            put("calendar", seasonJson.encodeToJsonElement(calendar.filter { it.ends > now }))
            put(
                "live",
                seasonJson.encodeToJsonElement(published.mapNotNull(::visibleRule).associateBy { it.kind }),
            )
            val last = changes.mapNotNull { change -> change.command.rule?.let { it.kind to change } }.toMap()
            put(
                "drafts",
                seasonJson.encodeToJsonElement(
                    last.filterValues { it.command.action == "draft" }.mapValues { visibleRule(it.value) },
                ),
            )
        }
    }

    private fun save(
        author: Long,
        input: SeasonCommand,
    ) {
        val key =
            try {
                UUID.fromString(input.requestId)
            } catch (
                _: IllegalArgumentException,
            ) {
                fail("validation_error")
            }
        if (key.toString() != input.requestId) fail("validation_error")
        val prior = changes.find { it.command.requestId == input.requestId }
        if (prior != null) {
            if (prior.author != author || prior.command != input) fail("version_conflict")
            return
        }
        if (input.expectedVersion != revision) fail("version_conflict")
        val dates =
            when (input.action) {
                "pause", "resume" -> {
                    val paused = changes.breaks().any { it.contains(now) }
                    if (input.rule != null ||
                        published.isEmpty() ||
                        paused == (input.action == "pause")
                    ) {
                        fail("invalid_transition")
                    }
                    emptyList()
                }
                "draft" -> {
                    val rule = input.rule ?: fail("validation_error")
                    rule.validate()
                    calendar.filter { it.event in rule.events }
                }
                "publish" -> {
                    val rule = input.rule ?: fail("validation_error")
                    val selected = rule.schedule(calendar, now, ways)
                    val previous = published.lastOrNull { it.command.rule?.kind == rule.kind }
                    if (previous != null &&
                        selected.first().begins <=
                        schedule.launch(previous.saved.dates)
                    ) {
                        fail("season_next_night")
                    }
                    selected
                }
                else -> fail("validation_error")
            }
        val saved = SavedSeason(input, dates)
        val version = revision + 1
        // H2 and PostgreSQL otherwise round the pause boundary into the next microsecond.
        val recordedAt = now.truncatedTo(ChronoUnit.MICROS)
        sql.update(
            "INSERT INTO " +
                "season_passport_commands(club_id,revision,request_id,author_id,operation,recorded_at,command_body) " +
                "VALUES (?,?,?,?,?,?,?)",
            club,
            version,
            key,
            author,
            input.action,
            recordedAt,
            seasonJson.encodeToString(saved),
        )
        changes.add(Change(version, author, recordedAt, saved))
    }

    fun read(user: Long): SeasonView {
        if (!sql.seasonPresent || published.isEmpty()) fail("not_found")
        val facts = admissions(user) + sql.played(club, user)
        val prior = issued(user)
        val view = calculate(facts, prior)
        val saved = persist(user, seasonJson.encodeToString(facts), view, prior)
        if (saved.isEmpty()) return view
        val brand = sql.row("SELECT name FROM clubs WHERE id=?", club)?.get("name")
        return view.copy(awards = saved.map { it.withCatalog(brand) })
    }

    fun evidence(user: Long): List<SeasonFact> = admissions(user) + sql.played(club, user)

    fun calculate(
        facts: List<SeasonFact>,
        prior: Map<String, DbRow> = emptyMap(),
    ): SeasonView {
        val pauses = changes.breaks()
        val history = prior.mapValues { it.value.active("valid") }
        val view = SeasonProgress(calendar, facts, pauses, now, ways, history).evaluate(editions)
        val openings = if (paused) emptyList() else ways.hints()
        val visits = facts.filter { it.source == "visit" && it.time <= now }.mapTo(hashSetOf()) { it.event to it.night }
        val personal = view.tasks.filter { it.rule.source == "visit" }
        val marks =
            facts.mapNotNull { f ->
                f.method?.let { method ->
                    val gameOnly = (f.event to f.night) !in visits
                    val tasks = if (gameOnly) personal else emptyList()
                    val deadline = tasks.firstOrNull { t -> t.elapsedDates.any { it.matchesMark(f) } }
                    val open = tasks.filter { t -> t.pendingVisits.any { it.matchesMark(f) } }.map { it.revision }
                    SeasonMark(f.event, f.at, method, gameOnly, deadline?.revision, open)
                }
            }
        val counted =
            facts.filter { f ->
                f.effective(now, pauses) && eventsByEdition.any { (e, events) -> f.supports(e) && f.event in events }
            }
        return view.copy(
            ways = openings,
            marks = marks.distinctBy { it.event to it.method },
            gameNights = counted.distinctBy { it.night }.size,
        )
    }

    // Read-only replay for the club's reward worker. It does not require a
    // passport read, an NFC device, an active chat or a saved progress row.
    fun attendance(
        facts: List<SeasonFact>,
        history: Map<String, Boolean>,
        eligible: (SeasonEdition, SeasonFact) -> Boolean = { _, _ -> true },
    ): SeasonAttendance {
        val trace = SeasonAttendance(facts, eligible)
        SeasonProgress(calendar, facts, changes.breaks(), now, null, history, trace).evaluate(editions)
        return trace
    }

    // Called under the shared client lock, in the same transaction as the evidence read.
    private fun persist(
        user: Long,
        basis: String,
        view: SeasonView,
        prior: Map<String, DbRow>,
    ): List<SeasonAward> {
        val old =
            sql.row(
                "SELECT revision,basis,cycles FROM season_passport_progress WHERE club_id=? AND user_id=?",
                club,
                user,
            )
        val tasks = seasonJson.encodeToString(view.tasks)
        if (old == null) {
            sql.update(
                "INSERT INTO " +
                    "season_passport_progress(club_id,user_id,revision,basis,cycles,calculated_at) " +
                    "VALUES (?,?,?,?,?,?)",
                club,
                user,
                revision,
                basis,
                tasks,
                now,
            )
        } else if (old.long("revision") != revision || old["basis"] != basis || old["cycles"] != tasks) {
            sql.update(
                "UPDATE season_passport_progress SET " +
                    "revision=?,basis=?,cycles=?,calculated_at=? WHERE club_id=? AND user_id=?",
                revision,
                basis,
                tasks,
                now,
                club,
                user,
            )
        }
        val active = view.awards.associateBy { it.key }
        sql.connection
            .prepareStatement(
                "UPDATE season_passport_awards SET valid=? WHERE club_id=? AND user_id=? AND award_key=?",
            ).use { stmt ->
                prior.forEach { (key, row) ->
                    if (row.active("valid") != (key in active)) {
                        stmt.setBoolean(1, key in active)
                        stmt.setLong(2, club)
                        stmt.setLong(UPDATE_USER, user)
                        stmt.setString(UPDATE_KEY, key)
                        stmt.addBatch()
                    }
                }
                stmt.executeBatch()
            }
        sql.connection
            .prepareStatement(
                "INSERT INTO " +
                    "season_passport_awards(club_id,user_id,award_key,earned_at,expires_at,valid) " +
                    "VALUES (?,?,?,?,?,TRUE)",
            ).use { stmt ->
                view.awards.filterNot { it.key in prior }.forEach {
                    stmt.setLong(1, club)
                    stmt.setLong(2, user)
                    stmt.setString(INSERT_KEY, it.key)
                    stmt.setObject(INSERT_TIME, Instant.parse(it.earned).atOffset(ZoneOffset.UTC))
                    stmt.setObject(INSERT_EXPIRY, it.expires?.let(Instant::parse)?.atOffset(ZoneOffset.UTC))
                    stmt.addBatch()
                }
                stmt.executeBatch()
            }
        return issuedTimes(view.awards, prior)
    }

    // Reuse the original dates, including after corrections. Eligibility for a
    // public title must never extend an already-issued private achievement.
    fun earnedTitles(user: Long): List<SeasonAward> {
        val prior = issued(user)
        val actual = calculate(evidence(user), prior).awards.filter { it.reward == "title" }
        return issuedTimes(actual, prior)
    }

    private fun issued(user: Long) =
        sql
            .rows(
                "SELECT award_key,earned_at,expires_at,valid FROM " +
                    "season_passport_awards WHERE club_id=? AND user_id=?",
                club,
                user,
            ).associateBy { checkNotNull(it["award_key"]) }

    private fun issuedTimes(
        awards: List<SeasonAward>,
        prior: Map<String, DbRow>,
    ): List<SeasonAward> =
        awards.map { award ->
            val row = prior[award.key] ?: return@map award
            award.copy(
                earned = row.instant("earned_at").toString(),
                expires =
                    row["expires_at"]?.let {
                        row.instant("expires_at").toString()
                    },
            )
        }

    private fun admissions(user: Long): List<SeasonFact> =
        sql
            .rows(
                "SELECT v.id,v.event_id,n.id AS night_id,v.first_checkin_at,v.is_early,v.guest_admission_version " +
                    "$HISTORY_FROM WHERE v.club_id=? AND v.user_id=? AND " +
                    "$VERIFIED_ENTRY AND v.guest_admission_voided_at IS NULL " +
                    "ORDER BY v.first_checkin_at,v.id",
                club,
                user,
            ).map {
                SeasonFact(
                    it.long("event_id").toString(),
                    it.long("night_id").toString(),
                    it.instant("first_checkin_at").toString(),
                    it.active("is_early"),
                    it.long("id").toString(),
                    it.long("guest_admission_version").toString(),
                )
            }

    private fun loadCalendar(): List<SeasonDate> =
        sql
            .rows(
                "SELECT n.id,n.business_date,n.timezone," +
                    "n.start_at,n.end_at,l.legacy_start_at,e.id AS event_id,e.title," +
                    "o.early_cutoff_at,g.early_window_minutes FROM club_operational_nights n " +
                    "JOIN canonical_night_event_links l ON l.club_id=n.club_id AND l.canonical_night_id=n.id " +
                    "JOIN events e ON e.club_id=n.club_id AND e.id=l.event_id " +
                    "JOIN client_working_night_events w ON w.night_id=n.id AND " +
                    "w.club_id=n.club_id AND w.event_id=e.id " +
                    "LEFT JOIN operational_night_overrides o ON o.club_id=n.club_id AND " +
                    "o.night_start_utc=l.legacy_start_at " +
                    "LEFT JOIN club_gamification_settings g ON g.club_id=n.club_id " +
                    "WHERE n.club_id=? AND n.status='SCHEDULED' " +
                    "ORDER BY n.start_at,e.id",
                club,
            ).map {
                val early =
                    it["early_cutoff_at"]?.let { _ -> it.instant("early_cutoff_at") }
                        ?: it["early_window_minutes"]?.toLong()?.let { minutes ->
                            it.instant("legacy_start_at").plusSeconds(
                                minutes * 60,
                            )
                        }
                SeasonDate(
                    it.long("event_id").toString(),
                    it.long("id").toString(),
                    checkNotNull(it["business_date"]),
                    it["title"].orEmpty(),
                    checkNotNull(it["timezone"]),
                    it.instant("start_at").toString(),
                    it.instant("end_at").toString(),
                    early?.toString(),
                )
            }
}

internal fun SeasonView.payload(
    now: Instant,
    sharing: Boolean,
): JsonObject =
    JsonObject(
        seasonJson.encodeToJsonElement(this).jsonObject +
            buildJsonObject {
                put("now", now.toString())
                put("sharing", sharing)
            },
    )

private fun SeasonDate.matchesMark(fact: SeasonFact) = event == fact.event && night == fact.night
