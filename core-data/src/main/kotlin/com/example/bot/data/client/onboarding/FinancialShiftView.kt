package com.example.bot.data.client.onboarding

import com.example.bot.data.finance.ShiftReportRevenueEntry
import com.example.bot.data.finance.nonTotalIndicators
import com.example.bot.data.finance.totalRevenue
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.math.BigInteger

internal class FinancialShiftView(
    sql: OnboardingSql,
    clubId: Long,
    night: DbRow,
    report: DbRow,
    receipts: FinancialShiftReceipts,
) {
    val reportId = report.long("id")
    val start = report.instant("night_start_utc")
    val closed = report["status"] == "CLOSED"
    private val storedBracelets =
        sql
            .rows("SELECT * FROM shift_report_bracelets WHERE report_id=? ORDER BY bracelet_type_id", reportId)
            .associateBy { checkNotNull(it["bracelet_type_id"]) }
    private val storedArticles =
        sql
            .rows("SELECT * FROM shift_report_revenue_entries WHERE report_id=? ORDER BY order_index,id", reportId)
            .associateBy { it["article_id"] ?: "stored-${it["id"]}" }

    private val braceletRows =
        sql
            .rows(
                "SELECT * FROM club_bracelet_types WHERE club_id=? ORDER BY order_index,id" +
                    if (closed) "" else sql.updateLock(),
                clubId,
            ).associateBy { checkNotNull(it["id"]) }

    private val groups =
        if (closed) {
            emptyMap()
        } else {
            sql
                .rows(
                    "SELECT id,enabled FROM club_revenue_groups WHERE club_id=? ORDER BY id" + sql.updateLock(),
                    clubId,
                ).associateBy { checkNotNull(it["id"]) }
        }

    private val articleRows =
        if (closed) {
            storedArticles
        } else {
            sql
                .rows(
                    "SELECT * FROM club_revenue_articles WHERE club_id=? ORDER BY order_index,id" + sql.updateLock(),
                    clubId,
                ).associateBy { checkNotNull(it["id"]) }
        }

    val braceletTemplate = braceletRows.filterValues { it.active("enabled") }
    val articleTemplate =
        articleRows.filterValues {
            it.active("enabled") &&
                groups[it["group_id"]]?.active("enabled") == true
        }
    val braceletNames =
        buildJsonObject {
            storedBracelets.keys.forEach { put(it, braceletRows[it]?.get("name")) }
        }

    private val entries = storedArticles.values.map { it.revenueEntry() }
    private val mappedArticle =
        if (closed) {
            receipts.reconciliationArticleId
        } else {
            articleTemplate
                .filterValues { !it.active("include_in_total") && it.active("show_separately") }
                .keys
                .singleOrNull()
        }
    private val indicator =
        mappedArticle?.let { id ->
            nonTotalIndicators(entries).showSeparately.singleOrNull { it.articleId?.toString() == id }
        }
    private val reported = indicator?.amountMinor?.toBigInteger()
    val reconciliationArticleId = indicator?.articleId
    private val difference = reported?.takeIf { receipts.reliable }?.minus(receipts.amount)?.abs()
    val hasDifference: Boolean get() = difference != BigInteger.ZERO

    // Stored rows, including explicit zeros, are required for the whole enabled template.
    // Reject stale group/flags even when the article ID itself survives an edit.
    private val complete =
        !closed &&
            storedBracelets.keys.containsAll(braceletTemplate.keys) &&
            storedArticles.keys.containsAll(articleTemplate.keys) &&
            entries.all { entry ->
                articleTemplate[entry.articleId?.toString()]?.matchesArticle(entry) ?: true
            }
    private val validTotal =
        entries.filter { it.includeInTotal }.sumOf { it.amountMinor.toBigInteger() }.bitLength() < Long.SIZE_BITS
    val ready = complete && difference != null && validTotal

    val payload =
        buildJsonObject {
            put("nightId", night["night_id"])
            put("date", night["business_date"])
            put("status", report["status"])
            put("editable", !closed)
            put("people", people(report))
            put("bracelets", bracelets(receipts.braceletNames))
            put("articles", articles())
            put("receipts", receipts.view)
            put("revenueMinor", if (validTotal) totalRevenue(entries).toString() else null)
            put(
                "reconciliation",
                buildJsonObject {
                    put("reportedMinor", reported?.toString())
                    put("articleId", reconciliationArticleId?.toString())
                    put("actualMinor", receipts.amount.takeIf { receipts.reliable }?.toString())
                    put("differenceMinor", difference?.toString())
                    put("ready", ready)
                },
            )
            put("closedAt", report["closed_at"]?.let { report.instant("closed_at").toString() })
            put("reason", report["comment"].takeIf { closed })
        }

    fun response(): JsonObject {
        val revision = digest("$reportId:" + canonical(payload).toString())
        return JsonObject(payload + ("revision" to JsonPrimitive(revision)))
    }

    private fun people(report: DbRow): JsonObject =
        buildJsonObject {
            val hasInput = closed || storedArticles.isNotEmpty() || storedBracelets.isNotEmpty()
            put("women", report["people_women"]?.toIntOrNull()?.takeIf { hasInput })
            put("men", report["people_men"]?.toIntOrNull()?.takeIf { hasInput })
            put("rejected", report["people_rejected"]?.toIntOrNull()?.takeIf { hasInput })
        }

    private fun bracelets(sealedNames: JsonObject?): JsonArray =
        JsonArray(
            (if (closed) storedBracelets.keys else braceletTemplate.keys + storedBracelets.keys).map { id ->
                buildJsonObject {
                    put("id", id)
                    put("name", if (closed) sealedNames?.string(id) else braceletRows[id]?.get("name"))
                    put("editable", !closed && id in braceletTemplate)
                    put("count", storedBracelets[id]?.get("count")?.toIntOrNull())
                }
            },
        )

    private fun articles(): JsonArray =
        JsonArray(
            (if (closed) storedArticles.keys else articleTemplate.keys + storedArticles.keys).map { id ->
                val article =
                    checkNotNull(if (closed) storedArticles[id] else articleTemplate[id] ?: storedArticles[id])
                buildJsonObject {
                    put("id", id)
                    put("name", article["name"])
                    put("amountMinor", storedArticles[id]?.get("amount_minor"))
                    put("editable", !closed && id in articleTemplate)
                    put("groupId", article["group_id"])
                    put("includeInTotal", article.active("include_in_total"))
                    put("showSeparately", article.active("show_separately"))
                }
            },
        )

    private fun DbRow.matchesArticle(entry: ShiftReportRevenueEntry): Boolean =
        entry.name == this["name"] &&
            entry.groupId == long("group_id") &&
            entry.includeInTotal == active("include_in_total") &&
            entry.showSeparately == active("show_separately")

    private fun DbRow.revenueEntry(): ShiftReportRevenueEntry =
        ShiftReportRevenueEntry(
            id = long("id"),
            reportId = reportId,
            articleId = this["article_id"]?.toLong(),
            name = checkNotNull(this["name"]),
            groupId = long("group_id"),
            amountMinor = long("amount_minor"),
            includeInTotal = active("include_in_total"),
            showSeparately = active("show_separately"),
            orderIndex = long("order_index").toInt(),
        )
}

internal class FinancialShiftReceipts(
    snapshot: JsonObject?,
    hasUnclassified: Boolean = false,
) {
    val braceletNames = snapshot?.get("braceletNames") as? JsonObject
    val reconciliationArticleId = snapshot?.string("reconciliationArticleId")
    private val operations = (snapshot?.get("operations") as? JsonArray).orEmpty().filterIsInstance<JsonObject>()
    private val allocations = operations.flatMap { (it["allocations"] as JsonArray).filterIsInstance<JsonObject>() }
    val available = snapshot != null
    val amount = operations.sumOf { it.minor("amountMinor") }
    val reliable = available && !hasUnclassified && operations.all(::balanced)
    val view =
        buildJsonObject {
            put("available", available)
            put("reliable", reliable)
            put("amountMinor", amount.takeIf { reliable }?.toString())
            put("cashMinor", operations.sumOf { it.tender("CASH", "cashMinor") }.takeIf { reliable }?.toString())
            put("cardMinor", operations.sumOf { it.tender("CARD", "cardMinor") }.takeIf { reliable }?.toString())
            put("operations", JsonArray(operations))
            put(
                "allocations",
                JsonArray(
                    allocations.groupBy { it.string("code") to it.string("name") }.map { (category, amounts) ->
                        buildJsonObject {
                            put("code", category.first)
                            put("name", category.second)
                            put("amountMinor", amounts.sumOf { it.minor("amountMinor") }.toString())
                        }
                    },
                ),
            )
        }

    private fun balanced(operation: JsonObject): Boolean {
        val amount = operation.minor("amountMinor")
        val cash = operation.tender("CASH", "cashMinor")
        val card = operation.tender("CARD", "cardMinor")
        val parts = (operation["allocations"] as JsonArray).filterIsInstance<JsonObject>()
        return cash + card == amount &&
            parts.sumOf { it.minor("amountMinor") } == amount &&
            operation.string("method") in setOf("CASH", "CARD", "MIXED")
    }

    private fun JsonObject.minor(key: String): BigInteger = string(key)?.toBigInteger() ?: BigInteger.ZERO

    private fun JsonObject.tender(
        method: String,
        splitKey: String,
    ): BigInteger =
        when (string("method")) {
            method -> minor("amountMinor")
            "MIXED" -> minor(splitKey)
            else -> BigInteger.ZERO
        }
}
