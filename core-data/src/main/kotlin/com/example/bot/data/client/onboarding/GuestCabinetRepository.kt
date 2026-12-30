package com.example.bot.data.client.onboarding

import com.example.bot.data.booking.core.lockBookingAdmission
import com.example.bot.data.privacy.PhoneCipher
import com.example.bot.policy.CabinetBookingRules
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.sql.Connection
import java.time.Clock
import java.time.Instant
import java.util.UUID
import javax.sql.DataSource

class GuestCabinetRepository(
    private val dataSource: DataSource,
    private val publishedClubId: Long?,
    private val clock: Clock = Clock.systemUTC(),
    private val phoneCipher: PhoneCipher,
    private val dispatcher: CoroutineDispatcher = Dispatchers.IO,
    private val allowedTelegramIds: Set<Long>? = null,
    private val publication: GuestPublication = GuestPublication(setOfNotNull(publishedClubId), allowedTelegramIds),
    sharing: SeasonSharing? = null,
    private val devices: SeasonDevices = SeasonDevices(),
    private val community: SeasonCommunity? = null,
) {
    val rewards = GuestRewards(dataSource, publication, clock, dispatcher)
    val seasons =
        GuestSeasons(sharing, clock) { actor, club ->
            inClub(actor, club, expireBookings = false) {
                val view =
                    SeasonStore(sql, club, now, devices).read(userId).copy(
                        rewards =
                            sql.rewardsPresent &&
                                sql.row(
                                    "SELECT 1 FROM reward_offers WHERE club_id=? AND state<>'DRAFT' LIMIT 1",
                                    club,
                                ) != null,
                    )
                if (community == null) {
                    view
                } else {
                    view.copy(
                        community = sql.linkFor(club) != null || sql.pendingGroups(club, userId).isNotEmpty(),
                    )
                }
            }
        }
    val claims =
        GuestClaims { actor, club, input ->
            inClub(actor, club, expireBookings = false) {
                SeasonClaims(this, devices, clock).answer(input)
            }
        }

    val showcase = GuestShowcaseAccess(dataSource, publication, clock, dispatcher)
    val photoReports = PhotoReports(dataSource, publication, clock, dispatcher)
    val chat = GuestChatRead(dataSource, publication, clock, dispatcher)

    fun requireGuestAccess(actor: OnboardingActor) {
        if (!publication.accepts(actor)) fail("not_found")
    }

    suspend fun entry(
        actor: OnboardingActor,
        network: Long?,
        bound: Long? = null,
    ): JsonObject {
        requireGuestAccess(actor)
        if (network != null && !publication.allowsClient(network)) fail("not_found")
        val scope =
            if (bound == null) {
                publication
            } else {
                publication.copy(
                    publishedClubIds = publication.clubIds.intersect(setOf(bound)),
                )
            }
        val clubs =
            withContext(dispatcher) {
                dataSource.connection.use { OnboardingSql(it).publishedGuestClubs(scope, network) }
            }
        return buildJsonObject {
            if (bound != null) {
                if (clubs.singleOrNull()?.long("id") != bound) fail("not_found")
                put("managedClubId", bound.toString())
            }
            if (network != null && bound == null && clubs.isNotEmpty()) {
                clubs.first()["network_name"]?.let { put("networkName", it) }
            }
            put("canBrowseCatalogue", bound == null && publication.clientId == null)
            put(
                "clubs",
                JsonArray(
                    clubs.map { row ->
                        buildJsonObject {
                            put("id", row["id"])
                            put("name", row["name"])
                            put("address", row.guestAddress())
                        }
                    },
                ),
            )
        }
    }

    // Staff support has separate scoped permissions in the support routes.
    suspend fun supportScope(
        actor: OnboardingActor,
        requestedClub: Long? = null,
    ): GuestSupportScope =
        inClub(
            actor,
            requestedClub,
            staff = true,
        ) { GuestSupportScope(clubId, checkNotNull(club["name"]), supportReady()) }

    suspend fun requirePublishedClub(
        actor: OnboardingActor,
        club: Long,
    ) {
        inClub(actor, club) { Unit }
    }

    suspend fun visits(
        actor: OnboardingActor,
        club: Long,
        before: Long?,
    ): JsonObject = inClub(actor, club) { GuestVisitHistory(this).read(before) }

    suspend fun loyalty(
        actor: OnboardingActor,
        club: Long,
    ): JsonObject = inClub(actor, club) { GuestVisitHistory(this).loyalty() }

    suspend fun home(
        actor: OnboardingActor,
        requestedClub: Long?,
    ): JsonObject =
        inClub(actor, requestedClub) {
            val bookings = bookingViews()
            buildJsonObject {
                put("clubId", clubId.toString())
                put("name", club.getValue("name"))
                put("description", club["description"]?.takeIf(String::isNotBlank))
                val address =
                    sql.row(
                        "SELECT city,address,unit FROM client_direct_club_profiles WHERE club_id=?",
                        clubId,
                    )
                put("address", address?.guestAddress())
                put("timezone", timezone)
                put("guestName", actor.displayName)
                put("username", actor.username)
                put("guestId", userId.toString())
                put("holdMinutes", rules.holdMinutes ?: DEFAULT_GUEST_HOLD_MINUTES)
                put("retentionMinutes", rules.retentionMinutes)
                put("paymentMode", "NONE")
                put("supportReady", supportReady())
                if (SeasonStore(sql, clubId, now).enabled()) {
                    put("passportAvailable", true)
                    if (sql.rewardsPresent &&
                        sql.row(
                            "SELECT 1 FROM reward_offers WHERE club_id=? AND state<>'DRAFT' LIMIT 1",
                            clubId,
                        ) != null
                    ) {
                        put("rewardsAvailable", true)
                    }
                }
                put("loyaltyAvailable", GuestVisitHistory(this@inClub).loyaltyAvailable())
                ShowcaseRecords(sql, ShowcaseScope(clubId)).clubView()?.let { put("media", it) }
                put("nights", JsonArray(nightViews()))
                put("bookings", JsonArray(bookings))
            }
        }

    suspend fun floor(
        actor: OnboardingActor,
        clubId: Long,
        nightId: Long,
    ): JsonObject =
        inClub(actor, clubId) {
            val night = night(nightId)
            buildJsonObject {
                put("night", showcaseNight(night))
                put("halls", JsonArray(halls(night)))
            }
        }

    suspend fun plan(
        actor: OnboardingActor,
        clubId: Long,
        hallId: Long,
        revision: Long,
        sha256: String,
    ): GuestHallPlan =
        inClub(actor, clubId) {
            sql.connection
                .prepareStatement(
                    "SELECT p.bytes,p.content_type FROM hall_plans p JOIN halls h ON h.id=p.hall_id " +
                        "WHERE h.club_id=? AND h.id=? AND h.is_active=TRUE AND h.layout_revision=? AND p.sha256=?",
                ).use { statement ->
                    listOf(clubId, hallId, revision, sha256).forEachIndexed { index, value ->
                        statement.setObject(index + 1, value)
                    }
                    statement.executeQuery().use { rows ->
                        if (!rows.next()) fail("not_found")
                        val type = rows.getString("content_type")
                        if (type !in setOf("image/png", "image/jpeg")) fail("not_found")
                        GuestHallPlan(type, rows.getBytes("bytes"))
                    }
                }
        }

    suspend fun hold(
        actor: OnboardingActor,
        clubId: Long,
        nightId: Long,
        tableId: Long,
        key: UUID,
    ): JsonObject = inClub(actor, clubId) { GuestCheckout(this, phoneCipher).hold(nightId, tableId, key) }

    suspend fun confirm(
        actor: OnboardingActor,
        clubId: Long,
        request: GuestConfirmation,
        key: UUID,
    ): JsonObject = inClub(actor, clubId) { GuestCheckout(this, phoneCipher).confirm(request, key) }

    suspend fun confirmed(
        actor: OnboardingActor,
        clubId: Long,
        key: UUID,
    ): JsonObject = inClub(actor, clubId) { GuestCheckout(this, phoneCipher).confirmed(key) }

    suspend fun release(
        actor: OnboardingActor,
        clubId: Long,
        holdId: UUID,
    ) = inClub(actor, clubId) { GuestCheckout(this, phoneCipher).release(holdId) }

    suspend fun cancel(
        actor: OnboardingActor,
        clubId: Long,
        bookingId: UUID,
    ): JsonObject = inClub(actor, clubId) { cancelBooking(bookingId) }

    val titles = GuestTitles()

    /** Restrict the title adapter to signed visits in this installation. Every
     * transaction obtains a fresh scope. No database lock spans Telegram I/O. */
    inner class GuestTitles internal constructor() {
        suspend operator fun invoke(
            actor: OnboardingActor,
            club: Long,
            input: TitleChoice? = null,
        ): JsonObject = (community ?: fail("not_found")).guest(actor, club, input, this)

        internal suspend fun <T> visit(
            actor: OnboardingActor,
            club: Long,
            block: CommunityGuest.() -> T,
        ): T = inClub(actor, club, expireBookings = false) { CommunityGuest(this).block() }
    }

    private suspend fun <T> inClub(
        actor: OnboardingActor,
        requestedClub: Long?,
        staff: Boolean = false,
        expireBookings: Boolean = true,
        block: GuestCabinetSession.() -> T,
    ): T =
        withContext(dispatcher) {
            if (!staff) requireGuestAccess(actor)
            val clubId = requestedClub ?: publication.clubIds.singleOrNull() ?: fail("not_found")
            if (clubId !in publication.clubIds) fail("not_found")
            dataSource.connection.use { connection ->
                connection.autoCommit = false
                connection.transactionIsolation = Connection.TRANSACTION_READ_COMMITTED
                val sql = OnboardingSql(connection)
                try {
                    val clientId =
                        sql
                            .row("SELECT client_id FROM client_working_clubs WHERE club_id=?", clubId)
                            ?.long("client_id") ?: fail("not_found")
                    if (!publication.allowsClient(clientId)) fail("not_found")
                    val userId = if (!staff || publication.accepts(actor)) sql.provision(actor) else null
                    sql.row(
                        "SELECT id FROM clients WHERE id=? AND is_active=TRUE AND archived_at IS NULL" +
                            sql.updateLock(),
                        clientId,
                    ) ?: fail("not_found")
                    if (!staff && actor.connectionKey != "platform") {
                        sql.checkGuestInstallation(actor, clubId, clientId, clock)
                    }
                    if (!sql.lockBookingAdmission(clubId)) fail("not_found")
                    val club =
                        sql.row(
                            "SELECT c.* FROM clubs c JOIN client_working_clubs w ON w.club_id=c.id " +
                                "WHERE c.id=? AND c.is_active=FALSE AND w.client_id=?" + sql.updateLock(),
                            clubId,
                            clientId,
                        ) ?: fail("not_found")
                    val scope = GuestCabinetSession(OnboardingSession(sql, actor, userId, null, clock), clubId, club)
                    if (!staff && expireBookings) scope.session.expireLockedClubBookings(clubId, club["timezone"])
                    val result = scope.block()
                    currentCoroutineContext().ensureActive()
                    scope.deadline?.let { if (clock.instant() >= it) fail("hold_expired") }
                    connection.commit()
                    result
                } catch (expired: ProofBoundary) {
                    // Roll back provisioning and the guest operation before committing the fence alone.
                    connection.rollback()
                    expired.persist(sql, clock)
                    connection.commit()
                    fail("not_found")
                } finally {
                    // On a failed command this cancels all writes, including receipt and identity provisioning.
                    connection.rollback()
                }
            }
        }
}

private fun DbRow.guestAddress(): String? =
    listOfNotNull(this["city"], this["address"], this["unit"]).filter(String::isNotBlank).joinToString(", ").ifEmpty {
        null
    }

data class GuestSupportScope(
    val clubId: Long,
    val clubName: String,
    val canCreate: Boolean,
)

class GuestHallPlan(
    val contentType: String,
    val bytes: ByteArray,
)

data class GuestConfirmation(
    val nightId: Long,
    val holdId: UUID,
    val guests: Int,
    val arrivalAt: Instant,
    val phone: String?,
    val depositVersion: String,
    val expectedDepositMinor: Long,
)

internal const val DEFAULT_GUEST_HOLD_MINUTES = 5
internal const val MAX_GUEST_BOOKING_PARTY = 50

internal class GuestCabinetSession(
    val session: OnboardingSession,
    val clubId: Long,
    val club: DbRow,
) {
    val sql get() = session.sql
    val userId get() = checkNotNull(session.userId)
    val now get() = session.now
    var deadline: Instant? = null
    val timezone: String get() = checkNotNull(club["timezone"])
    val rules: CabinetBookingRules by lazy {
        val row =
            sql.row(
                "SELECT cutoff_minutes,hold_minutes,retention_minutes FROM client_club_booking_rules WHERE club_id=?",
                clubId,
            )
        row?.let {
            CabinetBookingRules(
                cutoffMinutes = it.long("cutoff_minutes").toInt(),
                holdMinutes = it["hold_minutes"]?.toInt(),
                retentionMinutes = it.long("retention_minutes").toInt(),
            )
        } ?: CabinetBookingRules()
    }

    fun supportReady(): Boolean = sql.supportAccessPresent() && sql.hasSupportTeam(clubId, now)

    fun night(
        id: Long,
        lockEvent: Boolean = true,
    ): GuestNight =
        sql
            .row(NIGHTS + " AND n.id=?", clubId, timezone, id)
            ?.let { verifiedNight(it, lockEvent) } ?: fail("not_found")

    fun nightViews(): List<JsonObject> =
        sql
            .rows(NIGHTS + " AND n.end_at>? ORDER BY n.start_at", clubId, timezone, now)
            .asSequence()
            .mapNotNull { verifiedNight(it, lockEvent = true) }
            .filter { it.cutoffAt > now && halls(it).any { hall -> hall.hasAvailableTables() } }
            .take(HOME_NIGHT_LIMIT)
            .map(::showcaseNight)
            .toList()

    fun showcaseNight(night: GuestNight): JsonObject {
        val original = night.view()
        val records = ShowcaseRecords(sql, ShowcaseScope(clubId, night.id))
        val content = (if (night.end > now) records.published() else null) ?: return original
        return buildJsonObject {
            original.forEach { (key, value) -> put(key, value) }
            content.title?.let { put("title", it) }
            content.description?.let { put("description", it) }
            content.poster?.let { poster ->
                records.assets()[poster.assetId]?.let { put("poster", it.view(records.scope.guestPath, poster)) }
            }
        }
    }

    private fun verifiedNight(
        row: DbRow,
        lockEvent: Boolean,
    ): GuestNight? {
        val eventId = row.long("event_id")
        val night =
            sql
                .verifiedLinkedCanonicalNight(clubId, eventId, timezone, lockEvent)
                ?.takeIf { it.id == row.long("id") } ?: return null
        return GuestNight(
            ClubWorkingNight(session, clubId, eventId, night),
            checkNotNull(row["business_date"]),
            timezone,
            row["title"],
            night.end.minusSeconds(rules.cutoffMinutes * 60L),
        )
    }

    private companion object {
        const val HOME_NIGHT_LIMIT = 14
        const val NIGHTS =
            "SELECT n.id,n.business_date,e.id AS event_id,e.title FROM club_operational_nights n " +
                "JOIN canonical_night_event_links l ON l.club_id=n.club_id AND l.canonical_night_id=n.id " +
                "JOIN events e ON e.club_id=n.club_id AND e.id=l.event_id " +
                "JOIN client_working_night_events w ON w.club_id=n.club_id AND w.night_id=n.id AND w.event_id=e.id " +
                "WHERE n.club_id=? AND n.timezone=? AND n.status='SCHEDULED'"
    }
}

internal data class GuestNight(
    val working: ClubWorkingNight,
    val businessDate: String,
    val timezone: String,
    val title: String?,
    val cutoffAt: Instant,
) {
    val id get() = working.night.id
    val start get() = working.night.legacyStart
    val end get() = working.night.end

    fun view(): JsonObject =
        buildJsonObject {
            put("id", id.toString())
            put("businessDate", businessDate)
            put("timezone", timezone)
            put("title", title)
            put("startsAt", start.toString())
            put("endsAt", end.toString())
            put("cutoffAt", cutoffAt.toString())
        }
}
