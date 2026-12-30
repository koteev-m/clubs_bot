package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.activeManagerSourcesSql
import java.time.Instant
import java.util.Base64

private val encoder = Base64.getEncoder()

internal fun OnboardingSql.hasStaffCards() =
    row(
        "SELECT 1 FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA=CURRENT_SCHEMA " +
            "AND LOWER(TABLE_NAME)='club_staff_photos'",
    ) != null

private fun DbRow.admitted(basis: List<DbRow>): Boolean {
    val ids = get("basis")?.split(',').orEmpty()
    return basis.any { it["id"] in ids && it["admission_epoch"] == get("admission_epoch") }
}

private fun List<DbRow>.sourceIds() = map { checkNotNull(it["id"]) }.sorted().joinToString(",")

/** Run after issuing or withdrawing a source under the same client lock.
 * Existing photos follow only an uninterrupted chain of active assignments. */
internal fun OnboardingSql.syncStaffPhoto(
    client: Long,
    club: Long,
    user: Long,
    now: Instant,
) {
    if (!hasStaffCards()) return
    val photo =
        row(
            "SELECT revision,basis,admission_epoch FROM club_staff_photos WHERE client_id=? AND club_id=? " +
                "AND user_id=? AND portrait IS NOT NULL" + updateLock(),
            client,
            club,
            user,
        ) ?: return
    val active =
        rows(
            "$activeManagerSourcesSql AND a.client_id=? AND a.club_id=? AND a.user_id=?",
            now,
            client,
            club,
            user,
        )
    if (photo.admitted(active)) {
        update("UPDATE club_staff_photos SET basis=? WHERE club_id=? AND user_id=?", active.sourceIds(), club, user)
    } else {
        StaffCardPhotos(this, client, club).clear(user, photo.long("revision"), "ACCESS_ENDED", now)
    }
}

internal class StaffCardPhotos(
    private val sql: OnboardingSql,
    private val client: Long,
    private val club: Long,
) {
    fun version(user: Long): Long =
        sql
            .row(
                "SELECT revision FROM club_staff_photos WHERE client_id=? AND club_id=? AND user_id=?",
                client,
                club,
                user,
            )?.long("revision") ?: 0L

    /** One query per authorized batch, no public asset address or access token. */
    fun read(
        rows: List<DbRow>,
        full: Boolean,
    ): Map<Long, Pair<String, String>> {
        val visible = rows.groupBy { it.long("user_id") }
        if (visible.isEmpty()) return emptyMap()
        val image = if (full) "portrait" else "thumbnail"
        val ids = visible.keys.joinToString(",") { "?" }
        return sql.connection
            .prepareStatement(
                "SELECT user_id,revision,admission_epoch,basis,$image FROM club_staff_photos " +
                    "WHERE client_id=? AND club_id=? AND user_id IN ($ids) AND $image IS NOT NULL",
            ).use { statement ->
                (listOf(client, club) + visible.keys).forEachIndexed { i, v -> statement.setLong(i + 1, v) }
                statement.executeQuery().use { result ->
                    buildMap {
                        while (result.next()) {
                            val user = result.getLong("user_id")
                            val active = visible.getValue(user)
                            val scope =
                                mapOf(
                                    "admission_epoch" to result.getString("admission_epoch"),
                                    "basis" to result.getString("basis"),
                                )
                            if (scope.admitted(active)) {
                                put(
                                    user,
                                    result.getString("revision") to encoder.encodeToString(result.getBytes(image)),
                                )
                            }
                        }
                    }
                }
            }
    }

    fun save(
        basis: List<DbRow>,
        revision: Long,
        photo: StaffPhotoImage,
        now: Instant,
    ) {
        val user = basis.first().long("user_id")
        val epoch = basis.first().long("admission_epoch")
        val added =
            revision == 0L ||
                sql.row(
                    "SELECT 1 FROM club_staff_photos WHERE club_id=? AND user_id=? AND portrait IS NULL",
                    club,
                    user,
                ) != null
        val affected =
            if (revision == 0L) {
                sql.update(
                    "INSERT INTO club_staff_photos(client_id,club_id,user_id,revision,admission_epoch,basis,portrait," +
                        "thumbnail,updated_at) VALUES(?,?,?,1,?,?,?,?,?)",
                    client,
                    club,
                    user,
                    epoch,
                    basis.sourceIds(),
                    photo.full,
                    photo.small,
                    now,
                )
            } else {
                sql.update(
                    "UPDATE club_staff_photos SET revision=revision+1," +
                        "admission_epoch=?,basis=?,portrait=?,thumbnail=?," +
                        "updated_at=? WHERE client_id=? AND club_id=? AND user_id=? AND revision=?",
                    epoch,
                    basis.sourceIds(),
                    photo.full,
                    photo.small,
                    now,
                    client,
                    club,
                    user,
                    revision,
                )
            }
        if (affected != 1) fail("version_conflict")
        record(user, revision + 1, if (added) "ADD" else "REPLACE", now)
    }

    fun clear(
        user: Long,
        revision: Long,
        operation: String,
        now: Instant,
    ) {
        val affected =
            sql.update(
                "UPDATE club_staff_photos SET revision=revision+1,basis='',portrait=NULL,thumbnail=NULL,updated_at=? " +
                    "WHERE client_id=? AND club_id=? AND user_id=? AND revision=? AND portrait IS NOT NULL",
                now,
                client,
                club,
                user,
                revision,
            )
        if (affected != 1) fail("version_conflict")
        record(user, revision + 1, operation, now)
    }

    private fun record(
        user: Long,
        revision: Long,
        operation: String,
        now: Instant,
    ) {
        sql.update(
            "INSERT INTO club_staff_photo_history(club_id,user_id,revision,action,recorded_at) VALUES(?,?,?,?,?)",
            club,
            user,
            revision,
            operation,
            now,
        )
    }
}
