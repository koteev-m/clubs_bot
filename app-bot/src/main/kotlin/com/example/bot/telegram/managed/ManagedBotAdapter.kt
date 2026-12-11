package com.example.bot.telegram.managed

import com.example.bot.data.client.ClientAudience
import com.example.bot.data.client.onboarding.ManagedBotDelivery
import com.example.bot.data.client.onboarding.ManagedBotEvidence
import com.example.bot.data.client.onboarding.ManagedBotSendResult
import com.example.bot.data.client.onboarding.ManagedClubBotPreview
import com.example.bot.data.client.onboarding.OnboardingFailure
import com.example.bot.plugins.TrustedBotConnection
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonObject
import java.security.MessageDigest
import java.util.UUID

/** Synchronous fixture port. No real network implementation or startup registration. */
internal interface ManagedBotFixtureTransport {
    fun credential(
        bot: Long,
        revision: Long,
    ): String?

    fun send(
        bot: Long,
        revision: Long,
        delivery: ManagedBotDelivery,
    ): ManagedBotSendResult
}

internal class ManagedBotAdapter(
    private val preview: ManagedClubBotPreview,
    private val managerIdentity: Long,
    private val primaryIdentity: Long,
    private val transport: ManagedBotFixtureTransport,
) {
    init {
        require(managerIdentity > 0 && primaryIdentity > 0 && managerIdentity != primaryIdentity)
    }

    /** Called by the trusted fixture manager receiver, never by a cabinet or guest route. */
    suspend fun receiveManagerUpdate(
        receiverCredential: String,
        evidence: ManagedBotEvidence,
    ) {
        authenticateReceiver(managerIdentity, MANAGER_REVISION, receiverCredential)
        if (evidence.botId == primaryIdentity || evidence.botId == managerIdentity) notFound()
        preview.managerUpdate(
            managerIdentity,
            evidence,
            fixtureCredential(evidence.botId, evidence.credentialRevision) != null,
        )
    }

    suspend fun guest(
        id: UUID,
        initData: String,
        client: Long?,
        club: Long?,
    ): JsonObject {
        val endpoint = preview.resolve(id)
        val token = fixtureCredential(endpoint.botId, endpoint.credentialRevision) ?: notFound()
        val connection =
            TrustedBotConnection(endpoint.id.toString(), ClientAudience.Client(endpoint.client, setOf(endpoint.club))) {
                token
            }
        val identity = connection.verify(initData) ?: throw OnboardingFailure("unauthorized")
        return preview.guest(endpoint, identity.id, client, club)
    }

    /** The receiver supplies the authenticated channel identity separately from the update body. */
    suspend fun receiveGuestUpdate(
        id: UUID,
        receiverCredential: String,
        updateId: Long,
        privateSender: Long,
    ): Boolean {
        val endpoint = preview.resolve(id)
        authenticateReceiver(endpoint.botId, endpoint.credentialRevision, receiverCredential)
        return preview.ingress(endpoint, updateId, privateSender)
    }

    suspend fun sendOne(id: UUID): Boolean {
        val endpoint = preview.resolve(id)
        return preview.dispatch(endpoint) { delivery ->
            try {
                if (fixtureCredential(endpoint.botId, endpoint.credentialRevision) == null) {
                    return@dispatch ManagedBotSendResult.Rejected
                }
                transport.send(endpoint.botId, endpoint.credentialRevision, delivery)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                ManagedBotSendResult.Unknown
            }
        }
    }

    private fun authenticateReceiver(
        bot: Long,
        revision: Long,
        supplied: String,
    ) {
        val expected = fixtureCredential(bot, revision) ?: notFound()
        if (!MessageDigest.isEqual(expected.toByteArray(), supplied.toByteArray())) notFound()
    }

    private fun fixtureCredential(
        bot: Long,
        revision: Long,
    ): String? =
        try {
            transport.credential(bot, revision)?.takeIf {
                CREDENTIAL_FORMAT.matches(it) && it.substringBefore(':') == bot.toString()
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            null
        }

    private fun notFound(): Nothing = throw OnboardingFailure("not_found")
}

private const val MANAGER_REVISION = 1L
private val CREDENTIAL_FORMAT = Regex("[0-9]+:[A-Za-z0-9_-]+")
