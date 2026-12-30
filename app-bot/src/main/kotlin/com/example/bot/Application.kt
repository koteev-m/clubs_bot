package com.example.bot

import com.example.bot.admin.AdminClubsRepository
import com.example.bot.admin.AdminHallsRepository
import com.example.bot.analytics.AdminAnalyticsRefreshWorker
import com.example.bot.analytics.AdminAnalyticsSnapshotService
import com.example.bot.audit.AuditLogger
import com.example.bot.booking.BookingService
import com.example.bot.booking.a3.Booking
import com.example.bot.checkin.CheckinService
import com.example.bot.club.GuestListRepository
import com.example.bot.club.GuestListService
import com.example.bot.club.InvitationService
import com.example.bot.club.WaitlistRepository
import com.example.bot.clubs.ClubsRepository
import com.example.bot.clubs.EventsRepository
import com.example.bot.coredata.CoreDataSeed
import com.example.bot.data.booking.TableDepositRepository
import com.example.bot.data.booking.TableSessionRepository
import com.example.bot.data.client.ClientAudience
import com.example.bot.data.client.ClientWorkSessions
import com.example.bot.data.client.JdbcClientContextRepository
import com.example.bot.data.client.onboarding.GuestInvitationRepository
import com.example.bot.data.client.onboarding.GuestProgramAuthority
import com.example.bot.data.client.onboarding.JdbcClientOnboardingRepository
import com.example.bot.data.client.onboarding.SeasonDevices
import com.example.bot.data.client.onboarding.SeasonPortal
import com.example.bot.data.client.onboarding.ShowcaseRepository
import com.example.bot.data.club.GuestListCsvParser
import com.example.bot.data.club.GuestListDbRepository
import com.example.bot.data.club.GuestListEntryDbRepository
import com.example.bot.data.coredata.CoreDataSeeder
import com.example.bot.data.gamification.GamificationSettingsRepository
import com.example.bot.data.music.GuestMusicRepository
import com.example.bot.data.privacy.JdbcLegacyClubAccess
import com.example.bot.data.privacy.PrivacyConfig
import com.example.bot.data.promoter.PromoterBookingAssignmentsRepository
import com.example.bot.data.security.UserIdentityProvisioner
import com.example.bot.data.security.UserRepository
import com.example.bot.data.security.UserRolePermissionRepository
import com.example.bot.data.security.webhook.SuspiciousIpRepository
import com.example.bot.data.security.webhook.TelegramWebhookIngressRepository
import com.example.bot.data.security.webhook.WebhookUpdateDedupRepository
import com.example.bot.data.stories.GuestSegmentsRepository
import com.example.bot.data.stories.PostEventStoryRepository
import com.example.bot.data.visits.NightOverrideRepository
import com.example.bot.data.visits.VisitRepository
import com.example.bot.deprecated.legacy.web.LegacyBookingConfig
import com.example.bot.deprecated.legacy.web.installLegacyBookingWebApp
import com.example.bot.di.appModules
import com.example.bot.host.BookingProvider
import com.example.bot.host.HostEntranceService
import com.example.bot.host.HostSearchService
import com.example.bot.host.ShiftChecklistService
import com.example.bot.layout.AdminTablesRepository
import com.example.bot.layout.HallPlansRepository
import com.example.bot.layout.LayoutAssetsRepository
import com.example.bot.layout.LayoutRepository
import com.example.bot.metrics.UiCheckinMetrics
import com.example.bot.metrics.UiWaitlistMetrics
import com.example.bot.music.MixtapeService
import com.example.bot.music.MusicAssetRepository
import com.example.bot.music.MusicItemRepository
import com.example.bot.music.MusicLikesRepository
import com.example.bot.music.MusicPlaylistRepository
import com.example.bot.music.MusicService
import com.example.bot.music.TrackOfNightRepository
import com.example.bot.notifications.LoggingNotificationService
import com.example.bot.notifications.NotificationService
import com.example.bot.notifications.TelegramOperationalNotificationService
import com.example.bot.opschat.ClubOpsChatConfigRepository
import com.example.bot.plugins.ActorMdcPlugin
import com.example.bot.plugins.DataSourceHolder
import com.example.bot.plugins.TrustedBotConnection
import com.example.bot.plugins.appConfig
import com.example.bot.plugins.configureLoggingAndRequestId
import com.example.bot.plugins.configureSecurity
import com.example.bot.plugins.enforceRbacStartupGuard
import com.example.bot.plugins.installAppConfig
import com.example.bot.plugins.installCorsFromEnv
import com.example.bot.plugins.installDiagTime
import com.example.bot.plugins.installHotPathLimiterDefaults
import com.example.bot.plugins.installHttpSecurityFromEnv
import com.example.bot.plugins.installJsonErrorPages
import com.example.bot.plugins.installMetrics
import com.example.bot.plugins.installMigrationsAndDatabase
import com.example.bot.plugins.installPrivateClubContainment
import com.example.bot.plugins.installRateLimitPluginDefaults
import com.example.bot.plugins.installRequestGuardsFromEnv
import com.example.bot.plugins.installWebAppCspFromEnv
import com.example.bot.plugins.installWebAppEtagForFingerprints
import com.example.bot.plugins.installWebAppImmutableCacheFromEnv
import com.example.bot.plugins.installWebUi
import com.example.bot.plugins.resolveFlag
import com.example.bot.promoter.admin.PromoterAdminService
import com.example.bot.promoter.invites.PromoterInviteService
import com.example.bot.promoter.quotas.PromoterQuotaService
import com.example.bot.promoter.rating.PromoterRatingService
import com.example.bot.routes.adminAnalyticsRoutes
import com.example.bot.routes.adminClubsRoutes
import com.example.bot.routes.adminFinanceShiftRoutes
import com.example.bot.routes.adminFinanceTemplateRoutes
import com.example.bot.routes.adminGamificationRoutes
import com.example.bot.routes.adminHallPlanRoutes
import com.example.bot.routes.adminHallsRoutes
import com.example.bot.routes.adminMusicRoutes
import com.example.bot.routes.adminOpsChatsRoutes
import com.example.bot.routes.adminPrivacyRoutes
import com.example.bot.routes.adminTableOpsRoutes
import com.example.bot.routes.adminTablesRoutes
import com.example.bot.routes.bookingA3Routes
import com.example.bot.routes.checkinRoutes
import com.example.bot.routes.clientContextRoutes
import com.example.bot.routes.clubsRoutes
import com.example.bot.routes.errorCodesRoutes
import com.example.bot.routes.guestCabinetRoutes
import com.example.bot.routes.guestClubNewsRoutes
import com.example.bot.routes.guestGamificationRoutes
import com.example.bot.routes.guestInvitationRoutes
import com.example.bot.routes.guestListInviteRoutes
import com.example.bot.routes.guestListRegistrationRoutes
import com.example.bot.routes.guestListRoutes
import com.example.bot.routes.guestMusicRoutes
import com.example.bot.routes.guestProgramRoutes
import com.example.bot.routes.hallPlanRoutes
import com.example.bot.routes.healthRoute
import com.example.bot.routes.hostCheckinRoutes
import com.example.bot.routes.hostChecklistRoutes
import com.example.bot.routes.hostEntranceRoutes
import com.example.bot.routes.hostWaitlistRoutes
import com.example.bot.routes.installChannelPosts
import com.example.bot.routes.invitationRoutes
import com.example.bot.routes.layoutRoutes
import com.example.bot.routes.meBookingsRoutes
import com.example.bot.routes.musicBattleRoutes
import com.example.bot.routes.musicLikesRoutes
import com.example.bot.routes.musicRoutes
import com.example.bot.routes.ownerHealthRoutes
import com.example.bot.routes.photoReportRoutes
import com.example.bot.routes.pingRoute
import com.example.bot.routes.platformOwnerRoutes
import com.example.bot.routes.promoterAdminRoutes
import com.example.bot.routes.promoterGuestListRoutes
import com.example.bot.routes.promoterInvitesRoutes
import com.example.bot.routes.promoterQuotasAdminRoutes
import com.example.bot.routes.promoterRatingRoutes
import com.example.bot.routes.readinessRoute
import com.example.bot.routes.seasonPortalRoutes
import com.example.bot.routes.securedBookingRoutes
import com.example.bot.routes.showcaseRoutes
import com.example.bot.routes.supportRoutes
import com.example.bot.routes.telegramGuestInvitationDelivery
import com.example.bot.routes.telegramWebhookRoutes
import com.example.bot.routes.trackOfNightRoutes
import com.example.bot.routes.waitlistRoutes
import com.example.bot.routes.webAppRoutes
import com.example.bot.support.StaffSupportReadService
import com.example.bot.support.SupportReplyDeliveryService
import com.example.bot.support.SupportService
import com.example.bot.tables.GuestQrResolver
import com.example.bot.telegram.InvitationTelegramHandler
import com.example.bot.telegram.SupportTelegramHandler
import com.example.bot.telegram.TelegramCallbackRouter
import com.example.bot.telegram.TelegramClient
import com.example.bot.telegram.TelegramGuestBookingFallback
import com.example.bot.telegram.TelegramGuestFallbackHandler
import com.example.bot.telegram.handle
import com.example.bot.telegram.installDefaultCabinetMenu
import com.example.bot.telegram.managed.installNightConciergeManagedPilot
import com.example.bot.telegram.webhook.TelegramWebhookIngressMetrics
import com.example.bot.telegram.webhook.TelegramWebhookIngressWorker
import com.example.bot.workers.PersonalNoticeSendBudget
import com.example.bot.workers.installGuestBookingNoticeDelivery
import com.example.bot.workers.installGuestClubNewsDelivery
import com.example.bot.workers.installStaffNoticeDelivery
import com.example.bot.workers.launchWorkingNightMaintenance
import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationStarted
import io.ktor.server.application.ApplicationStopped
import io.ktor.server.application.ApplicationStopping
import io.ktor.server.application.install
import io.ktor.server.plugins.autohead.AutoHeadResponse
import io.ktor.server.plugins.compression.Compression
import io.ktor.server.plugins.compression.gzip
import io.ktor.server.plugins.conditionalheaders.ConditionalHeaders
import io.ktor.server.plugins.contentnegotiation.ContentNegotiation
import io.ktor.server.routing.routing
import io.micrometer.core.instrument.Metrics
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.koin.core.logger.Level
import org.koin.ktor.ext.inject
import org.koin.ktor.plugin.Koin
import org.koin.logger.slf4jLogger
import org.slf4j.LoggerFactory
import java.time.Clock
import java.time.ZoneId

@Suppress("unused")
fun Application.module() {
    val isDev: Boolean =
        environment.config
            .propertyOrNull("ktor.deployment.development")
            ?.getString()
            ?.toBooleanStrictOrNull()
            ?: System.getProperty("io.ktor.development")?.toBoolean() ?: false
    bootstrapPlatformPlugins()
    bootstrapPersistence()
    bootstrapSecurity()
    bootstrapKoin()

    val privacyConfig by inject<PrivacyConfig>()

    bootstrapRoutes(privacyConfig)

    val coreDataSeeder by inject<CoreDataSeeder>()
    val coreDataSeed by inject<CoreDataSeed>()
    runBlocking {
        coreDataSeeder.seedIfEmpty(coreDataSeed)
    }

    if (isDev) {
        installDiagTime()
    }

    // 6) Инжект сервисов
    val guestListRepository by inject<GuestListRepository>()
    val guestListService by inject<GuestListService>()
    val guestListEntryRepository by inject<GuestListEntryDbRepository>()
    val guestListDbRepository by inject<GuestListDbRepository>()
    val guestListCsvParser by inject<GuestListCsvParser>()
    val bookingService by inject<BookingService>()
    val bookingRepository by inject<com.example.bot.data.booking.core.BookingRepository>()
    val bookingState by inject<com.example.bot.booking.a3.BookingState>()
    installPrivateClubContainment(
        JdbcLegacyClubAccess(checkNotNull(DataSourceHolder.dataSource)),
        bookingState::bookingClubId,
    )
    val clubsRepository by inject<ClubsRepository>()
    val eventsRepository by inject<EventsRepository>()
    val layoutRepository by inject<LayoutRepository>()
    val layoutAssetsRepository by inject<LayoutAssetsRepository>()
    val adminTablesRepository by inject<AdminTablesRepository>()
    val adminClubsRepository by inject<AdminClubsRepository>()
    val adminHallsRepository by inject<AdminHallsRepository>()
    val adminGamificationSettingsRepository by inject<com.example.bot.admin.AdminGamificationSettingsRepository>()
    val adminNightOverrideRepository by inject<com.example.bot.admin.AdminNightOverrideRepository>()
    val adminBadgeRepository by inject<com.example.bot.admin.AdminBadgeRepository>()
    val adminPrizeRepository by inject<com.example.bot.admin.AdminPrizeRepository>()
    val adminRewardLadderRepository by inject<com.example.bot.admin.AdminRewardLadderRepository>()
    val auditLogger by inject<AuditLogger>()
    val auditLogRepository by inject<com.example.bot.audit.AuditLogRepository>()
    val privacyService by inject<com.example.bot.data.privacy.PrivacyService>()
    val shiftReportRepository by inject<com.example.bot.data.finance.ShiftReportRepository>()
    val shiftReportTemplateRepository by inject<com.example.bot.data.finance.ShiftReportTemplateRepository>()
    val tableSessionRepository by inject<TableSessionRepository>()
    val tableDepositRepository by inject<TableDepositRepository>()
    val visitRepository by inject<VisitRepository>()
    val nightOverrideRepository by inject<NightOverrideRepository>()
    val postEventStoryRepository by inject<PostEventStoryRepository>()
    val guestSegmentsRepository by inject<GuestSegmentsRepository>()
    val analyticsSnapshotService by inject<AdminAnalyticsSnapshotService>()
    val analyticsRefreshWorker by inject<AdminAnalyticsRefreshWorker>()
    val gamificationSettingsRepository by inject<GamificationSettingsRepository>()
    val guestQrResolver by inject<GuestQrResolver>()
    val hallPlansRepository by inject<HallPlansRepository>()
    val musicItemsRepository by inject<MusicItemRepository>()
    val musicAssetsRepository by inject<MusicAssetRepository>()
    val musicService by inject<MusicService>()
    val musicLikesRepository by inject<MusicLikesRepository>()
    val mixtapeService by inject<MixtapeService>()
    val musicPlaylistRepository by inject<MusicPlaylistRepository>()
    val musicBattleService by inject<com.example.bot.music.MusicBattleService>()
    val musicStemsRepository by inject<com.example.bot.music.MusicStemsRepository>()
    val trackOfNightRepository by inject<TrackOfNightRepository>()
    val waitlistRepository by inject<WaitlistRepository>()
    val promoterInviteService by inject<PromoterInviteService>()
    val promoterRatingService by inject<PromoterRatingService>()
    val promoterQuotaService by inject<PromoterQuotaService>()
    val promoterAdminService by inject<PromoterAdminService>()
    val promoterAssignments by inject<PromoterBookingAssignmentsRepository>()
    val invitationService by inject<InvitationService>()
    val ownerHealthService by inject<com.example.bot.owner.OwnerHealthService>()
    val checkinService by inject<CheckinService>()
    val guestGamificationService by inject<com.example.bot.gamification.GuestGamificationService>()
    val opsChatConfigRepository by inject<ClubOpsChatConfigRepository>()
    val userRepository by inject<UserRepository>()
    val userRolePermissionRepository by inject<UserRolePermissionRepository>()
    val userIdentityProvisioner by inject<UserIdentityProvisioner>()
    val suspiciousIpRepository by inject<SuspiciousIpRepository>()
    val webhookUpdateDedupRepository by inject<WebhookUpdateDedupRepository>()
    val telegramWebhookIngressRepository by inject<TelegramWebhookIngressRepository>()
    val paymentsHandlers by inject<com.example.bot.telegram.PaymentsHandlers>()
    val supportService by inject<SupportService>()
    val staffSupportReadService by inject<StaffSupportReadService>()
    val supportReplyDeliveryService by inject<SupportReplyDeliveryService>()
    val appClock = Clock.systemUTC()
    launchWorkingNightMaintenance(checkNotNull(DataSourceHolder.dataSource), appClock)
    val notificationService: NotificationService = LoggingNotificationService()
    val telegramClient by inject<TelegramClient>()
    val opsNotificationService by inject<TelegramOperationalNotificationService>()
    val hostEntranceService =
        HostEntranceService(
            guestListRepository = guestListRepository,
            waitlistRepository = waitlistRepository,
            bookingProvider =
                object : BookingProvider {
                    override fun findBookingsForEvent(
                        clubId: Long,
                        eventId: Long,
                    ): List<Booking> = bookingState.findBookingsForEvent(clubId, eventId)
                },
            eventsRepository = eventsRepository,
        )
    val shiftChecklistService = ShiftChecklistService(clock = appClock)
    val hostSearchService = HostSearchService(bookingRepository, guestListRepository, guestListDbRepository)

    // 7) Метрики
    val registry = Metrics.globalRegistry
    val rotationConfig =
        com.example.bot.metrics.QrRotationConfig
            .fromEnv()
    UiCheckinMetrics.bind(registry, rotationConfig)
    UiWaitlistMetrics.bind(registry)

    val config = appConfig
    val invitationTelegramHandler =
        InvitationTelegramHandler(
            send = telegramClient::send,
            invitationService = invitationService,
            meterRegistry = registry,
            zoneId = ZoneId.systemDefault(),
        )
    val supportTelegramHandler =
        SupportTelegramHandler(
            send = telegramClient::send,
            supportService = supportService,
            userRepository = userRepository,
        )
    val clientContextRepository = JdbcClientContextRepository(checkNotNull(DataSourceHolder.dataSource))
    val guestClubId = System.getenv("GUEST_CABINET_CLUB_ID")?.toLongOrNull()?.takeIf { it > 0 }
    val guestPublication =
        guestPublication(
            System.getenv("GUEST_CABINET_ACCESS_MODE"),
            System.getenv("GUEST_CABINET_PUBLISHED_CLUB_IDS"),
            System.getenv("GUEST_CABINET_STAGE_DEMO_CLUB_IDS"),
            guestClubId,
            System.getenv("GUEST_CABINET_ALLOWED_TELEGRAM_IDS"),
            System.getenv("APP_ENV"),
            System.getenv("APP_PROFILE"),
        )
    val tags =
        SeasonDevices.configured(
            System.getenv("SEASON_STATION_ORIGIN"),
            config.bot.username.takeIf { System.getenv("SEASON_MAIN_APP_ENABLED") == "true" },
            System.getenv("SEASON_TAG_VAULT"),
            if (System.getenv("CLB_BOTS_MODE") == "self-service") {
                com.example.bot.telegram.managed
                    .publicBotTarget(
                        System.getenv("CLB_BOTS_PUBLIC_TARGET"),
                        System.getenv("APP_ENV").orEmpty(),
                    ).filterTo(mutableSetOf()) { target ->
                        target.manager == System.getenv("CLB_BOTS_MANAGER_ID")?.toLongOrNull() &&
                            target.club in
                            System
                                .getenv("CLB_BOTS_CLUBS")
                                .orEmpty()
                                .split(',')
                                .mapNotNull { it.trim().toLongOrNull() }
                    }
            } else {
                emptySet()
            },
            guestPublication,
        )
    seasonPortalRoutes(SeasonPortal(checkNotNull(DataSourceHolder.dataSource), tags, guestPublication, appClock))
    val guestCabinet =
        com.example.bot.data.client.onboarding.GuestCabinetRepository(
            checkNotNull(DataSourceHolder.dataSource),
            guestClubId,
            appClock,
            privacyConfig.phoneCipher,
            publication = guestPublication,
            devices = tags,
        )
    val telegramGuestFallbackHandler =
        TelegramGuestFallbackHandler(
            send = telegramClient::send,
            guestBookings =
                TelegramGuestBookingFallback(
                    send = telegramClient::send,
                    bookings = guestCabinet.chat::bookings,
                    invitationClubs = guestCabinet.chat::invitationClubs,
                    botUsername = config.bot.username,
                    miniAppUrl = config.miniAppUrl,
                ),
            clubsRepository = clubsRepository,
            userRepository = userRepository,
            userIdentityProvisioner = userIdentityProvisioner,
            supportService = supportService,
            currentBotUserIdProvider = telegramClient::currentBotUserId,
            botUsername = config.bot.username,
            miniAppUrl = config.miniAppUrl,
            configuredOwnerId = config.bot.ownerId,
            hasClientMembership = { telegramId ->
                clientContextRepository.context(telegramId, ClientAudience.Platform).isNotEmpty()
            },
        )
    val guestClubNews =
        com.example.bot.data.client.onboarding.GuestClubNews(
            checkNotNull(DataSourceHolder.dataSource),
            guestPublication,
            appClock,
        )
    val channels = installChannelPosts(guestClubNews, config.bot.username, config.bot.token)
    val telegramCallbackRouter =
        TelegramCallbackRouter(
            supportHandler = supportTelegramHandler::handle,
            invitationHandler = invitationTelegramHandler::handle,
            guestFallbackHandler = { update ->
                channels?.connections?.handle(update) == true || telegramGuestFallbackHandler.handle(update)
            },
            paymentsHandler = paymentsHandlers,
        )

    val telegramWebhookIngressMetrics = TelegramWebhookIngressMetrics(registry)
    val telegramWebhookIngressWorker =
        TelegramWebhookIngressWorker(
            repository = telegramWebhookIngressRepository,
            onUpdate = { update -> telegramCallbackRouter.route(update) },
            metrics = telegramWebhookIngressMetrics,
        )

    environment.monitor.subscribe(ApplicationStarted) {
        launch {
            if (!installDefaultCabinetMenu(config.miniAppUrl, telegramClient::send)) {
                opsNotificationLogger.warn("telegram cabinet default menu unavailable")
            }
        }
        opsNotificationLogger.info("Starting TelegramOperationalNotificationService")
        opsNotificationService.start()
        telegramWebhookIngressWorker.start()
    }

    environment.monitor.subscribe(ApplicationStopping) {
        runBlocking {
            runCatching { analyticsRefreshWorker.shutdown() }
                .onFailure { opsNotificationLogger.warn("AdminAnalyticsRefreshWorker stop failed", it) }
            runCatching { telegramWebhookIngressWorker.shutdown() }
                .onFailure { opsNotificationLogger.warn("TelegramWebhookIngressWorker stop failed", it) }
            runCatching { opsNotificationService.shutdown() }
                .onSuccess { opsNotificationLogger.info("TelegramOperationalNotificationService stopped") }
                .onFailure { opsNotificationLogger.warn("TelegramOperationalNotificationService stop failed", it) }
        }
    }

    // 8) Роуты (все роуты сами внутри вешают withMiniAppAuth на нужные ветки)
    errorCodesRoutes()
    installGuestBookingNoticeDelivery(
        com.example.bot.data.client.onboarding.GuestBookingNoticeQueue(
            checkNotNull(DataSourceHolder.dataSource),
            appClock,
        ),
        guestPublication,
        System.getenv("GUEST_BOOKING_NOTIFICATIONS_FROM"),
        config.bot.username,
        config.bot.token,
        appClock,
    )
    val personalNoticeSendBudget =
        PersonalNoticeSendBudget(
            com.example.bot.data.client.onboarding.PersonalNoticePacing(
                checkNotNull(DataSourceHolder.dataSource),
                appClock,
            ),
        )
    installStaffNoticeDelivery(
        com.example.bot.data.client.onboarding.StaffNoticeQueue(
            checkNotNull(DataSourceHolder.dataSource),
            guestPublication.clubIds,
            appClock,
        ),
        System.getenv("STAFF_NOTIFICATIONS_FROM"),
        config.bot.username,
        config.bot.token,
        appClock,
        personalNoticeSendBudget,
    )
    guestClubNewsRoutes(guestClubNews) { config.bot.token }
    installGuestClubNewsDelivery(
        guestClubNews.queue,
        System.getenv("GUEST_CLUB_NEWS_FROM"),
        config.bot.username,
        config.bot.token,
        personalNoticeSendBudget,
    )
    val guestAuthority = GuestProgramAuthority(checkNotNull(DataSourceHolder.dataSource), appClock, devices = tags)
    guestCabinetRoutes(guestCabinet) { config.bot.token }
    guestProgramRoutes(guestAuthority) { config.bot.token }
    val guestInvitationGateway by inject<com.example.bot.support.SupportReplyTelegramGateway>()
    guestInvitationRoutes(
        GuestInvitationRepository(checkNotNull(DataSourceHolder.dataSource), guestAuthority, appClock),
        guestCabinet,
        config.bot.username,
        telegramGuestInvitationDelivery(guestInvitationGateway),
    ) { config.bot.token }
    val shareHttp =
        com.example.bot.workers
            .noticeHttpClient()
    monitor.subscribe(io.ktor.server.application.ApplicationStopped) { shareHttp.close() }
    val shareGateway =
        com.example.bot.telegram.ChannelTelegramGateway(
            shareHttp,
            "https://api.telegram.org/bot${config.bot.token}",
            config.bot.token
                .substringBefore(':')
                .toLongOrNull() ?: 0L,
        )
    guestListRegistrationRoutes(
        com.example.bot.data.client.onboarding.GuestListRegistrationRepository(
            checkNotNull(DataSourceHolder.dataSource),
            appClock,
            configuredOwnerId = config.bot.ownerId,
        ),
        guestCabinet,
        config.bot.username,
        prepareCard = shareGateway::prepareRegistration,
    ) { config.bot.token }
    guestMusicRoutes(
        GuestMusicRepository(
            checkNotNull(DataSourceHolder.dataSource),
            guestClubId,
            guestAuthority,
            appClock,
            publication = guestPublication,
        ),
        musicAssetsRepository,
        requireGuestAccess = guestCabinet::requireGuestAccess,
    ) { config.bot.token }
    platformOwnerRoutes(
        configuredOwnerId = config.bot.ownerId,
        botTokenProvider = { config.bot.token },
    )
    val clientConnection = TrustedBotConnection("platform", ClientAudience.Platform) { config.bot.token }
    clientContextRoutes(
        repository = clientContextRepository,
        connection = clientConnection,
        workSessions = ClientWorkSessions(checkNotNull(DataSourceHolder.dataSource)),
        onboardingRepository =
            JdbcClientOnboardingRepository(
                checkNotNull(DataSourceHolder.dataSource),
                config.bot.ownerId,
                phoneCipher = privacyConfig.phoneCipher,
                publishedGuestClubIds = guestPublication.clubIds,
            ),
        configuredOwnerId = config.bot.ownerId,
        botUsername = config.bot.username,
    )
    com.example.bot.telegram.managed.installClubBots(
        this,
        checkNotNull(DataSourceHolder.dataSource),
        clientConnection,
        {
            config.bot.token
                .substringBefore(':')
                .toLong()
        },
        appClock,
        guestPublication,
        guestCabinet,
        guestAuthority,
        guestClubNews,
        GuestMusicRepository(
            checkNotNull(DataSourceHolder.dataSource),
            guestClubId,
            guestAuthority,
            appClock,
            publication = guestPublication,
        ),
        musicAssetsRepository,
    )
    installNightConciergeManagedPilot(
        checkNotNull(DataSourceHolder.dataSource),
        clientConnection,
        {
            config.bot.token
                .substringBefore(':')
                .toLong()
        },
        appClock,
    )
    showcaseRoutes(ShowcaseRepository(checkNotNull(DataSourceHolder.dataSource), appClock))
    photoReportRoutes(guestCabinet.photoReports)
    pingRoute()
    guestListRoutes(
        repository = guestListRepository,
        parser = guestListCsvParser,
        auditLogRepository = auditLogRepository,
    )
    adminPrivacyRoutes(privacyService = privacyService)
    bookingA3Routes(
        bookingState = bookingState,
        meterRegistry = registry,
        opsPublisher = opsNotificationService,
    )
    meBookingsRoutes(
        bookingState = bookingState,
        eventsRepository = eventsRepository,
        clubsRepository = clubsRepository,
        meterRegistry = registry,
    )
    guestGamificationRoutes(
        clubsRepository = clubsRepository,
        gamificationService = guestGamificationService,
    )
    checkinRoutes(
        repository = guestListRepository,
        promoterInviteService = promoterInviteService,
        rotationConfig = rotationConfig,
    )
    promoterInvitesRoutes(promoterInviteService = promoterInviteService, meterRegistry = registry)
    promoterGuestListRoutes(
        guestListRepository = guestListRepository,
        guestListService = guestListService,
        guestListEntryRepository = guestListEntryRepository,
        invitationService = invitationService,
        clock = appClock,
        guestListDbRepository = guestListDbRepository,
        clubsRepository = clubsRepository,
        eventsRepository = eventsRepository,
        adminHallsRepository = adminHallsRepository,
        adminTablesRepository = adminTablesRepository,
        bookingState = bookingState,
        promoterAssignments = promoterAssignments,
        opsPublisher = opsNotificationService,
    )
    promoterRatingRoutes(promoterRatingService = promoterRatingService)
    promoterQuotasAdminRoutes(promoterQuotaService = promoterQuotaService)
    promoterAdminRoutes(promoterAdminService = promoterAdminService)
    adminOpsChatsRoutes(repository = opsChatConfigRepository)
    adminClubsRoutes(adminClubsRepository = adminClubsRepository, clientContexts = clientContextRepository)
    adminHallsRoutes(adminHallsRepository = adminHallsRepository, adminClubsRepository = adminClubsRepository)
    adminHallPlanRoutes(adminHallsRepository = adminHallsRepository, hallPlansRepository = hallPlansRepository)
    adminTablesRoutes(adminTablesRepository = adminTablesRepository, adminHallsRepository = adminHallsRepository)
    adminTableOpsRoutes(
        adminTablesRepository = adminTablesRepository,
        tableSessionRepository = tableSessionRepository,
        tableDepositRepository = tableDepositRepository,
        shiftReportRepository = shiftReportRepository,
        visitRepository = visitRepository,
        nightOverrideRepository = nightOverrideRepository,
        gamificationSettingsRepository = gamificationSettingsRepository,
        auditLogger = auditLogger,
        guestQrResolver = guestQrResolver,
        clock = appClock,
    )
    adminFinanceShiftRoutes(
        shiftReportRepository = shiftReportRepository,
        templateRepository = shiftReportTemplateRepository,
        auditLogger = auditLogger,
        clock = appClock,
    )
    adminFinanceTemplateRoutes(templateRepository = shiftReportTemplateRepository)
    adminAnalyticsRoutes(
        snapshotService = analyticsSnapshotService,
        refreshWorker = analyticsRefreshWorker,
        storyRepository = postEventStoryRepository,
    )
    adminGamificationRoutes(
        settingsRepository = adminGamificationSettingsRepository,
        nightOverrideRepository = adminNightOverrideRepository,
        badgeRepository = adminBadgeRepository,
        prizeRepository = adminPrizeRepository,
        rewardLadderRepository = adminRewardLadderRepository,
    )
    adminMusicRoutes(itemsRepository = musicItemsRepository, assetsRepository = musicAssetsRepository, clock = appClock)
    clubsRoutes(clubsRepository = clubsRepository, eventsRepository = eventsRepository)
    layoutRoutes(layoutRepository = layoutRepository, layoutAssetsRepository = layoutAssetsRepository)
    hallPlanRoutes(hallPlansRepository = hallPlansRepository)
    ownerHealthRoutes(
        service = ownerHealthService,
        layoutRepository = layoutRepository,
        clock = appClock,
    )
    musicRoutes(
        service = musicService,
        itemsRepository = musicItemsRepository,
        likesRepository = musicLikesRepository,
        assetsRepository = musicAssetsRepository,
        mixtapeService = mixtapeService,
    )
    musicLikesRoutes(
        likesRepository = musicLikesRepository,
        mixtapeService = mixtapeService,
        itemsRepository = musicItemsRepository,
        clock = appClock,
    )
    musicBattleRoutes(
        battleService = musicBattleService,
        itemsRepository = musicItemsRepository,
        stemsRepository = musicStemsRepository,
        assetsRepository = musicAssetsRepository,
    )
    trackOfNightRoutes(
        trackOfNightRepository = trackOfNightRepository,
        playlistsRepository = musicPlaylistRepository,
        clock = appClock,
    )
    guestListInviteRoutes(repository = guestListRepository)
    invitationRoutes(invitationService = invitationService)
    supportRoutes(
        supportService = supportService,
        staffSupportReadService = staffSupportReadService,
        userRepository = userRepository,
        userRolePermissionRepository = userRolePermissionRepository,
        clubsRepository = clubsRepository,
        supportReplyDeliveryService = supportReplyDeliveryService,
        opsPublisher = opsNotificationService,
    )
    for (clubId in guestPublication.clubIds) {
        val database by inject<org.jetbrains.exposed.sql.Database>()
        val publishedSupport =
            com.example.bot.data.support
                .SupportRepository(database, publishedClubId = clubId)
        val publishedSupportService =
            com.example.bot.data.support
                .SupportServiceImpl(publishedSupport)
        val telegramGateway by inject<com.example.bot.support.SupportReplyTelegramGateway>()

        fun installGuestSupport(legacyPath: Boolean = false) =
            supportRoutes(
                supportService = publishedSupportService,
                staffSupportReadService = publishedSupportService,
                userRepository = userRepository,
                userRolePermissionRepository =
                    com.example.bot.data.support.CabinetSupportPermissions(
                        checkNotNull(DataSourceHolder.dataSource),
                        clubId,
                        appClock,
                    ),
                clubsRepository = clubsRepository,
                supportReplyDeliveryService =
                    com.example.bot.support.SupportReplyDeliveryServiceImpl(
                        repository = publishedSupport,
                        clubsRepository = clubsRepository,
                        telegramGateway = telegramGateway,
                        publishedGuestAppUrl = config.miniAppUrl,
                        fromClub = { entry, club, chat, text ->
                            val service = attributes.getOrNull(com.example.bot.routes.ClubBotDelivery)
                            if (service == null) false else service.supportReply(entry, club, chat, text)
                        },
                    ),
                opsPublisher = opsNotificationService,
                botTokenProvider = { config.bot.token },
                publishedCabinet = guestCabinet,
                publishedClubId = clubId,
                legacyCabinetPath = legacyPath,
            )
        installGuestSupport()
        if (clubId == guestClubId) installGuestSupport(legacyPath = true)
    }
    telegramWebhookRoutes(
        expectedSecret = config.webhook.secretToken,
        runMode = config.runMode,
        dedupRepository = webhookUpdateDedupRepository,
        ingressRepository = telegramWebhookIngressRepository,
        suspiciousIpRepository = suspiciousIpRepository,
        metrics = telegramWebhookIngressMetrics,
        clock = appClock,
    )
    waitlistRoutes(
        repository = waitlistRepository,
        notificationService = notificationService,
        clock = appClock,
    )
    hostWaitlistRoutes(
        repository = waitlistRepository,
    )
    hostEntranceRoutes(service = hostEntranceService)
    hostChecklistRoutes(
        checklistService = shiftChecklistService,
        eventsRepository = eventsRepository,
        clock = appClock,
    )
    hostCheckinRoutes(checkinService = checkinService, hostSearchService = hostSearchService)

    // 9) Прочее
    routing {
        securedBookingRoutes(bookingService)
        healthRoute()
        readinessRoute()
    }

    environment.monitor.subscribe(ApplicationStopped) {
        bookingState.close()
    }
}

private val opsNotificationLogger = LoggerFactory.getLogger("OpsNotificationService")

private fun Application.bootstrapPlatformPlugins() {
    configureLoggingAndRequestId()
    installAppConfig()
    install(AutoHeadResponse)
    install(Compression) { gzip() }
    installWebAppEtagForFingerprints()
    install(ConditionalHeaders)
    installMetrics()
    install(ActorMdcPlugin)
    installCorsFromEnv()
    installHttpSecurityFromEnv()
    install(ContentNegotiation) { json() }
    installRequestGuardsFromEnv()
    if (resolveFlag("RATE_LIMIT_ENABLED", true)) {
        installRateLimitPluginDefaults()
    }
    if (resolveFlag("HOT_PATH_ENABLED", true)) {
        installHotPathLimiterDefaults()
    }
    installJsonErrorPages()
    installWebAppCspFromEnv()
    installWebAppImmutableCacheFromEnv()
    installWebUi()
}

private fun Application.bootstrapPersistence() {
    installMigrationsAndDatabase()
}

private fun Application.bootstrapSecurity() {
    configureSecurity()
    enforceRbacStartupGuard()
}

private fun Application.bootstrapKoin() {
    val isDev =
        (
            environment.config
                .propertyOrNull("ktor.deployment.development")
                ?.getString()
                ?.toBooleanStrictOrNull()
        )
            ?: System.getProperty("io.ktor.development")?.toBoolean() ?: false
    val modules = appModules()
    install(Koin) {
        slf4jLogger(if (isDev) Level.DEBUG else Level.INFO)
        modules(modules)
    }
    environment.log.info("Koin: loaded ${modules.size} module(s)")
}

private fun Application.bootstrapRoutes(privacyConfig: PrivacyConfig) {
    webAppRoutes()
    bootstrapLegacyBookingWebApp(privacyConfig)
}

internal fun Application.bootstrapLegacyBookingWebApp(privacyConfig: PrivacyConfig) {
    if (!isLegacyBookingEnabled()) {
        return
    }
    val legacyConfig = LegacyBookingConfig.fromEnvForEnabled(::resolveLegacyBookingEnv)
    installLegacyBookingWebApp(
        privacyConfig = privacyConfig,
        legacyHqNotifier = legacyConfig.buildHqNotifier(),
        legacyBotTokenProvider = legacyConfig::botTokenProvider,
    )
}

internal fun Application.isLegacyBookingEnabled(): Boolean =
    resolveFlag("LEGACY_BOOKING_WEBAPP_ENABLED", default = false)

internal fun Application.resolveLegacyBookingEnv(name: String): String? {
    val fromConfig = environment.config.propertyOrNull("app.env.$name")
    return resolveLegacyBookingEnvValue(
        configValue = fromConfig?.getString(),
        hasConfigValue = fromConfig != null,
        processValue = System.getenv(name),
    )
}

internal fun resolveLegacyBookingEnvValue(
    configValue: String?,
    hasConfigValue: Boolean,
    processValue: String?,
): String? {
    if (hasConfigValue) {
        return configValue.orEmpty().trim().takeIf { it.isNotBlank() }
    }
    return processValue
}
