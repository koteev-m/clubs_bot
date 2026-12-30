package com.example.bot.data.client.onboarding

import com.example.bot.data.client.assignments.managerSources
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Clock
import javax.sql.DataSource

interface StaffCardRepository {
    suspend fun staffCard(
        actor: OnboardingActor,
        club: Long,
        input: JsonObject,
    ): JsonObject
}

internal class JdbcStaffCards(
    private val source: DataSource,
    private val platform: Long?,
    private val clock: Clock,
    private val dispatcher: CoroutineDispatcher,
) : StaffCardRepository {
    override suspend fun staffCard(
        actor: OnboardingActor,
        club: Long,
        input: JsonObject,
    ) = withContext(dispatcher) {
        val context = currentCoroutineContext()
        if (actor.connectionKey != "platform" || actor.telegramUserId == platform) fail("not_found")

        fun <T> checked(block: (StaffCard) -> T): T =
            source.onboardingTransaction(false, beforeCommit = {
                it.requireWorkingIdentity(actor, clock.instant())
                context.ensureActive()
            }) { sql ->
                val id = sql.user(actor.telegramUserId)?.long("id") ?: fail("not_found")
                val session = OnboardingSession(sql, actor, id, platform, clock)
                block(StaffCard(session, club))
            }
        val image =
            if (input.string("action") == "save") {
                checked { it.validate(input) }
                staffPhoto(input.string("image") ?: fail("validation_error"))
            } else {
                null
            }
        checked { it.process(input, image) }
    }
}

private class StaffCard(
    private val session: OnboardingSession,
    private val club: Long,
) {
    private val sql = session.sql
    private val user = session.userId ?: fail("not_found")
    private val client = session.requireClubGrant(club)
    private val photos = StaffCardPhotos(sql, client, club)

    init {
        if (!sql.hasStaffCards() || !session.businessClub(client, club)) fail("not_found")
        sql.requireWorkingIdentity(session.actor, session.now)
    }

    private fun mine() = session.managerSources(client, club).ifEmpty { fail("not_found") }

    private fun scope(rows: List<DbRow>) =
        digest(rows.map { "${it["id"]}:${it["version"]}" }.sorted().joinToString(","))

    fun validate(input: JsonObject): List<DbRow> {
        val extra = if (input.string("action") == "save") setOf("image") else emptySet()
        input.only(setOf("action", "version", "scope") + extra)
        val rows = mine()
        if (input.string("scope") != scope(rows) || input.string("version") != photos.version(user).toString()) {
            fail("version_conflict")
        }
        return rows
    }

    fun process(
        input: JsonObject,
        image: StaffPhotoImage?,
    ): JsonObject =
        when (input.string("action")) {
            "list" -> list(input)
            "portrait" -> portrait(input)
            else -> own(input, image)
        }

    private fun own(
        input: JsonObject,
        image: StaffPhotoImage?,
    ): JsonObject {
        when (input.string("action")) {
            "mine" -> input.only(setOf("action"))
            "save" -> photos.save(validate(input), photos.version(user), checkNotNull(image), session.now)
            "remove" -> {
                validate(input)
                photos.clear(user, photos.version(user), "REMOVE", session.now)
            }
            else -> fail("validation_error")
        }
        return ownView()
    }

    private fun ownView(): JsonObject {
        val rows = mine()
        val info =
            sql.row(
                "SELECT c.name,u.display_name,u.username FROM users u,clubs c WHERE c.id=? AND u.id=?",
                club,
                user,
            ) ?: fail("not_found")
        val image = photos.read(rows, true)[user]
        return buildJsonObject {
            put("club", info["name"])
            put("name", session.actor.displayName ?: info["display_name"])
            put("username", session.actor.username ?: info["username"])
            put("version", photos.version(user).toString())
            put("scope", scope(rows))
            image?.let { put("image", it.second) }
            put(
                "assignments",
                JsonArray(
                    rows.map { row ->
                        buildJsonObject {
                            put("role", row["role_code"])
                            put("positionTitle", row["manager_title"])
                        }
                    },
                ),
            )
        }
    }

    private fun list(input: JsonObject): JsonObject {
        input.only(setOf("action"))
        val rows = ClubManagers(session).portraitRows(club)
        val images = photos.read(rows, false)
        return buildJsonObject {
            rows.forEach { row ->
                images[row.long("user_id")]?.let { (version, bytes) ->
                    put(
                        checkNotNull(row["id"]),
                        buildJsonObject {
                            put("version", version)
                            put("image", bytes)
                        },
                    )
                }
            }
        }
    }

    private fun portrait(input: JsonObject): JsonObject {
        input.only(setOf("action", "assignment", "version"))
        val row =
            ClubManagers(session).portraitRows(club).singleOrNull { it["id"] == input.string("assignment") }
                ?: fail("not_found")
        val (version, bytes) = photos.read(listOf(row), true)[row.long("user_id")] ?: fail("not_found")
        if (input.string("version") != version) fail("not_found")
        return buildJsonObject {
            put("version", version)
            put("image", bytes)
        }
    }
}
