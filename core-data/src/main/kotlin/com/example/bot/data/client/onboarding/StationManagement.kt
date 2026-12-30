package com.example.bot.data.client.onboarding

import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.put
import java.time.Instant
import java.util.UUID

private const val PAIRING_SECONDS = 300L
private const val PAIRING_LENGTH = 16
private const val MAX_POINTS = 128
private val stationJson = Json { encodeDefaults = true }

internal fun stationId(input: String): UUID =
    try {
        UUID.fromString(input).also { if (it.toString() != input) fail("validation_error") }
    } catch (_: IllegalArgumentException) {
        fail("validation_error")
    }

/** Called after the existing loyalty grant and client lock. Only staff commands change policy. */
internal class StationManagement(
    private val sql: OnboardingSql,
    private val club: Long,
    private val now: Instant,
    private val devices: SeasonDevices,
    private val calendar: List<SeasonDate>,
) {
    private val schedule = SeasonCalendar(calendar)
    private var pairing: String? = null

    fun summary(): JsonObject =
        buildJsonObject {
            put("ready", devices.configured)
            put("vault", devices.reader)
            put("host", devices.host)
            put("points", kotlinx.serialization.json.JsonArray(sql.stations(club).map(::describe)))
            pairing?.let {
                put("pairing", it)
                put("expires", now.plusSeconds(PAIRING_SECONDS).toString())
            }
        }

    private fun describe(point: Station): JsonObject =
        buildJsonObject {
            put("point", point.id.toString())
            put("version", point.revision)
            put("generation", point.generation)
            put("method", point.method)
            val resolved = point.schedule.effective(schedule)
            val policy = resolved ?: point.policy.copy(events = emptyList())
            put("policy", stationJson.encodeToJsonElement(policy))
            put("unavailableEvents", point.policy.events.size - policy.events.size)
            put("state", point.state)
            put("reads", point.row.long("check_reads"))
            put("connected", !point.nfc && point.connected(now))
            put("available", resolved != null && point.canStart(devices, now))
            put("seen", point.seen?.toString())
            if (point.nfc) {
                put("binding", point.handle)
                val tag = devices.material(point.handle)
                put("installed", tag != null && (point.state == "PENDING" || point.accepts(tag)))
                put("exhausted", point.exhausted)
            }
        }

    fun run(
        author: Long,
        input: StationCommand,
    ): JsonObject {
        if (!sql.stationsPresent) fail("not_found")
        val request = stationId(input.requestId)
        val prior =
            sql.row(
                "SELECT author_id, command_body FROM season_station_commands WHERE club_id=? AND request_id=?",
                club,
                request,
            )
        val body = Json.encodeToString(input)
        if (prior != null) {
            if (prior.long("author_id") != author || prior["command_body"] != body) fail("version_conflict")
            // A pairing credential is only returned on its first issue. A fresh command rotates it.
            return summary()
        }
        val point = if (input.action == "create") create(input) else update(input)
        sql.update(
            "INSERT INTO season_station_commands(club_id,point_id,revision,request_id,author_id," +
                "recorded_at,command_body) " +
                "VALUES(?,?,?,?,?,?,?)",
            club,
            point,
            input.version + 1,
            request,
            author,
            now,
            body,
        )
        return summary()
    }

    private fun checked(input: StationCommand): String {
        val policy = input.policy ?: fail("validation_error")
        return stationJson.encodeToString(StationSchedule.capture(policy, calendar))
    }

    private fun create(input: StationCommand): UUID {
        if (input.method !in setOf("NFC", "SCREEN") || input.version != 0L || input.point != null) {
            fail("validation_error")
        }
        if (sql.stations(club).size >= MAX_POINTS) fail("invalid_transition")
        val id = UUID.randomUUID()
        sql.update(
            "INSERT INTO season_stations(point_id,club_id,method,handle,generation,revision,state,policy) " +
                "VALUES(?,?,?,?,1,1,'PENDING',?)",
            id,
            club,
            input.method,
            stationSecret(),
            checked(input),
        )
        return id
    }

    private fun update(input: StationCommand): UUID {
        val id = stationId(input.point ?: fail("validation_error"))
        val point = sql.station(id, club)
        if (point.revision != input.version) fail("version_conflict")
        if (input.method != null || (input.action != "edit") != (input.policy == null)) fail("validation_error")
        when (input.action) {
            "edit" -> change(point, "policy=?", checked(input))
            "bind" -> bind(point)
            "pair" -> pair(point)
            "activate" -> activate(point)
            "stop" -> disconnect(point, false)
            "replace" -> disconnect(point, true)
            else -> fail("validation_error")
        }
        return id
    }

    private fun change(
        point: Station,
        assignments: String,
        vararg args: Any?,
    ) {
        val changed =
            sql.update(
                "UPDATE season_stations SET revision=revision+1,$assignments " +
                    "WHERE club_id=? AND point_id=? AND revision=?",
                *args,
                club,
                point.id,
                point.revision,
            )
        if (changed != 1) fail("version_conflict")
    }

    private fun disconnect(
        point: Station,
        replace: Boolean,
    ) {
        val next = if (replace) "PENDING" else "STOPPED"
        change(
            point,
            "state=?,handle=?,generation=?,pairing_hash=NULL,pairing_until=NULL," +
                "screen_hash=NULL,seen_at=NULL,check_reads=0",
            next,
            if (replace) stationSecret() else point.handle,
            if (replace) point.generation + 1 else point.generation,
        )
    }

    private fun bind(point: Station) {
        if (!point.nfc || point.state == "ACTIVE") fail("invalid_transition")
        val tag = devices.material(point.handle) ?: fail("self_check_in_unavailable")
        if (point.row["device_hash"] == null) {
            register(point, tag)
        } else if (!point.accepts(tag) || point.row.long("high_water") >= Ntag424.MAX_COUNTER) {
            fail("invalid_transition")
        }
        change(point, "state='CHECK',check_reads=0,seen_at=NULL")
    }

    private fun register(
        point: Station,
        tag: SeasonTagMaterial,
    ) {
        val meta = stationHash(tag.meta)
        val read = stationHash(tag.read)
        val device = stationHash(tag.uid)
        val duplicate =
            sql.row(
                "SELECT 1 FROM season_tag_registry WHERE (device_hash=? AND key_version=?) " +
                    "OR meta_hash IN (?,?) OR read_hash IN (?,?) LIMIT 1",
                device,
                tag.version,
                meta,
                read,
                meta,
                read,
            )
        if (duplicate != null) fail("version_conflict")
        sql.update(
            "INSERT INTO season_tag_registry(handle,point_id,generation,key_version,device_hash,meta_hash,read_hash) " +
                "VALUES(?,?,?,?,?,?,?)",
            point.handle,
            point.id,
            point.generation,
            tag.version,
            device,
            meta,
            read,
        )
    }

    private fun pair(point: Station) {
        if (point.nfc || !devices.configured || point.state == "ACTIVE") fail("invalid_transition")
        val key = stationSecret().take(PAIRING_LENGTH)
        change(
            point,
            "state='CHECK',pairing_hash=?,pairing_until=?,screen_hash=NULL,seen_at=NULL",
            stationHash(key),
            now.plusSeconds(PAIRING_SECONDS),
        )
        pairing = key
    }

    private fun activate(point: Station) {
        if (point.state != "VERIFIED" || !devices.configured) fail("invalid_transition")
        if (point.nfc) {
            if (!point.accepts(devices.material(point.handle)) || point.row.long("high_water") >= Ntag424.MAX_COUNTER) {
                fail("self_check_in_unavailable")
            }
        } else if (!point.connected(now)) {
            fail("self_check_in_unavailable")
        }
        change(point, "state='ACTIVE'")
    }
}
