package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.sql.SQLException
import java.time.Instant
import java.util.UUID

data class VerifiedChannel(
    val title: String,
    val username: String?,
)

internal fun DbRow.channelIdentity() = VerifiedChannel(checkNotNull(this["title"]), this["channel_username"])

interface ChannelTelegram {
    suspend fun picker(
        owner: Long,
        request: Int,
    )

    suspend fun verifiedChannel(
        owner: Long,
        chat: Long,
    ): VerifiedChannel?

    suspend fun post(message: ChannelMessage): ChannelResult
}

data class ChannelMessage(
    val chat: Long,
    val text: String,
    val url: String,
    val photo: GuestHallPlan?,
)

sealed interface ChannelResult {
    data class Sent(
        val id: Long,
        val publishedAt: Instant,
    ) : ChannelResult

    data object Rejected : ChannelResult

    data object Unknown : ChannelResult
}

private const val REQUEST_SECONDS = 600L
private const val TITLE_LENGTH = 200
private const val PENDING =
    "SELECT * FROM club_channel_bindings WHERE owner_id=? AND expires_at>? " +
        "AND closed_at IS NULL AND connected_at IS NULL "

internal fun ChannelScope.request(
    network: Boolean,
    username: String,
): JsonObject {
    requireOwner()
    val existing = sql.row(PENDING + "AND origin_club=? AND owner_ref=?", user, session.now, club, ref)
    val id = existing?.get("binding_id") ?: UUID.randomUUID().toString()
    if (existing == null) {
        sql.update(
            "INSERT INTO club_channel_bindings(binding_id,client_id,origin_club,owner_id," +
                "owner_ref,network,expires_at)" +
                " VALUES (?,?,?,?,?,?,?)",
            id,
            client,
            club,
            owner,
            ref,
            network,
            session.now.plusSeconds(REQUEST_SECONDS),
        )
    } else if (existing.active("network") != network || existing["selected_chat"] != null) {
        fail("version_conflict")
    }
    return buildJsonObject { put("url", "https://t.me/$username?start=cp_$id") }
}

internal fun ChannelScope.selection(): DbRow? =
    if (isOwner) sql.row(PENDING + "AND origin_club=? AND owner_ref=?", owner, session.now, club, ref) else null

internal fun ChannelScope.close(
    key: String,
    cancel: Boolean,
) {
    requireOwner()
    if (cancel) {
        if (selection()?.get("binding_id") != key) fail("version_conflict")
    } else if (bindings().none { it["binding_id"] == key }) {
        fail("not_found")
    }
    val expected = if (cancel) "IS NULL" else "IS NOT NULL"
    val rows =
        sql.update(
            "UPDATE club_channel_bindings SET closed_at=?,active_chat=NULL " +
                "WHERE binding_id=? AND closed_at IS NULL AND connected_at $expected",
            session.now,
            key,
        )
    if (rows != 1) fail("version_conflict")
}

// Only a fresh owner selection in the same tenant can retire an invalidated connection.
// No previous channel grants or previews follow the channel to its new binding.
private fun ChannelScope.retireStale(chat: Long) {
    val previous =
        sql.row(
            "SELECT * FROM club_channel_bindings WHERE active_chat=? AND client_id=? AND owner_id=?",
            chat,
            client,
            owner,
        ) ?: return
    val origin = previous.long("origin_club")
    if (session.businessOwnerRef(client, origin, owner) == previous["owner_ref"]) fail("version_conflict")
    sql.update(
        "UPDATE club_channel_bindings SET closed_at=?,active_chat=NULL WHERE binding_id=? AND active_chat=?",
        session.now,
        previous["binding_id"],
        chat,
    )
}

private fun GuestNewsSession.intent(
    sender: Long,
    key: String?,
    request: Int?,
): DbRow? {
    val user = sql.user(sender)?.long("id") ?: return null
    val row =
        sql.row(
            PENDING + "AND selected_chat IS NULL AND " +
                if (request == null) "binding_id=?" else "id=?",
            user,
            now,
            request ?: key,
        )
    return row?.takeIf {
        val session = OnboardingSession(sql, OnboardingActor(sender, "platform"), user, null, clock)
        session.client(it.long("client_id"), lock = true)
        session.businessOwnerRef(it.long("client_id"), it.long("origin_club")) == it["owner_ref"] &&
            it.instant("expires_at") > now
    }
}

class ChannelConnections internal constructor(
    private val news: GuestClubNews,
    private val telegram: ChannelTelegram,
) {
    suspend fun start(
        sender: Long,
        key: String,
    ) {
        val request = news.transaction { intent(sender, key, null)?.long("id") } ?: return
        telegram.picker(sender, request.toInt())
    }

    // Only called by the authenticated private Telegram update handler. Selection never authorizes publication.
    suspend fun shared(
        sender: Long,
        request: Int,
        chat: Long,
    ) {
        if (chat >= 0 || news.transaction { intent(sender, null, request) } == null) return
        val channel =
            telegram.verifiedChannel(sender, chat)?.takeIf {
                it.title.isNotBlank() && it.title.length <= TITLE_LENGTH
            } ?: return
        news.transaction {
            if (intent(sender, null, request) != null) {
                sql.update(
                    "UPDATE club_channel_bindings SET selected_chat=?,title=?,channel_username=? " +
                        "WHERE id=? AND closed_at IS NULL AND selected_chat IS NULL AND expires_at>?",
                    chat,
                    channel.title,
                    channel.username,
                    request,
                    now,
                )
            }
        }
    }

    internal suspend fun connect(
        actor: OnboardingActor,
        club: Long,
        key: String,
    ) {
        val selected =
            news.transaction {
                channelScope(actor, club).selection()?.takeIf { it["binding_id"] == key && it["title"] != null }
                    ?: fail("not_found")
            }
        val chat = selected.long("selected_chat")
        if (telegram.verifiedChannel(actor.telegramUserId, chat) !=
            selected.channelIdentity()
        ) {
            fail("channel_unavailable")
        }
        try {
            news.transaction {
                val scope = channelScope(actor, club)
                if (scope.selection() != selected) fail("version_conflict")
                scope.retireStale(chat)
                val changed =
                    sql.update(
                        "UPDATE club_channel_bindings SET connected_at=?,active_chat=selected_chat " +
                            "WHERE binding_id=? AND expires_at>? AND connected_at IS NULL AND closed_at IS NULL",
                        now,
                        key,
                        now,
                    )
                if (changed != 1) fail("version_conflict")
            }
        } catch (error: SQLException) {
            if (error.sqlState != "23505") throw error
            fail("version_conflict")
        }
    }
}
