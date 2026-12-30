package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Duration
import java.time.Instant
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

private const val FRAME_TOKEN_LENGTH = 32

/** The tablet can only request a view. Frame lifetime and rotation use server time. */
internal class SeasonDisplay(
    private val sql: OnboardingSql,
    private val point: Station,
    private val devices: SeasonDevices,
    private val now: Instant,
) {
    fun heartbeat(
        secret: String,
        club: DbRow?,
    ): JsonObject {
        val store = SeasonStore(sql, point.club, now, devices)
        if (club == null || !store.equipment.configured) return portalState("unavailable")
        // Pairing consumes a one-time code but cannot prove that the screen received
        // the cookie. Only the first authenticated heartbeat can verify this display.
        if (point.state == "CHECK") {
            sql.update(
                "UPDATE season_stations SET state='VERIFIED',revision=revision+1,seen_at=? WHERE point_id=?",
                now,
                point.id,
            )
        } else {
            sql.update("UPDATE season_stations SET seen_at=? WHERE point_id=?", now, point.id)
        }
        sql.update("DELETE FROM season_display_frames WHERE point_id=? AND valid_until<=?", point.id, now)
        val name = checkNotNull(club["name"])
        val gate = store.gate(point, now)
        return if (gate == null) {
            buildJsonObject {
                val state =
                    when {
                        point.state == "VERIFIED" || point.state == "CHECK" -> "verified"
                        store.paused -> "paused"
                        else -> "closed"
                    }
                put("state", state)
                put("name", name)
                put("point", point.policy.name)
            }
        } else {
            frame(secret, name, gate)
        }
    }

    private fun frame(
        secret: String,
        name: String,
        gate: SeasonGate,
    ): JsonObject {
        val seconds = point.policy.seconds.toLong()
        val step = seconds / 2
        val start = Instant.ofEpochSecond(now.epochSecond / step * step)
        val deadline = minOf(gate.end, start.plusSeconds(seconds))
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(secret.encodeToByteArray(), "HmacSHA256"))
        val payload = "${point.id}:${gate.stamp}:$start"
        val code = stationHex.formatHex(mac.doFinal(payload.encodeToByteArray())).take(FRAME_TOKEN_LENGTH)
        val digest = stationHash(code)
        if (sql.row("SELECT 1 FROM season_display_frames WHERE frame_hash=?", digest) == null) {
            sql.update(
                "INSERT INTO season_display_frames(frame_hash,point_id,revision,context_hash,valid_until) " +
                    "VALUES(?,?,?,?,?)",
                digest,
                point.id,
                point.revision,
                gate.stamp,
                deadline,
            )
        }
        return buildJsonObject {
            put("state", "show")
            put("name", name)
            put("point", point.policy.name)
            put("event", gate.date.title)
            put("remainingMs", Duration.between(now, deadline).toMillis())
            put("lifetime", seconds)
            put("frame", "${devices.host}/season/tap#q.${point.handle}.$code")
        }
    }
}
