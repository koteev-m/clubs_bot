package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.put

private const val MAX_TABLES = 100
private const val MAX_MINUTES = 1440
private const val MAX_NAMES = 20
private const val LABEL_LENGTH = 80
private val templateClock = Regex("[0-9]{2}:[0-9]{2}")
private val money = Regex("[0-9]{1,10}(\\.[0-9]{1,2})?")
private val sections = setOf("weekly", "booking", "tables", "finance", "modules")

/** No source club, generic JSON merge, stored identifiers or runtime entities. */
internal class TemplateSettings(
    config: JsonObject,
) {
    init {
        config.only(sections)
        if (config.isEmpty()) fail("validation_error")
    }

    private val week = config.section("weekly")?.weeklyChanges().orEmpty()
    private val rules =
        config.section("booking")?.run {
            only(listOf("cutoffMinutes", "holdMinutes", "retentionMinutes"))
            bookingRules()
        }
    private val tables = config.section("tables")?.let(::TableDefaults)
    private val finance = config.section("finance")?.let(::FinanceDefaults)
    private val early =
        config.section("modules")?.run {
            only(listOf("earlyWindowMinutes"))
            number("earlyWindowMinutes", 0..MAX_MINUTES)
        }

    // Only called in DirectClubOperations, on the fresh INSERT path before commit.
    fun initialize(
        session: OnboardingSession,
        client: Long,
        club: Long,
    ) {
        val sql = session.sql
        week.forEach { change ->
            val times = checkNotNull(change.window)
            sql.update(
                "INSERT INTO club_hours(club_id,dow,open_local,close_local,close_next_day,start_next_day) " +
                    "VALUES (?,?,?,?,?,FALSE)",
                club,
                change.key,
                times.open,
                times.close,
                times.nextDay,
            )
        }
        rules?.let {
            sql.update(
                "INSERT INTO client_club_booking_rules " +
                    "(club_id,client_id,version,cutoff_minutes,hold_minutes,retention_minutes) VALUES (?,?,2,?,?,?)",
                club,
                client,
                it.cutoffMinutes,
                it.holdMinutes,
                it.retentionMinutes,
            )
        }
        tables?.insert(session, club)
        finance?.insert(session, club)
        early?.let {
            sql.update(
                "INSERT INTO club_gamification_settings " +
                    "(club_id,stamps_enabled,early_enabled,badges_enabled,prizes_enabled,contests_enabled," +
                    "tables_loyalty_enabled,early_window_minutes,config_version,updated_at) " +
                    "VALUES (?,FALSE,FALSE,FALSE,FALSE,FALSE,FALSE,?,2,?)",
                club,
                it,
                session.now,
            )
        }
    }
}

private fun JsonObject.section(field: String): JsonObject? =
    this[field]?.let { it as? JsonObject ?: fail("validation_error") }

private fun JsonObject.number(
    field: String,
    range: IntRange,
): Int =
    (this[field] as? JsonPrimitive)
        ?.takeUnless { it.isString }
        ?.intOrNull
        ?.takeIf { it in range } ?: fail("validation_error")

private fun JsonObject.weeklyChanges(): List<CalendarChange> {
    only(listOf("days", "open", "close"))
    val days = this["days"] as? JsonArray ?: fail("validation_error")
    val open = string("open")?.takeIf(templateClock::matches) ?: fail("validation_error")
    val close = string("close")?.takeIf(templateClock::matches) ?: fail("validation_error")
    if (open == close) fail("validation_error")
    val weekly =
        days.map {
            buildJsonObject {
                put("day", it)
                put("mode", "open")
                put("open", open)
                put("close", close)
                put("nextDay", close < open)
            }
        }
    return buildJsonObject {
        put("weekly", JsonArray(weekly))
        put("holidays", JsonArray(emptyList()))
        put("exceptions", JsonArray(emptyList()))
    }.calendarChanges()
}

private class TableDefaults(
    body: JsonObject,
) {
    init {
        body.only(listOf("count", "capacity", "minDeposit"))
    }

    private val count = body.number("count", 1..MAX_TABLES)
    private val capacity = body.number("capacity", 1..MAX_BOOKING_CAPACITY)
    private val deposit = body.string("minDeposit")?.takeIf(money::matches) ?: fail("validation_error")

    fun insert(
        session: OnboardingSession,
        club: Long,
    ) {
        val hall =
            ClubLayoutOperations(session).createHall(
                club,
                buildJsonObject { put("name", "Основной зал") },
                automatic = true,
            )
        ClubLayoutTables(session).create(
            club,
            hall,
            OnboardingMutation.CLUB_TABLE_BATCH_CREATE,
            buildJsonObject {
                put("tableNumbers", JsonArray((1..count).map(::JsonPrimitive)))
                put("capacity", capacity)
                put("minDeposit", deposit)
            },
        )
    }
}

private class FinanceDefaults(
    body: JsonObject,
) {
    init {
        body.only(listOf("group", "articles", "bracelets"))
    }

    private val group = body.catalogueName("group")
    private val articles = body.names("articles", 1)
    private val bracelets = body.names("bracelets", 0)

    fun insert(
        session: OnboardingSession,
        club: Long,
    ) {
        val sql = session.sql
        val now = session.now
        sql.update(
            "INSERT INTO club_report_templates(club_id,created_at,updated_at,version) VALUES (?,?,?,2)",
            club,
            now,
            now,
        )
        val groupId =
            sql.insert(
                "INSERT INTO club_revenue_groups(club_id,name,created_at,updated_at) VALUES (?,?,?,?)",
                club,
                group,
                now,
                now,
            )
        articles.forEachIndexed { index, name ->
            sql.update(
                "INSERT INTO club_revenue_articles(club_id,group_id,name,include_in_total,show_separately," +
                    "report_source,order_index,created_at,updated_at) VALUES (?,?,?,TRUE,FALSE,'MANUAL',?,?,?)",
                club,
                groupId,
                name,
                index,
                now,
                now,
            )
        }
        bracelets.forEachIndexed { index, name ->
            sql.update(
                "INSERT INTO club_bracelet_types(club_id,name,order_index,created_at,updated_at) VALUES (?,?,?,?,?)",
                club,
                name,
                index,
                now,
                now,
            )
        }
    }

    private fun JsonObject.names(
        field: String,
        minimum: Int,
    ): List<String> {
        val values = this[field] as? JsonArray ?: fail("validation_error")
        if (values.size !in minimum..MAX_NAMES) fail("validation_error")
        val names = values.map { JsonObject(mapOf(field to it)).catalogueName(field) }
        if (names.distinctBy { it.lowercase() }.size != names.size) fail("validation_error")
        return names
    }

    private fun JsonObject.catalogueName(field: String): String =
        text(field, LABEL_LENGTH, required = true)
            .takeIf { it == string(field) && it.none(Char::isISOControl) } ?: fail("validation_error")
}
