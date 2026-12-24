package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.EDIT_POSTERS
import com.example.bot.data.client.assignments.NEWS_SEND
import com.example.bot.data.client.assignments.PHOTO_PUBLISH
import com.example.bot.data.client.assignments.liveManagerDelegations
import com.example.bot.data.client.assignments.managerSourcePermissions
import com.example.bot.data.client.assignments.managerSources
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.sql.Connection
import java.time.Clock
import java.time.Instant
import java.util.UUID
import javax.sql.DataSource

data class GuestNewsPreference(
    val version: Long,
    val topics: Set<GuestNewsTopic>,
    val quietMode: String?,
    val quietStart: Int?,
    val quietEnd: Int?,
)

class GuestClubNews(
    private val source: DataSource,
    private val publication: GuestPublication,
    internal val clock: Clock,
    private val dispatcher: CoroutineDispatcher = Dispatchers.IO,
) {
    val queue = GuestNewsQueue(this)

    suspend fun preferences(
        actor: OnboardingActor,
        club: Long,
    ): JsonObject =
        transaction {
            requireGuest(actor, club)
            val user = sql.user(actor.telegramUserId)?.long("id")
            preferenceView(user?.let { preference(club, it) })
        }

    suspend fun save(
        actor: OnboardingActor,
        club: Long,
        input: GuestNewsPreference,
    ): JsonObject =
        transaction {
            requireGuest(actor, club)
            input.validate()
            val user = sql.provision(actor)
            sql.lockActor(user)
            val old = preference(club, user, lock = true)
            val version = old?.long("version") ?: 0L
            if (input.version != version) fail("version_conflict")
            if (old == null && input.topics.isEmpty()) return@transaction preferenceView(null)
            val args = mutableListOf<Any?>(version + 1)
            if (input.topics.isEmpty()) {
                args.addAll(listOf(old?.get("quiet_start")?.toInt(), old?.get("quiet_end")?.toInt()))
            } else {
                args.addAll(listOf(input.quietStart, input.quietEnd))
            }
            GuestNewsTopic.entries.forEach {
                args += if (it in input.topics) old?.get(it.consent)?.toLong() ?: (version + 1) else null
            }
            args += club
            args += user
            val statement =
                if (old == null) {
                    "INSERT INTO guest_news_preferences(version,quiet_start,quiet_end,events_consent," +
                        "photos_consent,music_consent,club_id,user_id) VALUES (?,?,?,?,?,?,?,?)"
                } else {
                    "UPDATE guest_news_preferences SET version=?,quiet_start=?,quiet_end=?," +
                        "events_consent=?,photos_consent=?,music_consent=? WHERE club_id=? AND user_id=?"
                }
            sql.updateWithArguments(statement, args)
            preferenceView(preference(club, user))
        }

    suspend fun materials(
        actor: OnboardingActor,
        club: Long,
        topic: GuestNewsTopic,
    ): JsonObject =
        transaction {
            val scope = requireManager(actor, club, topic)
            buildJsonObject { put("items", JsonArray(content(scope.club).list(topic).map(GuestNewsMaterial::view))) }
        }

    suspend fun preview(
        actor: OnboardingActor,
        club: Long,
        topic: GuestNewsTopic,
        materialId: String,
        expectedMusicRevision: Long? = null,
    ): JsonObject =
        transaction {
            val scope = requireManager(actor, club, topic)
            val item = content(scope.club).find(topic, materialId) ?: fail("not_found")
            if (expectedMusicRevision != null && expectedMusicRevision != item.musicRevision) fail("version_conflict")
            val preview = UUID.randomUUID()
            val created = now
            val name = checkNotNull(scope.club["name"])
            sql.update(
                "DELETE FROM guest_news_campaigns WHERE club_id=? AND confirmed_at IS NULL AND created_at<=?",
                club,
                now.minusSeconds(PREVIEW_SECONDS),
            )
            sql.update(
                "INSERT INTO guest_news_campaigns(id,client_id,club_id,author_id,topic,material_id," +
                    "fingerprint,created_at) VALUES (?,?,?,?,?,?,?,?)",
                preview,
                scope.club.long("client_id"),
                club,
                scope.author,
                topic.name,
                item.id,
                item.fingerprint(name),
                created,
            )
            val audience = snapshotRecipients(club, topic, preview)
            buildJsonObject {
                put("id", preview.toString())
                put("club", name)
                put("topic", topic.name)
                put("text", item.text(name, topic))
                put("audience", audience)
                put("expiresAt", created.plusSeconds(PREVIEW_SECONDS).toString())
            }
        }

    suspend fun confirm(
        actor: OnboardingActor,
        club: Long,
        id: UUID,
    ): JsonObject = transaction { confirmNews(actor, club, id) }

    suspend fun delivery(
        actor: OnboardingActor,
        club: Long,
        id: UUID,
    ): JsonObject =
        transaction {
            val row =
                sql.row(
                    "SELECT topic,client_id,author_id FROM guest_news_campaigns " +
                        "WHERE club_id=? AND id=? AND confirmed_at IS NOT NULL",
                    club,
                    id,
                ) ?: fail("not_found")
            val scope = requireManager(actor, club, GuestNewsTopic.valueOf(checkNotNull(row["topic"])))
            if (scope.club.long("client_id") != row.long("client_id")) fail("not_found")
            receipt(id)
        }

    internal suspend fun <T> transaction(block: GuestNewsSession.() -> T): T =
        withContext(dispatcher) {
            source.connection.use { connection ->
                connection.transactionIsolation = Connection.TRANSACTION_READ_COMMITTED
                connection.autoCommit = false
                try {
                    val value = GuestNewsSession(OnboardingSql(connection), clock, publication).block()
                    currentCoroutineContext().ensureActive()
                    connection.commit()
                    value
                } finally {
                    connection.rollback()
                }
            }
        }
}

internal class GuestNewsSession(
    val sql: OnboardingSql,
    val clock: Clock,
    val publication: GuestPublication,
) {
    val now: Instant get() = clock.instant()

    fun club(
        club: Long,
        lock: Boolean = false,
    ): DbRow? {
        val owner =
            sql
                .row("SELECT client_id FROM client_working_clubs WHERE club_id=?", club)
                ?.long("client_id")
                ?.takeIf(publication::allowsClient)
        return if (club in publication.clubIds && owner != null && activeClient(owner, lock)) {
            sql.row(
                "SELECT c.id,c.name,c.timezone,w.client_id FROM clubs c " +
                    "JOIN client_working_clubs w ON w.club_id=c.id " +
                    "WHERE c.id=? AND c.is_active=FALSE AND w.client_id=?",
                club,
                owner,
            )
        } else {
            null
        }
    }

    private fun activeClient(
        client: Long,
        lock: Boolean,
    ): Boolean =
        sql.row(
            "SELECT id FROM clients WHERE id=? AND is_active=TRUE AND archived_at IS NULL" +
                if (lock) sql.updateLock() else "",
            client,
        ) != null

    fun requireGuest(
        actor: OnboardingActor,
        club: Long,
    ) {
        if (!publication.accepts(actor) || club(club) == null) fail("not_found")
    }

    fun requireManager(
        actor: OnboardingActor,
        club: Long,
        topic: GuestNewsTopic,
    ): NewsManager {
        val author = sql.user(actor.telegramUserId)?.long("id") ?: fail("not_found")
        sql.lockActor(author)
        val scope = club(club, lock = true) ?: fail("not_found")
        val session = OnboardingSession(sql, actor, author, null, clock)
        val client = session.requireClubGrant(club)
        sql.requireWorkingIdentity(actor, clock.instant(), lock = true, afterLock = clock::instant)
        if (client != scope.long("client_id") || !managerAllowed(scope, author, topic)) fail("not_found")
        return NewsManager(scope, author)
    }

    // Worker checks live assignment policy as a server operation, without fabricating interactive proof.
    fun managerAllowed(
        club: DbRow,
        author: Long,
        topic: GuestNewsTopic,
    ): Boolean {
        val session = OnboardingSession(sql, OnboardingActor(0L, "platform"), null, null, clock)
        val client = club.long("client_id")
        val id = club.long("id")
        if (sql.row(
                "SELECT user_id FROM client_club_access_state WHERE client_id=? AND club_id=? " +
                    "AND user_id=? AND mode='TARGET'",
                client,
                id,
                author,
            ) == null
        ) {
            return false
        }
        val sources = session.managerSources(client, id, author)
        val manager =
            sources.any { row ->
                row["role_code"] == "CLUB_MANAGER" &&
                    when (topic) {
                        GuestNewsTopic.EVENTS -> WRITE_CALENDAR in session.managerSourcePermissions(row)
                        GuestNewsTopic.PHOTOS -> WRITE_PROFILE in session.managerSourcePermissions(row)
                        GuestNewsTopic.MUSIC -> "music.publish" in clubManagerCapabilities
                    }
            }
        return manager || session.delegatedNewsAllowed(client, id, author, sources, topic)
    }

    private fun OnboardingSession.delegatedNewsAllowed(
        client: Long,
        club: Long,
        author: Long,
        sources: List<DbRow>,
        topic: GuestNewsTopic,
    ): Boolean {
        val permissions = guestProgramCapabilities(client, club, author)
        if (NEWS_SEND !in permissions) return false
        val settings =
            sources.flatMap { source ->
                managerSourcePermissions(source) +
                    liveManagerDelegations(source).mapNotNull { it["permission_code"] }
            }
        return when (topic) {
            GuestNewsTopic.EVENTS -> WRITE_CALENDAR in settings || EDIT_POSTERS in settings
            GuestNewsTopic.PHOTOS -> PHOTO_PUBLISH in permissions || WRITE_PROFILE in settings
            GuestNewsTopic.MUSIC -> "music.publish" in permissions
        }
    }

    fun content(club: DbRow) = GuestNewsContent(sql, club, now)

    fun preference(
        club: Long,
        user: Long,
        lock: Boolean = false,
    ): DbRow? =
        sql.row(
            "SELECT * FROM guest_news_preferences WHERE club_id=? AND user_id=?" + if (lock) sql.updateLock() else "",
            club,
            user,
        )

    fun snapshotRecipients(
        club: Long,
        topic: GuestNewsTopic,
        campaign: UUID,
    ): Int {
        val allowed = publication.allowedTelegramIds?.sorted()
        if (allowed?.isEmpty() == true) return 0
        val filter = allowed?.joinToString(",", " AND u.telegram_user_id IN (", ")") { "?" }.orEmpty()
        return sql.updateWithArguments(
            "INSERT INTO guest_news_deliveries(campaign_id,club_id,user_id,consent_version,status,available_at) " +
                "SELECT ?,p.club_id,p.user_id,p.${topic.consent},'DRAFT',? FROM guest_news_preferences p " +
                "JOIN users u ON u.id=p.user_id WHERE p.club_id=? AND p.${topic.consent} IS NOT NULL " +
                "AND u.telegram_user_id>0$filter",
            listOf(campaign, now, club) + allowed.orEmpty(),
        )
    }

    fun acceptsTelegram(id: Long): Boolean = id > 0 && publication.accepts(OnboardingActor(id, "platform"))
}

internal data class NewsManager(
    val club: DbRow,
    val author: Long,
)

private fun GuestNewsSession.confirmNews(
    actor: OnboardingActor,
    club: Long,
    id: UUID,
): JsonObject {
    val preview = sql.row("SELECT * FROM guest_news_campaigns WHERE club_id=? AND id=?", club, id) ?: fail("not_found")
    val topic = GuestNewsTopic.valueOf(checkNotNull(preview["topic"]))
    val scope = requireManager(actor, club, topic)
    val current = sql.row("SELECT * FROM guest_news_campaigns WHERE club_id=? AND id=?", club, id) ?: fail("not_found")
    if (current.long("author_id") != scope.author || current.long("client_id") != scope.club.long("client_id")) {
        fail("not_found")
    }
    if (current["confirmed_at"] != null) return receipt(id)
    val drafted = current.instant("created_at")
    val item = content(scope.club).find(topic, checkNotNull(current["material_id"])) ?: fail("version_conflict")
    if (now >= drafted.plusSeconds(PREVIEW_SECONDS) ||
        item.fingerprint(checkNotNull(scope.club["name"])) != current["fingerprint"]
    ) {
        fail("version_conflict")
    }
    if (sql.row("SELECT id FROM guest_news_deliveries WHERE campaign_id=? AND status='DRAFT' LIMIT 1", id) == null) {
        fail("version_conflict")
    }
    // A legacy confirmation with no recipients is not evidence of a previous delivery.
    val duplicate =
        sql.row(
            "SELECT c.id FROM guest_news_campaigns c WHERE club_id=? AND client_id=? AND topic=? AND material_id=? " +
                "AND fingerprint=? AND confirmed_at IS NOT NULL " +
                "AND EXISTS (SELECT 1 FROM guest_news_deliveries d WHERE d.campaign_id=c.id) " +
                "ORDER BY confirmed_at LIMIT 1",
            club,
            scope.club.long("client_id"),
            topic.name,
            item.id,
            current["fingerprint"],
        )
    val confirmed = duplicate?.get("id")?.let(UUID::fromString) ?: confirmDraft(id)
    return receipt(confirmed)
}

private fun GuestNewsSession.confirmDraft(id: UUID): UUID {
    sql.update("UPDATE guest_news_campaigns SET confirmed_at=? WHERE id=?", now, id)
    sql.update(
        "UPDATE guest_news_deliveries SET status='QUEUED',available_at=? WHERE campaign_id=? AND status='DRAFT'",
        now,
        id,
    )
    return id
}

private fun GuestNewsSession.receipt(id: UUID): JsonObject =
    buildJsonObject {
        put("id", id.toString())
        val groups =
            sql
                .rows(
                    "SELECT status,COUNT(*) AS total FROM guest_news_deliveries WHERE campaign_id=? GROUP BY status",
                    id,
                ).associate { checkNotNull(it["status"]) to it.long("total") }
        put("total", groups.values.sum())
        put(
            "statuses",
            buildJsonObject {
                listOf("QUEUED", "SENDING", "SENT", "FAILED", "UNKNOWN", "SKIPPED").forEach {
                    val count = groups[it] ?: 0
                    put(it, if (it == "QUEUED") count + (groups["PREPARING"] ?: 0) else count)
                }
            },
        )
    }

private fun preferenceView(row: DbRow?): JsonObject =
    buildJsonObject {
        put("version", row?.long("version")?.toString() ?: "0")
        val topics = GuestNewsTopic.entries.filter { row?.get(it.consent) != null }.map { JsonPrimitive(it.name) }
        put("topics", JsonArray(topics))
        put("quietStart", row?.get("quiet_start")?.toInt())
        put("quietEnd", row?.get("quiet_end")?.toInt())
    }

private fun GuestNewsPreference.validate() {
    if (version < 0) fail("validation_error")
    if (topics.isEmpty()) return
    val start = quietStart
    val end = quietEnd
    val valid =
        when (quietMode) {
            "NONE" -> start == null && end == null
            "WINDOW" -> validQuietMinute(start) && validQuietMinute(end) && start != end
            else -> false
        }
    if (!valid) fail("validation_error")
}

private fun validQuietMinute(value: Int?): Boolean = value != null && value in 0..LAST_MINUTE

private const val LAST_MINUTE = 1439
private const val PREVIEW_SECONDS = 900L
