package com.example.bot.data.client.onboarding

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Clock
import java.time.Instant
import javax.sql.DataSource

private const val MAC_FIELD = 3
private const val TWO_READS = 2
private const val HANDOFF_SECONDS = 180L
private const val TOKEN_LENGTH = 32
private val tapPattern = Regex("n[.]([0-9a-f]{32})[.]([0-9a-fA-F]{32})[.]([0-9a-fA-F]{16})")
private val framePattern = Regex("q[.]([0-9a-f]{32})[.]([0-9a-f]{32})")
internal val stationToken = Regex("[a-f0-9]{32}")

internal fun portalState(state: String) = buildJsonObject { put("state", state) }

/** No session, application identity, Telegram credentials or guest data on either public surface. */
class SeasonPortal(
    private val source: DataSource,
    private val devices: SeasonDevices,
    private val publication: GuestPublication,
    private val clock: Clock = Clock.systemUTC(),
    private val dispatcher: CoroutineDispatcher = Dispatchers.IO,
) {
    suspend fun pair(code: String): String {
        if (!code.matches(Regex("[a-f0-9]{16}")) || !devices.configured) fail("validation_error")
        val secret = stationSecret()
        locked("pairing_hash", stationHash(code)) { sql, point, now ->
            if (point.nfc || point.state != "CHECK" || now >= point.row.instant("pairing_until")) fail("not_found")
            sql.update(
                "UPDATE season_stations SET pairing_hash=NULL,pairing_until=NULL,screen_hash=?," +
                    "seen_at=NULL,revision=revision+1 WHERE point_id=?",
                stationHash(secret),
                point.id,
            )
        } ?: fail("not_found")
        return secret
    }

    suspend fun screen(secret: String): JsonObject {
        if (!stationToken.matches(secret)) return portalState("pair")
        return locked("screen_hash", stationHash(secret)) { sql, point, now ->
            if (point.nfc || !devices.configured || point.state !in setOf("CHECK", "ACTIVE", "VERIFIED")) {
                return@locked portalState("pair")
            }
            val screen = SeasonDisplay(sql, point, devices, now)
            screen.heartbeat(secret, published(sql, point.club))
        } ?: portalState("pair")
    }

    suspend fun exchange(fragment: String): JsonObject {
        val tap = tapPattern.matchEntire(fragment)
        val parts = (tap ?: framePattern.matchEntire(fragment))?.groupValues ?: return portalState("invalid")
        return locked("handle", parts[1]) { sql, point, now ->
            if (point.nfc != (tap != null)) return@locked portalState("invalid")
            val door = StationDoor(sql, point, now, devices)
            val launch = if (point.nfc) door.scan(parts) else door.frame(parts[2])
            if (launch == null) return@locked portalState(door.state)
            val club = published(sql, point.club) ?: return@locked portalState("unavailable")
            door.links(launch, checkNotNull(club["name"]))
        } ?: portalState("invalid")
    }

    private fun published(
        sql: OnboardingSql,
        club: Long,
    ): DbRow? {
        if (club !in publication.clubIds || publication.allowedTelegramIds?.isEmpty() == true) return null
        return sql.publishedGuestClubs(publication.copy(publishedClubIds = setOf(club)), null).singleOrNull()
    }

    // Lock order shared with authenticated operations. Resolve the immutable parent, lock it,
    // then re-read the actual credential to handle racing replacement and revocation.
    private suspend fun <T> locked(
        field: String,
        value: String,
        block: (OnboardingSql, Station, Instant) -> T,
    ): T? =
        withContext(dispatcher) {
            source.connection.use { connection ->
                connection.autoCommit = false
                try {
                    val sql = OnboardingSql(connection)
                    if (!sql.stationsPresent) return@withContext null
                    val parent =
                        sql.row(
                            "SELECT w.client_id FROM season_stations p " +
                                "JOIN client_working_clubs w ON w.club_id=p.club_id " +
                                "WHERE p.$field=?",
                            value,
                        ) ?: return@withContext null
                    sql.row(
                        "SELECT id FROM clients WHERE id=? AND is_active=TRUE AND archived_at IS NULL" +
                            sql.updateLock(),
                        parent.long("client_id"),
                    ) ?: return@withContext null
                    val row = sql.row(POINT_SELECT + "WHERE p.$field=?", value) ?: return@withContext null
                    val answer = block(sql, Station(row), clock.instant())
                    currentCoroutineContext().ensureActive()
                    connection.commit()
                    answer
                } finally {
                    connection.rollback()
                }
            }
        }
}

private class StationDoor(
    private val sql: OnboardingSql,
    private val point: Station,
    private val now: Instant,
    private val devices: SeasonDevices,
) {
    var state = "invalid"
        private set
    private val season by lazy { SeasonStore(sql, point.club, now, devices) }
    private val gate by lazy { season.gate(point, now) }

    fun scan(parts: List<String>): String? {
        val material = devices.material(point.handle) ?: return reject("unavailable")
        val ctr = Ntag424.counter(material, stationHex.parseHex(parts[2]), stationHex.parseHex(parts[MAC_FIELD]))
        val ticket = stationHash(parts.joinToString(".").lowercase()).take(TOKEN_LENGTH)
        return when {
            ctr == null || !point.accepts(material) || point.state == "PENDING" -> null
            ctr <= point.row.long("high_water") -> existing(ticket, ctr)
            else -> observe(ctr, ticket)
        }
    }

    private fun observe(
        ctr: Int,
        ticket: String,
    ): String? {
        val changed =
            sql.update(
                "UPDATE season_tag_registry SET high_water=? WHERE handle=? AND high_water<?",
                ctr,
                point.handle,
                ctr,
            )
        if (changed != 1) return reject("retry")
        return when (point.state) {
            "CHECK" -> calibrate()
            "VERIFIED" -> reject("verified")
            "ACTIVE" -> {
                sql.update("UPDATE season_stations SET seen_at=? WHERE point_id=?", now, point.id)
                issue(ticket, ctr)
            }
            else -> reject("disabled")
        }
    }

    private fun calibrate(): String? {
        val count = point.row.long("check_reads").toInt() + 1
        val completed = count >= TWO_READS
        sql.update(
            "UPDATE season_stations SET state=?,check_reads=?,seen_at=?,revision=revision+1 WHERE point_id=?",
            if (completed) "VERIFIED" else "CHECK",
            count,
            now,
            point.id,
        )
        return reject(if (completed) "verified" else "control")
    }

    fun frame(value: String): String? {
        if (!point.available(devices, now)) return reject("disabled")
        val frame =
            sql.row(
                "SELECT * FROM season_display_frames WHERE point_id=? AND frame_hash=?",
                point.id,
                stationHash(value),
            )
        val ticket = stationHash("screen:$value").take(TOKEN_LENGTH)
        return when {
            frame == null || frame.long("revision") != point.revision -> reject("rescan")
            now >= frame.instant("valid_until") || frame["context_hash"] != gate?.stamp -> reject("rescan")
            record(ticket) != null -> existing(ticket, null)
            else -> issue(ticket, null)
        }
    }

    private fun record(ticket: String): DbRow? =
        sql.row(
            "SELECT * FROM season_transitions WHERE point_id=? AND ticket_hash=?",
            point.id,
            stationHash(ticket),
        )

    private fun existing(
        ticket: String,
        count: Int?,
    ): String? {
        // A duplicate observation can only reopen the original unexpired handoff, never issue another.
        val prior = record(ticket)
        if (prior != null && prior["tag_counter"]?.toInt() == count && gate?.matches(prior, point, now) == true) {
            return ticket
        }
        return reject(if (point.nfc) "retry" else "rescan")
    }

    private fun issue(
        ticket: String,
        count: Int?,
    ): String? {
        val active = gate ?: return reject(if (season.paused) "paused" else "closed")
        val until = minOf(active.end, now.plusSeconds(HANDOFF_SECONDS))
        sql.update(
            "INSERT INTO season_transitions(ticket_hash,club_id,point_id,revision,handle,tag_counter,event_id," +
                "event_title,night_id,context_hash,issued_at,valid_until) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            stationHash(ticket),
            point.club,
            point.id,
            point.revision,
            point.handle,
            count,
            active.date.event.toLong(),
            active.date.title,
            active.date.night.toLong(),
            active.stamp,
            now,
            until,
        )
        return ticket
    }

    private fun reject(reason: String): String? {
        state = reason
        return null
    }

    fun links(
        ticket: String,
        name: String,
    ): JsonObject {
        val branded = devices.brandedName(sql, point.club, now)
        if (branded == null && devices.bot == null) return portalState("unavailable")
        val launch = "gc_${point.club}_x_$ticket"
        return buildJsonObject {
            put("state", "choose")
            put("name", name)
            put("method", point.method)
            put("launch", launch)
            put("common", devices.bot)
            put("branded", branded)
        }
    }
}
