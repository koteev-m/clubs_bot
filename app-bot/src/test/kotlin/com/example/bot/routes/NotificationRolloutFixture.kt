package com.example.bot.routes

import java.io.File
import java.sql.Statement
import javax.sql.DataSource

/** Only isolated fixtures use an artificial historical boundary. */
internal fun DataSource.enableTestStream(
    club: String,
    stream: String,
) {
    connection.use { db ->
        db
            .prepareStatement(
                "INSERT INTO club_notification_rollout(client_id,club_id,stream,enabled_at,after_id) " +
                    "SELECT client_id,club_id,?,TIMESTAMP WITH TIME ZONE '1970-01-01 00:00:00+00',0 " +
                    "FROM client_clubs WHERE club_id=?",
            ).use {
                it.setString(1, stream)
                it.setLong(2, club.toLong())
                check(it.executeUpdate() == 1)
            }
    }
}

internal val streams =
    mapOf("BOOKING" to "guest_booking_notices", "STAFF" to "staff_notices", "NEWS" to "guest_news_deliveries")

internal fun DataSource.queueSnapshot(where: String = "1=1"): Map<String, List<List<String?>>> =
    connection.use { db ->
        streams.mapValues { (_, table) ->
            db.createStatement().use { statement ->
                statement.executeQuery("SELECT * FROM $table WHERE $where ORDER BY id").use { rows ->
                    buildList {
                        while (rows.next()) add((1..rows.metaData.columnCount).map { rows.getString(it) })
                    }
                }
            }
        }
    }

// Execute the same administrator transaction as psql on disposable PostgreSQL. H2 fixtures model only its boundaries.
internal fun DataSource.switchStream(
    club: String,
    stream: String,
    action: String,
    client: String? = null,
) {
    val target = club.toLong()
    connection.use { db ->
        if (db.metaData.databaseProductName == "PostgreSQL") {
            db.createStatement().use { statement ->
                val network = client?.toLong() ?: statement.network(target)
                statement.runOperator(network, target, stream, action)
            }
        } else {
            if (action == "enable") enableTestStream(club, stream)
            val scope = "WHERE club_id=$target AND stream='$stream'"
            val change = h2Boundary(action, streams.getValue(stream))
            db.createStatement().use { it.executeUpdate("UPDATE club_notification_rollout SET $change $scope") }
        }
    }
}

private fun h2Boundary(
    action: String,
    table: String,
): String =
    when (action) {
        "enable", "resume:1" ->
            "enabled_at=CURRENT_TIMESTAMP,paused_at=NULL,after_id=(SELECT COALESCE(MAX(id),0) FROM $table)"
        "pause" -> "paused_at=CURRENT_TIMESTAMP"
        else -> error("Unsupported action")
    }

private fun Statement.network(target: Long): Long =
    executeQuery("SELECT client_id FROM client_clubs WHERE club_id=$target").use {
        check(it.next())
        it.getLong(1)
    }

private fun Statement.runOperator(
    network: Long,
    target: Long,
    stream: String,
    action: String,
) {
    val script =
        File("../docs/ops/notification-rollout.sql")
            .readText()
            .replace(":'client'", "'$network'")
            .replace(":'club'", "'$target'")
            .replace(":'stream'", "'$stream'")
            .replace(":'action'", "'$action'")
    try {
        execute(script)
    } catch (failure: java.sql.SQLException) {
        execute("ROLLBACK")
        throw failure
    }
}

internal fun DataSource.seedForeignLeases(other: String) {
    val club = other.toLong()
    val past = "TIMESTAMP WITH TIME ZONE '2001-01-01 00:00:00+00'"
    val token = java.util.UUID.randomUUID()
    connection.use { db ->
        db.createStatement().use { statement ->
            check(
                statement.executeUpdate(
                    "UPDATE guest_news_deliveries SET status='SENDING',claim_id='$token',started_at=$past " +
                        "WHERE club_id=$club",
                ) == 1,
            )
            check(
                statement.executeUpdate(
                    "INSERT INTO staff_notices(link_id,club_id,recipient_id,category,opt_in,event_key,kind," +
                        "subject_id,event_at,next_attempt_at,status,claim_id,lease_until) " +
                        "SELECT '$token',$club,recipient_id,category,opt_in,event_key,kind,subject_id,event_at,$past," +
                        "'SENDING','$token',$past FROM staff_notices ORDER BY id LIMIT 1",
                ) == 1,
            )
            check(
                statement.executeUpdate(
                    "INSERT INTO guest_booking_notices(booking_id,club_id,guest_user_id,kind,created_at," +
                        "next_attempt_at,status,claim_id,lease_until,outcome) " +
                        "SELECT booking_id,$club,guest_user_id,kind,created_at,$past,'PREPARING','$token',$past," +
                        "'PREPARATION_STARTED' FROM guest_booking_notices ORDER BY id LIMIT 1",
                ) == 1,
            )
        }
    }
}
