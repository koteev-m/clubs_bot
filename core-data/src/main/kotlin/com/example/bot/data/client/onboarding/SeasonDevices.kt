package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.Json
import java.io.IOException
import java.net.URI
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.attribute.PosixFilePermission
import java.security.SecureRandom
import java.time.Instant

private const val UID_BYTES = 7
private const val NXP_MANUFACTURER: Byte = 0x04
private const val AES_BYTES = 16
private const val LAST_KEY_VERSION = 255
private const val FILE_LIMIT = 512L

// NC424-AES-1 occupies 103 bytes before counting the lower-case ASCII host.
private const val NDEF_HOST_BYTES = 153
private val originPattern = Regex("(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}")
private const val FIELD_COUNT = 7
private const val VERSION_FIELD = 3
private const val UID_FIELD = 4
private const val META_FIELD = 5
private const val READ_FIELD = 6
private val random = SecureRandom()

internal fun stationSecret(): String = stationHex.formatHex(ByteArray(AES_BYTES).also(random::nextBytes))

/** The supplier reference is public. Material and raw UID never go to a cabinet or SQL. */
class SeasonTagMaterial(
    internal val version: Int,
    internal val uid: ByteArray,
    internal val meta: ByteArray,
    internal val read: ByteArray,
) {
    init {
        require(uid.size == UID_BYTES && version in 1..LAST_KEY_VERSION)
        require(meta.size == AES_BYTES && read.size == AES_BYTES)
    }

    internal fun valid(): Boolean =
        !meta.contentEquals(read) &&
            listOf(meta, read).all { key ->
                key.distinct().size >= MIN_DISTINCT && !key.indices.all { key[it].toInt() == it }
            }

    internal fun matches(row: DbRow) =
        row["device_hash"] == stationHash(uid) &&
            row["key_version"] == version.toString() &&
            row["read_hash"] == stationHash(read) &&
            row["meta_hash"] == stationHash(meta)

    companion object {
        private const val MIN_DISTINCT = 8
    }
}

fun interface SeasonTagVault {
    fun load(handle: String): SeasonTagMaterial?
}

/** Read-only secrets mount, with no fallback, demo profile, default key or write interface. */
internal class MountedTags(
    private val folder: Path,
) : SeasonTagVault {
    override fun load(handle: String): SeasonTagMaterial? {
        if (!handle.matches(Regex("[a-f0-9]{32}"))) return null
        val file = folder.resolve("$handle.sdm")
        return try {
            if (secure(folder) && secure(file)) inspect(file, handle) else null
        } catch (_: IOException) {
            null
        } catch (_: IllegalArgumentException) {
            null
        } catch (_: UnsupportedOperationException) {
            null
        }
    }

    private fun inspect(
        file: Path,
        handle: String,
    ): SeasonTagMaterial? {
        if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) || Files.size(file) !in 1..FILE_LIMIT) return null
        val parts = Files.readString(file).trim().split(" ")
        return if (parts.size == FIELD_COUNT && parts.take(VERSION_FIELD) == listOf("NC424-AES-1", "FIELD", handle)) {
            SeasonTagMaterial(
                parts[VERSION_FIELD].toInt(),
                stationHex.parseHex(parts[UID_FIELD]),
                stationHex.parseHex(parts[META_FIELD]),
                stationHex.parseHex(parts[READ_FIELD]),
            ).takeIf { it.valid() && it.uid.first() == NXP_MANUFACTURER }
        } else {
            null
        }
    }

    private fun secure(file: Path): Boolean =
        !Files.isSymbolicLink(file) &&
            Files.getPosixFilePermissions(file).all {
                it == PosixFilePermission.OWNER_READ || it == PosixFilePermission.OWNER_EXECUTE
            }
}

class SeasonDevices(
    origin: String? = null,
    commonBot: String? = null,
    internal val vault: SeasonTagVault? = null,
    internal val branded: Set<ClubBotRelease> = emptySet(),
    private val publication: GuestPublication? = null,
) {
    internal val host = origin?.trimEnd('/')?.takeIf { validOrigin(it) }
    internal val bot = commonBot?.removePrefix("@")?.takeIf(::stationBotName)
    internal val configured get() = host != null && (bot != null || branded.isNotEmpty())
    internal val reader get() = configured && vault != null

    internal fun material(handle: String): SeasonTagMaterial? = vault?.load(handle)?.takeIf { reader && it.valid() }

    internal fun forProgram(
        sql: OnboardingSql,
        club: Long,
        at: Instant,
    ): SeasonDevices {
        if (!configured) return this
        val allowed =
            publication == null ||
                (club in publication.clubIds && publication.allowedTelegramIds?.isEmpty() != true)
        return if (allowed && (bot != null || brandedName(sql, club, at) != null)) this else SeasonDevices()
    }

    internal fun brandedName(
        sql: OnboardingSql,
        club: Long,
        at: Instant,
    ): String? {
        if (branded.none { it.club == club }) return null
        val record =
            sql
                .row(
                    "SELECT i.document FROM club_bot_installations i JOIN client_working_clubs w " +
                        "ON w.club_id=i.club_id AND w.client_id=i.client_id WHERE i.club_id=?",
                    club,
                )?.get("document")
                ?.let { Json.decodeFromString<ClubBotRecord>(it) }
        return record
            ?.takeIf {
                it.phase == "PUBLIC" &&
                    it.club == club &&
                    it.controlValid(at.epochSecond) &&
                    branded.any { target -> target.matches(it) }
            }?.username
            ?.takeIf(::stationBotName)
    }

    companion object {
        fun configured(
            origin: String?,
            bot: String?,
            directory: String?,
            branded: Set<ClubBotRelease>,
            publication: GuestPublication,
        ): SeasonDevices {
            val mount = directory?.takeIf { it.startsWith('/') && it.length > 1 }?.let { Path.of(it) }
            val vault = mount?.takeIf { Files.isDirectory(it, LinkOption.NOFOLLOW_LINKS) }?.let(::MountedTags)
            return SeasonDevices(origin, bot, vault, branded, publication)
        }

        private fun validOrigin(value: String): Boolean =
            try {
                val uri = URI(value)
                uri.scheme == "https" &&
                    uri.host?.let { it.length <= NDEF_HOST_BYTES && originPattern.matches(it) } == true &&
                    uri.rawAuthority == uri.host &&
                    uri.rawPath.isEmpty() &&
                    uri.rawQuery == null &&
                    uri.rawFragment == null
            } catch (_: java.net.URISyntaxException) {
                false
            }
    }
}

internal fun stationBotName(value: String) = Regex("[a-zA-Z][a-zA-Z0-9_]{1,28}[bB][oO][tT]").matches(value)
