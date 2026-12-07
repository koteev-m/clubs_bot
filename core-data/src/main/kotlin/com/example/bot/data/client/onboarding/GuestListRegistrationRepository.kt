package com.example.bot.data.client.onboarding

import com.example.bot.data.booking.core.lockBookingAdmission
import com.example.bot.data.client.assignments.PROMOTER_GUEST_LISTS
import com.example.bot.data.client.assignments.liveManagerDelegations
import com.example.bot.data.client.assignments.managerSources
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Clock
import java.util.UUID
import javax.sql.DataSource

class GuestListRegistrationRepository(
    private val source: DataSource,
    private val clock: Clock,
    private val dispatcher: CoroutineDispatcher = Dispatchers.IO,
) {
    suspend fun staff(
        actor: OnboardingActor,
        club: Long,
        listId: Long,
        change: JsonObject?,
        commandId: UUID?,
        tokenFor: (UUID) -> String,
    ): JsonObject =
        transaction(club) { scope ->
            val sql = scope.sql
            val actorId = sql.user(actor.telegramUserId)?.long("id") ?: fail("not_found")
            val session = OnboardingSession(sql, actor, actorId, null, clock)
            val list = scope.list(listId)
            if (list.long("owner_user_id") != actorId || !scope.creatorCanRegister(actor, actorId)) fail("not_found")
            session.requireBusinessIdentity()
            val current = scope.active(listId)
            val open =
                when (change?.string("action")) {
                    null -> current
                    "open" ->
                        scope.open(
                            list,
                            current,
                            change,
                            UUID.nameUUIDFromBytes(
                                "$club:$listId:$actorId:${commandId ?: fail("validation_error")}".toByteArray(),
                            ),
                            tokenFor,
                        )
                    "close" -> scope.close(current, change)
                    else -> fail("validation_error")
                }
            sql.requireWorkingIdentity(actor, clock.instant(), lock = change != null, afterLock = clock::instant)
            buildJsonObject {
                open?.let {
                    val id = UUID.fromString(it["id"])
                    val token = tokenFor(id)
                    put("id", id.toString())
                    if (invitationHash(token) == it["token_hash"]) put("token", token)
                    put("conditions", it["conditions"])
                }
            }
        }

    suspend fun preview(
        actor: OnboardingActor,
        club: Long,
        token: String,
    ): JsonObject =
        transaction(club) { scope ->
            val link = scope.link(token)
            val list = scope.list(link.long("list_id"))
            scope.requireOpen(actor, link, list)
            val user = scope.sql.user(actor.telegramUserId)?.long("id") ?: fail("not_found")
            val nightId = list.long("canonical_night_id")
            val previous = GuestInvitationAttribution(scope).winner(nightId, user)
            val guestSession = OnboardingSession(scope.sql, actor, user, null, clock)
            val clubRow = scope.sql.row("SELECT timezone FROM clubs WHERE id=?", club) ?: fail("not_found")
            val cabinet = GuestCabinetSession(guestSession, club, clubRow)
            buildJsonObject {
                val promoter =
                    scope.sql.row(
                        "SELECT display_name FROM users WHERE id=?",
                        list.long("owner_user_id"),
                    )
                put("club", scope.clubName)
                put("night", cabinet.showcaseNight(cabinet.night(nightId)))
                put(
                    "promoter",
                    promoter?.get("display_name")?.takeIf(String::isNotBlank)
                        ?: "Промоутер клуба",
                )
                put("conditions", link["conditions"])
                put("registered", previous != null)
            }
        }

    suspend fun confirm(
        actor: OnboardingActor,
        club: Long,
        token: String,
        rawName: String,
    ): JsonObject =
        transaction(club) { scope ->
            val link = scope.link(token)
            val list = scope.list(link.long("list_id"))
            val nightId = list.long("canonical_night_id")
            val user = scope.sql.user(actor.telegramUserId)?.long("id") ?: fail("not_found")
            val attribution = GuestInvitationAttribution(scope)
            val existing = attribution.winner(nightId, user)
            if (existing != null) {
                return@transaction GuestInvitationViews(scope).card(GuestInvitationViews(scope).byId(existing))
            }
            scope.requireOpen(actor, link, list)
            val name = promoterGuestName(rawName)
            if (name.split(' ').count { word -> word.any(Char::isLetter) } < 2) fail("validation_error")
            val entry = scope.addGuest(list, name, actor.telegramUserId)
            val body = GuestInvitationIssue(nightId, name, link["conditions"].orEmpty(), null, null, false)
            GuestInvitationOperations(scope, actor).issueForRegistration(list.long("owner_user_id"), user, body, entry)
        }

    private fun GuestInvitationScope.open(
        list: DbRow,
        current: DbRow?,
        change: JsonObject,
        id: UUID,
        tokenFor: (UUID) -> String,
    ): DbRow? {
        change.only(listOf("action", "conditions"))
        val listId = list.long("id")
        val conditions = change.text("conditions", 1000)
        val hash = invitationHash(conditions)
        val previous =
            sql.row(
                "SELECT conditions_hash FROM promoter_guest_registration_open_commands WHERE id=? AND list_id=?",
                id,
                listId,
            )
        if (previous != null) {
            if (previous["conditions_hash"] != hash) fail("idempotency_conflict")
            return current
        }
        requireNight(list)
        val link =
            current ?: run {
                val linkId = UUID.randomUUID()
                sql.update(
                    "INSERT INTO promoter_guest_registration_links(id,list_id,active_list_id,token_hash," +
                        "conditions,created_at) VALUES (?,?,?,?,?,?)",
                    linkId,
                    listId,
                    listId,
                    invitationHash(tokenFor(linkId)),
                    conditions,
                    now,
                )
                checkNotNull(active(listId))
            }
        sql.update(
            "INSERT INTO promoter_guest_registration_open_commands(id,list_id,conditions_hash,link_id) " +
                "VALUES (?,?,?,?)",
            id,
            listId,
            hash,
            UUID.fromString(link["id"]),
        )
        return link
    }

    private fun GuestInvitationScope.close(
        current: DbRow?,
        change: JsonObject,
    ): DbRow? {
        change.only(listOf("action", "id"))
        val requested = change.optionalUuid("id") ?: fail("validation_error")
        if (current == null) return null
        if (current["id"] != requested.toString()) fail("version_conflict")
        sql.update(
            "UPDATE promoter_guest_registration_links SET closed_at=?,active_list_id=NULL WHERE id=?",
            now,
            requested,
        )
        return null
    }

    private fun GuestInvitationScope.requireOpen(
        actor: OnboardingActor,
        link: DbRow,
        list: DbRow,
    ) {
        if (link["closed_at"] != null || !creatorCanRegister(actor, list.long("owner_user_id"))) fail("not_found")
        requireNight(list)
    }

    private fun GuestInvitationScope.requireNight(list: DbRow) {
        if (list["status"] != "ACTIVE") fail("not_found")
        val night = GuestInvitationViews(this).eligibleNight(list.long("canonical_night_id"))
        if (sql.verifiedLinkedCanonicalNight(club, list.long("event_id"), night["timezone"])?.id !=
            list.long("canonical_night_id")
        ) {
            fail("not_found")
        }
    }

    private fun GuestInvitationScope.creatorCanRegister(
        actor: OnboardingActor,
        creator: Long,
    ): Boolean {
        val session = OnboardingSession(sql, actor, null, null, clock)
        val assignment =
            session.managerSources(client, club, creator).singleOrNull { it["role_code"] == "PROMOTER" }
                ?: return false
        return session.liveManagerDelegations(assignment).any { it["permission_code"] == PROMOTER_GUEST_LISTS }
    }

    private fun GuestInvitationScope.list(id: Long): DbRow =
        sql.row(
            "SELECT l.* FROM guest_lists l JOIN club_operational_nights n ON n.club_id=l.club_id " +
                "AND n.id=l.canonical_night_id WHERE n.client_id=? AND l.club_id=? " +
                "AND l.id=? AND l.owner_type='PROMOTER'",
            client,
            club,
            id,
        ) ?: fail("not_found")

    private fun GuestInvitationScope.active(list: Long): DbRow? =
        sql.row("SELECT * FROM promoter_guest_registration_links WHERE active_list_id=?", list)

    private fun GuestInvitationScope.link(token: String): DbRow {
        if (!Regex("[0-9a-f]{32}").matches(token)) fail("not_found")
        return sql.row(
            "SELECT r.* FROM promoter_guest_registration_links r JOIN guest_lists l ON l.id=r.list_id " +
                "WHERE l.club_id=? AND r.token_hash=?",
            club,
            invitationHash(token),
        ) ?: fail("not_found")
    }

    private fun GuestInvitationScope.addGuest(
        list: DbRow,
        name: String,
        telegramId: Long,
    ): Long {
        val id = list.long("id")
        val size = sql.row("SELECT COUNT(*) AS size FROM guest_list_entries WHERE guest_list_id=?", id)
        if (checkNotNull(size).long("size") >= list.long("capacity")) fail("guest_list_full")
        val entry =
            sql.insert(
                "INSERT INTO guest_list_entries(guest_list_id,display_name,full_name,telegram_user_id,status," +
                    "created_at,updated_at) VALUES (?,?,?,?,'CONFIRMED',?,?)",
                id,
                name,
                name,
                telegramId,
                now,
                now,
            )
        sql.update("UPDATE guest_lists SET canonical_version=canonical_version+1,updated_at=? WHERE id=?", now, id)
        return entry
    }

    private suspend fun <T> transaction(
        club: Long,
        block: (GuestInvitationScope) -> T,
    ): T =
        withContext(dispatcher) {
            source.connection.use { connection ->
                connection.autoCommit = false
                try {
                    val sql = OnboardingSql(connection)
                    if (!sql.registrationAttributionPresent()) fail("not_found")
                    val client =
                        sql
                            .row("SELECT client_id FROM client_working_clubs WHERE club_id=?", club)
                            ?.long("client_id") ?: fail("not_found")
                    sql.row(
                        "SELECT id FROM clients WHERE id=? AND archived_at IS NULL AND is_active=TRUE FOR UPDATE",
                        client,
                    )
                        ?: fail("not_found")
                    if (!sql.lockBookingAdmission(club)) fail("not_found")
                    val name =
                        sql
                            .row(
                                "SELECT c.name FROM clubs c JOIN client_working_clubs w ON w.club_id=c.id " +
                                    "WHERE c.id=? AND w.client_id=? AND c.is_active=FALSE",
                                club,
                                client,
                            )?.get("name") ?: fail("not_found")
                    val result = block(GuestInvitationScope(sql, club, client, name, clock))
                    currentCoroutineContext().ensureActive()
                    connection.commit()
                    result
                } finally {
                    connection.rollback()
                }
            }
        }
}
