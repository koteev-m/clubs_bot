package com.example.bot.data.client.onboarding

import com.example.bot.data.finance.ShiftReportRevenueEntry
import com.example.bot.data.finance.nonTotalIndicators
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.put
import java.math.BigInteger

internal class FinancialShiftView(
    sql: OnboardingSql,
    clubId: Long,
    night: DbRow,
    report: DbRow,
    receipts: FinancialShiftReceipts,
) {
    val automatic = report["reporting_model"] == AUTOMATIC_FINANCIAL_MODEL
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
    private val enabledArticles =
        articleRows.filterValues {
            it.active("enabled") &&
                groups[it["group_id"]]?.active("enabled") == true
        }
    private val unclassifiedRevenueSources = enabledArticles.values.any { it["report_source"] == null }
    private val unclassified = automatic && unclassifiedRevenueSources
    val articleTemplate =
        if (automatic) {
            enabledArticles.filterValues { it["report_source"] in setOf("MANUAL", "REFERENCE", "COUNT") }
        } else {
            enabledArticles
        }
    val sourcesReady = !unclassified
    val braceletNames =
        buildJsonObject {
            storedBracelets.keys.forEach { put(it, braceletRows[it]?.get("name")) }
        }

    private val entries = storedArticles.values.map { it.revenueEntry() }
    private val mappedArticle =
        if (automatic) {
            null
        } else if (closed) {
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
            (!automatic || report.active("manual_inputs_confirmed")) &&
            storedBracelets.keys.containsAll(braceletTemplate.keys) &&
            storedArticles.keys.containsAll(articleTemplate.keys) &&
            entries.all { entry ->
                val id = entry.articleId?.toString()
                articleTemplate[id]?.let { definition ->
                    definition.matchesArticle(entry) &&
                        (!automatic || definition["report_source"] == storedArticles[id]?.get("report_source"))
                } ?: true
            }
    private val manualRevenue =
        if (automatic) {
            if (closed) {
                receipts.manualRevenue
            } else if (complete && sourcesReady) {
                articleTemplate.entries
                    .filter { (_, article) ->
                        article["report_source"] == "MANUAL" && article.active("include_in_total")
                    }.sumOf { (id, _) -> storedArticles.getValue(id).long("amount_minor").toBigInteger() }
            } else {
                null
            }
        } else {
            entries.filter { it.includeInTotal }.sumOf { it.amountMinor.toBigInteger() }
        }
    private val total =
        if (automatic && closed) {
            report["closed_revenue_minor"]?.toBigInteger()
        } else {
            if (automatic) {
                manualRevenue?.takeIf { receipts.reliable }?.plus(receipts.amount)
            } else {
                manualRevenue
            }?.takeIf { (!automatic || it.signum() >= 0) && it.bitLength() < Long.SIZE_BITS }
        }
    private val history = FinancialInterimReports(sql, reportId).takeIf { automatic }
    private val submissions = history?.rows().orEmpty()
    val activeArticleIds = JsonArray(articleTemplate.keys.map(::JsonPrimitive))
    private val manualRevision =
        digest(
            canonical(
                buildJsonObject {
                    put("bracelets", bracelets(null))
                    put("articles", articles())
                },
            ).toString(),
        )
    private val submittedCurrentManual = history?.manualRevision(submissions) == manualRevision
    val ready =
        complete &&
            total != null &&
            if (automatic) {
                sourcesReady && submittedCurrentManual
            } else {
                difference != null
            }

    val payload =
        buildJsonObject {
            put("nightId", night["night_id"])
            put("date", night["business_date"])
            put("status", report["status"])
            put("editable", !closed)
            put("people", people(report))
            put("bracelets", bracelets(receipts.braceletNames))
            put("articles", articles(receipts.activeArticleIds))
            put("receipts", receipts.view)
            put("revenueMinor", total?.toString())
            if (!closed && !automatic && report["reporting_model"] != null) {
                put("legacyReportSourcesPending", unclassifiedRevenueSources)
            }
            if (automatic) {
                put("reportingModel", AUTOMATIC_FINANCIAL_MODEL)
                put("clubId", clubId.toString())
                put("shiftId", reportId.toString())
                put("timezone", night["timezone"])
                put("manualRevenueMinor", manualRevenue?.toString())
                put("receiptCorrections", receipts.corrections)
                put("interimReports", checkNotNull(history).view(submissions))
                put("manualRevision", manualRevision)
                put(
                    "closeProblems",
                    JsonArray(
                        buildList {
                            if (!closed && !sourcesReady) add(JsonPrimitive("unclassified"))
                            if (!closed && (!complete || !submittedCurrentManual)) add(JsonPrimitive("incomplete"))
                            if (!closed && !receipts.reliable) add(JsonPrimitive("receipts"))
                            val calculated = complete && sourcesReady && receipts.reliable
                            if (!closed && calculated && total == null) {
                                add(JsonPrimitive("overflow"))
                            }
                        },
                    ),
                )
            }
            put(
                "reconciliation",
                buildJsonObject {
                    put("reportedMinor", reported?.toString())
                    put("articleId", reconciliationArticleId?.toString())
                    put("actualMinor", receipts.amount.takeIf { receipts.reliable }?.toString())
                    put("differenceMinor", difference?.toString())
                    put("ready", ready && !automatic)
                },
            )
            put("closedAt", report["closed_at"]?.let { report.instant("closed_at").toString() })
            put("reason", report["comment"].takeIf { closed })
        }

    fun response(): JsonObject {
        val revision = digest("$reportId:" + canonical(payload).toString())
        return JsonObject(payload + ("revision" to JsonPrimitive(revision)))
    }

    fun hasManualDecrease(after: FinancialShiftView): Boolean {
        if (manualRevenue != null && after.manualRevenue != null && after.manualRevenue < manualRevenue) return true
        val people = payload["people"] as JsonObject
        val updatedPeople = after.payload["people"] as JsonObject
        val fewerPeople =
            people.keys.any { key ->
                val previous = (people[key] as? JsonPrimitive)?.intOrNull ?: 0
                val current = (updatedPeople[key] as? JsonPrimitive)?.intOrNull ?: 0
                current < previous
            }
        return fewerPeople ||
            after.storedBracelets.any { (id, row) ->
                row.long("count") < (storedBracelets[id]?.long("count") ?: 0)
            } ||
            after.articleTemplate.keys.any { id ->
                val old = storedArticles[id]
                val updated = after.storedArticles.getValue(id)
                old != null &&
                    old["report_source"] == updated["report_source"] &&
                    updated.long("amount_minor") < old.long("amount_minor")
            }
    }

    private fun people(report: DbRow): JsonObject =
        buildJsonObject {
            val hasInput =
                closed ||
                    if (automatic) {
                        report.active("manual_inputs_confirmed")
                    } else {
                        storedArticles.isNotEmpty() ||
                            storedBracelets.isNotEmpty()
                    }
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

    private fun articles(sealedActiveIds: Set<String>? = null): JsonArray =
        JsonArray(
            (if (closed) storedArticles.keys else articleTemplate.keys + storedArticles.keys).map { id ->
                val article =
                    checkNotNull(if (closed) storedArticles[id] else articleTemplate[id] ?: storedArticles[id])
                buildJsonObject {
                    put("id", id)
                    put("name", article["name"])
                    val stored =
                        storedArticles[id]?.takeIf {
                            !automatic ||
                                it["report_source"] == article["report_source"]
                        }
                    put("amountMinor", stored?.get("amount_minor"))
                    put("editable", !closed && id in articleTemplate)
                    put("groupId", article["group_id"])
                    val source = article["report_source"]
                    if (automatic) put("reportSource", source)
                    val included =
                        !automatic ||
                            source == "MANUAL" &&
                            if (closed) id in sealedActiveIds.orEmpty() else id in articleTemplate
                    put("includeInTotal", article.active("include_in_total") && included)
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
    val manualRevenue = snapshot?.string("manualRevenueMinor")?.toBigIntegerOrNull()
    val activeArticleIds =
        (snapshot?.get("activeArticleIds") as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.content }?.toSet()
    val corrections = snapshot?.get("receiptCorrections") as? JsonArray ?: JsonArray(emptyList())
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
