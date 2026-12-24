package com.example.bot.data.client.onboarding

import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.security.MessageDigest
import java.text.Normalizer
import java.util.Base64
import java.util.UUID

private const val MAX_CAPTION = 1024
private const val MAX_INTRO = 600

private fun GuestHallPlan.checksum() =
    MessageDigest
        .getInstance("SHA-256")
        .digest(bytes)
        .joinToString("") { "%02x".format(it) }

private const val VALIDITY = 600L
private const val UNCERTAIN_AFTER = 120L

private fun JsonObject.required(field: String) = string(field) ?: fail("validation_error")

private fun GuestNewsSession.publicClub(scope: ChannelScope): DbRow? =
    club(scope.club)?.takeIf { publication.allowedTelegramIds == null && it.long("client_id") == scope.client }

private fun ChannelScope.receipt(post: DbRow) =
    buildJsonObject {
        put("id", post["post_id"])
        put("text", post["body"])
        val confirmed = post.instant("confirmed_at")
        val abandoned = post["stage"] == "SENDING" && session.now >= confirmed.plusSeconds(UNCERTAIN_AFTER)
        put("stage", if (abandoned) "UNKNOWN" else post["stage"])
        put("author", post["author_name"])
        put("timezone", post["timezone"])
        put("at", if (post["published_at"] != null) post.instant("published_at").toString() else confirmed.toString())
    }

private fun ChannelScope.view(access: ChannelAccess) =
    buildJsonObject {
        put("key", access.key)
        put("title", access.identity.title)
        put("username", access.identity.username)
        put("network", access.binding.active("network"))
        put("access", permissions(access))
        val rows =
            sql.rows(
                "SELECT * FROM club_channel_posts WHERE binding_id=? AND club_id=? AND confirmed_at IS NOT NULL " +
                    "ORDER BY confirmed_at DESC LIMIT 20",
                access.key,
                club,
            )
        put("history", JsonArray(rows.map { receipt(it) }))
    }

private data class Announcement(
    val text: String,
    val url: String,
    val poster: String?,
    val fingerprint: String,
    val timezone: String,
)

private fun GuestNewsSession.announcement(
    scope: ChannelScope,
    night: Long,
    intro: String,
    username: String,
): Announcement {
    val club = publicClub(scope) ?: fail("not_found")
    val item = GuestNewsContent(sql, club, now).find(GuestNewsTopic.EVENTS, night.toString()) ?: fail("not_found")
    val name = checkNotNull(club["name"])
    if (intro.length > MAX_INTRO) fail("validation_error")
    val lead = if (intro.isEmpty()) "" else "$intro\n\n"
    val text = lead + item.text(name, GuestNewsTopic.EVENTS)
    if (text.length > MAX_CAPTION) fail("validation_error")
    listOf(intro, name, item.title).forEach(::validatePublicText)
    val poster = ShowcaseRecords(sql, ShowcaseScope(scope.club, night)).published()?.poster?.assetId
    val url = "https://t.me/$username?startapp=gc_${scope.club}_e_$night"
    return Announcement(text, url, poster, digest(item.fingerprint(name) + text + url), checkNotNull(club["timezone"]))
}

private val privateDetails =
    Regex("""@|://|(?:\p{Nd}[ ().+/\-]*){7}|(?:t\.me|telegram\.me)/""", RegexOption.IGNORE_CASE)

private val forbiddenCharacters = Regex("""[\p{Cc}&&[^\n]]|[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]""")
private val links = Regex("""(?i)(?:[a-z][a-z0-9+.-]*:/{1,2}|[\p{L}\d-]+[.。][\p{L}]{2,}\b)""")
private val internalDetails =
    Regex(
        """(?:служебн(?:ая|ое|ые)|для сотрудников|список гостей|код брони|номер брони|staff[ -]only)""",
        RegexOption.IGNORE_CASE,
    )

private val separators = Regex("""[\s\p{Z}]+""")
private val typography = Regex("""[\p{Pd}\u2212]""")
private val formatting = Regex("""\p{Cf}""")

// Screen the same representation for typed and imported copy. Publish the exact approved spelling.
private fun validatePublicText(value: String) {
    if (forbiddenCharacters.containsMatchIn(value)) fail("validation_error")
    val normalized =
        Normalizer
            .normalize(value, Normalizer.Form.NFKC)
            .replace(formatting, "")
            .replace(separators, " ")
            .replace(typography, "-")
    if (listOf(privateDetails, links, internalDetails).any { it.containsMatchIn(normalized) }) fail("validation_error")
}

private fun JsonObject.intro(): String {
    val style = required("style")
    val fields = setOf("action", "key", "night", "style")
    only(if (style == "CUSTOM") fields + "text" else fields)
    return when (style) {
        "BRIEF" -> ""
        "INVITE" -> "Приглашаем на вечеринку!"
        "DANCE" -> "Встречаемся на танцполе!"
        "CUSTOM" -> text("text", MAX_INTRO, required = true).replace("\r\n", "\n")
        else -> fail("validation_error")
    }
}

private fun ChannelScope.photo(
    night: Long,
    id: String,
    variant: ShowcaseVariant,
) = ShowcaseRecords(sql, ShowcaseScope(club, night)).bytes(id, variant)

private data class Dispatch(
    val id: String,
    val message: ChannelMessage,
)

class ChannelPosts(
    private val news: GuestClubNews,
    private val telegram: ChannelTelegram,
    private val username: String,
) {
    val connections = ChannelConnections(news, telegram)

    init {
        require(username.matches(Regex("[a-zA-Z0-9_]{5,32}")))
    }

    suspend fun available(
        actor: OnboardingActor,
        club: Long,
    ): Boolean =
        news.transaction {
            val scope = channelScope(actor, club)
            scope.isOwner || scope.bindings().any { scope.visible(it) != null }
        }

    suspend fun dashboard(
        actor: OnboardingActor,
        club: Long,
    ): JsonObject =
        news.transaction {
            val scope = channelScope(actor, club)
            val channels = scope.bindings().mapNotNull(scope::visible)
            val published = publicClub(scope)
            buildJsonObject {
                put("owner", scope.isOwner)
                put("published", published != null)
                put("channels", JsonArray(channels.map { scope.view(it) }))
                scope.selection()?.let {
                    put(
                        "selection",
                        buildJsonObject {
                            put("key", it["binding_id"])
                            put("network", it.active("network"))
                            put("title", it["title"])
                            put("username", it["channel_username"])
                        },
                    )
                }
                if (published != null && channels.isNotEmpty()) {
                    val items = GuestNewsContent(sql, published, now).list(GuestNewsTopic.EVENTS)
                    put("items", JsonArray(items.map { it.view() }))
                }
            }
        }

    suspend fun command(
        actor: OnboardingActor,
        club: Long,
        input: JsonObject,
    ): JsonObject {
        val action = input.required("action")
        return when (action) {
            "CONNECT" -> {
                input.only(setOf("action", "key"))
                connections.connect(actor, club, input.required("key"))
                buildJsonObject { put("connected", true) }
            }
            "CONFIRM" -> {
                input.only(setOf("action", "id"))
                confirm(actor, club, input.required("id"))
            }
            else ->
                news.transaction {
                    val scope = channelScope(actor, club)
                    when (action) {
                        "CLUB", "NETWORK" -> {
                            input.only(setOf("action"))
                            scope.request(action == "NETWORK", username)
                        }
                        "CANCEL", "CLOSE" -> {
                            input.only(setOf("action", "key"))
                            scope.close(input.required("key"), action == "CANCEL")
                            buildJsonObject { put("closed", true) }
                        }
                        "GRANT" -> {
                            input.only(setOf("action", "key", "source", "version", "mode"))
                            scope.permission(scope.access(input.required("key")), input)
                            buildJsonObject { put("changed", true) }
                        }
                        "PREVIEW" -> preview(scope, input)
                        else -> fail("validation_error")
                    }
                }
        }
    }

    private fun GuestNewsSession.preview(
        scope: ChannelScope,
        input: JsonObject,
    ): JsonObject {
        val access = scope.access(input.required("key"))
        val night = input.id("night")
        val intro = input.intro()
        val material = announcement(scope, night, intro, username)
        val photo = material.poster?.let { scope.photo(night, it, ShowcaseVariant.FULL) }
        val expires = now.plusSeconds(VALIDITY)
        val id = UUID.randomUUID().toString()
        sql.update(
            "DELETE FROM club_channel_posts WHERE actor_id=? AND club_id=? AND stage='PREVIEW' AND expires_at<=?",
            scope.user,
            scope.club,
            now,
        )
        sql.update(
            "INSERT INTO club_channel_posts(post_id,binding_id,club_id,actor_id,authority,night_id,intro,timezone," +
                "body,poster_id,poster_type,poster_sha256,guest_link,fingerprint,created_at,expires_at,stage) " +
                "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'PREVIEW')",
            id,
            access.key,
            scope.club,
            scope.user,
            access.proof,
            night,
            intro,
            material.timezone,
            material.text,
            material.poster,
            photo?.contentType,
            photo?.checksum(),
            material.url,
            material.fingerprint,
            now,
            expires,
        )
        return buildJsonObject {
            put("id", id)
            put("title", access.identity.title)
            put("text", material.text)
            put("expires", expires.toString())
            put("url", material.url)
            material.poster?.let {
                val image = scope.photo(night, it, ShowcaseVariant.PREVIEW)
                put("photo", "data:${image.contentType};base64," + Base64.getEncoder().encodeToString(image.bytes))
            }
        }
    }

    private fun ChannelScope.post(id: String): DbRow =
        sql.row(
            "SELECT * FROM club_channel_posts WHERE post_id=? AND actor_id=? AND club_id=?",
            id,
            user,
            club,
        ) ?: fail("not_found")

    private fun ChannelScope.current(post: DbRow): ChannelAccess {
        val access = access(checkNotNull(post["binding_id"]))
        if (post["authority"] != access.proof || session.now >= post.instant("expires_at")) fail("version_conflict")
        return access
    }

    private suspend fun confirm(
        actor: OnboardingActor,
        club: Long,
        id: String,
    ): JsonObject {
        val check =
            news.transaction {
                val scope = channelScope(actor, club)
                val post = scope.post(id)
                if (post["stage"] != "PREVIEW") return@transaction null
                val access = scope.current(post)
                val owner = sql.row("SELECT telegram_user_id FROM users WHERE id=?", scope.owner) ?: fail("not_found")
                owner.long("telegram_user_id") to access
            }
        if (check != null) {
            val (owner, binding) = check
            if (telegram.verifiedChannel(owner, binding.chat) != binding.identity) fail("channel_unavailable")
            val dispatch =
                news.transaction {
                    val scope = channelScope(actor, club)
                    val post = scope.post(id)
                    if (post["stage"] != "PREVIEW") return@transaction null
                    claim(scope, post, binding)
                }
            if (dispatch != null) deliver(dispatch)
        }
        return news.transaction {
            val scope = channelScope(actor, club)
            val post = scope.post(id)
            scope.access(checkNotNull(post["binding_id"]))
            scope.receipt(post)
        }
    }

    private fun GuestNewsSession.claim(
        scope: ChannelScope,
        post: DbRow,
        expected: ChannelAccess,
    ): Dispatch {
        val access = scope.current(post)
        if (access != expected) fail("version_conflict")
        val id = checkNotNull(post["post_id"])
        val night = post.long("night_id")
        val content = announcement(scope, night, checkNotNull(post["intro"]), username)
        val confirmed =
            Announcement(
                checkNotNull(post["body"]),
                checkNotNull(post["guest_link"]),
                post["poster_id"],
                checkNotNull(post["fingerprint"]),
                checkNotNull(post["timezone"]),
            )
        if (confirmed != content) fail("version_conflict")
        val key = digest("${access.chat}:${scope.club}:$night")
        if (sql.row("SELECT post_id FROM club_channel_posts WHERE delivery_key=?", key) != null) {
            fail("version_conflict")
        }
        val photo = content.poster?.let { scope.photo(night, it, ShowcaseVariant.FULL) }
        if (photo?.contentType != post["poster_type"] || photo?.checksum() != post["poster_sha256"]) {
            fail("version_conflict")
        }
        val changed =
            sql.update(
                "UPDATE club_channel_posts SET stage='SENDING',confirmed_at=?,author_name=?,delivery_key=? " +
                    "WHERE post_id=? AND stage='PREVIEW' AND expires_at>?",
                now,
                ClubTaskAuthority(scope.session, scope.club).name(scope.user),
                key,
                id,
                now,
            )
        if (changed != 1) fail("version_conflict")
        return Dispatch(id, ChannelMessage(access.chat, content.text, content.url, photo))
    }

    // The durable SENDING fence survives process death. Only an unequivocal rejection releases its key.
    private suspend fun deliver(dispatch: Dispatch) {
        val result =
            try {
                telegram.post(dispatch.message)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                ChannelResult.Unknown
            }
        val status =
            when (result) {
                is ChannelResult.Sent -> "SENT"
                ChannelResult.Rejected -> "REJECTED"
                ChannelResult.Unknown -> "UNKNOWN"
            }
        news.transaction {
            sql.update(
                "UPDATE club_channel_posts SET stage=?,message_id=?,published_at=?," +
                    "delivery_key=CASE WHEN ?='REJECTED' THEN NULL ELSE delivery_key END " +
                    "WHERE post_id=? AND stage='SENDING'",
                status,
                (result as? ChannelResult.Sent)?.id,
                (result as? ChannelResult.Sent)?.publishedAt,
                status,
                dispatch.id,
            )
        }
    }
}
