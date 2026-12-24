package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.activeManagerSourcesSql
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.UUID

internal data class ChannelAccess(
    val binding: DbRow,
    val proof: String,
    val owner: Boolean,
    val delegate: Boolean,
) {
    val key: String get() = checkNotNull(binding["binding_id"])
    val identity: VerifiedChannel get() = binding.channelIdentity()
    val chat: Long get() = binding.long("active_chat")
}

internal fun GuestNewsSession.channelScope(
    actor: OnboardingActor,
    club: Long,
): ChannelScope {
    val user = sql.user(actor.telegramUserId)?.long("id") ?: fail("not_found")
    sql.lockActor(user)
    val session = OnboardingSession(sql, actor, user, null, clock)
    val client = session.requireClubGrant(club)
    sql.requireWorkingIdentity(actor, now, lock = true, afterLock = clock::instant)
    val owner = session.registeredClubOwner(client, club) ?: fail("not_found")
    val ref = session.businessOwnerRef(client, club, owner) ?: fail("not_found")
    return ChannelScope(session, club, client, user, owner, ref)
}

private fun DbRow.channelSource() = listOf(this["id"], this["admission_epoch"], this["version"]).joinToString(":")

internal class ChannelScope(
    val session: OnboardingSession,
    val club: Long,
    val client: Long,
    val user: Long,
    val owner: Long,
    val ref: String,
) {
    val sql get() = session.sql
    val isOwner get() = owner == user
    private val assignments by lazy {
        sql
            .rows(
                "$activeManagerSourcesSql AND a.client_id=? AND a.club_id=? ORDER BY a.id",
                session.now,
                client,
                club,
            ).associateBy { it.channelSource() }
    }

    fun requireOwner() {
        if (!isOwner) fail("not_found")
    }

    fun bindings(): List<DbRow> =
        sql
            .rows(
                "SELECT * FROM club_channel_bindings WHERE client_id=? AND owner_id=? AND " +
                    "(origin_club=? OR network=TRUE) AND active_chat IS NOT NULL ORDER BY id",
                client,
                owner,
                club,
            ).filter { session.businessOwnerRef(client, it.long("origin_club"), owner) == it["owner_ref"] }

    fun access(key: String): ChannelAccess =
        visible(bindings().singleOrNull { it["binding_id"] == key } ?: fail("not_found")) ?: fail("not_found")

    fun visible(binding: DbRow): ChannelAccess? {
        if (isOwner) return ChannelAccess(binding, ref, true, false)
        return liveGrants(checkNotNull(binding["binding_id"])).firstOrNull { it.long("recipient") == user }?.let {
            ChannelAccess(binding, checkNotNull(it["grant_key"]), false, it.active("can_delegate"))
        }
    }

    private fun grants(key: String) =
        sql.rows(
            "SELECT * FROM club_channel_grants WHERE binding_id=? AND club_id=? ORDER BY grant_key",
            key,
            club,
        )

    private fun liveGrants(key: String): List<DbRow> {
        val active =
            grants(key).filter { row ->
                row["revoked_at"] == null && assignments[row["source_ref"]]?.get("user_id") == row["recipient"]
            }
        val direct =
            active.filter { row ->
                val role = assignments[row["source_ref"]]?.get("role_code")
                row.long("issuer") == owner &&
                    row["parent_key"] == null &&
                    (role == "CLUB_MANAGER" || (role == "NETWORK_MANAGER" && !row.active("can_delegate")))
            }
        return direct +
            active.filter { row ->
                !row.active("can_delegate") &&
                    assignments[row["source_ref"]]?.get("role_code") == "FLOOR_MANAGER" &&
                    direct.any {
                        it["grant_key"] == row["parent_key"] &&
                            it.active("can_delegate") &&
                            it["recipient"] == row["issuer"]
                    }
            }
    }

    private fun version(access: ChannelAccess) =
        digest(
            access.proof + grants(access.key).joinToString { it["grant_key"].orEmpty() + (it["revoked_at"] != null) },
        )

    private fun allows(
        access: ChannelAccess,
        row: DbRow,
    ): Boolean =
        row.long("user_id") != user &&
            row.long("user_id") != owner &&
            when (row["role_code"]) {
                "CLUB_MANAGER", "NETWORK_MANAGER" -> access.owner
                "FLOOR_MANAGER" -> access.delegate
                else -> false
            }

    fun permissions(access: ChannelAccess): JsonObject =
        buildJsonObject {
            if (!access.owner && !access.delegate) return@buildJsonObject
            val live = liveGrants(access.key)
            val names = ClubTaskAuthority(session, club)
            put("version", version(access))
            put(
                "people",
                JsonArray(
                    assignments.values.mapNotNull { row ->
                        val granted = live.singleOrNull { it["source_ref"] == row.channelSource() }
                        val editable =
                            allows(access, row) && (granted == null || access.owner || granted.long("issuer") == user)
                        if (!editable && !(access.owner && granted != null)) return@mapNotNull null
                        buildJsonObject {
                            put("name", names.name(row.long("user_id")))
                            put("source", row.channelSource())
                            put("role", row["role_code"])
                            put("canGrant", editable)
                            put("granted", granted != null)
                            put("delegation", granted?.active("can_delegate") == true)
                        }
                    },
                ),
            )
        }

    fun permission(
        access: ChannelAccess,
        body: JsonObject,
    ) {
        if (!access.owner && !access.delegate) fail("not_found")
        if (body.string("version") != version(access)) fail("version_conflict")
        val source = body.string("source") ?: fail("validation_error")
        val target = assignments[source] ?: fail("not_found")
        val old = liveGrants(access.key).singleOrNull { it["source_ref"] == source }
        val mode = body.string("mode")
        if (old != null) {
            if (!access.owner && old.long("issuer") != user) fail("not_found")
            sql.update(
                "UPDATE club_channel_grants SET revoked_at=? WHERE grant_key=? OR parent_key=?",
                session.now,
                old["grant_key"],
                old["grant_key"],
            )
        }
        if (mode == "OFF" && old != null) return
        if (mode == "DELEGATE" && target["role_code"] != "CLUB_MANAGER") fail("not_found")
        if (!allows(access, target) || mode !in setOf("POST", "DELEGATE")) fail("not_found")
        if (liveGrants(access.key).any { it["recipient"] == target["user_id"] }) fail("version_conflict")
        sql.update(
            "INSERT INTO club_channel_grants(grant_key,binding_id,club_id,source_ref,recipient,issuer," +
                "parent_key,can_delegate,granted_at) VALUES (?,?,?,?,?,?,?,?,?)",
            UUID.randomUUID().toString(),
            access.key,
            club,
            source,
            target.long("user_id"),
            user,
            access.proof.takeUnless { access.owner },
            mode == "DELEGATE",
            session.now,
        )
    }
}
