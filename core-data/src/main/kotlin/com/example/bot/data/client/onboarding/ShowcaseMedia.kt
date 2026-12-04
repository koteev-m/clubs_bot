package com.example.bot.data.client.onboarding

import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.UUID

@Serializable
data class ShowcaseReference(
    val assetId: String,
    val alt: String = "",
    val focusX: Double = 0.5,
    val focusY: Double = 0.5,
) {
    internal fun normalized(): ShowcaseReference {
        val id = showcaseUuid(assetId)
        if (alt.length > MAX_ALT_LENGTH || focusX !in 0.0..1.0 || focusY !in 0.0..1.0) fail("validation_error")
        return copy(assetId = id, alt = alt.trim())
    }
}

@Serializable
enum class ShowcaseLogoPresentation {
    MARK_AND_NAME,
    WORDMARK,
}

@OptIn(ExperimentalSerializationApi::class)
@Serializable
data class ShowcaseDraft(
    val logo: ShowcaseReference? = null,
    val cover: ShowcaseReference? = null,
    val photos: List<ShowcaseReference> = emptyList(),
    val poster: ShowcaseReference? = null,
    val title: String? = null,
    val description: String? = null,
    @EncodeDefault(EncodeDefault.Mode.NEVER)
    val logoPresentation: ShowcaseLogoPresentation? = null,
) {
    internal fun normalized(night: Boolean): ShowcaseDraft {
        if (night) {
            if (logo != null || cover != null || photos.isNotEmpty()) fail("validation_error")
            if (logoPresentation == ShowcaseLogoPresentation.WORDMARK) fail("validation_error")
        } else {
            if (poster != null || title != null || description != null) fail("validation_error")
        }
        if (photos.size > MAX_PHOTOS || photos.size != photos.map { it.assetId }.distinct().size) {
            fail("validation_error")
        }
        if ((title?.length ?: 0) > MAX_TITLE_LENGTH || (description?.length ?: 0) > MAX_DESCRIPTION_LENGTH) {
            fail("validation_error")
        }
        return copy(
            logo = logo?.normalized(),
            cover = cover?.normalized(),
            photos = photos.map(ShowcaseReference::normalized),
            poster = poster?.normalized(),
            title = title?.trim()?.ifBlank { null },
            description = description?.trim()?.ifBlank { null },
            logoPresentation = logoPresentation?.takeIf { it == ShowcaseLogoPresentation.WORDMARK },
        )
    }

    internal val references get() = listOfNotNull(logo, cover, poster) + photos
}

data class ShowcaseScope(
    val clubId: Long,
    val nightId: Long? = null,
) {
    internal val key get() = nightId ?: 0L
    internal val staffPath get() = "/api/client/clubs/$clubId/showcase" + nightId?.let { "/nights/$it" }.orEmpty()
    internal val guestPath get() = "/api/guest-cabinet/clubs/$clubId/showcase/$key"
}

enum class ShowcaseVariant {
    PREVIEW,
    FULL,
    ;

    internal val column get() = name.lowercase()
}

internal val showcaseJson = Json { encodeDefaults = true }

internal fun showcaseUuid(input: String): String =
    runCatching { UUID.fromString(input).toString() }.getOrNull()?.takeIf { it == input } ?: fail("validation_error")

internal data class ShowcaseAsset(
    val id: String,
    val fullWidth: Int,
    val fullHeight: Int,
    val previewWidth: Int,
    val previewHeight: Int,
) {
    fun view(
        path: String,
        reference: ShowcaseReference? = null,
    ): JsonObject =
        buildJsonObject {
            put("full", image(path, ShowcaseVariant.FULL, reference))
            put("preview", image(path, ShowcaseVariant.PREVIEW, reference))
        }

    fun image(
        path: String,
        variant: ShowcaseVariant,
        reference: ShowcaseReference?,
    ): JsonObject =
        buildJsonObject {
            put("url", "$path/$id/${variant.column}")
            put("width", if (variant == ShowcaseVariant.FULL) fullWidth else previewWidth)
            put("height", if (variant == ShowcaseVariant.FULL) fullHeight else previewHeight)
            reference?.let {
                put("alt", it.alt)
                put("focusX", it.focusX)
                put("focusY", it.focusY)
            }
        }
}

internal class ShowcaseRecords(
    private val sql: OnboardingSql,
    val scope: ShowcaseScope,
) {
    fun document(): DbRow? =
        sql.row("SELECT * FROM guest_showcase_documents WHERE club_id=? AND scope_id=?", scope.clubId, scope.key)

    fun assets(): Map<String, ShowcaseAsset> =
        sql
            .rows(
                "SELECT asset_id,full_width,full_height,preview_width,preview_height FROM guest_showcase_assets " +
                    "WHERE club_id=? AND scope_id=?",
                scope.clubId,
                scope.key,
            ).associate { row ->
                val asset = row.showcaseAsset()
                asset.id to asset
            }

    fun bytes(
        assetId: String,
        variant: ShowcaseVariant,
    ): GuestHallPlan =
        sql.connection
            .prepareStatement(
                "SELECT content_type,${variant.column}_bytes AS image FROM guest_showcase_assets " +
                    "WHERE club_id=? AND scope_id=? AND asset_id=?",
            ).use { statement ->
                statement.setLong(1, scope.clubId)
                statement.setLong(2, scope.key)
                statement.setString(ASSET_ID_COLUMN, assetId)
                statement.executeQuery().use { rows ->
                    if (!rows.next()) fail("not_found")
                    val type = rows.getString("content_type")
                    if (type != "image/jpeg" && type != "image/png") fail("not_found")
                    GuestHallPlan(type, rows.getBytes("image"))
                }
            }

    fun published(): ShowcaseDraft? = document()?.showcaseConfig("published")

    fun clubView(): JsonObject? {
        val published = published() ?: return null
        val media = assets()
        return buildJsonObject {
            published.logoPresentation?.let { put("logoPresentation", it.name) }
            published.logo?.let { ref ->
                media[ref.assetId]?.let { put("logo", it.image(scope.guestPath, ShowcaseVariant.PREVIEW, ref)) }
            }
            published.cover?.let { ref ->
                media[ref.assetId]?.let { put("cover", it.image(scope.guestPath, ShowcaseVariant.PREVIEW, ref)) }
            }
            put(
                "photos",
                JsonArray(
                    published.photos.mapNotNull { ref ->
                        media[ref.assetId]?.view(scope.guestPath, ref)
                    },
                ),
            )
        }
    }
}

internal fun DbRow.showcaseConfig(field: String): ShowcaseDraft? =
    this[field]?.let { showcaseJson.decodeFromString<ShowcaseDraft>(it) }

internal fun DbRow.showcaseAsset() =
    ShowcaseAsset(
        checkNotNull(this["asset_id"]),
        long("full_width").toInt(),
        long("full_height").toInt(),
        long("preview_width").toInt(),
        long("preview_height").toInt(),
    )

private const val MAX_ALT_LENGTH = 240
private const val MAX_TITLE_LENGTH = 120
private const val MAX_DESCRIPTION_LENGTH = 1000
private const val MAX_PHOTOS = 6
private const val ASSET_ID_COLUMN = 3
