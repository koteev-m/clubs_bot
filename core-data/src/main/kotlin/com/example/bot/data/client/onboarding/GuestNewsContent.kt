package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import java.security.MessageDigest
import java.time.Instant
import java.time.format.DateTimeFormatter
import java.util.Locale
import java.util.UUID

enum class GuestNewsTopic(
    val consent: String,
    val label: String,
    val route: String,
) {
    EVENTS("events_consent", "Мероприятие", "e"),
    PHOTOS("photos_consent", "Фотоотчёт", "r"),
    MUSIC("music_consent", "Музыкальный релиз", "m"),
}

internal data class GuestNewsMaterial(
    val id: String,
    val title: String,
    val revision: String,
    val musicRevision: Long? = null,
    val localStart: String? = null,
    private val fingerprintTitle: String = title,
) {
    fun view() =
        buildJsonObject {
            put("id", id)
            put("title", localStart?.let { "$it · $title" } ?: title)
        }

    fun fingerprint(clubName: String): String =
        MessageDigest
            .getInstance("SHA-256")
            .digest(listOf(clubName, id, fingerprintTitle, revision).joinToString("\u0000").toByteArray())
            .joinToString("") { "%02x".format(it) }

    fun text(
        clubName: String,
        topic: GuestNewsTopic,
    ): String =
        when (topic) {
            GuestNewsTopic.EVENTS -> "$clubName\n$title\nНачало — ${checkNotNull(localStart)}"
            GuestNewsTopic.PHOTOS, GuestNewsTopic.MUSIC -> "$clubName\n${topic.label}: $title"
        }
}

private val CLUB_TIME = DateTimeFormatter.ofPattern("dd.MM.yyyy HH:mm", Locale.ROOT)

internal class GuestNewsContent(
    private val sql: OnboardingSql,
    private val club: DbRow,
    private val now: Instant,
) {
    private val clubId get() = club.long("id")

    fun list(topic: GuestNewsTopic): List<GuestNewsMaterial> = records(topic, null).mapNotNull { material(topic, it) }

    fun find(
        topic: GuestNewsTopic,
        id: String,
    ): GuestNewsMaterial? = records(topic, id).singleOrNull()?.let { material(topic, it) }

    private fun records(
        topic: GuestNewsTopic,
        id: String?,
    ): List<DbRow> {
        val (query, column, order) =
            when (topic) {
                GuestNewsTopic.EVENTS -> Triple(EVENTS, "n.id", "n.start_at,n.id")
                GuestNewsTopic.PHOTOS -> Triple(PHOTOS, "report_id", "published_event_date DESC,report_id")
                GuestNewsTopic.MUSIC -> Triple(MUSIC, "i.id", "i.id DESC")
            }
        val args = mutableListOf<Any>(clubId)
        if (topic == GuestNewsTopic.EVENTS) args += now
        val condition =
            if (id == null) {
                ""
            } else {
                args += materialId(topic, id)
                " AND $column=?"
            }
        return sql.rowsWithArguments("$query$condition ORDER BY $order LIMIT 50", args)
    }

    private fun material(
        topic: GuestNewsTopic,
        row: DbRow,
    ): GuestNewsMaterial? =
        when (topic) {
            GuestNewsTopic.EVENTS -> {
                val night = sql.verifiedLinkedCanonicalNight(clubId, row.long("event_id"), club["timezone"])
                night?.takeIf { it.id == row.long("id") && it.end > now }?.let {
                    val zone = clubNewsZone(club["timezone"]) ?: return@let null
                    val showcase = ShowcaseRecords(sql, ShowcaseScope(clubId, it.id)).published()
                    val title = showcase?.title ?: row["title"]
                    GuestNewsMaterial(
                        it.id.toString(),
                        title?.takeIf(String::isNotBlank) ?: "Вечеринка",
                        listOf(it.legacyStart, it.end, club["timezone"], showcase).joinToString("|"),
                        localStart = CLUB_TIME.format(it.legacyStart.atZone(zone)),
                        // Keep the existing deduplication key even for a night without a published title.
                        fingerprintTitle = title ?: "Ночь ${row["business_date"]}",
                    )
                }
            }
            GuestNewsTopic.PHOTOS -> {
                val published = checkNotNull(row["published"])
                val title = checkNotNull(Json.parseToJsonElement(published).jsonObject.string("title"))
                GuestNewsMaterial(checkNotNull(row["report_id"]), title, published)
            }
            GuestNewsTopic.MUSIC ->
                GuestNewsMaterial(
                    checkNotNull(row["id"]),
                    "${row["title"]} · ${row["dj"]}",
                    "${row["revision"]}|${row["published_at"]}",
                    row.long("revision"),
                )
        }

    private fun materialId(
        topic: GuestNewsTopic,
        id: String,
    ): Any =
        if (topic == GuestNewsTopic.PHOTOS) {
            val uuid = runCatching { UUID.fromString(id) }.getOrNull() ?: fail("validation_error")
            if (uuid.toString() != id) fail("validation_error")
            id
        } else {
            id.toLongOrNull()?.takeIf { it > 0 && it.toString() == id } ?: fail("validation_error")
        }
}

private const val EVENTS =
    "SELECT n.id,n.business_date,w.event_id,e.title FROM club_operational_nights n " +
        "JOIN client_working_night_events w ON w.club_id=n.club_id AND w.night_id=n.id " +
        "JOIN events e ON e.id=w.event_id AND e.club_id=n.club_id " +
        "WHERE n.club_id=? AND n.status='SCHEDULED' AND n.end_at>?"
private const val PHOTOS =
    "SELECT report_id,published FROM guest_photo_reports WHERE club_id=? AND published IS NOT NULL"
private const val MUSIC =
    "SELECT i.id,i.title,i.dj,i.published_at,r.revision FROM club_music_releases r " +
        "JOIN music_items i ON i.id=r.item_id AND i.club_id=r.club_id WHERE r.club_id=? " +
        "AND i.is_active=TRUE AND i.published_at IS NOT NULL AND r.rights_confirmed_at IS NOT NULL"
