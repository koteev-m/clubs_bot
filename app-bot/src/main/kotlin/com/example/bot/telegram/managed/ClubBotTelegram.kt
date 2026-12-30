package com.example.bot.telegram.managed

import com.example.bot.data.client.onboarding.ClubBotRecord
import com.example.bot.data.client.onboarding.ClubBotStore
import com.example.bot.data.client.onboarding.GuestBookingDispatch
import com.example.bot.data.client.onboarding.OnboardingActor
import com.example.bot.data.client.onboarding.OnboardingFailure
import com.example.bot.data.client.onboarding.PilotField
import com.example.bot.plugins.TelegramMiniUser
import com.example.bot.security.auth.InitDataValidator
import com.example.bot.workers.TELEGRAM_SERVER_ERRORS
import com.example.bot.workers.TELEGRAM_SUCCESS
import com.example.bot.workers.TOO_MANY_REQUESTS
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import java.net.URLDecoder
import java.security.KeyFactory
import java.security.MessageDigest
import java.security.PublicKey
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import java.time.Clock
import java.time.Duration
import java.util.Base64
import java.util.HexFormat

private const val TELEGRAM_ED = "e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d"
private const val MAX_GAP = 86400L
private val rejectionRange = 400..499
private const val DEFAULT_DELAY = 30L
private val emptyBody = JsonObject(emptyMap())
private val mutableStates = setOf("CHECK", "PUBLIC", "PREPARING", "PUBLISHING", "ROTATING")

private fun denied(): Nothing = throw OnboardingFailure("not_found")

private fun JsonElement?.textValue() = (this as? JsonPrimitive)?.takeIf { it.isString }?.content

private class Unavailable(
    val delay: Long = 0,
    val reason: String = "UNAVAILABLE",
) : Exception()

/** Safe to retry only before calling sendMessage, or on an explicit Telegram refusal. */
internal class ClubBotRetry(
    val seconds: Long,
) : Exception()

private class Fenced(
    val visibilityMismatch: Boolean = false,
) : Exception()

private fun lostControl(): Nothing = throw Fenced()

private fun unavailable(
    delay: Long = 0,
    reason: String = "UNAVAILABLE",
): Nothing = throw Unavailable(delay, reason)

private const val MAX_DATA = 16384
private const val PROOF_MINUTES = 5L

/** The bot owner also knows the token. A valid HMAC alone cannot authorize access to a guest's data. */
internal class TelegramGuestProof(
    private val key: PublicKey =
        KeyFactory.getInstance("Ed25519").generatePublic(
            X509EncodedKeySpec(HexFormat.of().parseHex("302a300506032b6570032100" + TELEGRAM_ED)),
        ),
) {
    fun accepts(
        bot: Long,
        data: String,
    ): Boolean =
        runCatching {
            require(data.length in 1..MAX_DATA)
            val fields = sortedMapOf<String, String>()
            data.split('&').forEach {
                val name = it.substringBefore('=')
                val value = URLDecoder.decode(it.substringAfter('='), Charsets.UTF_8)
                require(
                    name.matches(Regex("[a-zA-Z0-9_]+")) &&
                        '\n' !in value &&
                        '\r' !in value &&
                        fields.put(name, value) == null,
                )
            }
            fields.remove("hash")
            val signature = Base64.getUrlDecoder().decode(checkNotNull(fields.remove("signature")))
            val check = "$bot:WebAppData\n" + fields.entries.joinToString("\n") { "${it.key}=${it.value}" }
            Signature.getInstance("Ed25519").run {
                initVerify(key)
                update(check.toByteArray())
                verify(signature)
            }
        }.getOrDefault(false)
}

/** Single environment-wide manager. Child tokens live only for the duration of a call. */
internal class ClubBotTelegram(
    val store: ClubBotStore,
    private val secrets: PilotSecrets,
    private val wire: PilotHttpWire,
    val username: String,
    private val origin: String,
    private val clock: Clock,
    private val trusted: () -> Boolean,
    private val proof: TelegramGuestProof = TelegramGuestProof(),
) {
    private val checks =
        java.util.concurrent
            .ConcurrentHashMap<String, kotlinx.coroutines.CompletableDeferred<PilotSecret>>()
    private val managerResume =
        java.util.concurrent.atomic
            .AtomicLong()
    private val cooldowns = java.util.concurrent.ConcurrentHashMap<String, Long>()
    private var nextCleanup = 0L
    private val manager = PilotSecret(secrets.managerToken, secrets.managerWebhookSecret)
    private val now get() = clock.instant().epochSecond

    init {
        require(manager.token.substringBefore(':') == store.manager.toString())
        require(username.matches(Regex("[a-zA-Z][a-zA-Z0-9_]{4,31}")))
        require(origin.matches(Regex("https://[a-zA-Z0-9.-]+")))
    }

    fun authenticate(
        entry: String?,
        supplied: String?,
    ) {
        val expected = if (entry == null) manager.webhookSecret else webhookKey(entry)
        if (!trusted() ||
            supplied == null ||
            !MessageDigest.isEqual(expected.toByteArray(), supplied.toByteArray())
        ) {
            denied()
        }
    }

    private fun webhookKey(entry: String) = macTag(secrets.childWebhookKey, "$origin:${secrets.generation}:$entry")

    private fun hook(r: ClubBotRecord) = "$origin/telegram/club-bot/${r.entry}"

    private fun page(r: ClubBotRecord) = "$origin/club-bot/${r.entry}"

    private fun childId(r: ClubBotRecord) = buildJsonObject { put("user_id", r.bot) }

    private fun tokenTag(token: String) = macTag(secrets.childWebhookKey, "${secrets.generation}:$token")

    private suspend fun read(
        secret: PilotSecret,
        method: String,
        data: JsonObject = emptyBody,
    ): JsonElement {
        if (!trusted()) lostControl()
        val remaining = managerResume.get() - now
        if (secret === manager && remaining > 0) unavailable(remaining)
        val (reply, delay) = wire.detailed(secret, method, data)
        if (secret === manager && delay > 0) {
            managerResume.accumulateAndGet(now + delay, ::maxOf)
        }
        return when (reply) {
            is PilotTelegramResponse.Reply -> reply.result
            PilotTelegramResponse.Rejected -> if (delay > 0) unavailable(delay) else lostControl()
            PilotTelegramResponse.Unknown -> unavailable()
        }
    }

    private suspend fun verifyManager() {
        val identity = read(manager, "getMe") as? JsonObject ?: lostControl()
        val valid = identity["id"] == JsonPrimitive(store.manager) && identity["is_bot"] == JsonPrimitive(true)
        if (!valid ||
            identity["can_manage_bots"] != JsonPrimitive(true) ||
            !identity["username"].textValue().equals(username, ignoreCase = true)
        ) {
            lostControl()
        }
    }

    private suspend fun child(
        r: ClubBotRecord,
        confirmedName: ((String) -> Unit)? = null,
    ): PilotSecret {
        val managerInfo = read(manager, "getWebhookInfo") as? JsonObject ?: unavailable()

        val checked = r.continuity?.monitoredAt?.takeIf { it > 0 } ?: r.checkedAt
        val missed = checked > 0 && now - checked >= MAX_GAP
        if (store.control.monitors(r)) {
            checkSubscription(managerInfo, "managed_bot")
            if (deliveryError(managerInfo, "last_synchronization_error_date") >= r.since) lostControl()
        }
        if (managerInfo["url"].textValue() != "$origin/telegram/club-manager" ||
            deliveryError(managerInfo, "last_error_date") >= r.since ||
            missed
        ) {
            lostControl()
        }
        if (managerInfo["pending_update_count"] != JsonPrimitive(0)) unavailable(DEFAULT_DELAY)
        val token = read(manager, "getManagedBotToken", childId(r)).textValue() ?: lostControl()
        val changed = r.tokenTag.isNotEmpty() && tokenTag(token) != r.tokenTag
        if (!WIRE_TOKEN.matches(token) ||
            token.substringBefore(':') != r.bot.toString() ||
            changed
        ) {
            lostControl()
        }
        val secret = PilotSecret(token, webhookKey(r.entry))
        val me = read(secret, "getMe") as? JsonObject ?: lostControl()
        val unexpectedName = confirmedName == null && me["username"].textValue() != r.username
        if (me["id"] != JsonPrimitive(r.bot) ||
            me["is_bot"] != JsonPrimitive(true) ||
            unexpectedName
        ) {
            lostControl()
        }
        confirmedName?.invoke(
            me["username"].textValue()?.takeIf { it.matches(Regex("[a-zA-Z][a-zA-Z0-9_]{4,31}")) } ?: lostControl(),
        )
        return secret
    }

    private suspend fun access(
        r: ClubBotRecord,
        restricted: Boolean,
    ): Boolean {
        val result = read(manager, "getManagedBotAccessSettings", childId(r)) as? JsonObject ?: unavailable()
        val users = result["added_users"] ?: JsonArray(emptyList())
        return result["is_access_restricted"] == JsonPrimitive(restricted) && users == JsonArray(emptyList())
    }

    private fun deliveryError(
        info: JsonObject,
        field: String,
    ): Long {
        val value = info[field] ?: return 0
        return (value as? JsonPrimitive)?.longOrNull ?: lostControl()
    }

    private fun checkSubscription(
        info: JsonObject,
        required: String,
    ) {
        val subscriptions = info["allowed_updates"] as? JsonArray ?: lostControl()
        if (JsonPrimitive(required) !in subscriptions) lostControl()
    }

    private suspend fun hookUrl(
        secret: PilotSecret,
        active: ClubBotRecord? = null,
        receivingStart: Boolean = false,
    ): String {
        val current = read(secret, "getWebhookInfo") as? JsonObject ?: unavailable()
        val url = current["url"].textValue() ?: unavailable()
        if (active != null && store.control.monitors(active)) {
            if (url != hook(active)) lostControl()
            checkSubscription(current, "message")
            // Only the manager receives ownership signals. Don't prevent Telegram from
            // redelivering a child's Start because of the outstanding Start itself.
            val delayed = current["pending_update_count"] != JsonPrimitive(0)
            if (delayed && !receivingStart) unavailable(reason = "CHILD_QUEUE")
        }
        return url
    }

    // No success cache. Share only concurrent reads of precisely the same connection revision.
    private suspend fun liveCheck(
        r: ClubBotRecord,
        receivingStart: Boolean,
    ): PilotSecret {
        val remaining = (cooldowns[r.entry] ?: 0) - now
        if (remaining > 0) unavailable(remaining)
        val id = "${r.entry}:${r.version}:$receivingStart"
        val result = kotlinx.coroutines.CompletableDeferred<PilotSecret>()
        val other = checks.putIfAbsent(id, result)
        if (other != null) return other.await()
        try {
            if (store.control.monitors(r)) verifyManager()
            val secret = child(r)
            if (hookUrl(secret, r, receivingStart) != hook(r)) lostControl()
            if (!access(r, r.phase != "PUBLIC")) throw Fenced(visibilityMismatch = true)
            result.complete(secret)
        } catch (cancelled: kotlinx.coroutines.CancellationException) {
            result.completeExceptionally(Unavailable())
            throw cancelled
        } catch (temporary: Unavailable) {
            if (temporary.reason != "CHILD_QUEUE") cooldowns[r.entry] = now + temporary.delay.coerceAtLeast(2)
            result.completeExceptionally(temporary)
        } catch (failure: Exception) {
            result.completeExceptionally(failure)
        } finally {
            checks.remove(id, result)
        }
        return result.await()
    }

    private suspend fun verify(
        r: ClubBotRecord,
        outbound: Boolean = false,
        receivingStart: Boolean = false,
    ): PilotSecret {
        if (r.phase !in setOf("PUBLIC", "CHECK")) denied()
        return try {
            liveCheck(r, receivingStart)
        } catch (failure: Fenced) {
            store.control.fence(r, failure.visibilityMismatch)
            denied()
        } catch (failure: Unavailable) {
            val reason =
                if (outbound) ClubBotRetry(failure.delay.coerceAtLeast(2)) else OnboardingFailure("showcase_busy")
            throw reason.initCause(failure)
        }
    }

    suspend fun guest(
        entry: String,
        raw: String,
    ): Pair<ClubBotRecord, TelegramMiniUser> {
        val r = store.current(entry)
        if (!proof.accepts(checkNotNull(r.bot), raw)) denied()
        val secret = verify(r)
        val identity =
            InitDataValidator.validateWithMetadata(
                raw,
                secret.token,
                clock,
                Duration.ofMinutes(PROOF_MINUTES),
                Duration.ZERO,
            )
                ?: denied()
        // Telegram signs whole seconds. A tie cannot prove that this launch followed Start.
        val since = maxOf(r.since, r.acceptedAt, r.continuity?.openedAt ?: 0L)
        if (identity.authenticatedAt.epochSecond <= since) denied()
        val user = identity.user
        store.enter(r, user.id)
        return r to TelegramMiniUser(user.id, user.firstName, user.lastName, user.username, identity.authenticatedAt)
    }

    private data class Start(
        val user: Long,
        val number: Long,
        val payload: String,
        val sentAt: Long,
    )

    private fun parseStart(
        update: JsonObject,
        r: ClubBotRecord,
    ): Start? {
        val message = update["message"] as? JsonObject
        val from = message?.get("from") as? JsonObject
        val chat = message?.get("chat") as? JsonObject
        val user = (from?.get("id") as? JsonPrimitive)?.longOrNull ?: 0L
        val number = (update["update_id"] as? JsonPrimitive)?.longOrNull ?: -1L
        val date = (message?.get("date") as? JsonPrimitive)?.longOrNull ?: 0L
        val text = message?.get("text").textValue().orEmpty()
        val direct = chat?.get("id") == JsonPrimitive(user) && chat["type"].textValue() == "private"
        val sender = user > 0 && from?.get("is_bot") == JsonPrimitive(false)
        val fresh = date in maxOf(r.since, r.continuity?.openedAt ?: 0L)..now && now - date <= START_LIFETIME
        val valid =
            when (r.phase) {
                "CHECK" -> r.telegram == user && text == "/start ${r.challenge}"
                "PUBLIC" ->
                    text == "/start" ||
                        text == "/start ${r.publicStart()}" ||
                        (text.startsWith("/start ") && r.passportStart(text.removePrefix("/start ")) != null)
                else -> false
            }
        if (!sender || !direct || number < 0) return null
        return if (valid && fresh) Start(user, number, text.substringAfter(' ', ""), date) else null
    }

    /** Telegram scopes this reply to the calling bot. Consume once before returning the message. */
    suspend fun start(
        entry: String,
        update: JsonObject,
    ): JsonObject {
        val ignored = buildJsonObject { put("ok", true) }
        val r = store.current(entry)
        val command = parseStart(update, r) ?: return ignored
        verify(r, receivingStart = true)
        val user = command.user
        val visit =
            if (!r.visited && r.visitKey.isEmpty()) {
                java.util.UUID
                    .randomUUID()
                    .toString()
            } else {
                r.visitKey
            }
        val accepted = store.acceptStart(r, user, command.number, command.payload, command.sentAt, visit)
        return if (accepted) welcome(r, user, visit, r.passportStart(command.payload)) else ignored
    }

    private fun welcome(
        r: ClubBotRecord,
        user: Long,
        visit: String,
        launch: String?,
    ): JsonObject {
        val fields =
            listOfNotNull(
                visit.takeIf { it.isNotEmpty() }?.let { "visit=$it" },
                launch?.let { "season=$it" },
            )
        val url = if (fields.isEmpty()) page(r) else page(r) + "#" + fields.joinToString("&")
        val button =
            buildJsonObject {
                put("text", r.desired["OPEN_BUTTON"])
                put("web_app", buildJsonObject { put("url", url) })
            }
        return buildJsonObject {
            put("method", "sendMessage")
            put("chat_id", user)
            put("text", r.desired["WELCOME"].orEmpty().ifBlank { r.desired.getValue("NAME") })
            put(
                "reply_markup",
                buildJsonObject { put("inline_keyboard", JsonArray(listOf(JsonArray(listOf(button))))) },
            )
        }
    }

    suspend fun supportReply(
        entry: String,
        club: Long,
        chat: Long,
        text: String,
    ): Boolean? {
        val body =
            buildJsonObject {
                put("chat_id", chat)
                put("text", text)
            }
        val reply = booking(entry, club, body) ?: return false
        val response =
            kotlinx.serialization.json.Json
                .parseToJsonElement(reply.body) as? JsonObject
        val ok = response?.get("ok")
        val id = (response?.get("result") as? JsonObject)?.get("message_id") as? JsonPrimitive
        return when {
            ok == JsonPrimitive(true) && reply.status in TELEGRAM_SUCCESS && (id?.longOrNull ?: 0) > 0 -> true
            ok != JsonPrimitive(false) || response["error_code"] != JsonPrimitive(reply.status) -> null
            reply.status == TOO_MANY_REQUESTS -> {
                val parameters = response["parameters"] as? JsonObject
                throw ClubBotRetry(
                    (parameters?.get("retry_after") as? JsonPrimitive)?.longOrNull?.coerceAtLeast(1) ?: DEFAULT_DELAY,
                )
            }
            reply.status in TELEGRAM_SERVER_ERRORS -> throw ClubBotRetry(2)
            reply.status in rejectionRange -> false
            else -> null
        }
    }

    suspend fun booking(
        entry: String,
        club: Long,
        payload: JsonObject,
        dispatch: GuestBookingDispatch? = null,
    ): com.example.bot.workers.TelegramBookingReply? {
        val chat = (payload["chat_id"] as? JsonPrimitive)?.longOrNull ?: return null
        val prepared =
            try {
                val r = store.current(entry)
                if (r.club != club || !r.canEnter(chat)) denied()
                val secret = verify(r, outbound = true)
                val button =
                    buildJsonObject {
                        put("text", "Открыть клуб")
                        put("web_app", buildJsonObject { put("url", page(r)) })
                    }
                val markup =
                    buildJsonObject {
                        put("inline_keyboard", JsonArray(listOf(JsonArray(listOf(button)))))
                    }
                val request = JsonObject(payload + ("reply_markup" to markup))
                if (trusted() && store.enter(r, chat, dispatch)) secret to request else null
            } catch (error: OnboardingFailure) {
                if (error.code == "version_conflict" || error.code == "showcase_busy") throw ClubBotRetry(2)
                null
            } catch (failure: java.sql.SQLException) {
                // Support uses its own bounded retry loop. Bookings must reconcile the persisted claim.
                throw if (dispatch == null && failure.temporaryPreparationFailure()) ClubBotRetry(2) else failure
            }
        return prepared?.let { (secret, request) -> wire.bookingMessage(secret, request) }
    }

    /** Health checks are read-only in Telegram. Finish the closed menu once per verified visit. */
    suspend fun supervise() {
        if (nextCleanup <= now) {
            cooldowns.entries.removeIf { it.value <= now }
            store.cleanImages()
            nextCleanup = now + HEARTBEAT
        }
        for (entry in store.installations()) {
            try {
                supervise(store.current(entry))
            } catch (_: OnboardingFailure) {
                // Lost access and stale entries are isolated. Transient failure never extends the last proof.
            }
        }
    }

    private suspend fun supervise(current: ClubBotRecord) {
        if (current.phase !in setOf("CHECK", "PUBLIC")) return
        val button = PilotField.OPEN_BUTTON.name
        // The owner may stay in the guest app and never return to the editor's /sync.
        // Only bootstrap this generation. Other settings still require explicit sync.
        val closedVisit =
            current.phase == "CHECK" &&
                current.started &&
                current.visited &&
                button in current.desired
        val reconcile =
            closedVisit &&
                current.pending == button &&
                current.issue in setOf("", "UNCERTAIN", "UNAVAILABLE", "WAIT") &&
                current.menuReadAttempts < MENU_READ_LIMIT &&
                current.menuReadAfter <= now &&
                current.retryAt <= now
        if (reconcile) {
            reconcileMenu(current, button)
        } else {
            val needsMenu =
                closedVisit &&
                    button !in current.verified &&
                    current.issue.isEmpty() &&
                    current.pending.isEmpty() &&
                    current.retryAt <= now
            val observedAt = now
            if (!needsMenu && current.continuity == null && observedAt - current.checkedAt < HEARTBEAT) return
            val secret = verify(current)
            if (current.continuity != null) store.control.monitored(current, observedAt)
            if (needsMenu) {
                store.enter(current, current.telegram)
                Process(current, null).guarded {
                    if (!store.control.monitors(current)) verifyManager()
                    applyField(button, current.desired.getValue(button), secret)
                }
            } else if (current.continuity == null) {
                store.change(current, current.copy(checkedAt = observedAt), "HEALTH")
            }
        }
    }

    private suspend fun reconcileMenu(
        current: ClubBotRecord,
        button: String,
    ) {
        // Persist the reservation before I/O. A crashed process consumes its attempt,
        // and a concurrent cycle cannot reserve the same revision.
        val claimed =
            store.change(
                current,
                current.copy(
                    issue = "UNCERTAIN",
                    menuReadAttempts = current.menuReadAttempts + 1,
                    menuReadAfter = now + MENU_READ_INTERVAL,
                ),
                "READ_OPEN_BUTTON",
                requireClosedVisit = true,
            )
        try {
            val observedAt = now
            if (!store.control.monitors(claimed)) verifyManager()
            val secret = liveCheck(claimed, receivingStart = false)
            if (claimed.continuity != null) store.control.monitored(claimed, observedAt)
            if (!store.current(claimed.entry).sameRevision(claimed)) denied()
            store.enter(claimed, claimed.telegram)
            val value = claimed.desired.getValue(button)
            if (!menuMatches(secret, claimed, value)) return
            if (!trusted()) lostControl()
            store.change(
                claimed,
                claimed.copy(
                    verified = claimed.verified + (button to value),
                    pending = "",
                    issue = "",
                    retryAt = 0,
                    menuReadAttempts = 0,
                    menuReadAfter = 0,
                ),
                "RECONCILED_OPEN_BUTTON",
                requireClosedVisit = true,
            )
        } catch (failure: Fenced) {
            store.control.fence(claimed, failure.visibilityMismatch)
        } catch (failure: Unavailable) {
            // Preserve the unknown write and its budget. Honor rate limits on further reads.
            val retryAt = maxOf(claimed.retryAt, now + failure.delay)
            if (failure.delay > 0 && retryAt > claimed.retryAt) {
                store.change(
                    claimed,
                    claimed.copy(retryAt = retryAt),
                    "DEFER_OPEN_BUTTON_READ",
                    requireClosedVisit = true,
                )
            }
        }
    }

    private fun menuButton(
        record: ClubBotRecord,
        value: String,
    ) = buildJsonObject {
        put("type", "web_app")
        put("text", value)
        put("web_app", buildJsonObject { put("url", page(record)) })
    }

    private suspend fun menuMatches(
        secret: PilotSecret,
        record: ClubBotRecord,
        value: String,
    ): Boolean {
        val expected = menuButton(record, value)
        val result = read(secret, "getChatMenuButton") as? JsonObject ?: unavailable()
        return result["type"] == expected["type"] &&
            result["text"] == expected["text"] &&
            result["web_app"] == expected["web_app"]
    }

    suspend fun progress(
        initial: ClubBotRecord,
        actor: OnboardingActor? = null,
    ) {
        if (initial.phase !in mutableStates || initial.retryAt > now) return
        Process(initial, actor).guarded { advance() }
    }

    private inner class Process(
        var r: ClubBotRecord,
        val actor: OnboardingActor?,
    ) {
        suspend fun guarded(operation: suspend Process.() -> Unit) {
            try {
                operation()
            } catch (failure: Fenced) {
                fence(failure.visibilityMismatch)
            } catch (e: Unavailable) {
                stop(e)
            }
        }

        private suspend fun advance(
            next: ClubBotRecord,
            action: String,
        ) {
            r = store.change(r, next, action)
        }

        private suspend fun fence(visibilityMismatch: Boolean) = store.control.fence(r, visibilityMismatch)

        private suspend fun stop(error: Unavailable) {
            val issue = if (error.delay > 0) "WAIT" else error.reason
            val stopped = r.copy(issue = issue, retryAt = now + error.delay)
            val next =
                when {
                    error.reason != "REJECTED" -> stopped
                    r.pending == PilotField.OPEN_BUTTON.name ->
                        stopped.copy(pending = "", menuReadAttempts = 0, menuReadAfter = 0)
                    else -> stopped.copy(pending = "")
                }
            advance(next, "INCOMPLETE")
        }

        suspend fun advance() {
            if (r.phase == "ROTATING" && r.pending.isNotEmpty()) {
                advance(r.fenced("RECHECK"), "ROTATION_CHECK_REQUIRED")
                return
            }
            verifyManager()
            var handle = r.username
            val secret = if (r.phase == "PREPARING") child(r) { handle = it } else child(r)
            if (handle != r.username) advance(r.copy(username = handle), "HANDLE_REFRESHED")
            val url = hookUrl(secret, r.takeIf { it.phase in setOf("CHECK", "PUBLIC", "PUBLISHING") })
            val base = "$origin/telegram/club-bot/"
            val owned =
                url.isEmpty() ||
                    url == hook(r) ||
                    (url.startsWith(base) && store.historicalHook(checkNotNull(r.bot), url.removePrefix(base)))
            if (!owned &&
                (r.previousHook.isEmpty() || url != origin + r.previousHook)
            ) {
                lostControl()
            }
            if (r.phase == "ROTATING") {
                rotate(url)
            } else {
                reconcileConnection(secret, url)
            }
        }

        private suspend fun reconcileConnection(
            secret: PilotSecret,
            url: String,
        ) {
            if (r.phase == "PREPARING") {
                if (r.tokenTag.isEmpty()) {
                    advance(
                        r.copy(tokenTag = tokenTag(secret.token), checkedAt = now),
                        "IDENTIFIED",
                    )
                }
                visibility(true)
                effect("WEBHOOK", { hookUrl(secret) == hook(r) }) {
                    write(
                        secret,
                        "setWebhook",
                        buildJsonObject {
                            put("url", hook(r))
                            put("secret_token", secret.webhookSecret)
                            put("allowed_updates", JsonArray(listOf(JsonPrimitive("message"))))
                            put("drop_pending_updates", false)
                        },
                    )
                }
            } else if (url != hook(r)) {
                lostControl()
            }
            if (r.phase == "PUBLISHING") {
                if (!r.visited || !r.started || r.verified != r.desired) lostControl()
                publish()
                return
            }
            if (!access(r, r.phase != "PUBLIC")) throw Fenced(visibilityMismatch = true)
            if (r.started) applyProfile(secret)
            val phase = if (r.phase == "PREPARING") "CHECK" else r.phase
            if (phase != r.phase || r.issue != "" || now - r.checkedAt > HEARTBEAT) {
                val since = if (r.phase == "PREPARING") now else r.since
                advance(r.copy(phase = phase, since = since, issue = "", checkedAt = now, retryAt = 0), "CHECKED")
            }
        }

        // The Telegram creator fact is not a live ownership assertion. Require a private owner-only Start.
        private suspend fun applyProfile(secret: PilotSecret) {
            // A background menu write can precede NAME. Reconcile its claim before any other effect.
            val button = PilotField.OPEN_BUTTON.name
            if (r.pending == button) applyField(button, r.desired.getValue(button), secret)
            for ((key, value) in r.desired) {
                if (r.verified[key] == value) continue
                applyField(key, value, secret)
            }
        }

        suspend fun applyField(
            key: String,
            value: String,
            secret: PilotSecret,
        ) {
            val field = PilotField.valueOf(key)
            if (field.remote) setting(field, value, secret)
            val applied = r.copy(verified = r.verified + (key to value))
            val next =
                if (field == PilotField.OPEN_BUTTON) {
                    applied.copy(menuReadAttempts = 0, menuReadAfter = 0)
                } else {
                    applied
                }
            advance(next, "APPLIED_$key")
        }

        private suspend fun rotate(url: String) {
            val permit = r.rotation ?: lostControl()
            val caller = actor ?: denied()
            if (url != "$origin/telegram/club-bot/${permit.sourceEntry}" || !access(r, permit.restricted)) {
                lostControl()
            }
            advance(r.copy(pending = "ROTATE"), "CLAIM_ROTATE")
            // forSync locks the canonical owner and rechecks the working session. ROTATING is owner-only.
            if (!trusted() || store.forSync(caller, r.club) != r) denied()
            if (now !in permit.issued until permit.until) lostControl()
            wire.detailed(manager, "replaceManagedBotToken", childId(r))
            advance(r.fenced("RECHECK"), "ROTATION_CHECK_REQUIRED")
        }

        private suspend fun checkPublisher(owner: OnboardingActor) {
            if (!trusted()) lostControl()
            if (store.forSync(owner, r.club) != r) denied()
        }

        private suspend fun publish() {
            val proof = r.continuity
            if (proof == null) {
                visibility(false)
                advance(r.copy(phase = "PUBLIC", issue = "", checkedAt = now), "PUBLISHED")
                return
            }
            val owner = actor ?: lostControl()
            if (r.pending.isEmpty()) {
                // Never adopt a bot that was opened outside this owner's publication.
                if (!access(r, true)) throw Fenced(visibilityMismatch = true)
                advance(r.copy(pending = "OPEN"), "CLAIM_OPEN")
                checkPublisher(owner)
                setVisibility(false)
            } else if (r.pending != "OPEN") {
                lostControl()
            }
            // Even after a crash or a lost reply, only read back the claimed effect.
            val checked = now
            verifyManager()
            if (hookUrl(child(r), r) != hook(r)) lostControl()
            if (!access(r, false)) unavailable(reason = "UNCERTAIN")
            checkPublisher(owner)
            advance(
                r.copy(
                    phase = "PUBLIC",
                    issue = "",
                    pending = "",
                    checkedAt = checked,
                    retryAt = 0,
                    continuity = proof.copy(monitoredAt = checked, openedAt = now),
                ),
                "PUBLISHED",
            )
        }

        private suspend fun visibility(restricted: Boolean) {
            effect(if (restricted) "CLOSE" else "OPEN", { access(r, restricted) }) {
                setVisibility(restricted)
            }
        }

        private suspend fun setVisibility(restricted: Boolean) {
            write(
                manager,
                "setManagedBotAccessSettings",
                buildJsonObject {
                    put("user_id", r.bot)
                    put("is_access_restricted", restricted)
                    put("added_user_ids", JsonArray(emptyList()))
                },
            )
        }

        private suspend fun write(
            secret: PilotSecret,
            method: String,
            data: JsonObject,
        ) {
            val (result, delay) = wire.detailed(secret, method, data)
            if (result == PilotTelegramResponse.Rejected) unavailable(delay, "REJECTED")
        }

        private suspend fun effect(
            name: String,
            matches: suspend () -> Boolean,
            send: suspend () -> Unit,
        ) {
            if (matches()) {
                if (r.pending == name) advance(r.copy(pending = "", issue = ""), "RECONCILED")
                return
            }
            if (r.pending.isNotEmpty()) unavailable(reason = "UNCERTAIN")
            val claimed =
                if (name == PilotField.OPEN_BUTTON.name) {
                    r.copy(pending = name, menuReadAttempts = 0, menuReadAfter = now + MENU_READ_INTERVAL)
                } else {
                    r.copy(pending = name)
                }
            advance(claimed, "CLAIM_$name")
            if (!trusted()) lostControl()
            if (!store.current(r.entry).sameRevision(r)) denied()
            send()
            if (!matches()) unavailable(reason = "UNCERTAIN")
            advance(r.copy(pending = "", issue = ""), "VERIFIED_$name")
        }

        private suspend fun setting(
            field: PilotField,
            value: String,
            secret: PilotSecret,
        ) {
            val method = SETTING_METHODS.getValue(field)
            val menu = field == PilotField.OPEN_BUTTON
            val photo = field == PilotField.AVATAR
            val button = menuButton(r, value)
            effect(field.name, {
                if (menu) return@effect menuMatches(secret, r, value)
                val query =
                    if (photo) {
                        buildJsonObject {
                            put("user_id", r.bot)
                            put("limit", 1)
                        }
                    } else {
                        emptyBody
                    }
                val result = read(secret, method.getter, query) as? JsonObject ?: unavailable()
                when {
                    photo -> photoDigest(secret, result) == value
                    else -> result[method.value].textValue() == value
                }
            }) {
                if (photo) {
                    val multipart = PilotAvatarMultipart(store.image(r))
                    val response = wire.multipart(secret, method.setter, multipart.contentType, multipart.body)
                    if (response == PilotTelegramResponse.Rejected) unavailable(DEFAULT_DELAY, "REJECTED")
                } else {
                    write(
                        secret,
                        method.setter,
                        buildJsonObject {
                            if (menu) put("menu_button", button) else put(method.value, value)
                        },
                    )
                }
            }
        }

        private suspend fun photoDigest(
            secret: PilotSecret,
            result: JsonObject,
        ): String? {
            val photos = result["photos"] as? JsonArray ?: unavailable()
            if (photos.isEmpty()) return null
            val photo = (photos.first() as? JsonArray)?.lastOrNull() as? JsonObject ?: unavailable()
            val bytes =
                wire.profilePhoto(secret, photo["file_id"].textValue() ?: unavailable()) ?: unavailable()
            return pilotAvatarDigest(bytes)
        }
    }

    private companion object {
        const val MENU_READ_LIMIT = 3
        const val MENU_READ_INTERVAL = 60L
        const val HEARTBEAT = 3600L
        const val START_LIFETIME = 300L
    }
}

private fun java.sql.SQLException.temporaryPreparationFailure(): Boolean =
    this is java.sql.SQLTransientException ||
        sqlState in setOf("55P03", "HYT00", "40P01", "40001") ||
        sqlState?.startsWith("08") == true
