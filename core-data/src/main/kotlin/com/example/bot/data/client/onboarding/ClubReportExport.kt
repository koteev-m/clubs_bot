package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put
import java.text.Normalizer
import java.time.Instant
import java.time.ZoneId
import java.util.UUID

enum class ClubExportKind(
    val fileStem: String,
    val title: String,
) {
    FINANCE_PERIOD("finance-period", "Финансовый отчёт за период"),
    FINANCE_SHIFT("finance-shift", "Закрытая финансовая смена"),
    OPERATIONS("operations", "Операционные показатели"),
}

data class ClubExportFile(
    val name: String,
    val bytes: ByteArray,
)

internal fun ClubExportKind.preview(
    session: OnboardingSession,
    clubId: Long,
    filters: JsonObject,
): JsonObject {
    val report =
        when (this) {
            ClubExportKind.FINANCE_PERIOD -> ClubFinancialPeriodReports(session, clubId).period(filters)
            ClubExportKind.FINANCE_SHIFT -> {
                filters.only(listOf("reportId"))
                ClubFinancialPeriodReports(session, clubId).detail(filters.id("reportId"))
            }
            ClubExportKind.OPERATIONS -> ClubOperationalReports(session, clubId).operations(filters)
        }
    val version = digest("$FORMAT_VERSION/$name/${canonical(filters)}/${canonical(report)}")
    return JsonObject(report + ("exportVersion" to JsonPrimitive(version)))
}

internal fun ClubExportKind.export(
    session: OnboardingSession,
    clubId: Long,
    request: JsonObject,
): ClubExportFile {
    val expected = request.string("exportVersion")?.takeIf(VERSION::matches) ?: fail("validation_error")
    val filters = JsonObject(request - "exportVersion")
    // Wait for in-flight grant changes before evaluating the exact report scope on READ COMMITTED.
    val client = session.requireClubGrant(clubId)
    val report = preview(session, clubId, filters)
    if (report.value("comparisonUnavailable") == "true" ||
        report.value("promoterUnavailable") == "true"
    ) {
        fail("not_found")
    }
    if (report.value("exportVersion") != expected) fail("version_conflict")
    val generatedAt = session.now
    val file = ClubReportCsv(report).render(this, filters, generatedAt)
    val metadata =
        buildJsonObject {
            put("exportId", UUID.randomUUID().toString())
            put("reportKind", name)
            put("exportVersion", expected)
            put("filters", filters)
            put("timezone", report.value("timezone"))
        }
    session.audit("REPORT_EXPORT_CREATED", client, clubId, FORMAT_VERSION, metadata)
    session.audit("REPORT_EXPORT_ACCESSED", client, clubId, FORMAT_VERSION, metadata)
    return ClubExportFile("$fileStem-$clubId.csv", file.encodeToByteArray())
}

private const val FORMAT_VERSION = 1L
private val VERSION = Regex("[0-9a-f]{64}")
private val INTEGER = Regex("-?[0-9]{1,15}")

private class ClubReportCsv(
    private val report: JsonObject,
) {
    private val csv = StringBuilder("\uFEFF")

    fun render(
        kind: ClubExportKind,
        filters: JsonObject,
        generatedAt: Instant,
    ): String {
        line("Раздел", "Объект", "Операционная дата", "Статус данных", "Показатель", "Значение")
        val timezone = checkNotNull(report.value("timezone"))
        val detail = report.obj("report")
        val period = report.obj("summary") ?: report
        meta("Отчёт", kind.title)
        meta("Клуб", report.value("clubName"))
        meta("ID клуба", report.value("clubId"))
        meta("Часовой пояс", timezone)
        meta("Сформирован по времени клуба", generatedAt.atZone(ZoneId.of(timezone)).toOffsetDateTime().toString())
        meta("Версия формата", FORMAT_VERSION.toString())
        meta("Версия данных", report.value("exportVersion"))
        meta("Начало периода", detail?.value("businessDate") ?: period.value("from"))
        meta("Конец периода", detail?.value("businessDate") ?: period.value("to"))
        filters.forEach { (key, value) -> meta(checkNotNull(FILTERS[key]), (value as JsonPrimitive).contentOrNull) }
        when (kind) {
            ClubExportKind.FINANCE_PERIOD -> financePeriod()
            ClubExportKind.FINANCE_SHIFT -> financeShift(checkNotNull(detail))
            ClubExportKind.OPERATIONS -> operations()
        }
        return csv.toString()
    }

    private fun financePeriod() {
        val totals = checkNotNull(report.obj("totals"))
        val closed = totals.value("closedCount")
        val complete =
            listOf("originalReceiptsKnown", "currentReceiptsKnown").all { totals.value(it) == closed } &&
                !totals.isUnknown("currentRevenueMinor")
        val status =
            if (closed == "0") {
                "Закрытых смен нет"
            } else if (complete) {
                "Закрытые смены"
            } else {
                "Неполные данные"
            }
        fields(Context("Итоги закрытых смен", status = status), totals, FINANCE_TOTALS)
        report.objects("reports").forEach { shift(it) }
        report.objects("openReports").forEach {
            interims(
                it,
                Context("Промежуточные срезы открытой смены", it.value("id"), it.value("date"), "Предварительно"),
            )
        }
    }

    private fun financeShift(detail: JsonObject) {
        val context = shift(detail)
        breakdown(report, context)
        interims(report, context.copy(section = "Промежуточные срезы закрытой смены", status = "Накопительный срез"))
    }

    private fun breakdown(
        value: JsonObject,
        context: Context,
    ) {
        value.obj("people")?.let { fields(context, it, PEOPLE) }
        value.objects("bracelets").forEach {
            val item = context.copy(section = context.section + " · браслеты", objectId = itemName(context, it))
            fields(item, it, BRACELETS)
        }
        value.objects("articles").forEach { article ->
            val item = context.copy(section = context.section + " · статьи", objectId = itemName(context, article))
            val source = article.value("reportSource")
            line(item.section, item.objectId, item.date, item.status, "Источник", ARTICLE_SOURCES[source] ?: source)
            val label = if (source == "COUNT") "Количество" else "Сумма, коп."
            fields(item, article, mapOf("amountMinor" to label))
            if ("includeInTotal" in article) flags(item, article, ARTICLE_FLAGS)
        }
    }

    private fun itemName(
        context: Context,
        item: JsonObject,
    ): String =
        listOfNotNull(context.objectId, item.value("name"), item.value("id")?.let { "ID $it" }).joinToString(" / ")

    private fun shift(value: JsonObject): Context {
        val status =
            if (value.value("originalReceiptsMinor") == null ||
                value.value("currentReceiptsMinor") == null ||
                value.isUnknown("currentRevenueMinor")
            ) {
                "Закрыта, часть данных недоступна"
            } else {
                "Закрыта"
            }
        val context = Context("Закрытая смена", value.value("id"), value.value("businessDate"), status)
        fields(context, value, FINANCE_AMOUNTS)
        line(
            context.section,
            context.objectId,
            context.date,
            context.status,
            "Закрыта в (UTC)",
            value.value("closedAt"),
        )
        return context
    }

    private fun interims(
        value: JsonObject,
        context: Context,
    ) {
        value.objects("interimReports").forEach {
            val item = context.copy(objectId = "${context.objectId} / ${it.value("id")}")
            fields(item, it, INTERIM_AMOUNTS)
            breakdown(it, item)
            for ((key, label) in INTERIM_DATES) {
                line(
                    item.section,
                    item.objectId,
                    item.date,
                    item.status,
                    label,
                    it.value(key) ?: "Нет предыдущего среза",
                )
            }
        }
    }

    private fun operations() {
        operatingClub(report, "Выбранный клуб")
        report.obj("comparison")?.let { operatingClub(it, "Клуб для сравнения") }
        report.obj("promoter")?.let {
            val subject = it.obj("subject")?.value("id")
            val outcomes = checkNotNull(it.obj("outcomes"))
            meta("Промоутер ID", subject)
            meta("Период промоутера от", outcomes.value("from"))
            meta("Период промоутера до", outcomes.value("to"))
            val preliminary = outcomes.objects("nights").any { night -> night.value("preliminary") == "true" }
            val status = coverageStatus(preliminary, outcomes.value("partial") == "true")
            promoterMetrics(Context("Итог промоутера", subject, status = status), outcomes.obj("totals"), preliminary)
            outcomes.objects("nights").forEach { night ->
                val metrics = night.obj("metrics")
                promoterMetrics(
                    Context("Ночь промоутера", subject, night.value("date"), nightStatus(night, metrics)),
                    metrics,
                    night.value("preliminary") == "true",
                )
            }
        }
    }

    private fun operatingClub(
        value: JsonObject,
        scope: String,
    ) {
        val club = value.value("clubId")
        meta(scope, value.value("clubName"))
        meta("$scope · часовой пояс", value.value("timezone"))
        fields(Context(scope, club), value, CAPACITY)
        operatingSummary(value.obj("summary"), Context("$scope · период", club))
        value.obj("previousPeriod")?.let { operatingSummary(it, Context("$scope · предыдущий период", club)) }
        value.objects("nights").forEach { night ->
            val metrics = night.obj("metrics")
            val scopeNight =
                Context("$scope · ночь", night.value("id"), night.value("businessDate"), nightStatus(night, metrics))
            fields(scopeNight, metrics, OPERATIONS)
        }
    }

    private fun operatingSummary(
        summary: JsonObject?,
        context: Context,
    ) {
        if (summary == null) return
        val status =
            when {
                summary.value("nights") == "0" -> "Ночей нет"
                summary.value(
                    "preliminary",
                ) == "true" &&
                    summary.obj("metrics") == null -> "Предварительно, данные недоступны"
                summary.obj("metrics") == null -> "Недоступно"
                else ->
                    coverageStatus(
                        summary.value("preliminary") == "true",
                        summary.value("nights") != summary.value("verifiedNights"),
                    )
            }
        val period =
            context.copy(
                date = listOfNotNull(summary.value("from"), summary.value("to")).distinct().joinToString(" — "),
                status = status,
            )
        fields(period, summary, COVERAGE)
        fields(period, summary.obj("metrics"), OPERATIONS)
    }

    private fun promoterMetrics(
        context: Context,
        metrics: JsonObject?,
        preliminary: Boolean,
    ) {
        fields(context, metrics, PROMOTER)
        fields(context, metrics?.obj("bookings"), BOOKING_STATUSES)
        val credit = metrics?.obj("creditedSeatings")
        val status =
            if (credit == null) {
                if (preliminary) "Предварительно, данные недоступны" else "Недоступно"
            } else {
                coverageStatus(preliminary, credit.value("partial") == "true")
            }
        fields(context.copy(status = status), credit, mapOf("count" to "Зачтённые посадки"))
    }

    private fun meta(
        label: String,
        value: String?,
    ) = line("Метаданные", null, null, null, label, value ?: "—")

    private fun fields(
        context: Context,
        data: JsonObject?,
        labels: Map<String, String>,
    ) {
        for ((key, label) in labels) {
            val value =
                if (key == "currentRevenueMinor" &&
                    data != null &&
                    key !in data
                ) {
                    "Не применяется"
                } else {
                    data?.value(key) ?: "Недоступно"
                }
            line(
                context.section,
                context.objectId,
                context.date,
                context.status,
                label,
                value,
                numeric = INTEGER.matches(value),
            )
        }
    }

    private fun flags(
        context: Context,
        data: JsonObject,
        labels: Map<String, String>,
    ) {
        for ((key, label) in labels) {
            val value =
                when (data.value(key)) {
                    "true" -> "Да"
                    "false" -> "Нет"
                    else -> "Недоступно"
                }
            line(context.section, context.objectId, context.date, context.status, label, value)
        }
    }

    private fun line(
        section: String?,
        objectId: String?,
        date: String?,
        status: String?,
        metric: String?,
        value: String?,
        numeric: Boolean = false,
    ) {
        csv.append(listOf(section, objectId, date, status, metric).joinToString(";") { csvText(it.orEmpty()) })
        csv.append(';').append(if (numeric) value else csvText(value.orEmpty())).append("\r\n")
    }

    private data class Context(
        val section: String,
        val objectId: String? = null,
        val date: String? = null,
        val status: String? = null,
    )
}

private fun nightStatus(
    night: JsonObject,
    metrics: JsonObject?,
): String =
    when {
        night.value("preliminary") == "true" && metrics == null -> "Предварительно, данные недоступны"
        night.value("preliminary") == "true" -> "Предварительно"
        metrics == null -> "Недоступно"
        else -> "Данные получены"
    }

private fun coverageStatus(
    preliminary: Boolean,
    partial: Boolean,
): String =
    when {
        preliminary && partial -> "Предварительно, неполные данные"
        preliminary -> "Предварительно"
        partial -> "Неполные данные"
        else -> "Данные получены"
    }

private fun JsonObject.value(key: String): String? = (this[key] as? JsonPrimitive)?.contentOrNull

private fun JsonObject.isUnknown(key: String): Boolean = key in this && value(key) == null

private fun JsonObject.obj(key: String): JsonObject? = this[key] as? JsonObject

private fun JsonObject.objects(key: String): List<JsonObject> =
    (this[key] as? JsonArray).orEmpty().filterIsInstance<JsonObject>()

internal fun csvText(input: String): String {
    val value = input.map { if (it.isISOControl()) ' ' else it }.joinToString("")
    val first =
        Normalizer
            .normalize(value, Normalizer.Form.NFKC)
            .firstOrNull { !it.isWhitespace() && Character.getType(it) != Character.FORMAT.toInt() }
    // Spreadsheet apps may discard whitespace before a formula or coerce long identifiers to rounded numbers.
    val prefix = if (first in listOf('=', '+', '-', '@') || value.matches(Regex("[0-9]{16,}"))) "'" else ""
    return "\"$prefix${value.replace("\"", "\"\"")}\""
}

private val FILTERS =
    mapOf(
        "period" to "Режим периода",
        "from" to "Фильтр от",
        "to" to "Фильтр до",
        "reportId" to "ID закрытой смены",
        "comparisonClubId" to "Фильтр клуба для сравнения",
        "promoterId" to "Фильтр промоутера",
    )
private val FINANCE_AMOUNTS =
    mapOf(
        "people" to "Посетители по отчёту",
        "revenueMinor" to "Выручка на закрытии, коп.",
        "currentRevenueMinor" to "Выручка с учётом поправок, коп.",
        "originalReceiptsMinor" to "Поступления на закрытии, коп.",
        "currentReceiptsMinor" to "Поступления с учётом поправок, коп.",
    )
private val FINANCE_TOTALS =
    mapOf(
        "closedCount" to "Закрытые смены",
        "originalReceiptsKnown" to "Смены с исходными поступлениями",
        "currentReceiptsKnown" to "Смены с актуальными поступлениями",
    ) + FINANCE_AMOUNTS
private val INTERIM_AMOUNTS =
    mapOf(
        "revenueMinor" to "Выручка накопительно, коп.",
        "manualRevenueMinor" to "Ручная выручка накопительно, коп.",
        "receiptsMinor" to "Поступления по столам накопительно, коп.",
        "revenueDeltaMinor" to "Изменение выручки, коп.",
        "manualDeltaMinor" to "Изменение ручной выручки, коп.",
        "receiptsDeltaMinor" to "Изменение поступлений, коп.",
    )
private val INTERIM_DATES = mapOf("submittedAt" to "Сформирован (UTC)", "previousAt" to "Предыдущий срез (UTC)")
private val PEOPLE = mapOf("women" to "Женщины", "men" to "Мужчины", "rejected" to "Отказы в финансовом отчёте")
private val BRACELETS = mapOf("count" to "Количество браслетов")
private val ARTICLE_SOURCES =
    mapOf(
        "COUNT" to "Количество",
        "MANUAL" to "Ручная статья",
        "REFERENCE" to "Справочная статья",
    )
private val ARTICLE_FLAGS = mapOf("includeInTotal" to "Включено в выручку", "showSeparately" to "Отображается отдельно")
private val CAPACITY = mapOf("configuredTables" to "Настроенные столы", "configuredPlaces" to "Настроенные места")
private val COVERAGE = mapOf("nights" to "Операционные ночи", "verifiedNights" to "Ночи с полученными данными")
private val OPERATIONS =
    mapOf(
        "entrants" to "Зарегистрированные приходы",
        "bookings" to "Брони",
        "cancelledBookings" to "Отмены",
        "noShowBookings" to "Неявки",
        "selfBookings" to "Самостоятельные брони",
        "promoterBookings" to "Брони промоутеров",
        "clubBookings" to "Брони через клуб",
        "phoneBookings" to "Брони по телефону",
        "websiteBookings" to "Брони на сайте",
        "unknownBookings" to "Источник брони неизвестен",
        "usedTables" to "Использованные столы по ночам",
        "sessions" to "Фактические посадки",
        "sessionsWithKnownCount" to "Посадки с указанным числом гостей",
        "knownSeatedGuests" to "Учтённые гости за столами",
    )
private val PROMOTER =
    mapOf(
        "manual" to "Ручные записи",
        "registrations" to "Регистрации по ссылке",
        "personal" to "Принятые персональные приглашения",
        "arrivals" to "Зарегистрированные приходы промоутера",
    )
private val BOOKING_STATUSES =
    mapOf(
        "BOOKED" to "Брони промоутера",
        "CONFIRMED" to "Подтверждённые брони промоутера",
        "SEATED" to "Брони с посадкой",
        "CANCELLED" to "Отмены броней промоутера",
        "NO_SHOW" to "Неявки по броням промоутера",
    )
