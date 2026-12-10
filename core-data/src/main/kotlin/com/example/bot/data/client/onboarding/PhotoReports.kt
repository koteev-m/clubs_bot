package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.PHOTO_PREPARE
import com.example.bot.data.client.assignments.PHOTO_PUBLISH
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.put
import java.nio.file.Path
import java.sql.Connection
import java.time.Clock
import java.time.LocalDate
import java.time.format.DateTimeParseException
import java.time.temporal.ChronoUnit
import javax.sql.DataSource

private const val PHOTO_REPORT_TITLE_LENGTH = 120
private const val FIRST_REPORT_YEAR = 1900
private const val LAST_REPORT_YEAR = 9999
private const val PHOTO_REPORT_HISTORY_DAYS = 30L
private const val PHOTO_REPORT_RECEIPT_LIMIT = 512L
private const val RECENT_REPORTS = 2
private const val MAX_REPORTS = 100
private const val PHOTO_ID_PARAMETER = 3

@Serializable
data class PhotoReportDraft(
    val title: String = "",
    val eventDate: String = "",
    val photos: List<String> = emptyList(),
    val cover: String? = null,
) {
    internal fun validated(
        maxPhotos: Int,
        publish: Boolean = false,
    ): PhotoReportDraft {
        if (title.length > PHOTO_REPORT_TITLE_LENGTH ||
            photos.size > maxPhotos ||
            photos.toSet().size != photos.size
        ) {
            fail("validation_error")
        }
        photos.forEach { showcaseUuid(it) }
        if (cover != null && cover !in photos) fail("validation_error")
        if (eventDate.isNotBlank()) parseReportDate(eventDate)
        if (publish) {
            if (title.isBlank() || eventDate.isBlank() || cover == null) fail("validation_error")
        }
        return copy(title = title.trim())
    }
}

private fun parseReportDate(value: String): LocalDate =
    try {
        LocalDate.parse(value).also {
            if (it.year !in FIRST_REPORT_YEAR..LAST_REPORT_YEAR || it.toString() != value) fail("validation_error")
        }
    } catch (_: DateTimeParseException) {
        fail("validation_error")
    }

private class PhotoReportLimits {
    val photos = readLimit("PHOTO_REPORT_MAX_PHOTOS", 40, 1..100)
    val albums = readLimit("PHOTO_REPORT_MAX_ALBUMS", 24, 1..100)
    val clubBytes = readLimit("PHOTO_REPORT_CLUB_MIB", 384, 1..4096) * 1024L * 1024L
    val totalBytes = readLimit("PHOTO_REPORT_TOTAL_MIB", 4096, 1..262144) * 1024L * 1024L

    private fun readLimit(
        name: String,
        fallback: Int,
        bounds: IntRange,
    ): Int =
        System.getenv(name)?.let { raw ->
            checkNotNull(raw.toIntOrNull()?.takeIf { it in bounds }) { "Invalid photo report configuration: $name" }
        } ?: fallback
}

/** Image locations are an HTTP contract. Only this repository knows which backend stores the bytes. */
class PhotoReports internal constructor(
    private val source: DataSource,
    private val publication: GuestPublication,
    private val clock: Clock,
    private val dispatcher: CoroutineDispatcher,
) {
    private val limits = PhotoReportLimits()

    suspend fun requireEdit(
        actor: OnboardingActor,
        club: Long,
        report: String,
    ) = editor(actor, club, permission = PHOTO_PREPARE) { report(club, report) }

    suspend fun staffList(
        actor: OnboardingActor,
        club: Long,
    ): JsonObject =
        editor(actor, club) {
            buildJsonObject {
                put("items", JsonArray(reports(club).map { summary(it, club, it.config("draft"), staff = true) }))
                put("quota", quota(club))
            }
        }

    suspend fun create(
        actor: OnboardingActor,
        club: Long,
        report: String,
    ): JsonObject =
        editor(actor, club, write = true, permission = PHOTO_PREPARE) {
            val id = showcaseUuid(report)
            if (find(club, id) == null) {
                if (reports(club).size >= limits.albums) fail("photo_report_quota_exceeded")
                update(
                    "INSERT INTO guest_photo_reports(club_id,report_id,version,draft) VALUES (?,?,1,?)",
                    club,
                    id,
                    json(PhotoReportDraft()),
                )
            }
            staffView(club, id)
        }

    suspend fun staffView(
        actor: OnboardingActor,
        club: Long,
        report: String,
    ): JsonObject = editor(actor, club) { staffView(club, report) }

    suspend fun save(
        actor: OnboardingActor,
        club: Long,
        report: String,
        version: Long,
        draft: PhotoReportDraft,
    ): JsonObject =
        editor(actor, club, write = true, permission = PHOTO_PREPARE) {
            val current = report(club, report)
            val next = draft.validated(limits.photos)
            if (current.config("draft") != next) {
                if (current.long("version") != version) fail("version_conflict")
                val available = assets(club, report).keys
                if (!available.containsAll(next.photos)) fail("validation_error")
                update(
                    "UPDATE guest_photo_reports SET draft=?,version=version+1 WHERE club_id=? AND report_id=?",
                    json(next),
                    club,
                    report,
                )
            }
            cleanup(club)
            staffView(club, report)
        }

    suspend fun publish(
        actor: OnboardingActor,
        club: Long,
        report: String,
        version: Long,
        commandKey: String,
        visible: Boolean,
    ): JsonObject =
        editor(actor, club, write = true, permission = PHOTO_PUBLISH) {
            val current = report(club, report)
            val key = showcaseUuid(commandKey)
            val intent = "$version:$visible"
            val prior =
                row(
                    "SELECT intent FROM guest_photo_report_commands WHERE club_id=? AND report_id=? AND command_key=?",
                    club,
                    report,
                    key,
                )
            if (prior != null) {
                if (prior["intent"] != intent) fail("idempotency_conflict")
            } else {
                if (current.long("version") != version) fail("version_conflict")
                val published = if (visible) current.config("draft").validated(limits.photos, publish = true) else null
                update(
                    "UPDATE guest_photo_reports SET published=?,published_event_date=?,version=version+1 " +
                        "WHERE club_id=? AND report_id=?",
                    published?.let(::json),
                    published?.let { parseReportDate(it.eventDate) },
                    club,
                    report,
                )
                update(
                    "DELETE FROM guest_photo_report_commands WHERE club_id=? AND report_id=? AND created_at<?",
                    club,
                    report,
                    clock.instant().minus(PHOTO_REPORT_HISTORY_DAYS, ChronoUnit.DAYS),
                )
                val count =
                    row(
                        "SELECT count(*) AS amount FROM guest_photo_report_commands WHERE club_id=? AND report_id=?",
                        club,
                        report,
                    )?.long("amount") ?: error("Missing photo report receipt count")
                if (count >= PHOTO_REPORT_RECEIPT_LIMIT) {
                    val oldest =
                        checkNotNull(
                            row(
                                "SELECT command_key FROM guest_photo_report_commands WHERE club_id=? AND report_id=? " +
                                    "ORDER BY created_at,command_key LIMIT 1",
                                club,
                                report,
                            )?.get("command_key"),
                        )
                    // An evicted command cannot replay a write: its version has already advanced.
                    update(
                        "DELETE FROM guest_photo_report_commands WHERE club_id=? AND report_id=? AND command_key=?",
                        club,
                        report,
                        oldest,
                    )
                }
                update(
                    "INSERT INTO guest_photo_report_commands VALUES (?,?,?,?,?)",
                    club,
                    report,
                    key,
                    intent,
                    clock.instant(),
                )
                cleanup(club)
            }
            staffView(club, report)
        }

    suspend fun delete(
        actor: OnboardingActor,
        club: Long,
        report: String,
        version: Long,
    ): JsonObject =
        editor(actor, club, write = true, permission = PHOTO_PREPARE) {
            val current = find(club, showcaseUuid(report))
            if (current != null) {
                if (current["published"] != null || current.long("version") != version) fail("version_conflict")
                update("DELETE FROM guest_photo_reports WHERE club_id=? AND report_id=?", club, report)
            }
            buildJsonObject { put("deleted", true) }
        }

    suspend fun upload(
        actor: OnboardingActor,
        club: Long,
        report: String,
        key: String,
        file: Path,
        hash: String,
        format: String,
    ): JsonObject {
        val id = showcaseUuid(key)
        editor(actor, club, permission = PHOTO_PREPARE) {
            report(club, report)
            previousUpload(club, report, id, hash, format)
        }?.let { return it }
        val image = withContext(dispatcher) { sanitizeShowcaseImage(file, format, photoReport = true) }
        return editor(actor, club, write = true, permission = PHOTO_PREPARE) {
            report(club, report)
            previousUpload(club, report, id, hash, format)?.let { return@editor it }
            cleanup(club)
            val size = (image.preview.bytes.size + image.full.bytes.size).toLong()
            val usage = usage(club)
            if (usage.first + size > limits.clubBytes || assets(club, report).size >= limits.photos * 2) {
                fail("photo_report_quota_exceeded")
            }
            val deficit = usage.second + size - limits.totalBytes
            if (deficit > 0 && !reclaimStorage(club, deficit)) {
                fail("photo_report_quota_exceeded")
            }
            update(
                "INSERT INTO guest_photo_report_assets (club_id,report_id,photo_id,upload_hash,source_type," +
                    "preview_bytes," +
                    "full_bytes,preview_width,preview_height,full_width,full_height,size_bytes,created_at) " +
                    "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                club,
                report,
                id,
                hash,
                format,
                image.preview.bytes,
                image.full.bytes,
                image.preview.width,
                image.preview.height,
                image.full.width,
                image.full.height,
                size,
                clock.instant(),
            )
            checkNotNull(previousUpload(club, report, id, hash, format))
        }
    }

    suspend fun staffImage(
        actor: OnboardingActor,
        club: Long,
        report: String,
        photo: String,
        variant: ShowcaseVariant,
    ): GuestHallPlan = editor(actor, club) { bytes(club, report, photo, variant) }

    suspend fun guestList(
        actor: OnboardingActor,
        club: Long,
        recent: Boolean,
    ): JsonObject =
        guest(actor, club) {
            val ordered =
                rows(
                    "SELECT * FROM guest_photo_reports WHERE club_id=? AND published IS NOT NULL " +
                        "ORDER BY published_event_date DESC,report_id DESC LIMIT ?",
                    club,
                    if (recent) RECENT_REPORTS + 1 else MAX_REPORTS,
                )
            buildJsonObject {
                put(
                    "items",
                    JsonArray(
                        (if (recent) ordered.take(RECENT_REPORTS) else ordered).map {
                            summary(it, club, it.config("published"), staff = false)
                        },
                    ),
                )
                put("hasMore", recent && ordered.size > RECENT_REPORTS)
            }
        }

    suspend fun guestView(
        actor: OnboardingActor,
        club: Long,
        report: String,
    ): JsonObject =
        guest(actor, club) {
            val record = report(club, report)
            if (record["published"] == null) fail("not_found")
            val album = record.config("published")
            val media = assets(club, report)
            buildJsonObject {
                put("report", summary(record, club, album, staff = false))
                put(
                    "photos",
                    JsonArray(
                        album.photos.map { id ->
                            checkNotNull(media[id]).pair(club, report, staff = false)
                        },
                    ),
                )
            }
        }

    suspend fun guestImage(
        actor: OnboardingActor,
        club: Long,
        report: String,
        photo: String,
        variant: ShowcaseVariant,
    ): GuestHallPlan =
        guest(actor, club) {
            val record = report(club, report)
            if (record["published"] == null || photo !in record.config("published").photos) fail("not_found")
            bytes(club, report, photo, variant)
        }

    private suspend fun <T> editor(
        actor: OnboardingActor,
        club: Long,
        write: Boolean = false,
        permission: String? = null,
        work: OnboardingSql.() -> T,
    ): T =
        withContext(dispatcher) {
            if (actor.telegramUserId <= 0 || actor.connectionKey != "platform") fail("forbidden")
            source.connection.use { connection ->
                // Quota queries must see commits made while this writer waits for the shared lock.
                if (write) connection.transactionIsolation = Connection.TRANSACTION_READ_COMMITTED
                connection.autoCommit = false
                val sql = OnboardingSql(connection)
                try {
                    val user = sql.user(actor.telegramUserId)?.long("id") ?: fail("not_found")
                    if (write) sql.lockActor(user)
                    val session = OnboardingSession(sql, actor, user, null, clock)
                    val client = session.requireClubGrant(club)
                    if (!session.hasClubGrant(client, club, WRITE_PROFILE)) {
                        val permitted = session.guestProgramCapabilities(client, club)
                        val needed = if (permission == null) setOf(PHOTO_PREPARE, PHOTO_PUBLISH) else setOf(permission)
                        if (needed.none(permitted::contains)) fail("not_found")
                    }
                    // Serializes storage accounting across different clubs as well as within one club.
                    if (write) {
                        checkNotNull(
                            sql.row("SELECT id FROM guest_photo_report_quota_lock WHERE id=1 FOR UPDATE"),
                        )
                    }
                    val result = sql.work()
                    if (sql.usedTargetIdentity || actor.workSession != null) {
                        sql.requireWorkingIdentity(actor, clock.instant(), lock = write, afterLock = clock::instant)
                    }
                    currentCoroutineContext().ensureActive()
                    connection.commit()
                    result
                } finally {
                    connection.rollback()
                }
            }
        }

    private suspend fun <T> guest(
        actor: OnboardingActor,
        club: Long,
        work: OnboardingSql.() -> T,
    ): T =
        withContext(dispatcher) {
            if (!publication.accepts(actor) || club !in publication.clubIds) fail("not_found")
            source.connection.use { connection ->
                connection.isReadOnly = true
                connection.transactionIsolation = Connection.TRANSACTION_REPEATABLE_READ
                connection.autoCommit = false
                try {
                    val sql = OnboardingSql(connection)
                    val row =
                        sql.row(
                            "SELECT w.client_id FROM clubs c JOIN client_working_clubs w ON w.club_id=c.id " +
                                "JOIN clients a ON a.id=w.client_id WHERE c.id=? AND c.is_active=FALSE " +
                                "AND a.is_active=TRUE AND a.archived_at IS NULL",
                            club,
                        ) ?: fail("not_found")
                    if (!publication.allowsClient(row.long("client_id"))) fail("not_found")
                    sql.work()
                } finally {
                    connection.rollback()
                }
            }
        }

    private fun OnboardingSql.reclaimStorage(
        club: Long,
        needed: Long,
    ): Boolean {
        var remaining = needed
        val candidates =
            rows(
                "SELECT DISTINCT club_id FROM guest_photo_report_assets " +
                    "WHERE club_id<>? AND created_at<? ORDER BY club_id",
                club,
                clock.instant().minus(1, ChronoUnit.DAYS),
            )
        for (candidate in candidates) {
            remaining -= cleanup(candidate.long("club_id"))
            if (remaining <= 0) return true
        }
        return false
    }

    private fun OnboardingSql.cleanup(club: Long): Long {
        val retained =
            reports(club).associate { row ->
                val id = checkNotNull(row["report_id"])
                id to (row.config("draft").photos + row.config("published").photos).toSet()
            }
        val expired =
            rows(
                "SELECT report_id,photo_id,size_bytes FROM guest_photo_report_assets WHERE club_id=? AND created_at<?",
                club,
                clock.instant().minus(1, ChronoUnit.DAYS),
            )
        var removed = 0L
        for (row in expired) {
            val report = checkNotNull(row["report_id"])
            val id = checkNotNull(row["photo_id"])
            if (id !in retained.getValue(report)) {
                val deleted =
                    update(
                        "DELETE FROM guest_photo_report_assets WHERE club_id=? AND report_id=? AND photo_id=?",
                        club,
                        report,
                        id,
                    )
                if (deleted != 0) removed += row.long("size_bytes")
            }
        }
        return removed
    }

    private fun OnboardingSql.staffView(
        club: Long,
        report: String,
    ): JsonObject {
        val record = report(club, report)
        val draft = record.config("draft")
        return buildJsonObject {
            put("report", summary(record, club, draft, staff = true))
            put("draft", Json.encodeToJsonElement(draft))
            put("version", record.long("version").toString())
            put("hasUnpublishedEdits", record["published"] != null && draft != record.config("published"))
            put("assets", JsonObject(assets(club, report).mapValues { it.value.pair(club, report, staff = true) }))
            put("quota", quota(club))
        }
    }

    private fun OnboardingSql.previousUpload(
        club: Long,
        report: String,
        id: String,
        hash: String,
        format: String,
    ): JsonObject? {
        val row =
            row(
                "SELECT $ASSET_FIELDS,upload_hash,source_type FROM guest_photo_report_assets " +
                    "WHERE club_id=? AND report_id=? AND photo_id=?",
                club,
                report,
                id,
            ) ?: return null
        if (row["upload_hash"] != hash || row["source_type"] != format) fail("idempotency_conflict")
        return buildJsonObject {
            put("id", id)
            put("asset", row.pair(club, report, staff = true))
            put("quota", quota(club))
        }
    }

    private fun OnboardingSql.quota(club: Long): JsonObject =
        buildJsonObject {
            put(
                "clubBytes",
                row(
                    "SELECT COALESCE(SUM(size_bytes),0) AS bytes FROM guest_photo_report_assets WHERE club_id=?",
                    club,
                )?.long("bytes") ?: error("Missing photo report club usage"),
            )
            put("clubLimit", limits.clubBytes)
            put("albumCount", reports(club).size)
            put("albumLimit", limits.albums)
            put("photoLimit", limits.photos)
        }

    private fun OnboardingSql.usage(club: Long): Pair<Long, Long> {
        val row =
            row(
                "SELECT COALESCE(SUM(CASE WHEN club_id=? THEN size_bytes ELSE 0 END),0) AS club," +
                    "COALESCE(SUM(size_bytes),0) AS total FROM guest_photo_report_assets",
                club,
            ) ?: error("Missing photo report storage usage")
        return row.long("club") to row.long("total")
    }

    private fun OnboardingSql.reports(club: Long): List<DbRow> =
        rows("SELECT * FROM guest_photo_reports WHERE club_id=? ORDER BY report_id DESC", club)

    private fun OnboardingSql.find(
        club: Long,
        report: String,
    ): DbRow? = row("SELECT * FROM guest_photo_reports WHERE club_id=? AND report_id=?", club, report)

    private fun OnboardingSql.report(
        club: Long,
        report: String,
    ): DbRow = find(club, showcaseUuid(report)) ?: fail("not_found")

    private fun OnboardingSql.assets(
        club: Long,
        report: String,
    ): Map<String, DbRow> =
        rows("SELECT $ASSET_FIELDS FROM guest_photo_report_assets WHERE club_id=? AND report_id=?", club, report)
            .associateBy { checkNotNull(it["photo_id"]) }

    private fun OnboardingSql.bytes(
        club: Long,
        report: String,
        photo: String,
        variant: ShowcaseVariant,
    ): GuestHallPlan =
        connection
            .prepareStatement(
                "SELECT ${variant.column}_bytes FROM guest_photo_report_assets " +
                    "WHERE club_id=? AND report_id=? AND photo_id=?",
            ).use { statement ->
                statement.setLong(1, club)
                statement.setString(2, showcaseUuid(report))
                statement.setString(PHOTO_ID_PARAMETER, showcaseUuid(photo))
                statement.executeQuery().use { result ->
                    if (!result.next()) fail("not_found")
                    GuestHallPlan("image/jpeg", result.getBytes(1))
                }
            }

    private fun OnboardingSql.summary(
        row: DbRow,
        club: Long,
        album: PhotoReportDraft,
        staff: Boolean,
    ): JsonObject {
        val id = checkNotNull(row["report_id"])
        val cover =
            album.cover?.let { photo ->
                this.row(
                    "SELECT $ASSET_FIELDS FROM guest_photo_report_assets " +
                        "WHERE club_id=? AND report_id=? AND photo_id=?",
                    club,
                    id,
                    photo,
                )
            }
        return buildJsonObject {
            put("id", id)
            put("title", album.title)
            put("eventDate", album.eventDate)
            put("photoCount", album.photos.size)
            put("published", row["published"] != null)
            cover?.let { put("cover", it.image(club, id, staff, "preview")) }
        }
    }

    private fun DbRow.pair(
        club: Long,
        report: String,
        staff: Boolean,
    ): JsonObject =
        buildJsonObject {
            put("id", this@pair["photo_id"])
            put("preview", image(club, report, staff, "preview"))
            put("full", image(club, report, staff, "full"))
        }

    private fun DbRow.image(
        club: Long,
        report: String,
        staff: Boolean,
        variant: String,
    ): JsonObject =
        buildJsonObject {
            val root = if (staff) "/api/client" else "/api/guest-cabinet"
            put("url", "$root/clubs/$club/photo-reports/$report/assets/${this@image["photo_id"]}/$variant")
            put("width", long("${variant}_width"))
            put("height", long("${variant}_height"))
            put("alt", "")
        }

    private fun DbRow.config(column: String): PhotoReportDraft =
        this[column]?.let { Json.decodeFromString<PhotoReportDraft>(it) } ?: PhotoReportDraft()

    private fun json(draft: PhotoReportDraft): String = Json.encodeToString(PhotoReportDraft.serializer(), draft)

    private companion object {
        const val ASSET_FIELDS = "photo_id,preview_width,preview_height,full_width,full_height"
    }
}
