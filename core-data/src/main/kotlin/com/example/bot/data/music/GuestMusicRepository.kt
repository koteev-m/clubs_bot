package com.example.bot.data.music

import com.example.bot.data.client.onboarding.DbRow
import com.example.bot.data.client.onboarding.GuestProgramAuthority
import com.example.bot.data.client.onboarding.GuestPublication
import com.example.bot.data.client.onboarding.OnboardingActor
import com.example.bot.data.client.onboarding.OnboardingSql
import com.example.bot.data.client.onboarding.fail
import com.example.bot.data.client.onboarding.long
import com.example.bot.data.client.onboarding.requireWorkingIdentity
import com.example.bot.data.client.onboarding.updateLock
import com.example.bot.music.MusicAssetKind
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.io.InputStream
import java.sql.Connection
import java.time.Clock
import java.time.OffsetDateTime
import java.time.ZoneOffset
import java.util.UUID
import javax.sql.DataSource

data class GuestMusicDraft(
    val title: String,
    val artist: String,
    val type: String,
    val night: Long?,
    val key: UUID,
)

class GuestMusicFile(
    val kind: MusicAssetKind,
    val contentType: String,
    val sha256: String,
    val bytes: Long,
    val open: () -> InputStream,
)

class GuestMusicRepository(
    private val dataSource: DataSource,
    private val publishedClubId: Long?,
    internal val authority: GuestProgramAuthority,
    internal val clock: Clock = Clock.systemUTC(),
    private val dispatcher: CoroutineDispatcher = Dispatchers.IO,
    private val publication: GuestPublication = GuestPublication(setOfNotNull(publishedClubId)),
) {
    val playlists = GuestMusicPlaylists(this)

    suspend fun catalogue(
        actor: OnboardingActor,
        club: Long,
        before: Long?,
        favouritesOnly: Boolean = false,
    ): JsonObject =
        transaction {
            guestScope(club)
            musicPage(
                club,
                before,
                guestUser = user(actor.telegramUserId)?.long("id") ?: 0,
                favouritesOnly = favouritesOnly,
            )
        }

    suspend fun publishedRelease(
        actor: OnboardingActor,
        club: Long,
        item: Long,
    ): JsonObject =
        transaction {
            guestScope(club)
            val release = release(club, item)
            if (release["published_at"] == null || release["rights_confirmed_at"] == null) fail("not_found")
            val userId = user(actor.telegramUserId)?.long("id")
            release.musicView(userId != null && hasFavourite(club, userId, item))
        }

    suspend fun setFavourite(
        actor: OnboardingActor,
        club: Long,
        item: Long,
        saved: Boolean,
    ): JsonObject =
        transaction(readCommitted = true) {
            // This lock serializes updates to a club's music bookmarks, including a guest's first save.
            guestScope(club)
            if (saved) {
                row(
                    "SELECT item_id FROM club_music_releases WHERE club_id=? AND item_id=?" + updateLock(),
                    club,
                    item,
                ) ?: fail("not_found")
                row("$RELEASE WHERE r.club_id=? AND r.item_id=? AND $PLAYABLE", club, item) ?: fail("not_found")
                val userId = provision(actor)
                if (!hasFavourite(club, userId, item)) {
                    update(
                        "INSERT INTO guest_music_favourites(club_id,user_id,item_id) VALUES (?,?,?)",
                        club,
                        userId,
                        item,
                    )
                }
            } else {
                user(actor.telegramUserId)?.long("id")?.let { userId ->
                    update(
                        "DELETE FROM guest_music_favourites WHERE club_id=? AND user_id=? AND item_id=?",
                        club,
                        userId,
                        item,
                    )
                }
            }
            buildJsonObject { put("favourite", saved) }
        }

    suspend fun workspace(
        actor: OnboardingActor,
        club: Long,
        before: Long?,
    ): JsonObject =
        transaction {
            val upload = authority.allowed(this, actor, club, UPLOAD)
            val publish = authority.allowed(this, actor, club, PUBLISH)
            if (!upload && !publish) fail("not_found")
            requireWorkspace(club)
            buildJsonObject {
                put("upload", upload)
                put("publish", publish)
                put("catalogue", musicPage(club, before))
                put(
                    "nights",
                    JsonArray(
                        rows("$NIGHTS ORDER BY n.business_date DESC", club).map { night ->
                            buildJsonObject {
                                put("id", night["id"])
                                put("date", night["business_date"])
                                put("title", night["title"])
                            }
                        },
                    ),
                )
            }
        }

    suspend fun create(
        actor: OnboardingActor,
        club: Long,
        draft: GuestMusicDraft,
    ): JsonObject =
        transaction {
            permit(actor, club, UPLOAD)
            if (draft.type !in setOf("TRACK", "SET") || invalidLabel(draft.title) || invalidLabel(draft.artist)) {
                fail("validation_error")
            }
            val user = provision(actor)
            val previous = row("$RELEASE WHERE r.club_id=? AND r.creation_key=?", club, draft.key)
            if (previous != null) {
                val original =
                    GuestMusicDraft(
                        checkNotNull(previous["title"]),
                        checkNotNull(previous["dj"]),
                        checkNotNull(previous["item_type"]),
                        previous["night_id"]?.toLong(),
                        draft.key,
                    )
                if (original != draft || previous.long("created_by") != user) fail("invalid_state")
                return@transaction previous.musicView()
            }
            if (draft.night != null && row("$NIGHTS AND n.id=?", club, draft.night) == null) fail("not_found")
            val id =
                insert(
                    "INSERT INTO music_items(club_id,title,dj,item_type,source_type,created_by) " +
                        "VALUES (?,?,?,?,'FILE',?)",
                    club,
                    draft.title,
                    draft.artist,
                    draft.type,
                    user,
                )
            update(
                "INSERT INTO club_music_releases(item_id,club_id,night_id,creation_key) VALUES (?,?,?,?)",
                id,
                club,
                draft.night,
                draft.key,
            )
            release(club, id).musicView()
        }

    suspend fun authorizeUpload(
        actor: OnboardingActor,
        club: Long,
        item: Long,
    ) = transaction {
        permit(actor, club, UPLOAD)
        if (release(club, item)["published_at"] != null) fail("invalid_state")
    }

    suspend fun attach(
        actor: OnboardingActor,
        club: Long,
        item: Long,
        revision: Long,
        file: GuestMusicFile,
    ): JsonObject =
        transaction {
            permit(actor, club, UPLOAD)
            val record = release(club, item)
            if (record["published_at"] != null) fail("invalid_state")
            val column = file.kind.column()
            val previous = record[column]?.toLong()
            if (previous != null &&
                row("SELECT sha256 FROM music_assets WHERE id=?", previous)?.get("sha256") == file.sha256
            ) {
                return@transaction record.musicView()
            }
            record.expect(revision)
            val id =
                connection.insertMusicAsset(
                    file.kind,
                    file.contentType,
                    file.sha256,
                    file.bytes,
                    OffsetDateTime.ofInstant(clock.instant(), ZoneOffset.UTC),
                    file.open,
                )
            update(
                "UPDATE music_items SET $column=?,updated_at=? WHERE id=? AND club_id=?",
                id,
                clock.instant(),
                item,
                club,
            )
            update("UPDATE club_music_releases SET revision=revision+1 WHERE item_id=?", item)
            // Cabinet uploads always allocate a fresh asset. No external asset id can be attached to a release.
            previous?.let { update("DELETE FROM music_assets WHERE id=?", it) }
            permit(actor, club, UPLOAD)
            release(club, item).musicView()
        }

    suspend fun publication(
        actor: OnboardingActor,
        club: Long,
        item: Long,
        revision: Long,
        publish: Boolean,
        confirmed: Boolean,
    ): JsonObject =
        transaction {
            permit(actor, club, PUBLISH)
            val record = release(club, item)
            if (publish && !confirmed) fail("validation_error")
            val published = record["published_at"] != null
            if (published == publish && record.long("revision") == revision + 1) return@transaction record.musicView()
            record.expect(revision)
            if (published == publish) fail("invalid_state")
            val complete = record["audio_asset_id"] != null && record["cover_asset_id"] != null
            if (publish && !complete) fail("invalid_state")
            val actorId = provision(actor)
            val now = clock.instant()
            update(
                "UPDATE club_music_releases SET rights_confirmed_by=?,rights_confirmed_at=?,revision=revision+1 " +
                    "WHERE item_id=?",
                if (publish) actorId else null,
                if (publish) now else null,
                item,
            )
            update(
                "UPDATE music_items SET published_at=?,updated_at=? WHERE id=? AND club_id=?",
                if (publish) now else null,
                now,
                item,
                club,
            )
            val client =
                checkNotNull(
                    row("SELECT client_id FROM client_working_clubs WHERE club_id=?", club),
                ).long("client_id")
            audit(
                actorId,
                if (publish) "club.music.publish" else "club.music.unpublish",
                client,
                item,
                revision + 1,
                now,
                UUID.randomUUID().toString(),
                buildJsonObject { put("clubId", club.toString()) },
            )
            permit(actor, club, PUBLISH)
            release(club, item).musicView()
        }

    suspend fun asset(
        actor: OnboardingActor,
        club: Long,
        item: Long,
        kind: MusicAssetKind,
        staff: Boolean,
    ): Long =
        transaction {
            if (staff) {
                if (!authority.allowed(this, actor, club, UPLOAD) &&
                    !authority.allowed(this, actor, club, PUBLISH)
                ) {
                    fail("not_found")
                }
            } else {
                guestScope(club)
            }
            val record = release(club, item)
            if (!staff && (record["published_at"] == null || record["rights_confirmed_at"] == null)) fail("not_found")
            record[kind.column()]?.toLong() ?: fail("not_found")
        }

    internal fun OnboardingSql.guestScope(club: Long) {
        if (club !in publication.clubIds) fail("not_found")
        val client =
            row(
                "SELECT c.id FROM clients c WHERE c.is_active=TRUE AND c.archived_at IS NULL AND EXISTS (" +
                    "SELECT 1 FROM client_working_clubs w WHERE w.client_id=c.id AND w.club_id=?)" + updateLock(),
                club,
            )?.long("id") ?: fail("not_found")
        if (!publication.allowsClient(client)) fail("not_found")
        row("SELECT id FROM clubs WHERE id=? AND is_active=FALSE" + updateLock(), club) ?: fail("not_found")
    }

    internal fun OnboardingSql.requireWorkspace(club: Long) {
        if (row("SELECT club_id FROM client_working_clubs WHERE club_id=?", club) == null) fail("not_found")
    }

    private fun OnboardingSql.permit(
        actor: OnboardingActor,
        club: Long,
        code: String,
    ) {
        if (!authority.allowed(this, actor, club, code)) fail("not_found")
        requireWorkspace(club)
        requireWorkingIdentity(actor, clock.instant(), lock = true, afterLock = clock::instant)
    }

    internal suspend fun <T> transaction(
        readCommitted: Boolean = false,
        block: OnboardingSql.() -> T,
    ): T =
        withContext(dispatcher) {
            dataSource.connection.use { connection ->
                if (readCommitted) connection.transactionIsolation = Connection.TRANSACTION_READ_COMMITTED
                connection.autoCommit = false
                try {
                    val result = OnboardingSql(connection).block()
                    currentCoroutineContext().ensureActive()
                    connection.commit()
                    result
                } finally {
                    connection.rollback()
                }
            }
        }
}

private fun invalidLabel(label: String): Boolean =
    label.isBlank() || label.length > MAX_LABEL_LENGTH || label.any { it.isISOControl() }

private fun MusicAssetKind.column() = if (this == MusicAssetKind.AUDIO) "audio_asset_id" else "cover_asset_id"

private fun DbRow.expect(revision: Long) {
    if (long("revision") != revision) fail("version_conflict")
}

private fun OnboardingSql.release(
    club: Long,
    item: Long,
): DbRow = row("$RELEASE WHERE r.club_id=? AND r.item_id=? AND i.is_active=TRUE", club, item) ?: fail("not_found")

internal fun OnboardingSql.hasFavourite(
    club: Long,
    user: Long,
    item: Long,
): Boolean =
    row("SELECT item_id FROM guest_music_favourites WHERE club_id=? AND user_id=? AND item_id=?", club, user, item) !=
        null

internal fun OnboardingSql.musicPage(
    club: Long,
    before: Long?,
    guestUser: Long? = null,
    favouritesOnly: Boolean = false,
    playableOnly: Boolean = false,
): JsonObject {
    val args = mutableListOf<Long>()
    var query = RELEASE
    if (guestUser != null) {
        query = "SELECT f.item_id AS favourite_id,$RELEASE_COLUMNS $RELEASE_FROM"
        query += " LEFT JOIN guest_music_favourites f ON f.club_id=r.club_id AND f.item_id=r.item_id AND f.user_id=?"
        args += guestUser
    }
    query += " WHERE r.club_id=? AND i.is_active=TRUE"
    args += club
    if (guestUser != null) query += " AND i.published_at IS NOT NULL AND r.rights_confirmed_at IS NOT NULL"
    if (favouritesOnly) query += " AND f.item_id IS NOT NULL"
    if (favouritesOnly || playableOnly) query += " AND $PLAYABLE"
    if (before != null) {
        query += " AND i.id<?"
        args.add(before)
    }
    val result = rowsWithArguments("$query ORDER BY i.id DESC LIMIT ${PAGE_SIZE + 1}", args)
    val items = result.take(PAGE_SIZE)
    return buildJsonObject {
        put("items", JsonArray(items.map { it.musicView(if (guestUser == null) null else it["favourite_id"] != null) }))
        put("next", items.lastOrNull()?.get("id")?.takeIf { result.size > PAGE_SIZE })
    }
}

internal fun DbRow.musicView(favourite: Boolean? = null) =
    buildJsonObject {
        put("id", get("id"))
        put("title", get("title"))
        put("artist", get("dj"))
        put("type", get("item_type"))
        put("nightDate", get("business_date"))
        put("nightTitle", get("night_title"))
        put("hasAudio", get("audio_asset_id") != null)
        put("hasCover", get("cover_asset_id") != null)
        put("published", get("published_at") != null)
        put("revision", get("revision"))
        favourite?.let { put("favourite", it) }
    }

private const val MAX_LABEL_LENGTH = 160
private const val PAGE_SIZE = 12
private const val UPLOAD = "music.upload"
private const val PUBLISH = "music.publish"
private const val RELEASE_COLUMNS =
    "i.id,i.title,i.dj,i.item_type,i.audio_asset_id,i.cover_asset_id,i.created_by,i.published_at," +
        "r.revision,r.rights_confirmed_at,r.night_id,n.business_date,e.title AS night_title"
private const val RELEASE_FROM =
    "FROM club_music_releases r JOIN music_items i ON i.id=r.item_id AND i.club_id=r.club_id " +
        "LEFT JOIN club_operational_nights n ON n.id=r.night_id AND n.club_id=r.club_id " +
        "LEFT JOIN canonical_night_event_links l ON l.canonical_night_id=n.id AND l.club_id=n.club_id " +
        "LEFT JOIN events e ON e.id=l.event_id AND e.club_id=l.club_id"
internal const val RELEASE = "SELECT $RELEASE_COLUMNS $RELEASE_FROM"
internal const val PLAYABLE =
    "i.is_active=TRUE AND i.published_at IS NOT NULL AND r.rights_confirmed_at IS NOT NULL " +
        "AND EXISTS (SELECT 1 FROM music_assets a WHERE a.id=i.audio_asset_id AND a.kind='AUDIO')"
private const val NIGHTS =
    "SELECT n.id,n.business_date,e.title FROM club_operational_nights n " +
        "JOIN canonical_night_event_links l ON l.club_id=n.club_id AND l.canonical_night_id=n.id " +
        "JOIN client_working_night_events w ON w.club_id=n.club_id AND w.night_id=n.id AND w.event_id=l.event_id " +
        "JOIN events e ON e.id=l.event_id AND e.club_id=n.club_id WHERE n.club_id=? AND n.status='SCHEDULED'"
