package com.example.bot.data.support

import org.jetbrains.exposed.sql.Table
import org.jetbrains.exposed.sql.javatime.timestampWithTimeZone

object TicketsTable : Table("tickets") {
    val botEntry = uuid("club_bot_entry").nullable()
    val id = long("id").autoIncrement()
    val clubId = long("club_id")
    val userId = long("user_id")
    val bookingId = uuid("booking_id").nullable()
    val listEntryId = long("list_entry_id").nullable()
    val topic = text("topic")
    val status = text("status")
    val createdAt = timestampWithTimeZone("created_at")
    val updatedAt = timestampWithTimeZone("updated_at")
    val lastAgentId = long("last_agent_id").nullable()
    val resolutionRating = short("resolution_rating").nullable()
    override val primaryKey = PrimaryKey(id)
}

object TicketMessagesTable : Table("ticket_messages") {
    val id = long("id").autoIncrement()
    val ticketId = long("ticket_id").references(TicketsTable.id)
    val senderType = text("sender_type")
    val text = text("text")
    val attachments = text("attachments").nullable()
    val createdAt = timestampWithTimeZone("created_at")
    override val primaryKey = PrimaryKey(id)
}

object SupportReplyDeliveriesTable : Table("support_reply_deliveries") {
    val id = long("id").autoIncrement()
    val replyMessageId = long("reply_message_id")
    val ticketId = long("ticket_id")
    val recipientUserId = long("recipient_user_id")
    val actingStaffUserId = long("acting_staff_user_id")
    val actingRole = text("acting_role")
    val status = text("status")
    val failureCode = text("failure_code").nullable()
    val createdAt = timestampWithTimeZone("created_at")
    val updatedAt = timestampWithTimeZone("updated_at")
    val completedAt = timestampWithTimeZone("completed_at").nullable()

    init {
        uniqueIndex("uq_support_reply_deliveries_reply_message", replyMessageId)
        index("idx_support_reply_deliveries_ticket_id", false, ticketId)
    }

    override val primaryKey = PrimaryKey(id)
}
