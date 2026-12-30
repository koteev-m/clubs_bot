package com.example.bot.data.client.onboarding

import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant
import java.util.UUID

private const val GROUP_SUFFIX = 8

/** A trusted private chat_shared result correlated with sender, request and club.
 * This inventory is never populated from a forwarded link or Mini App text. */
data class SharedClubGroup(
    val selection: String,
    val group: Long,
    val purpose: String,
    val validUntil: Instant,
)

@Serializable
data class ClubGroup(
    val id: Long,
    val name: String,
    val address: String?,
    val channel: Long?,
    val channelName: String?,
) {
    internal val stamp get() = digest(Json.encodeToString(this))

    internal fun display() =
        buildJsonObject {
            put("name", name)
            put("address", address?.let { "@$it" })
            put("mark", digest(id.toString()).take(GROUP_SUFFIX).uppercase())
            put("discussion", channel != null)
            put("channel", channelName)
            put("stamp", stamp)
        }
}

data class GroupCheck(
    val group: ClubGroup?,
    val reason: String?,
    internal val protectedChannel: Long? = null,
)

data class RegularMember(
    val tag: String?,
    val reason: String?,
)

enum class MutationReceipt { CONFIRMED, REFUSED, UNKNOWN }

/** No default installation, live transport or delivery fallback. */
interface LocalTitleGateway {
    fun selections(
        owner: Long,
        club: Long,
    ): List<SharedClubGroup>

    fun group(
        group: Long,
        owner: Long,
        staff: (Long) -> Boolean,
    ): GroupCheck

    fun participant(
        group: Long,
        user: Long,
    ): RegularMember

    /** Check stillAllowed just before dispatch. Only a refused handoff returns null.
     * Never wait for the remote response in a transaction. */
    fun dispatch(
        group: Long,
        user: Long,
        title: String,
        stillAllowed: () -> Boolean,
    ): TitleDispatch?
}

fun interface TitleDispatch {
    fun awaitReceipt(): MutationReceipt
}

internal fun DbRow.toTitleLink(): TitleLink =
    TitleLink(
        uuid("link_id"),
        long("club_id"),
        long("revision"),
        long("owner_id"),
        checkNotNull(get("owner_ref")),
        Json.decodeFromString(checkNotNull(get("audience"))),
        Json.decodeFromString(checkNotNull(get("policies"))),
        get("closed_at") == null,
    ).also { check(it.audience.id == long("group_id")) }

internal fun OnboardingSql.linkFor(club: Long): TitleLink? =
    row("SELECT * FROM season_community_links WHERE active_club=? AND realm='LOCAL'", club)?.toTitleLink()

internal fun OnboardingSql.titleLink(id: UUID): TitleLink? =
    row("SELECT * FROM season_community_links WHERE link_id=? AND realm='LOCAL'", id)?.toTitleLink()

internal fun OnboardingSql.ownerTelegram(link: TitleLink): Long? =
    row(
        "SELECT u.telegram_user_id,o.client_id,o.member_version FROM client_business_owners o " +
            "JOIN client_business_clubs b ON b.client_id=o.client_id AND b.user_id=o.user_id " +
            "JOIN client_memberships m ON m.client_id=o.client_id AND m.user_id=o.user_id " +
            "JOIN clients c ON c.id=m.client_id JOIN users u ON u.id=m.user_id " +
            "JOIN client_working_clubs w ON w.client_id=c.id AND w.club_id=b.club_id " +
            "WHERE b.club_id=? AND o.user_id=? AND m.is_active=TRUE AND o.member_version=m.version " +
            "AND c.is_active=TRUE AND c.archived_at IS NULL",
        link.club,
        link.owner,
    )?.takeIf {
        "business:${it["client_id"]}:${link.club}:${link.owner}:${it["member_version"]}" == link.ownerRef
    }?.long("telegram_user_id")

internal data class TitleCommandKey(
    val request: String,
    val command: String,
)

internal inline fun <reified T> titleKey(
    user: Long,
    club: Long,
    request: String,
    input: T,
): TitleCommandKey {
    if (request.toUuid() == null) fail("validation_error")
    return TitleCommandKey(digest("$user:$club:$request"), digest(Json.encodeToString(input)))
}

internal fun String.toUuid(): UUID? =
    try {
        UUID.fromString(this).takeIf { it.toString() == this }
    } catch (_: IllegalArgumentException) {
        null
    }

internal fun OnboardingSql.replayed(key: TitleCommandKey): Boolean {
    val record =
        row("SELECT command_digest FROM season_title_events WHERE request_digest=?", key.request) ?: return false
    if (record["command_digest"] != key.command) fail("version_conflict")
    return true
}

internal fun OnboardingSql.titleEvent(
    subject: TitleSubject,
    action: String,
    now: Instant,
    key: TitleCommandKey? = null,
) {
    val accepted = if (action == "show") consent(subject.link.id, subject.user) else null
    update(
        "INSERT INTO season_title_events(event_id,link_id,actor_id,revision,operation,recorded_at,request_digest," +
            "command_digest,agreed_title,agreed_until) VALUES(?,?,?,?,?,?,?,?,?,?)",
        UUID.randomUUID(),
        subject.link.id,
        subject.user,
        subject.revision,
        action,
        now,
        key?.request,
        key?.command,
        accepted?.get("title"),
        accepted?.instant("valid_until"),
    )
}

internal fun OnboardingSql.titleSubject(
    link: TitleLink,
    user: Long,
): TitleSubject =
    TitleSubject(
        link,
        user,
        consent(link.id, user)?.long("revision") ?: row(
            "SELECT revision FROM season_title_events WHERE link_id=? AND actor_id=? AND operation='hide' " +
                "ORDER BY revision DESC LIMIT 1",
            link.id,
            user,
        )?.long("revision") ?: 0L,
    )

internal fun OnboardingSql.consent(
    link: UUID,
    user: Long,
): DbRow? = row("SELECT * FROM season_title_consents WHERE link_id=? AND user_id=?", link, user)

internal fun OnboardingSql.pendingGroups(
    club: Long,
    user: Long? = null,
): List<JsonObject> {
    val who = if (user != null) " AND t.user_id=?" else ""
    return rowsWithArguments(
        "SELECT l.audience, l.link_id,COUNT(*) AS unsettled FROM season_community_links l " +
            "JOIN season_title_consents t ON t.link_id=l.link_id WHERE l.club_id=? AND l.realm='LOCAL' " +
            "AND l.closed_at IS NOT NULL AND t.state <> 'HIDDEN'$who GROUP BY l.audience,l.link_id",
        listOfNotNull(club, user),
    ).map { row ->
        buildJsonObject {
            put("group", Json.decodeFromString<ClubGroup>(checkNotNull(row["audience"])).display())
            put("pending", row.long("unsettled"))
        }
    }
}
