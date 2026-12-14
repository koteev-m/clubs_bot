package com.example.bot.telegram.managed

import com.example.bot.data.client.onboarding.PilotBinding
import com.example.bot.data.client.onboarding.PilotLease
import com.example.bot.data.client.onboarding.PilotOwnerProof
import com.example.bot.data.client.onboarding.PilotOwnershipVerifier
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.Path
import java.nio.file.StandardOpenOption.READ
import java.nio.file.attribute.PosixFilePermission.OWNER_READ
import java.security.MessageDigest
import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.util.HexFormat
import java.util.concurrent.atomic.AtomicBoolean
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/** Read by the dedicated pilot uid. An unreadable or changed active file disables credentials. */
internal class PilotPrivateFile(
    private val path: Path,
) {
    fun read(): JsonObject? =
        runCatching {
            require(path.isAbsolute && path.normalize() == path && path.toRealPath() == path)
            require(Files.isRegularFile(path, NOFOLLOW_LINKS))
            val attributes = Files.readAttributes(path, "posix:permissions,owner", NOFOLLOW_LINKS)
            val uid = path.fileSystem.userPrincipalLookupService.lookupPrincipalByName(System.getProperty("user.name"))
            require(attributes["permissions"] == setOf(OWNER_READ) && attributes["owner"] == uid)
            val bytes = Files.newInputStream(path, READ, NOFOLLOW_LINKS).use { it.readNBytes(PRIVATE_FILE_LIMIT + 1) }
            require(bytes.size in 1..PRIVATE_FILE_LIMIT)
            Json.parseToJsonElement(bytes.decodeToString(throwOnInvalidSequence = true)) as? JsonObject
        }.getOrNull()
}

internal class PilotSecrets private constructor(
    val managerToken: String,
    val managerWebhookSecret: String,
    val childWebhookKey: String,
    val databasePassword: String?,
    val generation: String,
    private val source: JsonObject,
) {
    override fun toString() = "PilotSecrets(redacted)"

    fun matches(candidate: JsonObject?): Boolean = source == candidate

    fun credentialBinding(environment: String): String =
        macTag(childWebhookKey, "$environment:$generation:$managerToken:$managerWebhookSecret")

    companion object {
        fun parse(data: JsonObject?): PilotSecrets? {
            val row = data ?: JsonObject(emptyMap())
            val token = row.string("managerToken")?.takeIf(WIRE_TOKEN::matches)
            val webhook = row.string("managerWebhookSecret")?.takeIf(PILOT_SECRET_FORMAT::matches)
            val child = row.string("childWebhookKey")?.takeIf(PILOT_SECRET_FORMAT::matches)
            val password = row.string("databasePassword")?.takeIf { it.isNotBlank() && it.length <= PRIVATE_FILE_LIMIT }
            val generation = row.string("generation")?.takeIf(PILOT_GENERATION::matches) ?: return null
            val validWebhook = webhook != null && child != null && webhook != child
            return if (token != null && validWebhook) {
                PilotSecrets(token, checkNotNull(webhook), checkNotNull(child), password, generation, row)
            } else {
                null
            }
        }
    }
}

internal class FilePilotCredentials(
    private val file: PilotPrivateFile,
    private val managerId: Long,
    private val environment: String,
    private val credentialLookup: suspend (Long) -> String?,
    private val clock: Clock = Clock.systemUTC(),
    admitted: PilotSecrets? = null,
    private val leasePermit: (PilotLease) -> Boolean = { true },
) : PilotCredentialSource {
    private val admittedSecrets = admitted ?: PilotSecrets.parse(file.read())
    private val retired = AtomicBoolean()
    private val mutex = Mutex()
    private var cached: CachedPilotToken? = null

    fun managerToken(): String? = manager(managerId)?.token

    override fun manager(id: Long): PilotSecret? =
        current()?.takeIf { id == managerId }?.let { PilotSecret(it.managerToken, it.managerWebhookSecret) }

    override suspend fun child(lease: PilotLease): PilotSecret? =
        mutex.withLock {
            val secrets = current()
            if (secrets == null || lease.bot == managerId || !leasePermit(lease)) {
                cached = null
                return@withLock null
            }
            val token = tokenFor(lease) ?: return@withLock null
            PilotSecret(token, hook(secrets, lease))
        }

    override fun bindingActive(lease: PilotLease): Boolean = current() != null && leasePermit(lease)

    override fun webhookMatch(
        lease: PilotLease,
        supplied: String,
    ): Boolean {
        val secrets = current() ?: return false
        return leasePermit(lease) &&
            MessageDigest.isEqual(hook(secrets, lease).toByteArray(), supplied.toByteArray())
    }

    private fun hook(
        secrets: PilotSecrets,
        lease: PilotLease,
    ): String = macTag(secrets.childWebhookKey, "$environment:$managerId:${lease.id}:${lease.bot}:${lease.epoch}")

    private suspend fun tokenFor(lease: PilotLease): String? {
        val now = clock.instant()
        val before = cached
        if (before?.lease == lease && now < before.expires) return before.token
        cached = null
        val token =
            credentialLookup(lease.bot)?.takeIf {
                WIRE_TOKEN.matches(it) &&
                    it.substringBefore(':') == lease.bot.toString()
            }
        if (token != null &&
            current() != null &&
            leasePermit(lease)
        ) {
            cached = CachedPilotToken(lease, now.plus(CACHE_TTL), token)
        }
        return cached?.token
    }

    private fun current(): PilotSecrets? {
        val latest = file.read()
        if (admittedSecrets?.matches(latest) != true) retired.set(true)
        return PilotSecrets
            .parse(latest.takeUnless { retired.get() })
            ?.takeIf { it.managerToken.substringBefore(':') == managerId.toString() }
    }
}

private class CachedPilotToken(
    val lease: PilotLease,
    val expires: Instant,
    val token: String,
) {
    override fun toString() = "CachedPilotToken(redacted)"
}

internal class PilotFileOwnership(
    private val file: PilotPrivateFile,
    private val ownerTelegramId: Long,
    private val generation: String,
    private val clock: Clock = Clock.systemUTC(),
    private val credentialBinding: String = "",
) : PilotOwnershipVerifier {
    override fun verify(binding: PilotBinding): PilotOwnerProof? {
        val row = file.read() ?: return null
        val matches =
            row.string("intentId") == binding.id.toString() &&
                row.string("botId") == binding.bot.toString() &&
                row.string("ownerTelegramId") == ownerTelegramId.toString()
        val proofAt = row.string("observedAt")?.let { runCatching { Instant.parse(it) }.getOrNull() }
        val now = clock.instant()
        val timely = proofAt != null && proofAt <= now && now < proofAt.plus(PROOF_TTL)
        val correctVersion =
            row.string("intentVersion") == binding.intentVersion.toString() && row.string("generation") == generation
        return if (matches &&
            timely &&
            correctVersion
        ) {
            PilotOwnerProof(binding, checkNotNull(proofAt), proofFingerprint(row, credentialBinding))
        } else {
            null
        }
    }

    fun permits(lease: PilotLease): Boolean {
        val row = file.read() ?: return false
        val matches =
            row.string("intentId") == lease.id.toString() &&
                row.string("botId") == lease.bot.toString() &&
                row.string("ownerTelegramId") == ownerTelegramId.toString()
        val observed = row.string("observedAt")?.let { runCatching { Instant.parse(it) }.getOrNull() }
        val onTime = observed != null && observed <= lease.startedAt && clock.instant() < observed.plus(PROOF_TTL)
        return matches &&
            onTime &&
            row.string("generation") == generation &&
            lease.operatorBinding == proofFingerprint(row, credentialBinding)
    }
}

private fun proofFingerprint(
    row: JsonObject,
    binding: String,
) = pilotAvatarDigest(
    (PROOF_FIELDS.joinToString("|") { row.string(it).orEmpty() } + "|" + binding).toByteArray(),
)

private val PROOF_FIELDS = listOf("intentId", "botId", "ownerTelegramId", "intentVersion", "generation", "observedAt")

private fun JsonObject.string(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content

private const val PRIVATE_FILE_LIMIT = 8192
internal val PILOT_SECRET_FORMAT = Regex("[A-Za-z0-9_-]{32,256}")
private val CACHE_TTL = Duration.ofMinutes(5)
private val PROOF_TTL = Duration.ofMinutes(15)

private val PILOT_GENERATION = Regex("[A-Za-z0-9_-]{8,80}")

internal fun macTag(
    key: String,
    data: String,
): String {
    val mac = Mac.getInstance("HmacSHA256")
    mac.init(SecretKeySpec(key.toByteArray(), "HmacSHA256"))
    return HexFormat.of().formatHex(mac.doFinal(data.toByteArray()))
}
