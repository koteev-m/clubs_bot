package com.example.bot.data.client.onboarding

import org.h2.api.Trigger
import java.sql.Connection
import java.sql.SQLException

class InitialSeatingSourceTrigger : Trigger {
    private lateinit var fields: IntArray

    override fun init(
        connection: Connection,
        schemaName: String,
        triggerName: String,
        tableName: String,
        before: Boolean,
        type: Int,
    ) {
        connection.createStatement().use { statement ->
            statement.executeQuery("SELECT * FROM table_sessions WHERE 1=0").use { rows ->
                fields =
                    intArrayOf(
                        rows.findColumn("initial_source_kind") - 1,
                        rows.findColumn("initial_promoter_user_id") - 1,
                    )
            }
        }
    }

    override fun fire(
        connection: Connection?,
        oldRow: Array<Any?>,
        newRow: Array<Any?>,
    ) {
        if (fields.any { oldRow[it] != newRow[it] }) throw SQLException("initial_seating_source_immutable", "23514")
    }
}
