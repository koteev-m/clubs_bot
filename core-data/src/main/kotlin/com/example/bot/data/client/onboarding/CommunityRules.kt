package com.example.bot.data.client.onboarding

import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.UUID

private const val MAX_SHOW_DAYS = 366
private const val MAX_TAG = 16
private const val MAX_POLICIES = 32

/** Deliberately conservative alphabet. Telegram itself is the final validator. */
fun validCommunityTitle(text: String): Boolean =
    text.length in 1..MAX_TAG &&
        text.trim() == text &&
        text.matches(Regex("[\\p{L}\\p{Nd} .’'–-]+")) &&
        text.any { it.isLetter() }

@Serializable
data class TitlePolicy(
    val source: String,
    val title: String,
    val days: Int,
    val renew: Boolean,
)

@Serializable
data class CommunityEdit(
    val action: String,
    val revision: Long,
    val requestId: String,
    val selection: String = "",
    val audience: String = "",
    val guestGroup: Boolean = false,
    val policies: List<TitlePolicy> = emptyList(),
)

@Serializable
data class TitleChoice(
    val action: String,
    val link: String,
    val revision: Long,
    val requestId: String,
    val offer: String = "",
)

@Serializable
internal data class TitleSource(
    val source: String,
    val achievement: String,
    val condition: String,
    val days: Int?,
)

@Serializable
internal data class TitleOffer(
    val id: String,
    val title: String,
    val achievement: String,
    val until: String,
    val renewable: Boolean,
    val zone: String,
    @kotlinx.serialization.Transient val awardKey: String = "",
    @kotlinx.serialization.Transient val qualification: String = "",
)

private val russianDate = DateTimeFormatter.ofPattern("dd.MM.uuuu")

private fun dayLabel(value: String) = LocalDate.parse(value).format(russianDate)

internal fun SeasonStore.titleSources(): List<TitleSource> =
    editions.filter { it.rule.source == "visit" }.flatMap { edition ->
        edition.rule.steps.filter { it.reward == "title" }.map { step ->
            val basis =
                when (edition.rule.kind) {
                    "all" -> "Все вечеринки"
                    "weekly" -> "По неделям"
                    "series" -> "Подряд"
                    "early" ->
                        edition.rule.cutoff?.let { "Личные входы до $it включительно" }
                            ?: "Ранние входы по условиям ночи"
                    else -> "Личные входы"
                }
            TitleSource(
                "${edition.revision}:${step.count}",
                step.label,
                "$basis · ${step.count} · ${edition.rule.name} · " +
                    "${dayLabel(edition.rule.start)} — ${dayLabel(edition.rule.end)}",
                step.days,
            )
        }
    }

internal fun SeasonStore.checkPolicies(policies: List<TitlePolicy>) {
    val sources = titleSources().mapTo(hashSetOf()) { it.source }
    val valid =
        policies.size in 1..MAX_POLICIES &&
            policies.distinctBy { it.source }.size == policies.size &&
            policies.distinctBy { it.title.lowercase() }.size == policies.size &&
            policies.all { it.source in sources && validCommunityTitle(it.title) && it.days in 1..MAX_SHOW_DAYS }
    if (!valid) fail("validation_error")
}

internal data class TitleLink(
    val id: UUID,
    val club: Long,
    val revision: Long,
    val owner: Long,
    val ownerRef: String,
    val audience: ClubGroup,
    val policies: List<TitlePolicy>,
    val open: Boolean,
)

internal data class TitleSubject(
    val link: TitleLink,
    val user: Long,
    val revision: Long,
)

/** Use only the issued personal title for the published edition and the precise step.
 * A self mark, display name, another guest or today's table can never satisfy this. */
internal class TitleEligibility(
    store: SeasonStore,
    private val subject: TitleSubject,
    private val now: Instant,
) {
    private val rules = store.editions.filter { it.rule.source == "visit" }.associateBy { it.revision }
    private val awards = store.earnedTitles(subject.user)
    private val choices = subject.link.policies.associateBy { it.source }

    fun options() = awards.mapNotNull(::option).sortedByDescending { Instant.parse(it.until) }.distinctBy { it.title }

    fun valid(consent: DbRow): Boolean {
        val award = awards.singleOrNull { it.key == consent["award_key"] } ?: return false
        val end = consent.instant("valid_until")
        val sameChoice =
            policy(award)?.let {
                consent["title"] == it.title &&
                    consent["qualification"] == award.qualification
            }
        return sameChoice == true && now < end && (award.expires == null || end <= Instant.parse(award.expires))
    }

    private fun policy(award: SeasonAward): TitlePolicy? {
        val revision = award.key.substringBefore('-').toLongOrNull()
        val rule = rules[revision]?.rule ?: return null
        val count =
            if (award.key.endsWith(
                    "-whole",
                )
            ) {
                rule.steps.single().count
            } else {
                award.key.substringAfterLast('-').toIntOrNull()
            }
        return choices["$revision:$count"]
    }

    private fun option(award: SeasonAward): TitleOffer? {
        val policy = policy(award) ?: return null
        val zone = ZoneId.of(award.zone)
        val earned = Instant.parse(award.earned).atZone(zone)
        val base = if (policy.renew) now.atZone(zone).toLocalDate().atStartOfDay(zone) else earned
        val end = base.plusDays(policy.days.toLong()).toInstant()
        val until = minOf(award.expires?.let(Instant::parse) ?: end, end)
        val id = offerId(subject, award.key + ":" + award.qualification, policy, until)
        return TitleOffer(
            id,
            policy.title,
            award.label,
            until.toString(),
            policy.renew,
            award.zone,
            award.key,
            award.qualification,
        ).takeIf { until > now }
    }
}

private fun offerId(
    subject: TitleSubject,
    key: String,
    policy: TitlePolicy,
    until: Instant,
): String = digest("${subject.link.id}:${subject.user}:${subject.revision}:$key:${Json.encodeToString(policy)}:$until")
