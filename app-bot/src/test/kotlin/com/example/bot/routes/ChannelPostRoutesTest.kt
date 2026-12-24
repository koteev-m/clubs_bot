package com.example.bot.routes

import com.example.bot.data.client.onboarding.ChannelMessage
import com.example.bot.data.client.onboarding.ChannelPosts
import com.example.bot.data.client.onboarding.ChannelResult
import com.example.bot.data.client.onboarding.ChannelTelegram
import com.example.bot.data.client.onboarding.GuestClubNews
import com.example.bot.data.client.onboarding.GuestPublication
import com.example.bot.data.client.onboarding.OnboardingActor
import com.example.bot.data.client.onboarding.VerifiedChannel
import com.example.bot.telegram.handle
import com.example.bot.webapp.TEST_BOT_TOKEN
import com.pengrad.telegrambot.model.Update
import com.pengrad.telegrambot.utility.BotUtils
import io.ktor.client.request.get
import io.ktor.http.HttpStatusCode
import io.ktor.server.testing.ApplicationTestBuilder
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Tag
import org.junit.jupiter.api.Test
import java.time.Instant
import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList
import javax.sql.DataSource
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

open class ChannelPostRoutesTest : GuestCabinetRoutesFixture() {
    private class Telegram : ChannelTelegram {
        val sent = CopyOnWriteArrayList<ChannelMessage>()
        var allowed = true
        var username: String? = "club_night"
        var outcome: ChannelResult? = ChannelResult.Sent(27, Instant.parse("2026-12-23T23:42:03Z"))
        var before: suspend () -> Unit = {}
        var selection = 0
        var cancel = false

        override suspend fun picker(
            owner: Long,
            request: Int,
        ) {
            selection = request
        }

        override suspend fun verifiedChannel(
            owner: Long,
            chat: Long,
        ): VerifiedChannel? {
            before()
            return VerifiedChannel("Официальная афиша", username).takeIf { allowed }
        }

        override suspend fun post(message: ChannelMessage): ChannelResult {
            sent += message
            if (cancel) throw CancellationException("simulated cancellation after dispatch")
            return outcome ?: error("reply lost")
        }
    }

    private inner class Scene(
        val app: ApplicationTestBuilder,
        val db: DataSource,
        val fixture: Fixture,
        val posts: ChannelPosts,
        val telegram: Telegram,
        val time: DeskClock,
    ) {
        val path = "$C/clubs/${fixture.club}/channel-posts"
        val other = "$C/clubs/${fixture.other}/channel-posts"

        suspend fun state(
            actor: Long = RECIPIENT,
            url: String = path,
        ) = app.ok(url, actor)

        suspend fun channels(
            actor: Long = RECIPIENT,
            url: String = path,
        ) = state(actor, url).getValue("channels").jsonArray.map { it.jsonObject }

        suspend fun run(
            body: JsonObject,
            actor: Long = RECIPIENT,
        ) = app.ok(path, actor, body)

        suspend fun refused(
            body: JsonObject,
            actor: Long = RECIPIENT,
            status: HttpStatusCode = HttpStatusCode.NotFound,
        ) {
            assertEquals(status, app.requestAs(path, actor, body).status)
        }

        suspend fun select(
            mode: String = "CLUB",
            chat: Long = -101,
        ): String {
            telegram.selection = 0
            val link = run(obj("action" to mode)).string("url")
            val key = link.substringAfter("?start=cp_")
            val start = "\"text\":\"/start cp_$key\""
            posts.connections.handle(update(FOREIGN, start))
            assertEquals(0, telegram.selection)
            posts.connections.handle(update(RECIPIENT, start))
            assertTrue(telegram.selection > 0)
            val selection = "\"chat_shared\":{\"request_id\":${telegram.selection},\"chat_id\":$chat}"
            posts.connections.handle(update(FOREIGN, selection))
            assertFalse(posts.connections.handle(update(RECIPIENT, selection, "group")))
            val bind = obj("action" to "CONNECT", "key" to key)
            refused(bind)
            posts.connections.handle(update(RECIPIENT, selection))
            posts.connections.shared(RECIPIENT, telegram.selection, -999)
            assertTrue(channels().isEmpty())
            run(bind)
            refused(bind)
            return key
        }

        suspend fun grant(
            mode: String,
            actor: Long = RECIPIENT,
            role: String = "CLUB_MANAGER",
        ): JsonObject {
            val binding = channels(actor).single()
            val access = binding.getValue("access").jsonObject
            val person =
                access
                    .getValue("people")
                    .jsonArray
                    .first { it.jsonObject.string("role") == role }
                    .jsonObject
            return obj(
                "action" to "GRANT",
                "key" to binding.string("key"),
                "version" to access.string("version"),
                "source" to person.string("source"),
                "mode" to mode,
            )
        }

        fun preview(key: String) =
            obj(
                "action" to "PREVIEW",
                "key" to key,
                "night" to fixture.night,
                "style" to "INVITE",
            )

        suspend fun ready(
            key: String,
            actor: Long = RECIPIENT,
        ): JsonObject {
            val preview = run(preview(key), actor)
            assertTrue(preview.string("url").endsWith("startapp=gc_${fixture.club}_e_${fixture.night}"))
            return obj("action" to "CONFIRM", "id" to preview.string("id"))
        }

        fun exec(query: String) {
            db.connection.use { it.createStatement().use { st -> st.executeUpdate(query) } }
        }
    }

    private fun update(
        sender: Long,
        content: String,
        type: String = "private",
    ) = BotUtils.fromJson(
        """{"message":{"chat":{"type":"$type","id":$sender},"from":{"id":$sender},$content}}""",
        Update::class.java,
    )

    private fun scenario(
        closed: Boolean = false,
        network: Boolean = false,
        test: suspend Scene.() -> Unit,
    ) = database { source ->
        val fixture = prepare(source)
        if (network) {
            withApp(source) {
                claim(invite("$C/clubs/${fixture.other}/managers", RECIPIENT, "CLUB_MANAGER"), SECOND_MANAGER)
                claim(invite("$C/clubs/${fixture.club}/managers", RECIPIENT, "NETWORK_MANAGER"), FOREIGN)
            }
        }
        val clock = DeskClock()
        val telegram = Telegram()
        val publication =
            GuestPublication(
                setOf(fixture.club.toLong(), fixture.other.toLong()),
                if (closed) setOf(RECIPIENT) else null,
            )
        val posts = ChannelPosts(GuestClubNews(source, publication, clock), telegram, "synthetic_bot")
        withGuestApp(source, fixture, installExtra = {
            application { channelPostRoutes(posts) { TEST_BOT_TOKEN } }
        }) { Scene(this, source, fixture, posts, telegram, clock).test() }
    }

    @Test
    fun `only a live owner connects a selected channel and grants publication within its club`() =
        scenario {
            assertEquals(HttpStatusCode.Unauthorized, app.client.get(path).status)
            assertEquals(HttpStatusCode.NotFound, app.requestAs(path, FOREIGN).status)
            refused(obj("action" to "CLUB"), SECOND_MANAGER)
            val key = select()
            assertTrue(channels(url = other).isEmpty())
            assertTrue(channels(SECOND_MANAGER).isEmpty())
            refused(preview(key), SECOND_MANAGER)
            refused(preview("-101"))
            refused(obj("action" to "PREVIEW", "key" to key, "chat_id" to "-101"), status = HttpStatusCode.BadRequest)
            assertEquals(HttpStatusCode.NotFound, app.requestAs(other, RECIPIENT, preview(key)).status)
            val simple = grant("POST")
            run(simple)
            refused(simple, status = HttpStatusCode.Conflict)
            refused(grant("OFF"), SECOND_MANAGER)
            val old = ready(key, SECOND_MANAGER)
            run(grant("DELEGATE"))
            refused(old, SECOND_MANAGER, HttpStatusCode.Conflict)
            refused(grant("DELEGATE", SECOND_MANAGER, "FLOOR_MANAGER"), SECOND_MANAGER)
            run(grant("POST", SECOND_MANAGER, "FLOOR_MANAGER"), SECOND_MANAGER)
            val pending = ready(key, THIRD_MANAGER)
            refused(pending, SECOND_MANAGER)
            run(grant("OFF"))
            run(grant("DELEGATE"))
            refused(pending, THIRD_MANAGER)
            assertTrue(channels(THIRD_MANAGER).isEmpty())
            assertTrue(telegram.sent.isEmpty())
        }

    @Test
    fun `network connection is shared by owner but channel grants remain club specific`() =
        scenario(network = true) {
            val key = select("NETWORK")
            assertEquals(key, channels(url = other).single().string("key"))
            refused(grant("DELEGATE", role = "NETWORK_MANAGER"))
            run(grant("POST", role = "NETWORK_MANAGER"))
            assertEquals(key, channels(FOREIGN).single().string("key"))
            assertEquals(JsonObject(emptyMap()), channels(FOREIGN).single()["access"])
            run(grant("DELEGATE"))
            assertTrue(channels(SECOND_MANAGER, other).isEmpty())
            assertEquals(HttpStatusCode.NotFound, app.requestAs(other, SECOND_MANAGER, preview(key)).status)
            run(grant("POST", SECOND_MANAGER, "FLOOR_MANAGER"), SECOND_MANAGER)
            val pending = ready(key, THIRD_MANAGER)
            telegram.before = {
                val roster = "$C/clubs/${fixture.club}/managers"
                val state = app.ok(roster, RECIPIENT)
                val row =
                    state
                        .getValue("assignments")
                        .jsonArray
                        .single {
                            it.jsonObject.string("role") == "CLUB_MANAGER"
                        }.jsonObject
                app.ok(roster, RECIPIENT, revokeSource(state, row, "revoke_assignment"))
            }
            refused(pending, THIRD_MANAGER)
            assertTrue(telegram.sent.isEmpty())
        }

    @Test
    fun `confirm checks remote rights club content and connection again before dispatch`() =
        scenario {
            val key = select()
            val pending = ready(key)
            telegram.allowed = false
            refused(pending, status = HttpStatusCode.Conflict)
            telegram.allowed = true
            telegram.username = "changed_name"
            refused(pending, status = HttpStatusCode.Conflict)
            telegram.username = "club_night"
            telegram.before = { exec("UPDATE events SET title='Updated' WHERE club_id=${fixture.club}") }
            refused(pending, status = HttpStatusCode.Conflict)
            val updated = ready(key)
            telegram.before = { run(obj("action" to "CLOSE", "key" to key)) }
            refused(updated)
            assertTrue(telegram.sent.isEmpty())
        }

    @Test
    fun `manual announcement binds the exact approved copy to its author and Telegram timestamp`() =
        scenario {
            val key = select()
            assertEquals("club_night", channels().single().string("username"))
            run(grant("POST"))
            val actor = SECOND_MANAGER
            exec("UPDATE users SET display_name='Анна' WHERE telegram_user_id=$actor")
            val text = "Готовим винил!\nБудет много диско 🪩"
            val request =
                obj(
                    "action" to "PREVIEW",
                    "key" to key,
                    "night" to fixture.night,
                    "style" to "CUSTOM",
                    "text" to text,
                )
            val post = run(request, actor)
            assertTrue(post.string("text").startsWith("$text\n\n"))
            assertTrue(post.string("text").contains("Начало — "))
            assertTrue(post.string("url").endsWith("startapp=gc_${fixture.club}_e_${fixture.night}"))
            val confirm = obj("action" to "CONFIRM", "id" to post.string("id"))
            refused(confirm)
            refused(JsonObject(confirm + obj("text" to "Подмена")), actor, HttpStatusCode.BadRequest)
            assertTrue(telegram.sent.isEmpty())
            val receipt = run(confirm, actor)
            assertEquals("SENT", receipt.string("stage"))
            assertEquals("Анна", receipt.string("author"))
            assertEquals("2026-12-23T23:42:03Z", receipt.string("at"))
            assertEquals(db.scalar("SELECT timezone FROM clubs WHERE id=${fixture.club}"), receipt.string("timezone"))
            assertEquals(post.string("text"), telegram.sent.single().text)
            assertEquals(post.string("url"), telegram.sent.single().url)
            exec("UPDATE users SET display_name='Изменилось' WHERE telegram_user_id=$actor")
            run(grant("OFF"))
            val history =
                channels()
                    .single()
                    .getValue("history")
                    .jsonArray
                    .single()
                    .jsonObject
            assertEquals(receipt, history)
            assertTrue(channels(actor).isEmpty())
        }

    @Test
    fun `manual text cannot inject contacts addresses internal notes or target data`() =
        scenario {
            telegram.username = null
            val key = select()
            val invalid = HttpStatusCode.BadRequest
            val manual = JsonObject(preview(key) + obj("style" to "CUSTOM"))
            for (value in listOf(
                "",
                " ",
                "a".repeat(601),
                "@друг",
                "example.org/path",
                "тест＠example",
                "текст\u202E",
                "+7 (900) 123-45-67",
                "Для сотрудников смены",
                "Для  сотрудников",
                "Список\nгостей",
                "+7\u00A0(900) 123–45‑67",
                "Список гостей",
                "https://example.org",
            )) {
                refused(JsonObject(manual + obj("text" to value)), status = invalid)
            }
            refused(JsonObject(preview(key) + obj("text" to "Подмена")), status = invalid)
            val valid = JsonObject(manual + obj("text" to "Диджей сегодня играет винил"))
            refused(JsonObject(valid + obj("chat_id" to "-102")), status = invalid)
            refused(JsonObject(valid + obj("url" to "https://example.org")), status = invalid)
            val post = run(valid)
            val command = obj("action" to "CONFIRM", "id" to post.string("id"))
            exec("UPDATE club_channel_posts SET intro='Иной текст'")
            refused(command, status = HttpStatusCode.Conflict)
            assertTrue(telegram.sent.isEmpty())
        }

    @Test
    fun `simultaneous confirms have one immutable receipt and send the published poster only`() =
        scenario {
            val key = select()
            val asset = UUID.randomUUID().toString()
            val body = """{"poster":{"assetId":"$asset"},"title":"Вечеринка"}"""
            val sourceHash = "a".repeat(64)
            val club = fixture.club
            val night = fixture.night
            exec(
                "INSERT INTO guest_showcase_documents(club_id,scope_id,night_id,draft,published,published_version) " +
                    "VALUES ($club,$night,$night,'{}','$body',1)",
            )
            db.connection.use { c ->
                c
                    .prepareStatement(
                        "INSERT INTO guest_showcase_assets(club_id,scope_id,asset_id,upload_key," +
                            "source_sha256,content_type," +
                            "full_width,full_height,full_bytes,preview_width," +
                            "preview_height,preview_bytes,size_bytes,created_at) " +
                            "VALUES ($club,$night,'$asset','$asset', '$sourceHash'," +
                            "'image/jpeg',1,1,?,1,1,?,4,CURRENT_TIMESTAMP)",
                    ).use { stmt ->
                        stmt.setBytes(1, byteArrayOf(1, 2))
                        stmt.setBytes(2, byteArrayOf(3, 4))
                        stmt.executeUpdate()
                    }
            }
            val beforeChange = ready(key)
            exec("UPDATE guest_showcase_assets SET full_bytes=preview_bytes WHERE club_id=$club")
            refused(beforeChange, status = HttpStatusCode.Conflict)
            db.connection.use { c ->
                c.prepareStatement("UPDATE guest_showcase_assets SET full_bytes=? WHERE club_id=$club").use {
                    it.setBytes(1, byteArrayOf(1, 2))
                    it.executeUpdate()
                }
            }
            val preview = run(preview(key))
            assertTrue(preview.string("photo").endsWith("AwQ="))
            val command = obj("action" to "CONFIRM", "id" to preview.string("id"))
            val another = ready(key)
            assertTrue(telegram.sent.isEmpty())
            coroutineScope { List(3) { async { run(command) } }.awaitAll() }
            assertEquals("SENT", run(command).string("stage"))
            refused(another, status = HttpStatusCode.Conflict)
            val message = telegram.sent.single()
            assertEquals(-101L, message.chat)
            assertEquals(preview.string("text"), message.text)
            assertEquals(preview.string("url"), message.url)
            assertTrue(checkNotNull(message.photo).bytes.contentEquals(byteArrayOf(1, 2)))
            exec("UPDATE guest_showcase_documents SET published='{}' WHERE club_id=$club")
            exec("DELETE FROM guest_showcase_assets WHERE club_id=$club")
            val audit = "FROM club_channel_posts WHERE stage='SENT'"
            assertEquals("image/jpeg", db.scalar("SELECT poster_type $audit"))
            val expectedHash =
                java.security.MessageDigest
                    .getInstance("SHA-256")
                    .digest(byteArrayOf(1, 2))
                    .joinToString("") { "%02x".format(it) }
            assertEquals(expectedHash, db.scalar("SELECT poster_sha256 $audit"))
            val history =
                channels()
                    .single()
                    .getValue("history")
                    .jsonArray
                    .single()
                    .jsonObject
            assertEquals("SENT", history.string("stage"))
            assertEquals(preview.string("id"), history.string("id"))
        }

    @Test
    fun `rejection permits fresh preview but ambiguous delivery blocks all replays`() =
        scenario {
            val key = select()
            val rejected = ready(key)
            telegram.outcome = ChannelResult.Rejected
            assertEquals("REJECTED", run(rejected).string("stage"))
            assertEquals("REJECTED", run(rejected).string("stage"))
            telegram.outcome = null
            val lost = ready(key)
            assertEquals("UNKNOWN", run(lost).string("stage"))
            assertEquals("UNKNOWN", run(lost).string("stage"))
            refused(ready(key), status = HttpStatusCode.Conflict)
            assertEquals(2, telegram.sent.size)
        }

    @Test
    fun `late cancel cannot disconnect a channel and readmission requires a fresh owner selection`() =
        scenario {
            val key = select()
            refused(obj("action" to "CANCEL", "key" to key), status = HttpStatusCode.Conflict)
            run(grant("POST"))
            val pending = ready(key)
            val id = db.scalar("SELECT id FROM users WHERE telegram_user_id=$RECIPIENT")
            exec("UPDATE client_memberships SET version=version+1 WHERE user_id=$id")
            refused(pending)
            exec("UPDATE client_business_owners SET member_version=member_version+1 WHERE user_id=$id")
            assertTrue(channels().isEmpty())
            val fresh = select()
            assertTrue(key != fresh)
            refused(pending)
            assertTrue(channels(SECOND_MANAGER).isEmpty())
            assertEquals("SENT", run(ready(fresh)).string("stage"))
        }

    @Test
    fun `interrupted send survives restart and eventually displays unknown without a retry`() =
        scenario {
            val key = select()
            val command = ready(key)
            telegram.cancel = true
            val owner = OnboardingActor(RECIPIENT, "platform", managerAuthenticatedAt = time.instant())
            val club = fixture.club.toLong()
            assertFailsWith<CancellationException> { posts.command(owner, club, command) }
            val restart =
                ChannelPosts(GuestClubNews(db, GuestPublication(setOf(club)), time), telegram, "synthetic_bot")
            time.time = time.time.plusSeconds(130)
            assertEquals("UNKNOWN", restart.command(owner, club, command).string("stage"))
            refused(ready(key), status = HttpStatusCode.Conflict)
            assertEquals(1, telegram.sent.size)
        }

    @Test
    fun `a different tenant cannot use an observed network binding or replace its active channel`() =
        scenario {
            val key = select("NETWORK")
            lateinit var foreign: String
            withApp(db) { foreign = "$C/clubs/${business(db, customer = FOREIGN).first}/channel-posts" }
            assertTrue(channels(FOREIGN, foreign).isEmpty())
            assertEquals(HttpStatusCode.NotFound, app.requestAs(foreign, FOREIGN, preview(key)).status)
            val request = app.ok(foreign, FOREIGN, obj("action" to "CLUB")).string("url").substringAfter("cp_")
            posts.connections.start(FOREIGN, request)
            posts.connections.shared(FOREIGN, telegram.selection, -101)
            val connect = obj("action" to "CONNECT", "key" to request)
            assertEquals(HttpStatusCode.Conflict, app.requestAs(foreign, FOREIGN, connect).status)
            assertEquals(key, channels().single().string("key"))
            assertTrue(telegram.sent.isEmpty())
        }

    @Test
    fun `preview rejects contact data expired confirmations and events from another club`() =
        scenario {
            val key = select("NETWORK")
            val pending = ready(key)
            exec("UPDATE club_channel_posts SET expires_at=CURRENT_TIMESTAMP")
            refused(pending, status = HttpStatusCode.Conflict)
            val otherClub = fixture.other
            exec(
                "INSERT INTO events(id,club_id,start_at,end_at,title) " +
                    "SELECT 99998,$otherClub,start_at,end_at,'Другой клуб' FROM events WHERE id=8801",
            )
            exec(
                "INSERT INTO club_operational_nights(id,client_id,club_id,business_date,timezone," +
                    "start_at,end_at,source,status,created_at,updated_at) " +
                    "SELECT 99999,client_id,$otherClub,business_date,timezone,start_at,end_at," +
                    "source,status,created_at,updated_at FROM club_operational_nights WHERE id=${fixture.night}",
            )
            exec(
                "INSERT INTO canonical_night_event_links(club_id,canonical_night_id,event_id," +
                    "legacy_start_at,legacy_end_at) SELECT $otherClub,99999,99998,start_at,end_at " +
                    "FROM events WHERE id=99998",
            )
            exec("INSERT INTO client_working_night_events(club_id,night_id,event_id) VALUES ($otherClub,99999,99998)")
            val otherNight = obj("action" to "PREVIEW", "key" to key, "night" to "99999", "style" to "INVITE")
            val valid = app.ok(other, RECIPIENT, otherNight)
            assertTrue(valid.string("url").endsWith("startapp=gc_${otherClub}_e_99999"))
            refused(otherNight)
            for (title in listOf("Email: example@example.org", "Для  сотрудников", "+7 900 123–45–67")) {
                exec("UPDATE events SET title='$title' WHERE club_id=${fixture.club}")
                refused(preview(key), status = HttpStatusCode.BadRequest)
            }
            exec("UPDATE events SET title='Диско' WHERE club_id=${fixture.club}")
            exec("UPDATE clubs SET name='Клуб ＠staff' WHERE id=${fixture.club}")
            refused(preview(key), status = HttpStatusCode.BadRequest)
            assertTrue(telegram.sent.isEmpty())
        }

    @Test
    fun `closed guest demo cannot be distributed to a channel`() =
        scenario(closed = true) {
            val key = select()
            refused(preview(key))
            assertTrue(telegram.sent.isEmpty())
        }
}

@Tag("it")
class ChannelPostPostgresIT : ChannelPostRoutesTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withClientManagerPostgres(target, block)
}
