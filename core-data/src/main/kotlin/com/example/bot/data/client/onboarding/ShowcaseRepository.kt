package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.EDIT_POSTERS
import com.example.bot.data.client.assignments.EDIT_SHOWCASE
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
import java.nio.file.Path
import java.time.Clock
import java.time.Duration
import java.util.UUID
import javax.sql.DataSource

/** Uses the same client lock and exact grants as profile/calendar writes, including authority on replays. */
class ShowcaseRepository(
    private val source: DataSource,
    private val clock: Clock = Clock.systemUTC(),
    private val dispatcher: CoroutineDispatcher = Dispatchers.IO,
) {
    suspend fun read(
        actor: OnboardingActor,
        scope: ShowcaseScope,
    ): JsonObject = inScope(actor, scope) { snapshot() }

    suspend fun archive(
        actor: OnboardingActor,
        clubId: Long,
    ): JsonObject = inScope(actor, ShowcaseScope(clubId), permission = WRITE_CALENDAR) { archive() }

    suspend fun requireEdit(
        actor: OnboardingActor,
        scope: ShowcaseScope,
    ) {
        inScope(actor, scope) { Unit }
    }

    suspend fun staffImage(
        actor: OnboardingActor,
        scope: ShowcaseScope,
        id: String,
        variant: ShowcaseVariant,
    ): GuestHallPlan = inScope(actor, scope) { records.bytes(showcaseUuid(id), variant) }

    suspend fun save(
        actor: OnboardingActor,
        scope: ShowcaseScope,
        expectedVersion: Long,
        draft: ShowcaseDraft,
    ): JsonObject = inScope(actor, scope, writing = true) { save(expectedVersion, draft) }

    suspend fun publish(
        actor: OnboardingActor,
        scope: ShowcaseScope,
        expectedVersion: Long,
        commandKey: String,
    ): JsonObject = inScope(actor, scope, writing = true) { publish(expectedVersion, showcaseUuid(commandKey)) }

    suspend fun upload(
        actor: OnboardingActor,
        scope: ShowcaseScope,
        commandKey: String,
        source: Path,
        sourceHash: String,
        contentType: String,
    ): JsonObject {
        val key = showcaseUuid(commandKey)
        val previous = inScope(actor, scope) { previousUpload(key, sourceHash, contentType) }
        if (previous != null) return previous
        val image = withContext(dispatcher) { sanitizeShowcaseImage(source, contentType) }
        // Recheck authority and idempotency after the decoder and before accepting bytes into storage.
        return inScope(actor, scope, writing = true) { upload(key, sourceHash, image) }
    }

    private suspend fun <T> inScope(
        actor: OnboardingActor,
        scope: ShowcaseScope,
        writing: Boolean = false,
        permission: String = if (scope.nightId == null) WRITE_PROFILE else WRITE_CALENDAR,
        run: ShowcaseEditor.() -> T,
    ): T =
        withContext(dispatcher) {
            if (actor.telegramUserId <= 0 || actor.connectionKey != "platform") fail("forbidden")
            source.connection.use { connection ->
                connection.autoCommit = false
                val sql = OnboardingSql(connection)
                try {
                    val user = sql.user(actor.telegramUserId)?.long("id") ?: fail("not_found")
                    if (writing) sql.lockActor(user)
                    val session = OnboardingSession(sql, actor, user, null, clock)
                    val client = session.requireClubGrant(scope.clubId)
                    val content = if (permission == WRITE_CALENDAR) EDIT_POSTERS else EDIT_SHOWCASE
                    val grants = session.clubPermissions(client, scope.clubId)
                    if (permission !in grants && content !in grants) fail("not_found")
                    val editor = ShowcaseEditor(session, scope, client)
                    val result = editor.run()
                    if (sql.usedTargetIdentity ||
                        actor.workSession != null
                    ) {
                        sql.requireWorkingIdentity(actor, clock.instant(), lock = writing, afterLock = clock::instant)
                    }
                    currentCoroutineContext().ensureActive()
                    connection.commit()
                    result
                } finally {
                    connection.rollback()
                }
            }
        }
}

private class ShowcaseEditor(
    private val session: OnboardingSession,
    private val scope: ShowcaseScope,
    private val client: Long,
) {
    private val sql get() = session.sql
    val records = ShowcaseRecords(sql, scope)
    private val club = sql.row("SELECT name,description FROM clubs WHERE id=?", scope.clubId) ?: fail("not_found")
    private val night =
        scope.nightId?.let { id ->
            sql.row(
                "SELECT n.id,n.start_at,n.end_at,n.timezone,e.title FROM club_operational_nights n " +
                    "LEFT JOIN canonical_night_event_links l ON l.club_id=n.club_id AND l.canonical_night_id=n.id " +
                    "LEFT JOIN events e ON e.club_id=l.club_id AND e.id=l.event_id " +
                    "WHERE n.club_id=? AND n.id=?",
                scope.clubId,
                id,
            ) ?: fail("not_found")
        }

    fun archive(): JsonObject =
        buildJsonObject {
            put(
                "nights",
                JsonArray(
                    sql
                        .rows(
                            "SELECT n.id,n.business_date,d.draft,d.published FROM guest_showcase_documents d " +
                                "JOIN club_operational_nights n ON n.club_id=d.club_id AND n.id=d.night_id " +
                                "WHERE d.club_id=? AND (n.end_at<=? OR n.status='CANCELLED') AND EXISTS " +
                                "(SELECT 1 FROM guest_showcase_assets a WHERE a.club_id=d.club_id " +
                                "AND a.scope_id=d.scope_id) " +
                                "ORDER BY n.business_date DESC,n.id DESC",
                            scope.clubId,
                            session.now,
                        ).mapNotNull { row ->
                            val draft = row.showcaseConfig("draft")
                            val published = row.showcaseConfig("published")
                            if (draft?.poster == null && published?.poster == null) return@mapNotNull null
                            buildJsonObject {
                                put("id", row["id"])
                                put("date", row["business_date"])
                                put("title", draft?.title ?: published?.title)
                            }
                        },
                ),
            )
        }

    fun snapshot(): JsonObject {
        val doc = records.document()
        val draft = doc?.showcaseConfig("draft") ?: ShowcaseDraft()
        val published = doc?.showcaseConfig("published")
        val ids = (draft.references + published?.references.orEmpty()).map { it.assetId }.toSet()
        return buildJsonObject {
            put("version", doc?.get("draft_version") ?: "1")
            put("publishedVersion", doc?.get("published_version"))
            put("draft", showcaseJson.encodeToJsonElement(ShowcaseDraft.serializer(), draft))
            put(
                "club",
                buildJsonObject {
                    put("name", club["name"])
                    put("description", club["description"])
                },
            )
            night?.let {
                put(
                    "night",
                    buildJsonObject {
                        put("id", it["id"])
                        put("title", it["title"])
                        put("startsAt", it.instant("start_at").toString())
                        put("endsAt", it.instant("end_at").toString())
                        put("timezone", it["timezone"])
                    },
                )
            }
            put(
                "assets",
                buildJsonObject {
                    records.assets().filterKeys { it in ids }.forEach { (id, asset) ->
                        put(id, asset.view(scope.staffPath + "/assets"))
                    }
                },
            )
        }
    }

    fun save(
        version: Long,
        input: ShowcaseDraft,
    ): JsonObject {
        ensureDocument()
        val doc = current(version)
        val previous = doc.showcaseConfig("draft")
        val presentation = input.logoPresentation ?: previous?.logoPresentation
        val draft = input.copy(logoPresentation = presentation).normalized(night != null)
        validateReferences(draft)
        if (draft != previous) {
            sql.update(
                "UPDATE guest_showcase_documents SET draft=?,draft_version=draft_version+1 " +
                    "WHERE club_id=? AND scope_id=?",
                showcaseJson.encodeToString(ShowcaseDraft.serializer(), draft),
                scope.clubId,
                scope.key,
            )
            session.audit("client.club.showcase.draft", client, scope.nightId ?: scope.clubId, version + 1)
        }
        cleanOrphans()
        return snapshot()
    }

    fun publish(
        version: Long,
        key: String,
    ): JsonObject {
        ensureDocument()
        val receipt =
            sql.row(
                "SELECT published_version FROM guest_showcase_publications " +
                    "WHERE club_id=? AND scope_id=? AND command_key=?",
                scope.clubId,
                scope.key,
                key,
            )
        if (receipt != null) {
            if (receipt.long("published_version") != version) fail("idempotency_conflict")
        } else {
            publishCurrent(version, key)
        }
        return snapshot()
    }

    private fun publishCurrent(
        version: Long,
        key: String,
    ) {
        val doc = current(version)
        if (doc["published_version"]?.toLong() == version) return
        cleanOrphans()
        recordPublication(version, key)
        validateReferences(checkNotNull(doc.showcaseConfig("draft")))
        sql.update(
            "UPDATE guest_showcase_documents SET published=draft,published_version=? WHERE club_id=? AND scope_id=?",
            version,
            scope.clubId,
            scope.key,
        )
        session.audit("client.club.showcase.publish", client, scope.nightId ?: scope.clubId, version)
        cleanOrphans()
    }

    private fun recordPublication(
        version: Long,
        key: String,
    ) {
        val count =
            checkNotNull(
                sql.row(
                    "SELECT COUNT(*) AS total FROM guest_showcase_publications WHERE club_id=?",
                    scope.clubId,
                ),
            ).long("total")
        if (count >= MAX_RECEIPTS) fail("showcase_quota_exceeded")
        sql.update(
            "INSERT INTO guest_showcase_publications(club_id,scope_id,command_key,published_version,created_at) " +
                "VALUES (?,?,?,?,?)",
            scope.clubId,
            scope.key,
            key,
            version,
            session.now,
        )
    }

    fun previousUpload(
        key: String,
        hash: String,
        type: String,
    ): JsonObject? {
        val receipt =
            sql.row(
                "SELECT asset_id,source_sha256,content_type,full_width,full_height,preview_width,preview_height " +
                    "FROM guest_showcase_assets WHERE club_id=? AND scope_id=? AND upload_key=?",
                scope.clubId,
                scope.key,
                key,
            ) ?: return null
        if (receipt["source_sha256"] != hash || receipt["content_type"] != type) fail("idempotency_conflict")
        return receipt.showcaseAsset().uploadView()
    }

    fun upload(
        key: String,
        hash: String,
        image: SanitizedShowcaseImage,
    ): JsonObject {
        previousUpload(key, hash, image.contentType)?.let { return it }
        ensureDocument()
        cleanOrphans()
        val size =
            image.full.bytes.size
                .toLong() + image.preview.bytes.size
        reserve(size)
        val assetId = UUID.randomUUID().toString()
        sql.update(
            "INSERT INTO guest_showcase_assets(club_id,scope_id,asset_id,upload_key,source_sha256,content_type," +
                "full_width,full_height,full_bytes,preview_width,preview_height,preview_bytes,size_bytes,created_at) " +
                "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            scope.clubId,
            scope.key,
            assetId,
            key,
            hash,
            image.contentType,
            image.full.width,
            image.full.height,
            image.full.bytes,
            image.preview.width,
            image.preview.height,
            image.preview.bytes,
            size,
            session.now,
        )
        return ShowcaseAsset(
            assetId,
            image.full.width,
            image.full.height,
            image.preview.width,
            image.preview.height,
        ).uploadView()
    }

    private fun ShowcaseAsset.uploadView() =
        JsonObject(
            view(scope.staffPath + "/assets") +
                ("assetId" to JsonPrimitive(id)),
        )

    private fun current(expected: Long): DbRow =
        checkNotNull(records.document()).also {
            if (it.long("draft_version") != expected) fail("version_conflict")
        }

    private fun validateReferences(draft: ShowcaseDraft) {
        val available = records.assets().keys
        if (draft.references.any { it.assetId !in available }) fail("not_found")
    }

    private fun ensureDocument() {
        if (records.document() == null) {
            sql.update(
                "INSERT INTO guest_showcase_documents(club_id,scope_id,night_id,draft) VALUES (?,?,?,?)",
                scope.clubId,
                scope.key,
                scope.nightId,
                showcaseJson.encodeToString(ShowcaseDraft.serializer(), ShowcaseDraft()),
            )
        }
    }

    private fun reserve(size: Long) {
        val usage =
            checkNotNull(
                sql.row(
                    "SELECT COUNT(*) AS assets, COALESCE(SUM(size_bytes),0) AS bytes " +
                        "FROM guest_showcase_assets WHERE club_id=?",
                    scope.clubId,
                ),
            )
        if (usage.long("assets") >= MAX_ASSETS ||
            usage.long("bytes") + size > MAX_CLUB_BYTES
        ) {
            fail("showcase_quota_exceeded")
        }
    }

    /** Called while holding the client's write lock. Each asset is scoped to one exact document. */
    private fun cleanOrphans() {
        val age = session.now.minus(ORPHAN_GRACE)
        val documents = mutableMapOf<Long, Set<String>>()
        sql
            .rows(
                "SELECT scope_id,asset_id FROM guest_showcase_assets WHERE club_id=? AND created_at<?",
                scope.clubId,
                age,
            ).forEach { row ->
                val key = row.long("scope_id")
                val keep =
                    documents.getOrPut(key) {
                        val doc = ShowcaseRecords(sql, ShowcaseScope(scope.clubId, key.takeIf { it != 0L })).document()
                        listOfNotNull(doc?.showcaseConfig("draft"), doc?.showcaseConfig("published"))
                            .flatMap { it.references }
                            .map { it.assetId }
                            .toSet()
                    }
                val id = row.getValue("asset_id")
                if (id !in keep) {
                    sql.update(
                        "DELETE FROM guest_showcase_assets WHERE club_id=? AND scope_id=? AND asset_id=?",
                        scope.clubId,
                        key,
                        id,
                    )
                }
            }
        sql.update(
            "DELETE FROM guest_showcase_publications WHERE club_id=? AND created_at<?",
            scope.clubId,
            session.now.minus(RECEIPT_GRACE),
        )
    }

    private companion object {
        const val MAX_ASSETS = 128L
        const val MAX_RECEIPTS = 512L
        const val MAX_CLUB_BYTES = 96L * 1024 * 1024
        val ORPHAN_GRACE: Duration = Duration.ofDays(1)
        val RECEIPT_GRACE: Duration = Duration.ofDays(30)
    }
}
