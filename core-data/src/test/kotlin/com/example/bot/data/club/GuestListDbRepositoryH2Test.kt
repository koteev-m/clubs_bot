package com.example.bot.data.club

import com.example.bot.club.GuestListOwnerType
import com.example.bot.club.GuestListStatus
import com.example.bot.data.TestDatabase
import com.example.bot.data.booking.EventsTable
import kotlinx.coroutines.runBlocking
import org.jetbrains.exposed.sql.Table
import org.jetbrains.exposed.sql.insert
import org.jetbrains.exposed.sql.transactions.transaction
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNotNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset

class GuestListDbRepositoryH2Test {
    private lateinit var fixture: TestDatabase
    private val database get() = fixture.database

    private val fixedInstant: Instant = Instant.parse("2024-05-05T12:00:00Z")
    private val fixedClock: Clock = Clock.fixed(fixedInstant, ZoneOffset.UTC)

    @BeforeEach
    fun setUp() {
        fixture = TestDatabase()
        verifyGuestListMigrationsApplied()
    }

    private fun verifyGuestListMigrationsApplied() {
        fixture.dataSource.connection.use { connection ->
            connection.createStatement().use { statement ->
                val versions =
                    statement
                        .executeQuery("SELECT version FROM flyway_schema_history")
                        .use { resultSet ->
                            buildList {
                                while (resultSet.next()) {
                                    add(resultSet.getString("version"))
                                }
                            }
                        }

                val normalizedVersions = versions.filterNotNull().map { it.trimStart('0') }.toSet()

                assertTrue(
                    normalizedVersions.containsAll(setOf("17", "18")),
                    "Unexpected migration versions: $versions",
                )
            }
        }
    }

    @AfterEach
    fun tearDown() {
        if (::fixture.isInitialized) fixture.close()
    }

    @Test
    fun `insertMany returns stable entries`() =
        runBlocking {
            val ownerId = insertUser(username = "owner", displayName = "Owner")
            val clubId = insertClub(name = "Nebula")
            val eventId =
                insertEvent(
                    clubId = clubId,
                    title = "Opening",
                    startAt = fixedInstant,
                    endAt = fixedInstant.plusSeconds(3600),
                )

            val guestListRepo = GuestListDbRepository(database, fixedClock)
            val entryRepo = GuestListEntryDbRepository(database, fixedClock)

            val guestList =
                guestListRepo.create(
                    NewGuestList(
                        clubId = clubId,
                        eventId = eventId,
                        promoterId = ownerId,
                        ownerType = GuestListOwnerType.PROMOTER,
                        ownerUserId = ownerId,
                        title = "VIP",
                        capacity = 10,
                        arrivalWindowStart = fixedInstant,
                        arrivalWindowEnd = fixedInstant.plusSeconds(1800),
                        status = GuestListStatus.ACTIVE,
                    ),
                )

            val entries =
                entryRepo.insertMany(
                    guestList.id,
                    listOf(
                        NewGuestListEntry(displayName = "Alice", telegramUserId = null),
                        NewGuestListEntry(displayName = "Bob", telegramUserId = null),
                        NewGuestListEntry(displayName = "Charlie", telegramUserId = null),
                    ),
                )

            assertEquals(3, entries.size)
            assertEquals(3, entries.count { it.id > 0 })

            assertEquals(fixedInstant, guestList.createdAt)
            assertEquals(fixedInstant, guestList.updatedAt)
            entries.forEach { entry ->
                assertEquals(fixedInstant, entry.createdAt)
                assertEquals(fixedInstant, entry.updatedAt)
            }

            val first = entries.first()
            assertEquals(first, entryRepo.findById(first.id))

            val byList = entryRepo.listByGuestList(guestList.id)
            assertEquals(entries.toSet(), byList.toSet())
            assertNotNull(guestList)
        }

    private fun insertClub(
        name: String,
        timezone: String = "Europe/Moscow",
    ): Long =
        transaction(database) {
            TestClubsTable
                .insert {
                    it[TestClubsTable.name] = name
                    it[TestClubsTable.description] = null
                    it[TestClubsTable.timezone] = timezone
                    it[TestClubsTable.adminChannelId] = null
                    it[TestClubsTable.bookingsTopicId] = null
                    it[TestClubsTable.checkinTopicId] = null
                    it[TestClubsTable.qaTopicId] = null
                } get TestClubsTable.id
        }

    private fun insertEvent(
        clubId: Long,
        title: String,
        startAt: Instant,
        endAt: Instant,
    ): Long =
        transaction(database) {
            EventsTable
                .insert {
                    it[EventsTable.clubId] = clubId
                    it[EventsTable.title] = title
                    it[EventsTable.startAt] = startAt.atOffset(ZoneOffset.UTC)
                    it[EventsTable.endAt] = endAt.atOffset(ZoneOffset.UTC)
                    it[EventsTable.isSpecial] = false
                    it[EventsTable.posterUrl] = null
                } get EventsTable.id
        }

    private fun insertUser(
        username: String,
        displayName: String,
    ): Long =
        transaction(database) {
            TestUsersTable
                .insert {
                    it[TestUsersTable.telegramUserId] = null
                    it[TestUsersTable.username] = username
                    it[TestUsersTable.displayName] = displayName
                    it[TestUsersTable.phoneE164] = null
                } get TestUsersTable.id
        }
}

private object TestClubsTable : Table("clubs") {
    val id = long("id").autoIncrement()
    val name = text("name")
    val description = text("description").nullable()
    val timezone = text("timezone")
    val adminChannelId = long("admin_channel_id").nullable()
    val bookingsTopicId = integer("bookings_topic_id").nullable()
    val checkinTopicId = integer("checkin_topic_id").nullable()
    val qaTopicId = integer("qa_topic_id").nullable()
    override val primaryKey = PrimaryKey(id)
}

private object TestUsersTable : Table("users") {
    val id = long("id").autoIncrement()
    val telegramUserId = long("telegram_user_id").nullable()
    val username = text("username").nullable()
    val displayName = text("display_name").nullable()
    val phoneE164 = text("phone_e164").nullable()
    override val primaryKey = PrimaryKey(id)
}
