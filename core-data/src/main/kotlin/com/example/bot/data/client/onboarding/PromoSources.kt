package com.example.bot.data.client.onboarding

import com.example.bot.data.club.normalizeNameKey
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.UUID

/** New sources create ordinary canonical lists. Electronic admission still goes through V104. */
internal class PromoSources(
    private val desk: PromoDesk,
) {
    private val sql get() = desk.sql
    private val club get() = desk.club
    private val user get() = desk.user
    private val now get() = desk.now

    fun execute(
        body: JsonObject,
        action: String,
    ): Pair<String, Long?> {
        if (action != "revoke") return create(body, action)
        return revoke(body)
    }

    private fun revoke(body: JsonObject): Pair<String, Long?> {
        val id = body.id("list")
        owned(id)
        val active = sql.row("SELECT id FROM promoter_guest_registration_links WHERE active_list_id=?", id)
        if (active == null || active["id"] != body.string("linkId")) fail("version_conflict")
        sql.update(
            "UPDATE promoter_guest_registration_links SET active_list_id=NULL,closed_at=? WHERE active_list_id=?",
            now,
            id,
        )
        return "saved" to null
    }

    private fun create(
        body: JsonObject,
        action: String,
    ): Pair<String, Long?> {
        val night = desk.dates.night(body.id("night"))
        val id = night.long("id")
        val shared = body["shared"] == JsonPrimitive(true)
        val member = body.string("member")?.let { desk.member(body.id("member"), shared) }
        if (member == null && (!desk.personal || shared)) fail("not_found")
        val settings = if (member == null) desk.dates.window(night) else desk.dates.forTeam(id, member.long("team_id"))
        settings.requireOpen(now)
        sql.workingNightDeadline = settings.cutoff
        val addressed = body.string("recipient") != null
        val addressable = member != null && !shared && action == "source"
        if (addressed && !addressable) fail("validation_error")
        val recipient = if (addressed) sql.user(body.id("recipient"))?.long("id") ?: fail("not_found") else null
        if (recipient != null &&
            (recipient == user || GuestInvitationAttribution(desk.scope).winner(id, recipient) != null)
        ) {
            fail("invalid_transition")
        }
        if (recipient != null && sql.reserved(club, id, recipient, now) != null) fail("invalid_transition")
        val list = list(night, member, shared, addressed)
        val source = sql.promoSource(list)
        val left =
            if (source == null) {
                1000 -
                    checkNotNull(
                        sql.row("SELECT COUNT(*) AS n FROM guest_list_entries WHERE guest_list_id=?", list),
                    ).long("n")
            } else {
                sql.requireSourceOpen(source)
                source.long("quota") - sql.promoUsed(club, id, source.long("team_id"), now)
            }
        if (action == "manual") {
            if (shared) fail("validation_error")
            add(body, list, settings, left)
            return "saved" to null
        }
        if (left <= 0) fail("guest_list_full")
        val until = if (body.string("until") == null) settings.until else body.instantValue("until")
        if (until <= now || until <= night.instant("start_at") || until > settings.until) fail("validation_error")
        val active = sql.row("SELECT * FROM promoter_guest_registration_links WHERE active_list_id=?", list)
        if (active == null) {
            val link = UUID.randomUUID()
            sql.update(
                "INSERT INTO " +
                    "promoter_guest_registration_links(id,list_id,active_list_id,token_hash,conditions,created_at," +
                    "recipient_id,reserved_until,individual_until,captured_cutoff) VALUES (?,?,?,?,?,?,?,?,?,?)",
                link,
                list,
                list,
                invitationHash(desk.token(link)),
                settings.conditions,
                now,
                recipient,
                minOf(settings.cutoff, until).takeIf { addressed },
                until,
                settings.cutoff,
            )
        } else if (active["individual_until"] == null ||
            active.instant("individual_until") != until
        ) {
            fail("version_conflict")
        }
        return "source" to list
    }

    private fun owned(list: Long): DbRow {
        val row =
            sql.row(
                "SELECT * FROM guest_lists WHERE id=? AND club_id=? AND owner_user_id=? AND owner_type='PROMOTER'",
                list,
                club,
                user,
            ) ?: fail("not_found")
        val source = sql.promoSource(list)
        if (source == null) {
            if (!desk.personal) fail("not_found")
        } else {
            desk.member(source.long("member_id"), source.active("shared"))
        }
        return row
    }

    fun result(list: Long): JsonObject {
        val row = owned(list)
        val night = desk.dates.night(row.long("canonical_night_id"))
        val source = sql.promoSource(list)
        val settings =
            if (source ==
                null
            ) {
                desk.dates.window(night)
            } else {
                desk.dates.forTeam(night.long("id"), source.long("team_id"))
            }
        settings.requireOpen(now)
        if (source != null) sql.requireSourceOpen(source)
        val link =
            sql.row("SELECT * FROM promoter_guest_registration_links WHERE active_list_id=?", list) ?: fail("not_found")
        val token = desk.token(UUID.fromString(link["id"]))
        if (link["individual_until"] == null ||
            invitationHash(token) != link["token_hash"] ||
            link.instant("individual_until") <= now
        ) {
            fail("invalid_transition")
        }
        return buildJsonObject {
            put("token", token)
            put("linkId", link["id"])
            put("list", list.toString())
            put("named", link["recipient_id"] != null)
            put("club", desk.scope.clubName)
            val media = ShowcaseRecords(sql, ShowcaseScope(club, row.long("canonical_night_id")))
            val published = media.published()
            put("title", published?.title ?: night["title"])
            published?.poster?.let { poster ->
                media.assets()[poster.assetId]?.let { put("poster", it.view(media.scope.guestPath, poster)) }
            }
            put("start", night.instant("start_at").toString())
            put("timezone", night["timezone"])
            put("conditions", link["conditions"])
            put("until", link.instant("individual_until").toString())
            put("cutoff", settings.cutoff.toString())
            put(
                "author",
                source?.takeIf { it.active("shared") }?.get("label")
                    ?: sql.row("SELECT display_name FROM users WHERE id=?", user)?.get("display_name")
                    ?: "Промоутер клуба",
            )
        }
    }

    private fun list(
        night: DbRow,
        member: DbRow?,
        shared: Boolean,
        addressed: Boolean,
    ): Long {
        val id = night.long("id")
        if (!addressed) {
            val old =
                if (member == null) {
                    sql.row(
                        "SELECT id FROM guest_lists WHERE club_id=? AND canonical_night_id=? AND owner_user_id=? " +
                            "AND title=? AND status='ACTIVE'",
                        club,
                        id,
                        user,
                        "direct-$id-$user",
                    )
                } else {
                    sql.row(
                        "SELECT list_id AS id FROM promo_sources WHERE club_id=? AND night_id=? AND member_id=? " +
                            "AND shared=? AND addressed=FALSE",
                        club,
                        id,
                        member.long("id"),
                        shared,
                    )
                }
            if (old != null) return old.long("id")
        }
        val key = if (member == null) "direct-$id-$user" else "team-${UUID.randomUUID()}"
        val list =
            sql.insert(
                "INSERT INTO guest_lists(club_id,event_id,canonical_night_id,owner_type,owner_user_id," +
                    "promoter_id,title,canonical_title,capacity,status,created_at,updated_at) " +
                    "VALUES (?,?,?,'PROMOTER',?,?,?, ?,1000,'ACTIVE',?,?)",
                club,
                night.long("event_id"),
                id,
                user,
                user,
                key,
                member?.get("label") ?: "Мои гости",
                now,
                now,
            )
        if (member != null) {
            sql.update(
                "INSERT INTO promo_sources(list_id,club_id,night_id,team_id,member_id,shared,addressed) " +
                    "VALUES (?,?,?,?,?,?,?)",
                list,
                club,
                id,
                member.long("team_id"),
                member.long("id"),
                shared,
                addressed,
            )
        }
        return list
    }

    private fun add(
        body: JsonObject,
        list: Long,
        window: CollectionWindow,
        remaining: Long,
    ) {
        val batch = body["names"] as? JsonArray ?: fail("validation_error")
        if (batch.size !in 1..PROMO_BATCH_LIMIT) fail("validation_error")
        if (batch.size > remaining) fail("guest_list_full")
        val existing = sql.rows("SELECT full_name FROM guest_list_entries WHERE guest_list_id=?", list)
        if (existing.size + batch.size > 1000) fail("guest_list_full")
        val keys = existing.map { normalizeNameKey(checkNotNull(it["full_name"])) }.toMutableSet()
        batch.forEach {
            val name = promoterGuestName((it as? JsonPrimitive)?.takeIf { v -> v.isString }?.content.orEmpty())
            if (!keys.add(normalizeNameKey(name)) && body["allowDuplicates"] != JsonPrimitive(true)) {
                fail("guest_list_duplicate_names")
            }
            sql.update(
                "INSERT INTO guest_list_entries(guest_list_id,display_name,full_name,status,created_at,updated_at," +
                    "promo_until,promo_conditions) VALUES (?,?,?,'ADDED',?,?,?,?)",
                list,
                name,
                name,
                now,
                now,
                window.until,
                window.conditions,
            )
        }
        sql.update("UPDATE guest_lists SET canonical_version=canonical_version+1,updated_at=? WHERE id=?", now, list)
    }
}
