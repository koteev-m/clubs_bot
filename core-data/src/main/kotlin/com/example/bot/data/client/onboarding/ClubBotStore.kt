package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.activeManagerSourcesSql
import com.example.bot.data.client.assignments.loadManagerSources
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.sql.SQLException
import java.time.Clock
import java.util.UUID
import javax.sql.DataSource

/** Durable state, never serialized into the cabinet. External operations are journaled before I/O. */
@Serializable
data class RotationPermit(
    val sourceEntry: String,
    val issued: Long,
    val proofAt: Long,
    val until: Long,
    val restricted: Boolean,
)

@Serializable
data class ClubBotRecord(
    val club: Long,
    val client: Long,
    val owner: Long,
    val telegram: Long,
    val ownership: String,
    val entry: String,
    val version: Long = 0,
    val phase: String = "EMPTY",
    val bot: Long? = null,
    val username: String = "",
    val expires: Long = 0,
    val challenge: String = "",
    val tokenTag: String = "",
    val desired: Map<String, String> = emptyMap(),
    val verified: Map<String, String> = emptyMap(),
    val pending: String = "",
    val issue: String = "",
    val retryAt: Long = 0,
    val since: Long = 0,
    val checkedAt: Long = 0,
    val acceptedAt: Long = 0,
    val visitKey: String = "",
    val visitIssuedAt: Long = 0,
    val rotation: RotationPermit? = null,
    val proofAt: Long = 0,
    val proofUntil: Long = 0,
    val started: Boolean = false,
    val visited: Boolean = false,
    val previousHook: String = "",
    val continuity: ClubBotContinuity? = null,
    val menuReadAttempts: Int = 0,
    val menuReadAfter: Long = 0,
) {
    fun fenced(reason: String) =
        copy(
            phase = "PAUSED",
            continuity = null,
            entry = UUID.randomUUID().toString(),
            issue = reason,
            pending = "",
            started = false,
            visited = false,
            challenge = "",
            checkedAt = 0,
            acceptedAt = 0,
            visitKey = "",
            visitIssuedAt = 0,
            rotation = null,
            proofAt = 0,
            proofUntil = 0,
            retryAt = 0,
            menuReadAttempts = 0,
            menuReadAfter = 0,
        )

    // A background observation does not change the editor revision or authorize another action.
    fun sameRevision(other: ClubBotRecord): Boolean {
        val seen = other.continuity?.monitoredAt ?: return this == other
        return copy(continuity = continuity?.copy(monitoredAt = seen)) == other
    }

    fun publicStart() = "club_" + digest(entry).take(PUBLIC_TAG_SIZE)

    fun passportStart(value: String): String? =
        value.takeIf { phase == "PUBLIC" && it.matches(Regex("gc_${club}_x_[a-f0-9]{32}")) }

    fun canEnter(id: Long) = phase == "PUBLIC" || (phase == "CHECK" && telegram == id && started)
}

private fun ClubBotRecord.fresh(
    now: Long,
    seconds: Long,
): Boolean = proofAt > 0 && acceptedAt >= proofAt && now >= acceptedAt && now < proofUntil && now - proofAt < seconds

private const val CLOSED_PROOF_SECONDS = 3600L

// Thrown before a transaction can expose an expired proof. Only a fence may survive rollback.
internal class ProofBoundary(
    private val entry: String,
    private val boundary: ClubBotRecord,
) : RuntimeException() {
    fun persist(
        sql: OnboardingSql,
        clock: Clock,
    ) {
        val row =
            sql.row(
                "SELECT manager_id,document FROM club_bot_installations WHERE club_id=? AND entry_id=? FOR UPDATE",
                boundary.club,
                key(entry),
            ) ?: return
        val current = Json.decodeFromString<ClubBotRecord>(checkNotNull(row["document"]))
        // Merge only a tighter limit, never overwrite a concurrent revision or touch a replacement.
        val next =
            when {
                boundary.phase == "PAUSED" -> current.fenced(boundary.issue)
                boundary.rotation != null && current.rotation != null ->
                    current.copy(
                        rotation =
                            current.rotation.copy(
                                until = minOf(boundary.rotation.until, current.rotation.until),
                            ),
                    )
                else -> current.copy(proofUntil = minOf(boundary.proofUntil, current.proofUntil))
            }
        if (next != current) sql.persist(next, row.long("manager_id"), clock, ClubBotChange("PROOF_BOUNDARY"))
    }
}

private data class ClubBotChange(
    val action: String,
    val actor: Long? = null,
    val command: UUID? = null,
    val fingerprint: String? = null,
)

private fun OnboardingSql.persist(
    state: ClubBotRecord,
    manager: Long,
    clock: Clock,
    change: ClubBotChange,
): ClubBotRecord {
    val next = state.copy(version = state.version + 1)
    val encoded = Json.encodeToString(next)
    if (state.version == 0L) {
        update(
            "INSERT INTO club_bot_installations VALUES (?,?,?,?,?,?,?)",
            state.club,
            state.client,
            manager,
            next.version,
            key(next.entry),
            next.bot,
            encoded,
        )
    } else if (update(
            "UPDATE club_bot_installations SET revision=?,entry_id=?,active_bot=?,document=? " +
                "WHERE club_id=? AND revision=?",
            next.version,
            key(next.entry),
            next.bot,
            encoded,
            state.club,
            state.version,
        ) != 1
    ) {
        fail("version_conflict")
    }
    update(
        "INSERT INTO club_bot_changes VALUES (?,?,?,?,?,?,?,?,?,?)",
        next.club,
        next.version,
        change.actor,
        change.action,
        change.command,
        change.fingerprint,
        key(next.entry),
        next.bot,
        next.phase,
        clock.instant(),
    )
    return next
}

private const val ROTATION_WINDOW = 60L
private const val START_WINDOW = 300L

private const val PUBLIC_TAG_SIZE = 20
private const val HANDLE_PREFIX = 16
private const val HANDLE_SUFFIX = 6
private const val REQUEST_SECONDS = 86400L
private val activePhases = setOf("CHECK", "PUBLIC")
private val botHandle = Regex("[a-zA-Z][a-zA-Z0-9_]{1,28}[bB][oO][tT]")

private fun key(value: String) = runCatching { UUID.fromString(value) }.getOrNull() ?: fail("validation_error")

private fun value(
    body: JsonObject,
    name: String,
) = (body[name] as? JsonPrimitive)?.takeIf { it.isString }?.content?.trim() ?: fail("validation_error")

/** No Telegram request runs under the canonical business/assignment locks. */
class ClubBotStore(
    private val source: DataSource,
    val manager: Long,
    private val primary: Long,
    private val clubs: Set<Long>,
    private val publication: GuestPublication,
    private val clock: Clock,
    private val proofSeconds: Long = CLOSED_PROOF_SECONDS,
    private val publicationApproved: Boolean = false,
    private val releases: Set<ClubBotRelease> = emptySet(),
    private val dispatcher: kotlinx.coroutines.CoroutineDispatcher = Dispatchers.IO,
) {
    val control = Control()

    inner class Control internal constructor() {
        fun monitors(record: ClubBotRecord) =
            publication.allowedTelegramIds == null &&
                publication.allowsClient(record.client) &&
                record.club in publication.clubIds &&
                releases.any { it.matches(record) }

        // A concurrent settings edit cannot undo a loss of control. Never cross an entry boundary.
        suspend fun fence(
            expected: ClubBotRecord,
            visibilityMismatch: Boolean = false,
        ) {
            tx { sql ->
                val current = sql.live(expected.entry)
                // A concurrent owner publication legitimately changes restricted access to open.
                val opening = current.phase == "PUBLIC" || current.phase == "PUBLISHING" && current.pending == "OPEN"
                if (visibilityMismatch && expected.phase != "PUBLIC" && opening) return@tx
                if (current.bot == expected.bot) sql.save(current.fenced("CONTROL_CHANGED"), "FENCE")
            }
        }

        // Only the supervisor advances this timestamp, after a complete check. Do not invalidate
        // a user's editor or grow the command journal each minute. The row is locked by live().
        suspend fun monitored(
            expected: ClubBotRecord,
            at: Long,
        ) {
            tx { sql ->
                val current = sql.live(expected.entry)
                val proof = current.continuity ?: fail("not_found")
                if (current != expected || at <= proof.monitoredAt) return@tx
                val next = current.copy(continuity = proof.copy(monitoredAt = at))
                if (!next.controlValid(clock.instant().epochSecond)) fail("not_found")
                check(
                    sql.update(
                        "UPDATE club_bot_installations SET document=? WHERE entry_id=? AND revision=?",
                        Json.encodeToString(next),
                        key(current.entry),
                        current.version,
                    ) == 1,
                )
            }
        }
    }

    init {
        require(proofSeconds in 1..CLOSED_PROOF_SECONDS)
        require(manager > 0 && primary > 0 && primary != manager && clubs.isNotEmpty())
        require(!publicationApproved || releases.isEmpty())
        require(releases.all { it.manager == manager && it.club in clubs && it.bot != primary })
        // Before exposing routes, persist a shorter policy even for idle connections.
        for (club in clubs.sorted()) {
            source.onboardingTransaction(readOnly = false) { sql ->
                val record = sql.load(club) ?: return@onboardingTransaction
                val bounded = bounded(record)
                if (bounded != record) sql.save(bounded, "PROOF_BOUNDARY")
            }
        }
    }

    private suspend fun <T> tx(block: (OnboardingSql) -> T): T =
        withContext(dispatcher) {
            val context = currentCoroutineContext()
            try {
                fun execute() =
                    source.onboardingTransaction(
                        readOnly = false,
                        beforeCommit = { context.ensureActive() },
                        block = block,
                    )
                try {
                    execute()
                } catch (boundary: ProofBoundary) {
                    // The attempted command has rolled back. Commit only the fence, including on an ensuing denial.
                    source.onboardingTransaction(readOnly = false) { sql ->
                        boundary.persist(sql, clock)
                    }
                    try {
                        execute()
                    } catch (_: ProofBoundary) {
                        fail("version_conflict")
                    }
                }
            } catch (e: SQLException) {
                if (e.sqlState == "23505") fail("version_conflict")
                throw e
            }
        }

    private fun OnboardingSql.load(club: Long): ClubBotRecord? {
        val row = row("SELECT * FROM club_bot_installations WHERE club_id=? FOR UPDATE", club) ?: return null
        if (row.long("manager_id") != manager) fail("not_found")
        return Json.decodeFromString<ClubBotRecord>(checkNotNull(row["document"]))
    }

    private fun bounded(r: ClubBotRecord): ClubBotRecord {
        val now = clock.instant().epochSecond
        val publishing = r.phase in setOf("PUBLIC", "PUBLISHING")
        val observed = r.continuity != null
        val eligible = control.monitors(r)
        // Historical synthetic rows have no explicit continuous publication. Never upgrade them.
        val blocked = publishing && ((!publicationApproved && r.continuity == null) || !r.started)
        val permit = r.rotation
        return when {
            observed && !eligible -> r.fenced("CONTROL_CHANGED")
            observed && !r.controlValid(now) -> r.fenced("MONITOR_GAP")
            observed && r.phase == "PUBLIC" -> r
            // Pre-release closed visits lack the subscription and monitoring history.
            !observed && r.phase == "CHECK" && r.started && eligible -> r.fenced("RECHECK")
            blocked || r.started && !r.fresh(now, proofSeconds) -> r.fenced("PROOF_EXPIRED")
            r.phase == "ROTATING" && permit != null -> {
                val end = minOf(permit.until, permit.proofAt + proofSeconds)
                if (now < permit.issued || now >= end) {
                    r.fenced("PROOF_EXPIRED")
                } else {
                    r.copy(rotation = permit.copy(until = end))
                }
            }
            r.phase == "ROTATING" -> r.fenced("RECHECK")
            r.started -> r.copy(proofUntil = minOf(r.proofUntil, r.proofAt + proofSeconds))
            else -> r
        }
    }

    private fun OnboardingSql.read(club: Long): ClubBotRecord? {
        val current = load(club) ?: return null
        val bounded = bounded(current)
        if (bounded != current) throw ProofBoundary(current.entry, bounded)
        return current
    }

    private fun OnboardingSql.save(
        state: ClubBotRecord,
        action: String,
        actor: Long? = null,
        command: UUID? = null,
        fingerprint: String? = null,
    ): ClubBotRecord = persist(state, manager, clock, ClubBotChange(action, actor, command, fingerprint))

    private fun OnboardingSql.accept(
        receiver: Long,
        number: Long,
    ): Boolean {
        if (number < 0 ||
            row("SELECT 1 FROM club_bot_events WHERE receiver_id=? AND update_id=?", receiver, number) != null
        ) {
            return false
        }
        update("INSERT INTO club_bot_events VALUES (?,?,?)", receiver, number, clock.instant())
        return true
    }

    // An initial observation has no row to lock. The unique V116 intent serializes it with
    // legacy BIND and RECHECK before reading the installation or the observation.
    private fun OnboardingSql.lockPilot() {
        row("SELECT id FROM managed_bot_pilot_intents WHERE manager_bot_id=? FOR UPDATE", manager)
    }

    suspend fun observe(
        update: Long,
        creator: Long,
        bot: Long,
        username: String,
    ) = tx { sql ->
        if (bot <= 0 || bot in setOf(primary, manager)) return@tx
        sql.lockPilot()
        // The V116 endpoint may have acknowledged this update just before the switch.
        if (sql.row(
                "SELECT 1 FROM managed_bot_pilot_updates WHERE manager_bot_id=? AND update_id=?",
                manager,
                update,
            ) !=
            null ||
            !sql.accept(manager, update)
        ) {
            return@tx
        }
        val previous =
            sql.row(
                "SELECT update_number FROM club_bot_observations " +
                    "WHERE manager_id=? AND bot_id=? AND seen_at>? FOR UPDATE",
                manager,
                bot,
                clock.instant().minusSeconds(ORDER_WINDOW),
            )
        val prior = previous?.long("update_number")
        // Telegram may restart numbering after a week. A lower id cannot prove a harmless replay.
        val uncertain = prior != null && update < prior
        if (!uncertain) {
            sql.update("DELETE FROM club_bot_observations WHERE manager_id=? AND bot_id=?", manager, bot)
            // Preserve ordering even without a usable handle. An empty handle blocks both the
            // stale pilot intent and earlier updates, but can never be selected or rechecked.
            sql.update(
                "INSERT INTO club_bot_observations VALUES (?,?,?,?,?,?,?)",
                manager,
                bot,
                creator,
                username.takeIf { creator > 0 && botHandle.matches(it) }.orEmpty(),
                UUID.randomUUID(),
                update,
                clock.instant(),
            )
        } else {
            // Invalidate the old choice, retain its metadata until rechecked against getMe.
            sql.update(
                "UPDATE club_bot_observations SET observation_id=? WHERE manager_id=? AND bot_id=?",
                UUID.randomUUID(),
                manager,
                bot,
            )
        }
        val match =
            sql.row(
                "SELECT club_id FROM club_bot_installations WHERE active_bot=? AND manager_id=?",
                bot,
                manager,
            )
        match?.let {
            val state = sql.read(it.long("club_id"))
            if (state?.bot == bot) {
                val reason = if (uncertain) "ORDER_UNCERTAIN" else "CONTROL_CHANGED"
                sql.save(state.fenced(reason), "OBSERVED")
            }
        }
    }

    private fun OnboardingSql.lock(
        club: Long,
        actor: OnboardingActor,
    ): Access {
        if (club !in clubs || actor.connectionKey != "platform") fail("not_found")
        val client =
            row("SELECT client_id FROM client_clubs WHERE club_id=?", club)?.long("client_id") ?: fail("not_found")
        val user = user(actor.telegramUserId)?.long("id") ?: fail("not_found")
        val session = OnboardingSession(this, actor, user, null, clock)
        session.lockActiveClient(client)
        requireWorkingIdentity(actor, clock.instant(), lock = true, afterLock = clock::instant)
        val current = read(club)
        val owner = current?.owner ?: user
        val ref = session.businessOwnerRef(client, club, owner)
        val replaced = current != null && (current.client != client || current.ownership != ref)
        if (current != null && (replaced || user(current.telegram)?.long("id") != current.owner)) {
            val authority = session.businessOwnerRef(client, club, user) ?: fail("not_found")
            val clean =
                ClubBotRecord(
                    club,
                    client,
                    user,
                    actor.telegramUserId,
                    authority,
                    UUID.randomUUID().toString(),
                    current.version,
                    "RECOVERY",
                )
            return Access(this, session, clean, user)
        }
        if (ref == null) fail("not_found")
        val state =
            current ?: ClubBotRecord(club, client, owner, actor.telegramUserId, ref, UUID.randomUUID().toString())
        val access = Access(this, session, state, user)
        if (access.rights.isEmpty()) fail("not_found")
        return access
    }

    suspend fun navigation(
        actor: OnboardingActor,
        club: Long,
    ): Boolean =
        try {
            tx { it.lock(club, actor) }
            true
        } catch (_: OnboardingFailure) {
            false
        }

    suspend fun state(
        actor: OnboardingActor,
        club: Long,
    ): JsonObject = tx { it.lock(club, actor).project() }

    suspend fun command(
        actor: OnboardingActor,
        club: Long,
        body: JsonObject,
        image: ByteArray? = null,
    ): JsonObject =
        tx { sql ->
            val action = value(body, "action")
            if (action == "BIND" || action == "RECHECK") sql.lockPilot()
            val access = sql.lock(club, actor)
            val id = key(value(body, "commandId"))
            val fingerprint = digest(canonical(body).toString())
            if (access.record.phase == "RECOVERY" && action != "RELEASE") fail("version_conflict")
            val previous = sql.row("SELECT * FROM club_bot_changes WHERE club_id=? AND operation_id=?", club, id)
            val version =
                if (previous != null) {
                    if (previous.long("actor_id") != access.user ||
                        previous["fingerprint"] != fingerprint
                    ) {
                        fail("version_conflict")
                    }
                    previous.long("revision")
                } else {
                    if (value(body, "version") != access.record.version.toString()) fail("version_conflict")
                    val changed = access.apply(action, body, image)
                    sql.save(changed, action, access.user, id, fingerprint).version
                }
            buildJsonObject {
                put("version", version.toString())
                put("replay", previous != null)
                if (image != null) put("avatar", body.getValue("value"))
            }
        }

    private fun OnboardingSql.live(entry: String): ClubBotRecord {
        val club =
            row("SELECT club_id FROM club_bot_installations WHERE entry_id=?", key(entry))?.long("club_id")
                ?: fail("not_found")
        if (club !in clubs) fail("not_found")
        val client =
            row("SELECT client_id FROM client_clubs WHERE club_id=?", club)?.long("client_id") ?: fail("not_found")
        val session = OnboardingSession(this, OnboardingActor(0, "server"), null, null, clock)
        session.lockActiveClient(client)
        val current = read(club) ?: fail("not_found")
        val inactive = current.entry != entry || current.client != client || current.bot == null
        if (current.continuity != null && !available(current)) {
            throw ProofBoundary(current.entry, current.fenced("CLUB_UNAVAILABLE"))
        }
        if (inactive ||
            session.businessOwnerRef(client, club, current.owner) != current.ownership ||
            user(current.telegram)?.long("id") != current.owner
        ) {
            fail("not_found")
        }
        return current
    }

    suspend fun installations(): List<String> =
        tx { sql ->
            sql
                .rows(
                    "SELECT entry_id FROM club_bot_installations WHERE manager_id=? AND active_bot IS NOT NULL",
                    manager,
                ).map { it.uuid("entry_id").toString() }
        }

    suspend fun historicalHook(
        bot: Long,
        entry: String,
    ): Boolean {
        val previous = runCatching { UUID.fromString(entry) }.getOrNull() ?: return false
        return tx { sql ->
            sql.row("SELECT 1 FROM club_bot_changes WHERE bot_id=? AND entry_id=? LIMIT 1", bot, previous) != null
        }
    }

    suspend fun current(entry: String) = tx { it.live(entry) }

    suspend fun change(
        expected: ClubBotRecord,
        next: ClubBotRecord,
        action: String,
        requireClosedVisit: Boolean = false,
    ): ClubBotRecord =
        tx { sql ->
            val current = sql.live(expected.entry)
            if (!current.sameRevision(expected)) fail("version_conflict")
            if (requireClosedVisit) {
                val validVisit = current.phase == "CHECK" && current.started && current.visited
                if (!validVisit ||
                    !sql.available(current) ||
                    !publication.accepts(OnboardingActor(current.telegram, current.entry))
                ) {
                    fail("not_found")
                }
            }
            require(expected.club == next.club && expected.bot == next.bot && expected.owner == next.owner)
            val result =
                if (current.phase in activePhases && next.phase == current.phase) {
                    next.copy(continuity = current.continuity)
                } else {
                    next
                }
            if (current.phase == "PUBLISHING" && result.phase == "PUBLIC" && current.continuity != null) {
                val now = clock.instant().epochSecond
                if (!current.fresh(now, proofSeconds) || !result.controlValid(now)) fail("version_conflict")
            }
            sql.save(result, action)
        }

    suspend fun forSync(
        actor: OnboardingActor,
        club: Long,
    ): ClubBotRecord =
        tx { sql ->
            val access = sql.lock(club, actor)
            if (!access.owner) {
                val current = access.record
                val changed = current.desired.filter { it.value != current.verified[it.key] }
                val denied = changed.keys.any { PilotField.valueOf(it).permission !in access.rights }
                if (current.phase !in activePhases || changed.isEmpty() || denied) {
                    fail("not_found")
                }
            }
            access.record
        }

    suspend fun image(state: ClubBotRecord): ByteArray =
        tx { sql ->
            if (!sql.live(state.entry).sameRevision(state)) fail("version_conflict")
            val queryText = "SELECT image FROM club_bot_images WHERE club_id=? AND digest=?"
            sql.connection.prepareStatement(queryText).use { query ->
                query.setLong(1, state.club)
                query.setString(2, state.desired["AVATAR"])
                query.executeQuery().use { rows ->
                    if (!rows.next()) fail("not_found")
                    rows.getBytes(1)
                }
            }
        }

    suspend fun acceptStart(
        expected: ClubBotRecord,
        user: Long,
        update: Long,
        payload: String,
        sentAt: Long,
        visitKey: String,
    ): Boolean =
        tx { sql ->
            val current = sql.live(expected.entry)
            if (!current.sameRevision(expected) || current.phase !in activePhases) {
                fail("not_found")
            }
            val accepted = clock.instant().epochSecond
            val tooLate = !current.started && accepted - sentAt >= proofSeconds
            if (sentAt !in current.since..accepted || accepted - sentAt > START_WINDOW || tooLate) {
                return@tx false
            }
            if (current.phase == "CHECK" &&
                (user != current.telegram || payload != current.challenge)
            ) {
                fail("not_found")
            }
            if (current.phase == "PUBLIC" && payload.isNotEmpty() && payload != current.publicStart()) {
                val launch = current.passportStart(payload) ?: return@tx false
                if (!sql.stationsPresent ||
                    sql.row(
                        "SELECT 1 FROM season_transitions t JOIN season_stations p ON p.point_id=t.point_id " +
                            "WHERE t.club_id=? AND t.ticket_hash=? AND t.valid_until>? AND p.state='ACTIVE' " +
                            "AND p.revision=t.revision AND p.handle=t.handle",
                        current.club,
                        stationHash(launch.substringAfter("_x_")),
                        clock.instant(),
                    ) == null
                ) {
                    return@tx false
                }
            }
            if (!publication.accepts(OnboardingActor(user, current.entry)) || !sql.available(current)) fail("not_found")
            val old =
                sql.row(
                    "SELECT 1 FROM managed_bot_pilot_delivery d JOIN managed_bot_pilot_intents i ON i.id=d.intent_id " +
                        "WHERE i.manager_bot_id=? AND i.bot_id=? AND d.update_id=?",
                    manager,
                    current.bot,
                    update,
                )
            if (old != null || !sql.accept(checkNotNull(current.bot), update)) return@tx false
            if (!current.started) {
                sql.save(
                    current.copy(
                        started = true,
                        proofAt = sentAt,
                        continuity = if (control.monitors(current)) ClubBotContinuity(accepted) else null,
                        acceptedAt = accepted,
                        visitKey = visitKey,
                        visitIssuedAt = accepted,
                        proofUntil = sentAt + proofSeconds,
                    ),
                    "START",
                )
            } else if (current.phase == "CHECK" && !current.visited && current.visitKey.isEmpty()) {
                // Settings invalidated the previous button. A new visit cannot renew ownership.
                sql.save(current.copy(visitKey = visitKey, visitIssuedAt = accepted), "VISIT_BUTTON")
            }
            true
        }

    suspend fun enter(
        expected: ClubBotRecord,
        user: Long,
        dispatch: GuestBookingDispatch? = null,
    ) = tx { sql ->
        val current = sql.live(expected.entry)
        // Editor revisions (including WELCOME and HEALTH) are not authorization epochs.
        val stale =
            current.bot != expected.bot ||
                current.club != expected.club ||
                current.tokenTag != expected.tokenTag ||
                current.phase != expected.phase ||
                current.ownership != expected.ownership ||
                current.telegram != expected.telegram ||
                current.proofAt != expected.proofAt ||
                !current.canEnter(user)
        if (stale ||
            !sql.available(current) ||
            !publication.accepts(OnboardingActor(user, current.entry))
        ) {
            fail("not_found")
        }
        val claimed =
            if (dispatch != null) {
                val wrongTarget = dispatch.details.origin != current.entry || dispatch.details.chat != user
                if (dispatch.notice.club != current.club || dispatch.details.client != current.client || wrongTarget) {
                    fail("not_found")
                }
                sql.beginGuestDispatch(dispatch, clock)
            } else {
                true
            }
        // Waiting for a booking row must not extend a send lease past the proof deadline.
        val bound = bounded(current)
        if (bound != current) throw ProofBoundary(current.entry, bound)
        claimed
    }

    suspend fun recordVisit(
        entry: String,
        user: Long,
        visit: String?,
        authenticatedAt: Long?,
    ) = tx { sql ->
        val current = sql.live(entry)
        if (!current.canEnter(user) || !sql.available(current)) fail("not_found")
        val matches = current.visitKey.isNotEmpty() && visit == current.visitKey
        val freshLaunch = matches && authenticatedAt != null && authenticatedAt > current.visitIssuedAt
        if (!current.visited && user == current.telegram && freshLaunch) {
            sql.save(current.copy(visited = true, visitKey = "", visitIssuedAt = 0), "GUEST_ENTRY")
        }
    }

    private fun OnboardingSql.available(record: ClubBotRecord) =
        record.club in publication.clubIds &&
            publishedGuestClubs(publication.copy(publishedClubIds = setOf(record.club)), record.client).any {
                it.long("id") ==
                    record.club
            }

    private inner class Access(
        val sql: OnboardingSql,
        val session: OnboardingSession,
        val record: ClubBotRecord,
        val user: Long,
    ) {
        val owner = user == record.owner
        private val now get() = clock.instant()
        private val grants = sql.rows("SELECT * FROM club_bot_controls WHERE entry_id=?", key(record.entry))

        private fun rightsFor(row: DbRow) =
            grants
                .filter {
                    it["assignment_id"] == row["id"] && it["admission_epoch"] == row["admission_epoch"]
                }.map { ManagedBotPermission.valueOf(checkNotNull(it["permission"])) }

        val rights =
            when {
                owner -> ManagedBotPermission.entries.toSet()
                record.phase !in activePhases -> emptySet()
                else ->
                    session
                        .loadManagerSources(record.client, record.club, user)
                        .filter { it["role_code"] in setOf("CLUB_MANAGER", "FLOOR_MANAGER") }
                        .flatMap(::rightsFor)
                        .toSet()
            }

        private fun members() =
            sql.rows(
                "$activeManagerSourcesSql AND a.client_id=? AND a.club_id=? " +
                    "AND a.role_code IN ('CLUB_MANAGER','FLOOR_MANAGER') ORDER BY a.id",
                now,
                record.client,
                record.club,
            )

        // The intent identifies a candidate for a fresh Start, independently of V116 webhook provisioning.
        // Earlier V117 builds removed incomplete observations. Respect any surviving installation fence.
        private fun confirmedPilot() =
            sql
                .row(
                    "SELECT p.id AS observation_id,p.bot_id,p.username,i.club_id AS bound_club " +
                        "FROM managed_bot_pilot_intents p " +
                        "LEFT JOIN club_bot_installations i ON i.active_bot=p.bot_id " +
                        "WHERE p.manager_bot_id=? AND p.club_id=? AND p.client_id=? " +
                        "AND p.creator_id=? AND p.owner_ref=? " +
                        "AND p.confirmed_at IS NOT NULL AND p.review_required=FALSE " +
                        "AND NOT EXISTS (SELECT 1 FROM managed_bot_pilot_cancellations x WHERE x.intent_id=p.id) " +
                        "AND NOT EXISTS (SELECT 1 FROM club_bot_observations o WHERE o.bot_id=p.bot_id) " +
                        "AND NOT EXISTS (SELECT 1 FROM club_bot_changes h WHERE h.club_id=p.club_id " +
                        "AND h.bot_id=p.bot_id AND h.action='OBSERVED')",
                    manager,
                    record.club,
                    record.client,
                    record.owner,
                    record.ownership,
                )?.takeIf {
                    it.long(
                        "bot_id",
                    ) !in setOf(manager, primary) &&
                        botHandle.matches(it["username"].orEmpty())
                }

        private fun legacy() = confirmedPilot()?.takeIf { it["bound_club"] == null }

        // A newer observation changes the choice key. It cannot change ownership of the old endpoint.
        private fun pilotHook(bot: Long): String {
            val row =
                sql.row(
                    "SELECT p.id,x.epoch FROM managed_bot_pilot_intents p " +
                        "JOIN managed_bot_pilot_connections x ON x.intent_id=p.id " +
                        "WHERE p.manager_bot_id=? AND p.bot_id=? AND p.club_id=? AND p.client_id=? " +
                        "AND p.creator_id=? AND p.owner_ref=? AND p.confirmed_at IS NOT NULL " +
                        "AND p.review_required=FALSE AND x.epoch>0 AND x.status<>'DISABLED'",
                    manager,
                    bot,
                    record.club,
                    record.client,
                    record.owner,
                    record.ownership,
                ) ?: return ""
            return "/telegram/managed-bot-pilot/${row.uuid("id")}/${row.long("epoch")}"
        }

        private fun candidates() =
            sql.rows(
                "SELECT o.* FROM club_bot_observations o LEFT JOIN club_bot_installations i ON i.active_bot=o.bot_id " +
                    "WHERE o.manager_id=? AND o.creator_tg=? AND o.username<>'' " +
                    "AND i.club_id IS NULL ORDER BY o.seen_at DESC",
                manager,
                record.telegram,
            ) + listOfNotNull(legacy())

        private fun suggest(name: String): String {
            val latin = name.filter { it in 'a'..'z' || it in 'A'..'Z' }.take(HANDLE_PREFIX)
            val prefix = latin.ifBlank { "Club" }
            val suffix = digest("$name:${record.club}").take(HANDLE_SUFFIX)
            return "${prefix}Guest${suffix}Bot"
        }

        private fun defaults(): Map<String, String> {
            val club = sql.row("SELECT name,description FROM clubs WHERE id=?", record.club) ?: fail("not_found")
            val page = ShowcaseRecords(sql, ShowcaseScope(record.club)).published()
            val name = checkNotNull(club["name"]).take(PilotField.NAME.max)
            val description =
                page?.description ?: club["description"]
                    ?: "События и бронирования · $name"
            return buildMap {
                put("NAME", name)
                put("SHORT_DESCRIPTION", description.take(PilotField.SHORT_DESCRIPTION.max))
                put("DESCRIPTION", description.take(PilotField.DESCRIPTION.max))
                put("WELCOME", "Добро пожаловать в $name!")
                put("GUEST_MENU", "CLUB_AND_BOOKINGS")
                put("OPEN_BUTTON", "Открыть клуб")
                page?.logo?.let { put("AVATAR", "club") }
            }
        }

        fun project() =
            buildJsonObject {
                put("mode", "self-service")
                // Not a launch URL. Stable for a draft, including an empty club before its first request.
                val identity =
                    if (record.version == 0L ||
                        record.phase == "RECOVERY"
                    ) {
                        record.ownership
                    } else {
                        record.entry
                    }
                put("editorScope", digest("editor:${record.club}:$identity:${record.bot}"))
                put("owner", owner)
                put("version", record.version.toString())
                put("permissions", JsonArray(rights.map { JsonPrimitive(it.name) }))
                val phase =
                    if (record.phase == "REQUEST" &&
                        now.epochSecond >= record.expires
                    ) {
                        "EXPIRED"
                    } else {
                        record.phase
                    }
                if (ManagedBotPermission.STATE in rights) {
                    put("status", phase)
                    put("issue", record.issue)
                    put("username", record.username)
                }
                val settings = record.desired.ifEmpty { if (owner) defaults() else emptyMap() }
                put(
                    "settings",
                    buildJsonObject {
                        settings.filterKeys { PilotField.valueOf(it).permission in rights }.forEach { (field, text) ->
                            put(field, text)
                        }
                    },
                )
                put(
                    "applied",
                    JsonArray(
                        record.verified
                            .filter {
                                settings[it.key] == it.value && PilotField.valueOf(it.key).permission in rights
                            }.keys
                            .map(::JsonPrimitive),
                    ),
                )
                val published = phase == "PUBLIC" && record.issue.isEmpty()
                if (published &&
                    sql.available(record) &&
                    ManagedBotPermission.LINK in rights
                ) {
                    put("link", "https://t.me/${record.username}?start=${record.publicStart()}")
                }
                if (owner) {
                    if (phase == "RECOVERY") put("recovery", digest(record.ownership))
                    put("publicationApproved", publicationApproved || control.monitors(record))
                    if (phase == "PUBLIC" && record.continuity != null) {
                        put("continuous", true)
                    } else if (record.started) {
                        put("proofUntil", minOf(record.proofUntil, record.proofAt + proofSeconds))
                    }
                    put("suggestion", record.username.ifBlank { suggest(settings.getValue("NAME")) })
                    put("available", sql.available(record))
                    put("retryAt", record.retryAt)
                    put("visited", record.visited)
                    put("started", record.started)
                    put("ready", record.started && record.desired == record.verified && record.pending.isEmpty())
                    put("pending", record.pending)
                    if (phase == "CHECK") put("preview", "https://t.me/${record.username}?start=${record.challenge}")
                    if (phase in setOf("REQUEST", "EMPTY", "DISABLED", "EXPIRED")) {
                        put(
                            "candidates",
                            JsonArray(
                                candidates().map { candidate ->
                                    buildJsonObject {
                                        put("key", candidate["observation_id"])
                                        put("username", candidate["username"])
                                    }
                                },
                            ),
                        )
                    }
                    if (phase in activePhases) {
                        put(
                            "team",
                            JsonArray(
                                members().map { row ->
                                    buildJsonObject {
                                        put("id", row["id"])
                                        put("role", row["role_code"])
                                        put("version", row["version"])
                                        put(
                                            "name",
                                            sql
                                                .row(
                                                    "SELECT display_name FROM users WHERE id=?",
                                                    row.long("user_id"),
                                                )?.get("display_name"),
                                        )
                                        put("permissions", JsonArray(rightsFor(row).map { JsonPrimitive(it.name) }))
                                    }
                                },
                            ),
                        )
                    }
                }
            }

        fun apply(
            action: String,
            body: JsonObject,
            image: ByteArray?,
        ): ClubBotRecord {
            if (!owner && action != "SAVE") fail("not_found")
            val r = record

            fun expect(vararg phases: String) {
                if (r.phase !in phases) fail("version_conflict")
            }
            return when (action) {
                "RELEASE" -> {
                    expect("RECOVERY")
                    if (value(body, "recovery") != digest(r.ownership)) fail("version_conflict")
                    r.copy(phase = "DISABLED")
                }
                "REQUEST" -> {
                    expect("EMPTY", "DISABLED", "REQUEST")
                    if (r.phase == "REQUEST" && r.expires > now.epochSecond) fail("version_conflict")
                    val handle = value(body, "username").removePrefix("@")
                    if (!botHandle.matches(handle)) fail("validation_error")
                    val fields = body["settings"] as? JsonObject ?: fail("validation_error")
                    val desired = defaults().toMutableMap()
                    for (name in fields.keys) {
                        val field = field(name)
                        if (field == PilotField.AVATAR) fail("validation_error")
                        desired[name] = checked(field, value(fields, name))
                    }
                    if (desired["AVATAR"] != null) {
                        val page = ShowcaseRecords(sql, ShowcaseScope(record.club))
                        val asset = page.published()?.logo?.assetId ?: fail("version_conflict")
                        desired["AVATAR"] = storeImage(page.bytes(asset, ShowcaseVariant.PREVIEW).bytes)
                    }
                    ClubBotRecord(
                        r.club,
                        r.client,
                        r.owner,
                        r.telegram,
                        r.ownership,
                        UUID.randomUUID().toString(),
                        r.version,
                        "REQUEST",
                        username = handle,
                        desired = desired,
                        expires =
                            now.epochSecond + REQUEST_SECONDS,
                    )
                }
                "CANCEL" -> {
                    expect("REQUEST")
                    r.copy(phase = "DISABLED", username = "", desired = emptyMap())
                }
                "BIND" -> {
                    expect("REQUEST")
                    if (r.expires <= now.epochSecond) fail("version_conflict")
                    val chosen = key(value(body, "candidate"))
                    val previous = legacy()?.takeIf { it.uuid("observation_id") == chosen }
                    val candidate =
                        previous ?: sql.row(
                            "SELECT * FROM club_bot_observations WHERE observation_id=? " +
                                "AND manager_id=? AND creator_tg=? AND username<>'' FOR UPDATE",
                            chosen,
                            manager,
                            r.telegram,
                        ) ?: fail("version_conflict")
                    val bot = candidate.long("bot_id")
                    if (sql.row("SELECT 1 FROM club_bot_installations WHERE active_bot=?", bot) !=
                        null
                    ) {
                        fail("version_conflict")
                    }
                    r.copy(
                        phase = "PREPARING",
                        previousHook = pilotHook(bot),
                        bot = bot,
                        username = checkNotNull(candidate["username"]),
                        challenge = randomToken(),
                        since = now.epochSecond,
                    )
                }
                "SAVE" -> {
                    expect("CHECK", "PUBLIC")
                    if (!r.started) fail("version_conflict")
                    val field = field(value(body, "field"))
                    if (field.permission !in rights) fail("not_found")
                    if (r.pending != "") fail("version_conflict")
                    val text =
                        if (field == PilotField.AVATAR) {
                            storeImage(image ?: fail("validation_error"))
                        } else {
                            checked(field, value(body, "value"))
                        }
                    val desired = r.desired + (field.name to text)
                    val revalidate = field.remote && r.phase == "CHECK"
                    r.copy(
                        desired = desired,
                        verified =
                            if (field.remote) {
                                r.verified
                            } else {
                                r.verified +
                                    (field.name to text)
                            },
                        issue = "",
                        visited = if (revalidate) false else r.visited,
                        visitKey = if (revalidate) "" else r.visitKey,
                        visitIssuedAt = if (revalidate) 0 else r.visitIssuedAt,
                    )
                }
                "GRANT" -> {
                    expect("CHECK", "PUBLIC")
                    if (!r.started) fail("version_conflict")
                    val assignment = key(value(body, "assignment"))
                    val current = members().singleOrNull { it.uuid("id") == assignment } ?: fail("not_found")
                    if (current["version"] != value(body, "assignmentVersion")) fail("version_conflict")
                    val chosen = body["permissions"] as? JsonArray ?: fail("validation_error")
                    val permissions =
                        chosen
                            .map { item ->
                                ManagedBotPermission.entries.singleOrNull { JsonPrimitive(it.name) == item }
                                    ?: fail("validation_error")
                            }.toSet()
                    if (permissions.size != chosen.size) fail("validation_error")
                    sql.update(
                        "DELETE FROM club_bot_controls WHERE entry_id=? AND assignment_id=?",
                        key(r.entry),
                        assignment,
                    )
                    permissions.forEach {
                        sql.update(
                            "INSERT INTO club_bot_controls VALUES (?,?,?,?)",
                            key(r.entry),
                            assignment,
                            current.long("admission_epoch"),
                            it.name,
                        )
                    }
                    r
                }
                "PUBLISH" -> {
                    expect("CHECK")
                    val checked = r.visited && r.started && r.pending.isEmpty()
                    val continuous = control.monitors(r)
                    if (!publicationApproved && !continuous) fail("version_conflict")
                    if (!checked ||
                        !sql.available(r) ||
                        r.desired != r.verified
                    ) {
                        fail("version_conflict")
                    }
                    val at = now.epochSecond
                    if (!r.fresh(at, proofSeconds) || r.issue.isNotEmpty()) fail("version_conflict")
                    r.copy(
                        phase = "PUBLISHING",
                        issue = "",
                        continuity = r.continuity?.copy(requestedAt = at),
                    )
                }
                "PAUSE" -> {
                    expect("CHECK", "PUBLIC", "PREPARING", "PUBLISHING")
                    r.fenced("PAUSED")
                }
                "RECHECK" -> {
                    expect("PAUSED")
                    val bot = r.bot ?: fail("not_found")
                    val observation =
                        sql.row(
                            "SELECT creator_tg,username FROM club_bot_observations WHERE manager_id=? AND bot_id=?",
                            manager,
                            bot,
                        )
                    if (observation == null) {
                        val pilot = confirmedPilot() ?: fail("not_found")
                        if (pilot.long("bot_id") != bot || pilot["bound_club"] != r.club.toString()) fail("not_found")
                    } else if (observation.long("creator_tg") != r.telegram || observation["username"].isNullOrEmpty()
                    ) {
                        fail("not_found")
                    }
                    r.copy(
                        phase = "PREPARING",
                        entry = UUID.randomUUID().toString(),
                        username = observation?.get("username") ?: r.username,
                        challenge = randomToken(),
                        tokenTag = "",
                        since = now.epochSecond,
                        verified = emptyMap(),
                        issue = "",
                    )
                }
                "ROTATE" -> {
                    expect("CHECK", "PUBLIC")
                    val at = now.epochSecond
                    if (r.phase == "PUBLIC" && r.continuity != null) fail("version_conflict")
                    val currentProof = r.started && r.fresh(at, proofSeconds)
                    if (!currentProof || r.pending.isNotEmpty() || r.tokenTag.isEmpty()) {
                        fail("version_conflict")
                    }
                    val until = minOf(r.proofUntil, at + ROTATION_WINDOW)
                    val permit = RotationPermit(r.entry, at, r.proofAt, until, r.phase == "CHECK")
                    r.fenced("").copy(phase = "ROTATING", rotation = permit)
                }
                "DISCONNECT" -> {
                    expect("CHECK", "PUBLIC", "PREPARING", "PAUSED", "PUBLISHING", "ROTATING")
                    r
                        .fenced(
                            "",
                        ).copy(
                            phase = "DISABLED",
                            bot = null,
                            username = "",
                            desired = emptyMap(),
                            verified = emptyMap(),
                            tokenTag = "",
                        )
                }
                "SKIP_AVATAR" -> {
                    expect("CHECK", "PUBLIC", "PREPARING")
                    if (r.pending != "AVATAR" || r.issue.isEmpty()) fail("version_conflict")
                    r.copy(
                        desired = r.desired - "AVATAR",
                        verified = r.verified - "AVATAR",
                        pending = "",
                        issue = "",
                        retryAt = 0,
                    )
                }
                "RETRY" -> {
                    expect("CHECK", "PUBLIC", "PREPARING", "PUBLISHING", "ROTATING")
                    if (r.phase == "ROTATING" && r.pending.isNotEmpty()) fail("version_conflict")
                    if (now.epochSecond < r.retryAt || r.issue.isEmpty()) fail("version_conflict")
                    // A background menu write may precede every other field. Keep its claim until readback.
                    val reconcile =
                        r.pending == PilotField.OPEN_BUTTON.name || (r.continuity != null && r.pending == "OPEN")
                    r.copy(issue = "", retryAt = 0, pending = if (reconcile) r.pending else "")
                }
                else -> fail("validation_error")
            }
        }

        private fun field(name: String) =
            PilotField.entries.singleOrNull { it.name == name } ?: fail("validation_error")

        private fun checked(
            field: PilotField,
            text: String,
        ) = text.takeIf(field::accepts) ?: fail("validation_error")

        private fun storeImage(bytes: ByteArray): String {
            if (bytes.isEmpty() || bytes.size > MAX_IMAGE) fail("validation_error")
            val hash =
                java.util.HexFormat.of().formatHex(
                    java.security.MessageDigest
                        .getInstance("SHA-256")
                        .digest(bytes),
                )
            sql.cleanImages(record)
            if (sql.update(
                    "UPDATE club_bot_images SET touched_at=? WHERE club_id=? AND digest=?",
                    now,
                    record.club,
                    hash,
                ) ==
                0
            ) {
                val count = sql.row("SELECT COUNT(*) AS n FROM club_bot_images WHERE club_id=?", record.club)
                if (checkNotNull(count).long("n") >= MAX_IMAGES) fail("image_limit")
                sql.update("INSERT INTO club_bot_images VALUES (?,?,?,?)", record.club, hash, bytes, now)
            }
            return hash
        }
    }

    private fun OnboardingSql.cleanImages(state: ClubBotRecord) {
        update(
            "DELETE FROM club_bot_images WHERE club_id=? AND touched_at<? AND digest<>? AND digest<>?",
            state.club,
            clock.instant().minusSeconds(IMAGE_GRACE),
            state.desired["AVATAR"].orEmpty(),
            state.verified["AVATAR"].orEmpty(),
        )
    }

    suspend fun cleanImages() {
        for (club in clubs) tx { sql -> sql.read(club)?.let { sql.cleanImages(it) } }
    }

    private companion object {
        const val ORDER_WINDOW = 7 * 86400L
        const val MAX_IMAGES = 12L
        const val IMAGE_GRACE = 86400L
        const val MAX_IMAGE = 384 * 1024
    }
}

// Under the same client lock as PAUSE, DISCONNECT and the booking transaction.
internal fun OnboardingSql.checkGuestInstallation(
    actor: OnboardingActor,
    club: Long,
    client: Long,
    clock: Clock,
) {
    val row =
        row(
            "SELECT document FROM club_bot_installations WHERE club_id=? AND client_id=? AND entry_id=? FOR UPDATE",
            club,
            client,
            key(actor.connectionKey),
        ) ?: fail("not_found")
    val state = Json.decodeFromString<ClubBotRecord>(checkNotNull(row["document"]))
    val session = OnboardingSession(this, actor, null, null, clock)
    val now = clock.instant().epochSecond
    if (state.continuity != null && !state.controlValid(now)) {
        throw ProofBoundary(state.entry, state.fenced("MONITOR_GAP"))
    }
    val closed = state.continuity == null || state.phase != "PUBLIC"
    if (closed && state.started && !state.fresh(now, CLOSED_PROOF_SECONDS)) {
        throw ProofBoundary(state.entry, state.fenced("PROOF_EXPIRED"))
    }
    if (!state.canEnter(actor.telegramUserId) ||
        session.businessOwnerRef(client, club, state.owner) != state.ownership
    ) {
        fail("not_found")
    }
}
