package com.example.bot.data.client.onboarding

import java.time.Instant

/**
 * The worker's configured lower bound and the club's activation are both required.
 * SQL identifiers are internal constants. No per-recipient data or application permissions here.
 */
internal enum class DeliveryStream(
    private val table: String,
) {
    BOOKING("guest_booking_notices"),
    NEWS("guest_news_deliveries"),
    STAFF("staff_notices"),
    ;

    // One Instant parameter. Use the same fence for expired leases and for new work.
    fun eligible(alias: String = table): String =
        "EXISTS (SELECT 1 FROM club_notification_rollout r WHERE " + admission(alias, withCutoff = true) + ")"

    // Never hold the rollout row while waiting for a queue row. Re-read the gate after that wait.
    fun admitted(
        sql: OnboardingSql,
        id: Long,
    ): Boolean = lockRow(sql, id) && admittedLocked(sql, id)

    fun lockRow(
        sql: OnboardingSql,
        id: Long,
    ): Boolean = sql.row("SELECT id FROM $table WHERE id=? FOR UPDATE", id) != null

    fun admittedLocked(
        sql: OnboardingSql,
        id: Long,
        skipBusy: Boolean = false,
    ): Boolean {
        val mode = if (sql.connection.metaData.databaseProductName == "PostgreSQL") " FOR SHARE" else " FOR UPDATE"
        val lock = if (skipBusy) "$mode SKIP LOCKED" else mode
        return sql.row(
            "SELECT r.club_id FROM club_notification_rollout r WHERE " +
                "EXISTS (SELECT 1 FROM $table q WHERE q.id=? AND " + admission("q") + ")" + lock,
            id,
        ) != null
    }

    // Bounded maintenance only. A locked record can wait for the next tick, pause must not wait for it.
    fun recover(
        sql: OnboardingSql,
        cutoff: Instant,
        condition: String,
        deadline: Instant,
        apply: (Long) -> Unit,
    ) {
        val rows =
            sql.rows(
                "SELECT id FROM $table WHERE $condition AND " + eligible() +
                    " ORDER BY id LIMIT 64 FOR UPDATE SKIP LOCKED",
                deadline,
                cutoff,
            )
        for (row in rows) {
            val id = row.long("id")
            if (admittedLocked(sql, id, skipBusy = true)) apply(id)
        }
    }

    private fun admission(
        alias: String,
        withCutoff: Boolean = false,
    ): String {
        val time =
            when (this) {
                BOOKING -> "$alias.created_at"
                STAFF -> "$alias.event_at"
                NEWS -> "m.created_at"
            }
        val fresh = "$time>r.enabled_at" + if (withCutoff) " AND $time>=?" else ""
        val event =
            if (this == NEWS) {
                "EXISTS (SELECT 1 FROM guest_news_campaigns m WHERE m.id=$alias.campaign_id " +
                    "AND m.club_id=r.club_id AND m.client_id=r.client_id AND m.confirmed_at>r.enabled_at AND $fresh)"
            } else {
                fresh
            }
        return "r.stream='$name' AND r.paused_at IS NULL AND r.club_id=$alias.club_id AND $alias.id>r.after_id " +
            "AND EXISTS (SELECT 1 FROM client_clubs cc JOIN clients cl ON cl.id=cc.client_id " +
            "WHERE cc.club_id=r.club_id AND cc.client_id=r.client_id AND cl.is_active=TRUE " +
            "AND cl.archived_at IS NULL) AND $event"
    }
}
