package com.example.bot.data.client.onboarding

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.LocalDate
import java.time.YearMonth

private const val OBSERVATION_DAYS = 30L

internal class RewardAudience(
    private val ledger: RewardLedger,
    private val period: RewardPeriod,
    private val rights: List<RewardRight>,
) {
    private val visits =
        ledger.evidence.visits.mapValues { (_, list) ->
            list.distinctBy { it.fact.night }
        }

    // Cohort by earning night. A subsequent visit can be observed after the report period.
    private val cutoff = ledger.now

    fun read(): JsonObject =
        buildJsonObject {
            val chosen = visits.mapValues { (_, list) -> list.filter { it.date in period } }
            val all = chosen.values.flatten()
            val month = all.groupBy { YearMonth.from(it.date) }
            val delivered =
                rights
                    .filter { it.delivered?.let { at -> at <= cutoff } == true }
                    .sortedBy { it.delivered }
                    .distinctBy { it.user }
            val closed = delivered.filter { endOfObservation(it) <= cutoff }
            put("people", chosen.count { it.value.isNotEmpty() })
            put("visits", all.size)
            put("repeat", chosen.count { it.value.size >= 2 })
            put("early", all.count { it.fact.early })
            put("observed", closed.size)
            put("open", delivered.size - closed.size)
            put("returned", closed.count(::returned))
            put(
                "months",
                JsonArray(
                    months(period.start, period.end).map { m ->
                        val items = month[m].orEmpty()
                        val count = chosen.count { (_, list) -> list.any { YearMonth.from(it.date) == m } }
                        buildJsonObject {
                            put("month", m.toString())
                            put("people", count)
                            put("visits", items.size)
                            put("early", items.count { it.fact.early })
                        }
                    },
                ),
            )
        }

    private fun endOfObservation(right: RewardRight) =
        checkNotNull(right.delivered).atZone(ledger.zone).plusDays(OBSERVATION_DAYS).toInstant()

    private fun returned(right: RewardRight): Boolean {
        val delivered = checkNotNull(right.delivered)
        val night =
            ledger.program.calendar
                .firstOrNull { delivered >= it.begins && delivered < it.ends }
                ?.night
        return visits[right.user].orEmpty().any {
            it.fact.time > delivered && it.fact.time < endOfObservation(right) && it.fact.night != night
        }
    }

    private fun months(
        start: LocalDate,
        end: LocalDate,
    ) = generateSequence(YearMonth.from(start)) { it.plusMonths(1) }.takeWhile { it <= YearMonth.from(end) }.toList()
}
