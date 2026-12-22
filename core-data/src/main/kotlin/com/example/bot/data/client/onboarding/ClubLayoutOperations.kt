package com.example.bot.data.client.onboarding

import com.example.bot.data.booking.core.lockBookingAdmission
import com.example.bot.data.layout.LayoutDbRepository
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.Base64

/** Every read and command shares the client lock with revocation, then checks exact current grants. */
internal class ClubLayoutOperations(
    private val session: OnboardingSession,
) {
    private val sql get() = session.sql

    fun get(
        clubId: Long,
        write: Boolean = false,
    ): JsonObject {
        val clientId = session.requireClubGrant(clubId, WRITE_LAYOUT.takeIf { write })
        session.requireFloorSection(clientId, clubId, READ_FLOOR_LAYOUT)
        val writable = session.hasClubGrant(clientId, clubId, WRITE_LAYOUT)
        val views = ClubLayoutViews(sql, session.now)
        return buildJsonObject {
            put("id", clubId.toString())
            put("clubId", clubId.toString())
            put("clientId", clientId.toString())
            put(
                "permissions",
                JsonArray(
                    (listOf(READ_CLUB) + if (writable) listOf(WRITE_LAYOUT) else emptyList()).map(::JsonPrimitive),
                ),
            )
            put("reservedTableNumbers", views.reservedNumbers(clubId))
            put(
                "halls",
                JsonArray(
                    sql.rows("SELECT * FROM halls WHERE club_id=? ORDER BY id", clubId).map { views.hall(it) },
                ),
            )
        }
    }

    fun plan(
        clubId: Long,
        body: JsonObject,
    ): JsonObject {
        body.only(listOf("hallId", "layoutRevision", "sha256"))
        val working = "layoutRevision" in body || "sha256" in body
        val clientId = session.requireClubGrant(clubId, READ_NIGHT_DESK.takeIf { working })
        if (!working) session.requireFloorSection(clientId, clubId, READ_FLOOR_LAYOUT)
        val hallId = body.id("hallId")
        val revision = if (working) body.id("layoutRevision") else null
        val digest = if (working) body.string("sha256") ?: fail("validation_error") else null
        val hall = hall(clubId, hallId)
        if (working && !hall.active()) fail("not_found")
        val byRevision = if (working) " AND h.layout_revision=? AND p.sha256=? AND h.is_active=TRUE" else ""
        return sql.connection
            .prepareStatement(
                "SELECT p.bytes,p.content_type,p.sha256,p.size_bytes FROM hall_plans p " +
                    "JOIN halls h ON h.id=p.hall_id WHERE p.hall_id=? AND h.club_id=?" + byRevision,
            ).use { statement ->
                statement.setLong(1, hallId)
                statement.setLong(2, clubId)
                if (revision != null) {
                    statement.setLong(PLAN_REVISION_PARAM, revision)
                    statement.setString(PLAN_DIGEST_PARAM, digest)
                }
                statement.executeQuery().use { rows ->
                    if (!rows.next()) fail(if (working) "version_conflict" else "not_found")
                    buildJsonObject {
                        put("bytesBase64", Base64.getEncoder().encodeToString(rows.getBytes("bytes")))
                        put("contentType", rows.getString("content_type"))
                        put("sha256", rows.getString("sha256"))
                        put("sizeBytes", rows.getLong("size_bytes"))
                    }
                }
            }
    }

    fun mutate(
        clubId: Long,
        operation: OnboardingMutation,
        body: JsonObject,
    ): MutationResult {
        val clientId = session.requireClubGrant(clubId, WRITE_LAYOUT)
        val automatic = sql.automaticWorkingClub(clientId, clubId)
        if (automatic || operation == OnboardingMutation.CLUB_TABLE_UPDATE) check(sql.lockBookingAdmission(clubId))
        session.calendarClub(clubId, lock = true)
        var tableIds = emptyList<Long>()
        var zoneId: Long? = null
        var planRemoved: Boolean? = null
        val hallId =
            if (operation == OnboardingMutation.CLUB_HALL_CREATE) {
                createHall(clubId, body, automatic)
            } else {
                val hallId = body.id("hallId")
                val hall = hall(clubId, hallId)
                if (body.id("expectedVersion") != hall.long("layout_revision")) fail("version_conflict")
                when (operation) {
                    OnboardingMutation.CLUB_HALL_UPDATE -> updateHall(clubId, hallId, body)
                    OnboardingMutation.CLUB_ZONE_CREATE, OnboardingMutation.CLUB_ZONE_UPDATE,
                    OnboardingMutation.CLUB_ZONE_REMOVE,
                    ->
                        zoneId = ClubLayoutZones(session).mutate(hallId, operation, body)
                    OnboardingMutation.CLUB_TABLE_CREATE, OnboardingMutation.CLUB_TABLE_BATCH_CREATE ->
                        tableIds = ClubLayoutTables(session).create(clubId, hallId, operation, body)
                    OnboardingMutation.CLUB_TABLE_UPDATE ->
                        tableIds = listOf(ClubLayoutTables(session).update(clubId, hallId, body))
                    OnboardingMutation.CLUB_PLAN_UPLOAD -> ClubLayoutPlans(session).upload(hallId, body)
                    OnboardingMutation.CLUB_PLAN_REMOVE -> planRemoved = ClubLayoutPlans(session).remove(hallId, body)
                    else -> fail("validation_error")
                }
                if (planRemoved != false) {
                    sql.update(
                        "UPDATE halls SET layout_revision=layout_revision+1,updated_at=? WHERE id=?",
                        session.now,
                        hallId,
                    )
                }
                hallId
            }
        val version = hall(clubId, hallId).long("layout_revision")
        val action =
            when (operation) {
                OnboardingMutation.CLUB_HALL_CREATE -> "client.club.layout.hall.create"
                OnboardingMutation.CLUB_HALL_UPDATE -> "client.club.layout.hall.update"
                OnboardingMutation.CLUB_ZONE_CREATE -> "client.club.layout.zone.create"
                OnboardingMutation.CLUB_ZONE_UPDATE -> "client.club.layout.zone.update"
                OnboardingMutation.CLUB_ZONE_REMOVE -> "client.club.layout.zone.remove"
                OnboardingMutation.CLUB_TABLE_CREATE -> "client.club.layout.table.create"
                OnboardingMutation.CLUB_TABLE_BATCH_CREATE -> "client.club.layout.table.batch_create"
                OnboardingMutation.CLUB_TABLE_UPDATE -> "client.club.layout.table.update"
                OnboardingMutation.CLUB_PLAN_REMOVE -> "client.club.layout.plan.remove"
                else -> "client.club.layout.plan.upload"
            }
        sql.audit(
            checkNotNull(session.userId),
            action,
            clientId,
            clubId,
            version,
            session.now,
            session.correlation,
            buildJsonObject {
                put("hallId", hallId.toString())
                planRemoved?.let { put("removed", it) }
                zoneId?.let { put("zoneId", it.toString()) }
                tableIds.singleOrNull()?.let { put("tableId", it.toString()) }
                if (tableIds.size > 1) put("tableIds", JsonArray(tableIds.map { JsonPrimitive(it.toString()) }))
            },
        )
        if (automatic && tableIds.isNotEmpty()) {
            ClientWorkingNightPreparation(sql, clientId, clubId).prepare(session.now)
        }
        return MutationResult("club_layout", clubId, clientId, get(clubId, write = true))
    }

    private fun hall(
        clubId: Long,
        hallId: Long,
    ): DbRow = sql.row("SELECT * FROM halls WHERE id=? AND club_id=?", hallId, clubId) ?: fail("not_found")

    internal fun createHall(
        clubId: Long,
        body: JsonObject,
        automatic: Boolean,
    ): Long {
        body.only(listOf("name"))
        val name = body.text("name", HALL_NAME_LIMIT, required = true)
        requireHallName(clubId, name)
        val active = automatic || sql.rows("SELECT id FROM halls WHERE club_id=? AND is_active=TRUE", clubId).isEmpty()
        val hallId =
            sql.insert(
                "INSERT INTO halls(club_id,name,is_active,layout_revision,geometry_json," +
                    "geometry_fingerprint,created_at,updated_at) VALUES (?,?,?,1,?,?,?,?)",
                clubId,
                name,
                active,
                BASE_GEOMETRY,
                LayoutDbRepository.fingerprintFor(BASE_GEOMETRY),
                session.now,
                session.now,
            )
        sql.update(
            "INSERT INTO hall_zones(hall_id,zone_id,name,sort_order,created_at,updated_at) " +
                "VALUES (?,'main','Основная зона',1,?,?)",
            hallId,
            session.now,
            session.now,
        )
        return hallId
    }

    private fun updateHall(
        clubId: Long,
        hallId: Long,
        body: JsonObject,
    ) {
        body.only(listOf("hallId", "expectedVersion", "name"))
        val name = body.text("name", HALL_NAME_LIMIT, required = true)
        requireHallName(clubId, name, hallId)
        sql.update("UPDATE halls SET name=? WHERE id=? AND club_id=?", name, hallId, clubId)
    }

    private fun requireHallName(
        clubId: Long,
        name: String,
        excluded: Long = 0,
    ) {
        if (sql.row(
                "SELECT id FROM halls WHERE club_id=? AND LOWER(name)=LOWER(?) AND id<>?",
                clubId,
                name,
                excluded,
            ) !=
            null
        ) {
            fail("hall_name_conflict")
        }
    }

    private companion object {
        const val PLAN_REVISION_PARAM = 3
        const val PLAN_DIGEST_PARAM = 4
        const val HALL_NAME_LIMIT = 255
        const val BASE_GEOMETRY = "{\"zones\":[{\"id\":\"main\",\"name\":\"Основная зона\"}]}"
    }
}
