package com.example.bot.data.music

import com.example.bot.data.client.assignments.PLAYLIST_PREPARE
import com.example.bot.data.client.assignments.PLAYLIST_PUBLISH
import com.example.bot.data.client.onboarding.DbRow
import com.example.bot.data.client.onboarding.OnboardingActor
import com.example.bot.data.client.onboarding.OnboardingSql
import com.example.bot.data.client.onboarding.fail
import com.example.bot.data.client.onboarding.long
import com.example.bot.data.client.onboarding.requireWorkingIdentity
import com.example.bot.data.client.onboarding.updateLock
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.security.MessageDigest
import java.util.UUID

@Serializable
data class MusicPlaylistDraft(
    val title: String,
    val description: String,
    val releases: List<Long>,
) {
    internal fun normalized(): MusicPlaylistDraft {
        val name = title.trim()
        val detail = description.trim()
        if (name.isEmpty() || name.length > TITLE_LIMIT || name.any { it.isISOControl() }) fail("validation_error")
        if (detail.length > DESCRIPTION_LIMIT || detail.any { it.isISOControl() && it != '\n' }) {
            fail("validation_error")
        }
        if (releases.size > RELEASE_LIMIT || releases.size != releases.toSet().size) fail("validation_error")
        return copy(title = name, description = detail)
    }
}

data class MusicPlaylistCommand(
    val revision: Long,
    val key: UUID,
)

class GuestMusicPlaylists internal constructor(
    private val music: GuestMusicRepository,
) {
    suspend fun catalogue(
        club: Long,
        before: Long?,
    ): JsonObject =
        music.transaction {
            with(music) { guestScope(club) }
            playlistPage(club, before, staff = false)
        }

    suspend fun published(
        club: Long,
        id: Long,
    ): JsonObject =
        music.transaction {
            with(music) { guestScope(club) }
            val playlist = playlist(club, id)
            val snapshot = playlist.snapshot("published") ?: fail("not_found")
            buildJsonObject {
                put("id", id.toString())
                put("title", snapshot.title)
                put("description", snapshot.description)
                put("items", JsonArray(playableReleases(club, snapshot.releases).map { it.musicView() }))
            }
        }

    suspend fun staffCatalogue(
        actor: OnboardingActor,
        club: Long,
        before: Long?,
    ): JsonObject =
        music.transaction {
            requireManager(actor, club)
            playlistPage(club, before, staff = true)
        }

    suspend fun eligibleReleases(
        actor: OnboardingActor,
        club: Long,
        before: Long?,
    ): JsonObject =
        music.transaction {
            requireManager(actor, club, PLAYLIST_PREPARE)
            musicPage(club, before, playableOnly = true)
        }

    suspend fun draft(
        actor: OnboardingActor,
        club: Long,
        id: Long,
    ): JsonObject =
        music.transaction {
            requireManager(actor, club)
            editor(playlist(club, id), club)
        }

    suspend fun create(
        actor: OnboardingActor,
        club: Long,
        key: UUID,
        input: MusicPlaylistDraft,
    ): JsonObject =
        write(actor, club, PLAYLIST_PREPARE) { account ->
            val value = input.normalized()
            val draft = Json.encodeToString(value)
            val fingerprint = digest(draft)
            row("SELECT id FROM clubs WHERE id=?" + updateLock(), club) ?: fail("not_found")
            val previous = row("$PLAYLIST WHERE club_id=? AND creation_key=?", club, key)
            if (previous != null) {
                if (previous["created_by"]?.toLong() != account || previous["creation_hash"] != fingerprint) {
                    fail("version_conflict")
                }
                return@write editor(previous, club)
            }
            validateReleases(club, value.releases)
            val id =
                insert(
                    "INSERT INTO club_music_playlists(club_id,created_by,creation_key,creation_hash,draft) " +
                        "VALUES (?,?,?,?,?)",
                    club,
                    account,
                    key,
                    fingerprint,
                    draft,
                )
            editor(playlist(club, id), club)
        }

    suspend fun save(
        actor: OnboardingActor,
        club: Long,
        id: Long,
        command: MusicPlaylistCommand,
        input: MusicPlaylistDraft,
    ): JsonObject {
        val draft = input.normalized()
        val encoded = Json.encodeToString(draft)
        return mutate(actor, club, id, command, PlaylistMutation(PLAYLIST_PREPARE, "save:$encoded")) {
            validateReleases(club, draft.releases)
            update("UPDATE club_music_playlists SET draft=? WHERE id=?", encoded, id)
        }
    }

    suspend fun publication(
        actor: OnboardingActor,
        club: Long,
        id: Long,
        command: MusicPlaylistCommand,
        publish: Boolean,
    ): JsonObject =
        mutate(actor, club, id, command, PlaylistMutation(PLAYLIST_PUBLISH, "publish:$publish")) { record ->
            if (publish) {
                val draft = checkNotNull(record.snapshot("draft"))
                if (draft.releases.isEmpty()) fail("validation_error")
                validateReleases(club, draft.releases)
            }
            update(
                "UPDATE club_music_playlists SET published=?,published_revision=? WHERE id=?",
                record["draft"].takeIf { publish },
                (command.revision + 1).takeIf { publish },
                id,
            )
        }

    private suspend fun mutate(
        actor: OnboardingActor,
        club: Long,
        id: Long,
        command: MusicPlaylistCommand,
        operation: PlaylistMutation,
        change: OnboardingSql.(DbRow) -> Unit,
    ): JsonObject =
        write(actor, club, operation.permission) {
            val record = playlist(club, id, lock = true)
            val fingerprint = digest("${command.revision}:${operation.content}")
            if (record["command_key"] == command.key.toString()) {
                if (record["command_hash"] != fingerprint) fail("version_conflict")
                return@write editor(record, club)
            }
            if (record.long("revision") != command.revision) fail("version_conflict")
            update(
                "UPDATE club_music_playlists SET revision=revision+1,command_key=?,command_hash=? WHERE id=?",
                command.key,
                fingerprint,
                id,
            )
            change(record)
            editor(playlist(club, id), club)
        }

    private suspend fun write(
        actor: OnboardingActor,
        club: Long,
        permission: String,
        action: OnboardingSql.(Long) -> JsonObject,
    ): JsonObject =
        music.transaction(readCommitted = true) {
            val account = user(actor.telegramUserId)?.long("id") ?: fail("not_found")
            lockActor(account)
            requireManager(actor, club, permission, lockWorkSession = true)
            val response = action(account)
            requireManager(actor, club, permission, lockWorkSession = true)
            response
        }

    private fun OnboardingSql.requireManager(
        actor: OnboardingActor,
        club: Long,
        permission: String? = null,
        lockWorkSession: Boolean = false,
    ) {
        val allowed =
            if (permission != null) {
                music.authority.allowed(this, actor, club, permission)
            } else {
                music.authority.allowed(this, actor, club, PLAYLIST_PREPARE) ||
                    music.authority.allowed(this, actor, club, PLAYLIST_PUBLISH)
            }
        if (!allowed) fail("not_found")
        with(music) { requireWorkspace(club) }
        requireWorkingIdentity(actor, music.clock.instant(), lockWorkSession, music.clock::instant)
    }
}

private data class PlaylistMutation(
    val permission: String,
    val content: String,
)

private fun OnboardingSql.playlist(
    club: Long,
    id: Long,
    lock: Boolean = false,
): DbRow = row("$PLAYLIST WHERE club_id=? AND id=?" + if (lock) updateLock() else "", club, id) ?: fail("not_found")

private fun OnboardingSql.playlistPage(
    club: Long,
    before: Long?,
    staff: Boolean,
): JsonObject {
    var query = "$PLAYLIST WHERE club_id=?"
    val params = mutableListOf(club)
    if (!staff) query += " AND published IS NOT NULL"
    if (before != null) {
        query += " AND id<?"
        params += before
    }
    val records = rowsWithArguments("$query ORDER BY id DESC LIMIT ${PAGE_LIMIT + 1}", params)
    val items = records.take(PAGE_LIMIT)
    return buildJsonObject {
        put("items", JsonArray(items.map { it.summary(staff) }))
        put("next", items.lastOrNull()?.get("id")?.takeIf { records.size > PAGE_LIMIT })
    }
}

private fun DbRow.summary(staff: Boolean): JsonObject =
    buildJsonObject {
        val document = checkNotNull(snapshot(if (staff) "draft" else "published"))
        put("id", get("id"))
        put("title", document.title)
        put("description", document.description)
        if (staff) {
            put("revision", get("revision"))
            put("publishedRevision", get("published_revision"))
        }
    }

private fun OnboardingSql.editor(
    record: DbRow,
    club: Long,
): JsonObject =
    buildJsonObject {
        record.summary(staff = true).forEach { (key, value) -> put(key, value) }
        val draft = checkNotNull(record.snapshot("draft"))
        put("releaseIds", JsonArray(draft.releases.map { JsonPrimitive(it.toString()) }))
        put("items", JsonArray(playableReleases(club, draft.releases).map { it.musicView() }))
    }

private fun DbRow.snapshot(column: String): MusicPlaylistDraft? =
    this[column]?.let { Json.decodeFromString<MusicPlaylistDraft>(it) }

private fun OnboardingSql.validateReleases(
    club: Long,
    ids: List<Long>,
) {
    if (ids.isEmpty()) return
    // Music publication changes the canonical release row before changing published_at.
    val placeholders = ids.joinToString(",") { "?" }
    rowsWithArguments(
        "SELECT item_id FROM club_music_releases WHERE club_id=? AND item_id IN ($placeholders) " +
            "ORDER BY item_id" + updateLock(),
        listOf(club) + ids,
    )
    if (playableReleases(club, ids).size != ids.size) fail("invalid_state")
}

private fun OnboardingSql.playableReleases(
    club: Long,
    ids: List<Long>,
): List<DbRow> {
    if (ids.isEmpty()) return emptyList()
    val placeholders = ids.joinToString(",") { "?" }
    val releases =
        rowsWithArguments(
            "$RELEASE WHERE r.club_id=? AND r.item_id IN ($placeholders) AND $PLAYABLE",
            listOf(club) + ids,
        ).associateBy { it.long("id") }
    return ids.mapNotNull(releases::get)
}

private fun digest(value: String): String =
    MessageDigest.getInstance("SHA-256").digest(value.toByteArray()).joinToString("") { "%02x".format(it) }

private const val PLAYLIST = "SELECT * FROM club_music_playlists"
private const val PAGE_LIMIT = 12
private const val TITLE_LIMIT = 120
private const val DESCRIPTION_LIMIT = 800
private const val RELEASE_LIMIT = 50
