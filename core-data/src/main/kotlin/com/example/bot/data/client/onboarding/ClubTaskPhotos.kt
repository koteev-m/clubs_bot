package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.nio.file.Path
import java.time.Duration
import java.util.UUID

internal class ClubTaskPhotos(
    private val tasks: ClubStaffTasks,
) {
    private val sql get() = tasks.sql
    private val club get() = tasks.club
    private val user get() = tasks.access.user

    fun add(
        task: DbRow,
        source: Path,
        contentType: String,
    ): UUID {
        val id = task.long("id")
        val count =
            sql
                .row(
                    "SELECT COUNT(*) AS n FROM club_staff_task_photos WHERE " +
                        "club_id=? AND uploader_id=? AND report_version IS NULL",
                    club,
                    user,
                )?.long("n") ?: 0
        if (count >= MAX_DRAFTS) fail("task_photo_limit")
        val taskCount =
            sql
                .row(
                    "SELECT COUNT(*) AS n FROM club_staff_task_photos WHERE " +
                        "club_id=? AND task_id=? AND report_version IS NULL",
                    club,
                    id,
                )?.long("n") ?: 0
        if (taskCount >= MAX_PHOTOS) fail("task_photo_limit")
        val photo = UUID.randomUUID()
        val image = sanitizeShowcaseImage(source, contentType, photoReport = true)
        sql.update(
            "INSERT INTO club_staff_task_photos(id,club_id,task_id," +
                "uploader_id,task_version,expires_at,image) VALUES (?,?,?,?,?,?,?)",
            photo,
            club,
            id,
            user,
            task.long("version"),
            tasks.now.plus(Duration.ofHours(DRAFT_HOURS)),
            image.full.bytes,
        )
        return photo
    }

    fun selection(
        task: DbRow,
        body: JsonObject,
    ): List<UUID> {
        val raw = body["photos"] ?: return emptyList()
        val ids =
            (raw as? JsonArray)?.map {
                if (it !is JsonPrimitive || !it.isString) fail("validation_error")
                photoId(it.content)
            } ?: fail("validation_error")
        if (ids.size > MAX_PHOTOS || ids.size != ids.distinct().size) fail("validation_error")
        ids.forEach {
            val draft =
                sql.row(
                    "SELECT 1 AS present FROM club_staff_task_photos WHERE club_id=? AND task_id=? AND id=? AND " +
                        "uploader_id=? AND task_version=? AND report_version IS NULL AND expires_at>?",
                    club,
                    task.long("id"),
                    it,
                    user,
                    task.long("version"),
                    tasks.now,
                )
            if (draft == null) fail("validation_error")
        }
        return ids
    }

    fun attach(
        task: Long,
        ids: List<UUID>,
        version: Long,
    ) = ids.forEachIndexed { index, id ->
        sql.update(
            "UPDATE club_staff_task_photos SET report_version=?," +
                "photo_position=? WHERE club_id=? AND task_id=? AND id=?",
            version,
            index + 1,
            club,
            task,
            id,
        )
    }

    fun reportPhotos(
        task: Long,
        version: Long,
    ): JsonArray =
        JsonArray(
            sql
                .rows(
                    "SELECT id FROM club_staff_task_photos WHERE club_id=? AND " +
                        "task_id=? AND report_version=? ORDER BY photo_position",
                    club,
                    task,
                    version,
                ).map { JsonPrimitive(it["id"]) },
        )

    fun read(
        task: Long,
        image: String,
    ): ByteArray =
        sql.connection
            .prepareStatement(
                "SELECT image FROM club_staff_task_photos WHERE club_id=? " +
                    "AND task_id=? AND id=? AND report_version IS NOT NULL",
            ).use { statement ->
                statement.setLong(1, club)
                statement.setLong(2, task)
                statement.setObject(PHOTO_ID_PARAMETER, photoId(image))
                statement.executeQuery().use { rows ->
                    if (!rows.next()) fail("not_found")
                    rows.getBytes(1)
                }
            }

    fun discard(
        task: Long,
        image: String,
    ) {
        sql.update(
            "DELETE FROM club_staff_task_photos WHERE club_id=? AND " +
                "task_id=? AND id=? AND uploader_id=? AND report_version IS NULL",
            club,
            task,
            photoId(image),
            user,
        )
    }

    fun dropDrafts(task: Long) {
        sql.update(
            "DELETE FROM club_staff_task_photos WHERE club_id=? AND task_id=? AND report_version IS NULL",
            club,
            task,
        )
    }

    fun purge() {
        sql.update(
            "DELETE FROM club_staff_task_photos WHERE club_id=? AND report_version IS NULL AND expires_at<=?",
            club,
            tasks.now,
        )
    }
}

private fun photoId(value: String): UUID =
    runCatching { UUID.fromString(value) }.getOrNull()?.takeIf { it.toString() == value } ?: fail("validation_error")

private const val MAX_DRAFTS = 20
private const val MAX_PHOTOS = 5

private const val DRAFT_HOURS = 24L
private const val PHOTO_ID_PARAMETER = 3
