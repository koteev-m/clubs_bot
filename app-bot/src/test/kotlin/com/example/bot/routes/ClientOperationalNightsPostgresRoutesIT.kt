package com.example.bot.routes

import org.junit.jupiter.api.Tag
import javax.sql.DataSource

@Tag("it")
class ClientOperationalNightsPostgresRoutesIT : ClientOperationalNightsRoutesDataTest() {
    override fun databaseAt(
        target: String?,
        block: (DataSource) -> Unit,
    ) = withFreshRoutePostgresDatabase(target, block)
}
