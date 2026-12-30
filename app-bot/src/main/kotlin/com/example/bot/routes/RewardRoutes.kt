package com.example.bot.routes

import com.example.bot.data.client.onboarding.ClubRewards
import com.example.bot.data.client.onboarding.GuestRewards
import com.example.bot.data.client.onboarding.OnboardingFailure
import com.example.bot.data.client.onboarding.RewardAction
import com.example.bot.data.client.onboarding.RewardReportQuery
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationStopping
import io.ktor.server.application.call
import io.ktor.server.response.respond
import io.ktor.server.routing.Route
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.sql.SQLException
import kotlin.time.Duration.Companion.seconds

private const val REWARD_PATH = "/passport/rewards"
private const val RECONCILE_SECONDS = 15

internal fun Route.rewardWallet(wallet: GuestRewards) {
    get(REWARD_PATH) {
        call.guestReply { respond(wallet(guestActor(), guestClub())) }
    }
    post(REWARD_PATH) {
        call.guestReply { respond(wallet(guestActor(), guestClub(), guestBody<RewardAction>())) }
    }
}

internal fun Route.rewardOffice(club: ClubRewards) {
    get(REWARD_PATH) {
        call.guestReply { respond(club.studio(guestActor(), guestClub())) }
    }
    post(REWARD_PATH) {
        call.guestReply { respond(club.studio(guestActor(), guestClub(), guestBody<RewardAction>())) }
    }
    post("$REWARD_PATH/report") {
        call.guestReply { respond(club.report(guestActor(), guestClub(), guestBody<RewardReportQuery>())) }
    }
}

/** Local database reconciliation only. No message delivery or admission hooks. */
internal fun Application.startRewardReconciliation(club: ClubRewards) {
    val worker =
        launch {
            while (isActive) {
                delay(RECONCILE_SECONDS.seconds)
                try {
                    club.reconcile()
                } catch (_: SQLException) {
                    environment.log.warn("Reward reconciliation waiting for database")
                } catch (_: OnboardingFailure) {
                    environment.log.warn("Reward reconciliation waiting for eligibility")
                }
            }
        }
    monitor.subscribe(ApplicationStopping) { worker.cancel() }
}
