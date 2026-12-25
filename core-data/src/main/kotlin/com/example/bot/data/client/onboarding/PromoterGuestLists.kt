package com.example.bot.data.client.onboarding

import com.example.bot.data.booking.core.lockBookingAdmission
import com.example.bot.data.client.assignments.PROMOTER_GUEST_LISTS
import com.example.bot.data.client.assignments.liveManagerDelegations
import com.example.bot.data.club.normalizeNameKey
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.UUID

/** Scoped writer for existing guest lists. Attendance belongs to the check-in service. */
internal class PromoterGuestLists(
    private val session: OnboardingSession,
    private val clubId: Long,
) {
    private val sql get() = session.sql
    private val actor get() = checkNotNull(session.userId)

    fun read(body: JsonObject): JsonObject {
        val client = authorize(lock = false)
        return body.string("listId")?.let { detail(list(client, body.id("listId"))) } ?: overview(client)
    }

    fun mutate(body: JsonObject): MutationResult {
        val client = authorize(lock = true)
        val action = body.string("action") ?: fail("validation_error")
        if (!sql.lockBookingAdmission(clubId)) fail("not_found")
        val id =
            if (action == "create") {
                create(client, body)
            } else {
                val current = list(client, body.id("listId"), lock = true)
                change(current, body, action)
                current.long("id")
            }
        val saved = list(client, id)
        session.audit("client.club.promoter.guest_list.$action", client, id, saved.long("canonical_version"))
        return MutationResult("promoter_guest_list", id, client, detail(saved))
    }

    fun receipt(
        client: Long,
        id: Long,
    ): JsonObject {
        if (authorize(lock = true) != client) fail("not_found")
        return detail(list(client, id))
    }

    private fun authorize(lock: Boolean): Long {
        val client = session.requireClubGrant(clubId, lockClient = lock)
        val assignment = session.promoterAssignment(client, clubId)
        if (session.liveManagerDelegations(assignment).none { it["permission_code"] == PROMOTER_GUEST_LISTS }) {
            fail("not_found")
        }
        return client
    }

    private fun overview(client: Long): JsonObject =
        buildJsonObject {
            val overviewNights = upcomingNights(client)
            put(
                "nights",
                JsonArray(
                    overviewNights.map { night ->
                        buildJsonObject {
                            put("id", night["id"])
                            put("date", night["business_date"])
                            put("start", night.instant("start_at").toString())
                            put("end", night.instant("end_at").toString())
                        }
                    },
                ),
            )
            put("timezone", session.calendarClub(clubId)["timezone"])
            val own =
                sql.rows(
                    "$LIST_QUERY$personalOnly ORDER BY n.start_at DESC, l.id DESC LIMIT 100",
                    client,
                    clubId,
                    actor,
                )
            put("lists", JsonArray(own.map { summary(it) }))
        }

    private fun upcomingNights(client: Long): List<DbRow> {
        val zone = session.calendarClub(clubId)["timezone"]
        return sql
            .rows(
                "SELECT n.id,n.business_date,n.start_at,n.end_at,l.event_id FROM club_operational_nights n " +
                    "JOIN canonical_night_event_links l ON l.canonical_night_id=n.id AND l.club_id=n.club_id " +
                    "WHERE n.client_id=? AND n.club_id=? AND n.status='SCHEDULED' AND n.end_at>? " +
                    "ORDER BY n.start_at,n.id LIMIT 60",
                client,
                clubId,
                session.now,
            ).filter { sql.verifiedLinkedCanonicalNight(clubId, it.long("event_id"), zone)?.id == it.long("id") }
    }

    private fun create(
        client: Long,
        body: JsonObject,
    ): Long {
        body.only(listOf("action", "nightId", "title"))
        val id = body.id("nightId")
        val title = body.text("title", TITLE_LENGTH, required = true)
        if (title.any(Char::isISOControl)) fail("validation_error")
        val night = upcomingNights(client).singleOrNull { it.long("id") == id } ?: fail("not_found")
        sql.workingNightDeadline = night.instant("end_at")
        sql.collectionDeadline(clubId, id, session.now)
        return sql.insert(
            "INSERT INTO guest_lists(club_id,event_id,canonical_night_id,owner_type,owner_user_id," +
                "promoter_id,title,canonical_title,capacity,status,created_at,updated_at) " +
                "VALUES (?,?,?,'PROMOTER',?,?,?,?,?,'ACTIVE',?,?)",
            clubId,
            night.long("event_id"),
            id,
            actor,
            actor,
            "canonical-${UUID.randomUUID()}",
            title,
            LIST_CAPACITY,
            session.now,
            session.now,
        )
    }

    private fun change(
        current: DbRow,
        body: JsonObject,
        action: String,
    ) {
        if (!editable(current)) fail("invalid_transition")
        val version = body.id("expectedVersion")
        if (current.long("canonical_version") != version) fail("version_conflict")
        sql.workingNightDeadline = current.instant("end_at")
        val id = current.long("id")
        when (action) {
            "add" -> add(id, body, sql.collectionDeadline(clubId, current.long("canonical_night_id"), session.now))
            "rename_entry", "remove_entry" -> changeEntry(current, body, action)
            else -> fail("validation_error")
        }
        sql.update(
            "UPDATE guest_lists SET canonical_version=canonical_version+1,updated_at=? WHERE id=?",
            session.now,
            id,
        )
    }

    private fun add(
        id: Long,
        body: JsonObject,
        window: CollectionWindow?,
    ) {
        body.only(EDIT_FIELDS + listOf("names", "allowDuplicates"))
        val names = (body["names"] as? JsonArray)?.takeIf { it.size in 1..BATCH_SIZE } ?: fail("validation_error")
        val entries =
            names.map {
                promoterGuestName(
                    (it as? JsonPrimitive)
                        ?.takeIf { value ->
                            value.isString
                        }?.content
                        .orEmpty(),
                )
            }
        val existing = sql.rows("SELECT full_name FROM guest_list_entries WHERE guest_list_id=?", id)
        if (existing.size + entries.size > LIST_CAPACITY) fail("guest_list_full")
        requireDuplicateConfirmation(existing, entries, body)
        entries.forEach { name ->
            val entry =
                sql.insert(
                    "INSERT INTO " +
                        "guest_list_entries(guest_list_id,display_name,full_name,status,created_at,updated_at) " +
                        "VALUES (?,?,?,'ADDED',?,?)",
                    id,
                    name,
                    name,
                    session.now,
                    session.now,
                )
            if (window != null) {
                sql.update(
                    "UPDATE guest_list_entries SET promo_until=?,promo_conditions=? WHERE id=?",
                    window.until,
                    window.conditions,
                    entry,
                )
            }
        }
    }

    private fun changeEntry(
        list: DbRow,
        body: JsonObject,
        action: String,
    ) {
        val rename = action == "rename_entry"
        body.only(EDIT_FIELDS + "entryId" + if (rename) listOf("name", "allowDuplicates") else emptyList())
        val id = body.id("entryId")
        val listId = list.long("id")
        val entry =
            sql.row("SELECT * FROM guest_list_entries WHERE guest_list_id=? AND id=? FOR UPDATE", listId, id)
                ?: fail("not_found")
        if (!isUnconfirmed(entry, mark(id, list.long("event_id")))) fail("invalid_transition")
        if (rename) {
            sql.collectionDeadline(clubId, list.long("canonical_night_id"), session.now)
            val name = promoterGuestName(body.string("name").orEmpty())
            val others =
                sql.rows(
                    "SELECT full_name FROM guest_list_entries WHERE guest_list_id=? AND id<>?",
                    listId,
                    id,
                )
            requireDuplicateConfirmation(others, listOf(name), body)
            sql.update(
                "UPDATE guest_list_entries SET full_name=?,display_name=?,updated_at=? WHERE id=?",
                name,
                name,
                session.now,
                id,
            )
        } else {
            sql.update("DELETE FROM guest_list_entries WHERE guest_list_id=? AND id=?", listId, id)
        }
    }

    private fun requireDuplicateConfirmation(
        existing: List<DbRow>,
        names: List<String>,
        body: JsonObject,
    ) {
        val seen = existing.map { normalizeNameKey(checkNotNull(it["full_name"])) }.toMutableSet()
        if (names.any { !seen.add(normalizeNameKey(it)) } && body["allowDuplicates"] != JsonPrimitive(true)) {
            fail("guest_list_duplicate_names")
        }
    }

    private val personalOnly get() =
        if (sql.promoPresent) " AND NOT EXISTS (SELECT 1 FROM promo_sources s WHERE s.list_id=l.id)" else ""

    private fun list(
        client: Long,
        id: Long,
        lock: Boolean = false,
    ): DbRow {
        val row = sql.row("$LIST_QUERY$personalOnly AND l.id=?", client, clubId, actor, id) ?: fail("not_found")
        if (lock) sql.row("SELECT id FROM guest_lists WHERE id=? FOR UPDATE", id) ?: fail("not_found")
        return row
    }

    private fun editable(list: DbRow): Boolean =
        list["status"] == "ACTIVE" && list["night_status"] == "SCHEDULED" && session.now < list.instant("end_at")

    private fun summary(list: DbRow): JsonObject =
        buildJsonObject {
            put("id", list["id"])
            put("title", list["canonical_title"])
            put("nightId", list["canonical_night_id"])
            put("date", list["business_date"])
            put("version", list["canonical_version"])
            put("editable", editable(list))
            if (sql.promoPresent && editable(list)) {
                val settings = PromoDates(sql, clubId).current(list.long("canonical_night_id"))
                put("collecting", settings.enabled && session.now < settings.cutoff)
                put("cutoff", settings.cutoff.toString())
                put("until", settings.until.toString())
            }
        }

    private fun detail(list: DbRow): JsonObject {
        val entries = sql.rows("SELECT * FROM guest_list_entries WHERE guest_list_id=? ORDER BY id", list.long("id"))
        val marks =
            sql
                .rows(
                    "SELECT c.subject_id,c.result_status FROM checkins c JOIN guest_list_entries e " +
                        "ON CAST(e.id AS VARCHAR)=c.subject_id AND e.guest_list_id=? " +
                        "WHERE c.club_id=? AND c.event_id=? AND c.subject_type='GUEST_LIST_ENTRY' " +
                        "ORDER BY c.occurred_at DESC,c.id DESC",
                    list.long("id"),
                    clubId,
                    list.long("event_id"),
                ).groupBy { it["subject_id"] }
                .mapValues { it.value.first()["result_status"] }
        val registrationArrival =
            if (sql.registrationAttributionPresent()) {
                sql
                    .rows(
                        "SELECT a.entry_id FROM guest_invitation_attributions a " +
                            "JOIN canonical_night_event_links l ON l.club_id=a.club_id " +
                            "AND l.canonical_night_id=a.night_id " +
                            "JOIN club_visits v ON v.club_id=a.club_id AND v.night_start_utc=l.legacy_start_at " +
                            "AND v.user_id=a.user_id " +
                            "JOIN guest_list_entries e ON e.id=a.entry_id WHERE e.guest_list_id=? " +
                            "AND v.first_checkin_at IS NOT NULL AND v.entry_type<>'TABLE_DEPOSIT' " +
                            "AND v.guest_admission_voided_at IS NULL",
                        list.long("id"),
                    ).mapNotNull { it["entry_id"] }
                    .toSet()
            } else {
                emptySet()
            }
        return buildJsonObject {
            summary(list).forEach { (key, value) -> put(key, value) }
            put(
                "entries",
                JsonArray(
                    entries.map { entry ->
                        val status = "ARRIVED".takeIf { entry["id"] in registrationArrival } ?: marks[entry["id"]]
                        buildJsonObject {
                            put("id", entry["id"])
                            put("name", entry["full_name"])
                            put("status", status ?: entry["status"])
                            put("registered", entry["telegram_user_id"] != null)
                            put("editable", editable(list) && isUnconfirmed(entry, status))
                        }
                    },
                ),
            )
        }
    }

    private fun mark(
        id: Long,
        event: Long,
    ): String? =
        sql
            .row(
                "SELECT result_status FROM checkins WHERE club_id=? AND event_id=? " +
                    "AND subject_type='GUEST_LIST_ENTRY' AND subject_id=? ORDER BY occurred_at DESC,id DESC LIMIT 1",
                clubId,
                event,
                id.toString(),
            )?.get("result_status")

    private fun isUnconfirmed(
        entry: DbRow,
        mark: String?,
    ): Boolean =
        mark == null &&
            entry["status"] in setOf("ADDED", "PLANNED") &&
            entry["telegram_user_id"] == null &&
            entry["checked_in_at"] == null &&
            entry["anonymized_at"] == null

    private companion object {
        const val BATCH_SIZE = 50
        const val TITLE_LENGTH = 100
        const val LIST_CAPACITY = 1000
        val EDIT_FIELDS = listOf("action", "listId", "expectedVersion")
        const val LIST_QUERY =
            "SELECT l.*,n.business_date,n.end_at,n.status AS night_status FROM guest_lists l " +
                "JOIN club_operational_nights n ON n.id=l.canonical_night_id AND n.club_id=l.club_id " +
                "WHERE n.client_id=? AND l.club_id=? AND l.owner_user_id=? AND l.owner_type='PROMOTER'"
    }
}

internal fun promoterGuestName(raw: String): String {
    val name = raw.trim().replace(PROMOTER_NAME_SPACE, " ")
    if (name.length !in 1..PROMOTER_NAME_LENGTH || name.none(Char::isLetter) || !PROMOTER_NAME.matches(name)) {
        fail("validation_error")
    }
    return name
}

private const val PROMOTER_NAME_LENGTH = 80
private val PROMOTER_NAME_SPACE = Regex("[\\p{Z}\\t]+")
private val PROMOTER_NAME = Regex("[\\p{L}\\p{M} .'’\\-]+")
