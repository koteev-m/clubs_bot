package com.example.bot.data.client.onboarding

import com.example.bot.data.booking.core.lockBookingAdmission
import com.example.bot.data.client.assignments.managerRoleCodes
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.text.Normalizer
import java.time.ZoneId
import java.util.Locale

/** Direct creation has its own durable profile; the historical approval ledger remains immutable. */
internal class DirectClubOperations(
    private val session: OnboardingSession,
) {
    private val sql get() = session.sql

    fun create(
        clientId: Long,
        body: JsonObject,
        initial: TemplateSettings? = null,
    ): MutationResult {
        body.only(
            listOf("venueName", "countryCode", "city", "cityId", "region", "address", "timezone", "applicationId"),
        )
        session.client(clientId, lock = true)
        session.member(clientId, manage = false)
        val application = savedApplication(clientId, body)
        val previous = application?.let { alreadyCreated(it.long("id")) }
        val fields = fields(body)
        val legacyFingerprint = venueFingerprint(fields)
        val fingerprint =
            digest(legacyFingerprint + ":" + fields.getValue("cityId") + ":" + fields.getValue("timezone"))
        val duplicate =
            sql.row(
                "SELECT club_id FROM client_direct_club_profiles WHERE client_id=? AND venue_fingerprint=?",
                clientId,
                fingerprint,
            )
        val existing = previous ?: duplicate?.long("club_id")
        if (existing != null) {
            if (initial != null) fail("duplicate_application")
            return result(existing, ClubOnboardingOperations(session).replayCreate(existing))
        }
        val confirmedOwner = session.requireClubCreationAuthority(clientId)
        val legacyDuplicate =
            sql.row(
                "SELECT o.club_id FROM client_club_onboarding o JOIN client_club_applications a " +
                    "ON a.id=o.application_id WHERE o.client_id=? AND a.venue_fingerprint=? AND a.timezone=?",
                clientId,
                legacyFingerprint,
                fields.getValue("timezone"),
            )
        if (legacyDuplicate != null) {
            // Historical profiles have no stable city identity. An unlinked name/address match
            // cannot silently adopt an existing club in a different same-named city or region.
            fail("duplicate_application")
        }
        ClientLimitOperations(session).requireSpace(clientId)
        val clubId =
            sql.insert(
                "INSERT INTO clubs(name,description,timezone,is_active) VALUES (?,'',?,FALSE)",
                fields.getValue("venueName"),
                fields.getValue("timezone"),
            )
        sql.update(
            "INSERT INTO client_clubs(client_id,club_id,created_at) VALUES (?,?,?)",
            clientId,
            clubId,
            session.now,
        )
        sql.update(
            "INSERT INTO client_direct_club_profiles(club_id,client_id,owner_user_id,application_id," +
                "venue_fingerprint,country_code,city,address,city_id,region,legacy_fingerprint," +
                "created_at,profile_saved_at) " +
                "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
            clubId,
            clientId,
            session.userId,
            application?.long("id"),
            fingerprint,
            fields.getValue("countryCode"),
            fields.getValue("city"),
            fields.getValue("address"),
            fields.getValue("cityId"),
            fields.getValue("region"),
            legacyFingerprint,
            session.now,
            session.now,
        )
        if (confirmedOwner) {
            session.recordBusinessClub(clientId, clubId, checkNotNull(session.userId), "OWNER_CREATE")
            if (sql.workingOperationsSchema) {
                sql.update("INSERT INTO client_working_clubs(club_id,client_id) VALUES (?,?)", clubId, clientId)
            }
        } else {
            session.bootstrapLegacyCreator(clientId, clubId)
        }
        if (initial != null) {
            check(confirmedOwner)
            initial.initialize(session, clientId, clubId)
        }
        session.audit("client.club.create", clientId, clubId, 1)
        return result(clubId, get(clubId))
    }

    fun exists(clubId: Long): Boolean =
        sql.row("SELECT club_id FROM client_direct_club_profiles WHERE club_id=?", clubId) != null

    fun get(
        clubId: Long,
        write: Boolean = false,
    ): JsonObject {
        val profile = profile(clubId)
        authorize(profile, write)
        val club =
            sql.row("SELECT name,description,timezone,is_active FROM clubs WHERE id=?", clubId) ?: fail("not_found")
        val clientId = profile.long("client_id")
        val permissions = session.profilePermissions(clientId, clubId)
        val role = session.businessRole(clientId, clubId)
        return buildJsonObject {
            put("id", clubId.toString())
            put("clientId", profile.getValue("client_id"))
            put("clientName", session.client(profile.long("client_id")).getValue("display_name"))
            put("name", club.getValue("name"))
            put("description", club["description"].orEmpty())
            put("timezone", club.getValue("timezone"))
            put("countryCode", profile.getValue("country_code"))
            put("cityId", profile.getValue("city_id"))
            put("region", profile.getValue("region"))
            listOf("city", "address", "unit").forEach { put(it, profile.getValue(it)) }
            put("version", profile.getValue("profile_version"))
            put("savedAt", profile.instant("profile_saved_at").toString())
            put("permissions", strings(permissions))
            val guestProgram = session.guestProgramCapabilities(clientId, clubId)
            if (guestProgram.isNotEmpty()) put("guestProgramPermissions", strings(guestProgram.sorted()))
            if (session.sql.rewardsPresent) {
                val rewards = session.rewardAccess(clientId, clubId).permissions
                if (rewards.isNotEmpty()) put("rewardPermissions", strings(rewards.sorted()))
            }
            role?.let { put("businessRole", it) }
            val assignedRoles = session.managerRoleCodes(clientId, clubId)
            if ("PROMOTER" in assignedRoles) {
                put("promoterAssigned", true)
                put("selfPromoterId", checkNotNull(session.userId).toString())
            }
            if (assignedRoles.isNotEmpty() && session.promoAvailable(clientId, clubId)) put("promoDesk", true)
            session.putManagerProfile(this, clientId, clubId)
            put(
                "canPreviewBooking",
                !club.active() && session.canPreviewClub(clientId, clubId, profile.long("owner_user_id")),
            )
            put("availableActions", profileActions(permissions, role))
        }
    }

    fun update(
        clubId: Long,
        body: JsonObject,
    ): MutationResult {
        body.only(listOf("expectedVersion", "name", "description", "timezone"))
        val clientId = session.requireProfileEdit(clubId, body)
        val profile = profile(clubId)
        if (clientId != profile.long("client_id")) fail("not_found")
        if (body.id("expectedVersion") != profile.long("profile_version")) fail("version_conflict")
        val club = get(clubId)
        val merged = JsonObject(club + body)
        val name = merged.text("name", NAME_LIMIT, required = true)
        val description = merged.text("description", DESCRIPTION_LIMIT)
        if ("timezone" in body) {
            val timezone = body.text("timezone", TIMEZONE_LIMIT, required = true)
            if (timezone !in ZoneId.getAvailableZoneIds()) fail("validation_error")
            if (timezone != club.text("timezone", TIMEZONE_LIMIT, required = true) &&
                sql.automaticWorkingClub(profile.long("client_id"), clubId)
            ) {
                check(sql.lockBookingAdmission(clubId))
                val query = "SELECT 1 AS present FROM club_operational_nights WHERE club_id=? LIMIT 1"
                if (sql.row(query, clubId) != null) {
                    fail("calendar_timezone_locked")
                }
            }
            sql.update(
                "UPDATE clubs SET name=?,description=?,timezone=? WHERE id=?",
                name,
                description,
                timezone,
                clubId,
            )
        } else {
            sql.update("UPDATE clubs SET name=?,description=? WHERE id=?", name, description, clubId)
        }
        sql.update(
            "UPDATE client_direct_club_profiles SET profile_version=profile_version+1," +
                "profile_saved_at=? WHERE club_id=?",
            session.now,
            clubId,
        )
        session.audit(
            "client.club.profile.update",
            profile.long("client_id"),
            clubId,
            profile.long("profile_version") + 1,
        )
        return MutationResult("club_profile", clubId, profile.long("client_id"), get(clubId))
    }

    internal fun fields(body: JsonObject): Map<String, String> {
        val values =
            mapOf(
                "venueName" to body.text("venueName", NAME_LIMIT, required = true),
                "countryCode" to body.text("countryCode", COUNTRY_LIMIT, required = true),
                "city" to body.text("city", CITY_LIMIT, required = true),
                "cityId" to body.text("cityId", CITY_ID_LIMIT),
                "region" to body.text("region", NAME_LIMIT),
                "address" to body.text("address", ADDRESS_LIMIT, required = true),
                "timezone" to body.text("timezone", TIMEZONE_LIMIT, required = true),
                "unit" to "",
            )
        if (values["countryCode"] !in Locale.getISOCountries().toSet() ||
            values["timezone"] !in ZoneId.getAvailableZoneIds()
        ) {
            fail("validation_error")
        }
        return values
    }

    private fun savedApplication(
        clientId: Long,
        body: JsonObject,
    ): DbRow? {
        if (!body.containsKey("applicationId")) return null
        return sql.row(
            "SELECT * FROM client_club_applications WHERE id=? AND client_id=? AND author_user_id=?",
            body.id("applicationId"),
            clientId,
            session.userId,
        ) ?: fail("not_found")
    }

    private fun alreadyCreated(applicationId: Long): Long? =
        (
            sql.row("SELECT club_id FROM client_club_onboarding WHERE application_id=?", applicationId)
                ?: sql.row("SELECT club_id FROM client_direct_club_profiles WHERE application_id=?", applicationId)
        )?.long("club_id")

    private fun profile(clubId: Long): DbRow =
        sql.row("SELECT * FROM client_direct_club_profiles WHERE club_id=?", clubId) ?: fail("not_found")

    private fun authorize(
        profile: DbRow,
        write: Boolean,
    ) {
        session.requireClubGrant(profile.long("club_id"), WRITE_PROFILE.takeIf { write })
    }

    private fun result(
        clubId: Long,
        view: JsonObject,
    ) = MutationResult("club_create", clubId, view.id("clientId"), view)

    private companion object {
        const val NAME_LIMIT = 255
        const val COUNTRY_LIMIT = 2
        const val CITY_LIMIT = 128
        const val CITY_ID_LIMIT = 32
        const val ADDRESS_LIMIT = 512
        const val TIMEZONE_LIMIT = 64
        const val DESCRIPTION_LIMIT = 2000
    }
}

internal fun venueFingerprint(fields: Map<String, String>): String =
    digest(
        listOf("venueName", "countryCode", "city", "address", "unit").joinToString("|") {
            Normalizer
                .normalize(fields.getValue(it), Normalizer.Form.NFKC)
                .lowercase(Locale.ROOT)
                .replace(Regex("\\s+"), " ")
                .trim()
        },
    )
