package com.example.bot.data

import com.zaxxer.hikari.HikariConfig
import com.zaxxer.hikari.HikariDataSource
import org.flywaydb.core.Flyway
import org.jetbrains.exposed.sql.Database
import org.jetbrains.exposed.sql.transactions.TransactionManager
import java.io.Closeable
import java.util.UUID

class TestDatabase(
    poolSize: Int = 3,
) : Closeable {
    val dataSource: HikariDataSource
    val database: Database

    init {
        val config =
            HikariConfig().apply {
                // The fixed-size pool keeps the database alive until its last physical connection closes.
                jdbcUrl = "jdbc:h2:mem:${UUID.randomUUID()};MODE=PostgreSQL;DATABASE_TO_UPPER=false"
                driverClassName = "org.h2.Driver"
                username = "sa"
                password = ""
                maximumPoolSize = poolSize
            }
        dataSource = HikariDataSource(config)
        database = prepareTestDatabase(dataSource)
    }

    override fun close() {
        dataSource.use {
            TransactionManager.closeAndUnregister(database)
        }
    }
}

internal fun prepareTestDatabase(dataSource: HikariDataSource): Database =
    try {
        val flyway =
            Flyway
                .configure()
                .dataSource(dataSource)
                .locations("classpath:db/migration/common", "classpath:db/migration/h2")
                .cleanDisabled(false)
                .load()
        flyway.clean()
        flyway.migrate()
        Database.connect(dataSource)
    } catch (failure: Throwable) {
        // Preserve the setup failure even if closing the pool also fails.
        dataSource.use { throw failure }
    }
