package com.example.bot.data

import com.zaxxer.hikari.HikariDataSource
import org.h2.api.ErrorCode
import org.jetbrains.exposed.sql.transactions.TransactionManager
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertSame
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows
import java.sql.Connection
import java.sql.DriverManager
import java.sql.SQLException
import java.util.concurrent.CancellationException

class TestDatabaseLifecycleTest {
    @Test
    fun `failed pool cleanup preserves the original cancellation during setup`() {
        val cancellation = CancellationException("setup cancelled")
        val cleanup = IllegalStateException("close failed")
        val pool =
            object : HikariDataSource() {
                override fun getConnection(): Connection = throw cancellation

                override fun close() {
                    super.close()
                    throw cleanup
                }
            }

        val thrown = assertThrows<CancellationException> { prepareTestDatabase(pool) }
        assertSame(cancellation, thrown)
        assertSame(cleanup, thrown.suppressed.single())
        assertTrue(pool.isClosed)
    }

    @Test
    fun `closing each fixture removes its migrated H2 database without closing a sibling`() {
        TestDatabase().use { control ->
            val manager = requireNotNull(TransactionManager.managerFor(control.database))
            repeat(2) {
                val fixture = TestDatabase()
                val url = fixture.dataSource.jdbcUrl
                fixture.close()
                assertTrue(fixture.dataSource.isClosed)
                val missing =
                    assertThrows<SQLException> {
                        DriverManager.getConnection("$url;IFEXISTS=TRUE", "sa", "").use { }
                    }
                assertEquals(ErrorCode.DATABASE_NOT_FOUND_WITH_IF_EXISTS_1, missing.errorCode)
            }
            assertSame(manager, TransactionManager.managerFor(control.database))
            assertMigrated(control)
        }
    }

    private fun assertMigrated(control: TestDatabase) {
        control.dataSource.connection.use { connection ->
            connection.createStatement().use { statement ->
                statement.executeQuery("SELECT COUNT(*) FROM flyway_schema_history").use { rows ->
                    assertTrue(rows.next())
                    assertTrue(rows.getInt(1) > 0)
                }
            }
        }
    }

    @Test
    fun `cancellation preserves the exception and unregisters the owned Exposed manager`() {
        val fixture = TestDatabase()
        val cancellation = CancellationException("fixture cancelled")
        val thrown =
            assertThrows<CancellationException> {
                fixture.use { throw cancellation }
            }
        assertSame(cancellation, thrown)
        assertTrue(fixture.dataSource.isClosed)
        assertNull(TransactionManager.managerFor(fixture.database))
    }
}
