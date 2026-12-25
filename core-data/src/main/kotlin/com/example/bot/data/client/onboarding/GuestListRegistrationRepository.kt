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
    private val configuredOwnerId: Long? = null,
) {
    suspend fun promo(
        actor: OnboardingActor,
        club: Long,
        selected: Long?,
        command: UUID?,
        change: JsonObject?,
        token: (UUID) -> String,
    ): JsonObject =
        transaction(club) { scope ->
            if (!scope.sql.promoPresent || actor.connectionKey != "platform") fail("not_found")
            actor.requireFreshManagerIdentity(scope.now)
            val sensitive =
                change?.string("action") in setOf("editor", "batch", "connect", "replace", "sales", "disconnect")
            if (sensitive) actor.requireFreshTelegramAuthorization(scope.now)
            if (actor.telegramUserId == configuredOwnerId) fail("not_found")
            val action = change?.string("action")
            val user =
                if (action ==
                    "join"
                ) {
                    scope.provision(actor)
                } else {
                    scope.sql.user(actor.telegramUserId)?.long("id")
                }
            if (user == null && action != "resolve") fail("not_found")
            val session = OnboardingSession(scope.sql, actor, user, configuredOwnerId, clock)
            val desk = PromoDesk(session, scope, token)
            val result =
                if (change == null) {
                    PromoView(desk).view(selected)
                } else if (action == "resolve") {
                    val row =
                        PromoTeams(
                            desk,
                        ).pending(change.text("code", PROMO_CODE_LENGTH, true), includeActive = true)
                    buildJsonObject {
                        put("team", row["label"])
                        put("club", scope.clubName)
                        put("lead", row["leader_id"] == null)
                        put("joined", row["user_id"] != null)
                    }
                } else if (action == "prepare") {
                    PromoSources(desk).result(change.id("list")).also {
                        if (it.string("linkId") != change.string("linkId")) fail("version_conflict")
                    }
                } else {
                    desk.mutate(change, command ?: fail("validation_error"))
                }
            scope.sql.requireWorkingIdentity(actor, scope.now, lock = change != null, afterLock = clock::instant)
            if (sensitive) actor.requireFreshTelegramAuthorization(scope.now)
            scope.sql.invitationDeadline?.let { if (scope.now >= it) fail("invalid_transition") }
            result
        }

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
            if (sql.promoSource(listId) != null) fail("not_found")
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
            val user = scope.sql.user(actor.telegramUserId)?.long("id") ?: fail("not_found")
            val nightId = list.long("canonical_night_id")
            val previous = GuestInvitationAttribution(scope).winner(nightId, user)
            scope.recipient(link, user)
            val source = scope.sql.promoSource(list.long("id"))
            if (previous == null) scope.requireOpen(actor, link, list)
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
                    source?.takeIf { it.active("shared") }?.get("label")
                        ?: promoter?.get("display_name")?.takeIf(String::isNotBlank)
                        ?: "Промоутер клуба",
                )
                if (previous == null) {
                    put("conditions", link["conditions"])
                } else {
                    val views = GuestInvitationViews(scope)
                    val original = views.byId(previous)
                    put("conditions", original["conditions"])
                    put("status", views.state(original))
                }
                put("registered", previous != null)
                if (scope.sql.promoPresent && previous == null) {
                    val settings = scope.terms(nightId, source)
                    put(
                        "cutoff",
                        (link["reserved_until"]?.let { link.instant("reserved_until") } ?: settings.cutoff).toString(),
                    )
                    put("until", scope.entryDeadline(link, settings).toString())
                    put("addressed", link["recipient_id"] != null)
                    put("full", scope.full(source, link, nightId, user))
                }
            }
        }

    /** A reservation by this account in this team will be consumed by its first confirmation. */
    private fun GuestInvitationScope.full(
        source: DbRow?,
        link: DbRow,
        night: Long,
        user: Long,
    ): Boolean {
        if (source == null || link["recipient_id"] != null) return false
        val team = source.long("team_id")
        val held = sql.reserved(club, night, user, now)?.long("team_id") == team
        return !held && sql.promoUsed(club, night, team, now) >= source.long("quota")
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
            scope.recipient(link, user)
            val attribution = GuestInvitationAttribution(scope)
            val existing = attribution.winner(nightId, user)
            if (existing != null) {
                return@transaction GuestInvitationViews(scope).card(GuestInvitationViews(scope).byId(existing))
            }
            scope.requireOpen(actor, link, list)
            val name = promoterGuestName(rawName)
            if (name.split(' ').count { word -> word.any(Char::isLetter) } < 2) fail("validation_error")
            val source = scope.sql.promoSource(list.long("id"))
            if (scope.full(source, link, nightId, user)) fail("guest_list_full")
            val until =
                if (scope.sql.promoPresent) {
                    val window = scope.terms(nightId, source)
                    scope.sql.workingNightDeadline = minOf(window.cutoff, scope.entryDeadline(link, window))
                    scope.entryDeadline(link, window)
                } else {
                    null
                }
            if (link["reserved_until"] != null) {
                scope.sql.workingNightDeadline =
                    minOf(link.instant("reserved_until"), checkNotNull(scope.sql.workingNightDeadline))
                scope.sql.update(
                    "UPDATE promoter_guest_registration_links SET active_list_id=NULL,closed_at=? WHERE id=?",
                    scope.now,
                    UUID.fromString(link["id"]),
                )
            }
            val entry = scope.addGuest(list, name, actor.telegramUserId)
            val body = GuestInvitationIssue(nightId, name, link["conditions"].orEmpty(), until, null, false)
            GuestInvitationOperations(scope, actor).issueForRegistration(
                list.long("owner_user_id"),
                user,
                body,
                entry,
                source?.active("shared") == true,
            )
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
        sql.collectionDeadline(club, list.long("canonical_night_id"), now)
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

    private fun GuestInvitationScope.recipient(
        link: DbRow,
        user: Long,
    ) {
        if (link["recipient_id"] != null && link.long("recipient_id") != user) fail("not_found")
    }

    private fun GuestInvitationScope.terms(
        id: Long,
        source: DbRow?,
    ): CollectionWindow {
        val dates = PromoDates(sql, club)
        return if (source == null) dates.current(id) else dates.forTeam(id, source.long("team_id"))
    }

    private fun GuestInvitationScope.entryDeadline(
        link: DbRow,
        window: CollectionWindow,
    ) = link["individual_until"]?.let { minOf(window.until, link.instant("individual_until")) } ?: window.until

    private fun GuestInvitationScope.requireOpen(
        actor: OnboardingActor,
        link: DbRow,
        list: DbRow,
    ) {
        if (link["closed_at"] != null) fail("not_found")
        val source = sql.promoSource(list.long("id"))
        if (source == null) {
            if (!creatorCanRegister(actor, list.long("owner_user_id"))) fail("not_found")
        } else {
            sql.requireSourceOpen(source)
        }
        requireNight(list)
        if (sql.promoPresent) {
            val settings = terms(list.long("canonical_night_id"), source)
            if (!settings.enabled ||
                now >= settings.cutoff ||
                now >= entryDeadline(link, settings)
            ) {
                fail("invalid_transition")
            }
            if (link["reserved_until"] != null && now >= link.instant("reserved_until")) fail("invalid_transition")
        }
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
                    sql.workingNightDeadline?.let { if (clock.instant() >= it) fail("invalid_transition") }
                    connection.commit()
                    result
                } finally {
                    connection.rollback()
                }
            }
        }
}
