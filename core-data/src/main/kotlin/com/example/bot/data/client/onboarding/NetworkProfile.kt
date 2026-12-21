package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

private const val NETWORK_NAME_LIMIT = 255

/** Both first execution and replay are scoped to the live owner of this client. */
internal class NetworkProfile(
    private val session: OnboardingSession,
) {
    private fun authorized(clientId: Long): DbRow {
        val client = session.client(clientId, lock = true, includeNameVersion = true)
        session.requireBusinessIdentity()
        if (!session.isBusinessOwner(clientId, session.userId ?: fail("not_found"))) fail("not_found")
        return client
    }

    fun read(clientId: Long): JsonObject {
        val client = authorized(clientId)
        return buildJsonObject {
            put("id", clientId.toString())
            put("name", client.getValue("display_name"))
            put("nameVersion", client.getValue("display_name_version"))
        }
    }

    fun update(
        clientId: Long,
        body: JsonObject,
    ): MutationResult {
        val client = authorized(clientId)
        body.only(listOf("name", "expectedVersion"))
        val version = body.id("expectedVersion")
        if (version != client.long("display_name_version")) fail("version_conflict")
        val name = body.text("name", NETWORK_NAME_LIMIT, required = true)
        session.sql.update(
            "UPDATE clients SET display_name=?,display_name_version=display_name_version+1,updated_at=? WHERE id=?",
            name,
            session.now,
            clientId,
        )
        session.audit("client.profile.update", clientId, clientId, version + 1)
        return MutationResult("client_profile", clientId, clientId, read(clientId))
    }
}
