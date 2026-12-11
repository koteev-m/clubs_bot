package com.example.bot.data.client.onboarding

import java.awt.RenderingHints
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.nio.file.Files
import java.nio.file.Path
import javax.imageio.IIOImage
import javax.imageio.ImageIO
import javax.imageio.ImageWriteParam
import javax.imageio.stream.FileImageInputStream
import javax.imageio.stream.MemoryCacheImageOutputStream

const val SHOWCASE_SOURCE_BYTES = 1_835_008L
internal const val SHOWCASE_RENDITIONS_BYTES = 4 * 1024 * 1024
private const val MAX_SOURCE_PIXELS = 16_000_000L
private const val MAX_SOURCE_DIMENSION = 16_384
private const val MAX_FULL_DIMENSION = 1600
private const val MAX_PREVIEW_DIMENSION = 800
private const val REPORT_PREVIEW_DIMENSION = 480
private const val REPORT_FULL_BYTES = 384 * 1024
private const val REPORT_PREVIEW_BYTES = 96 * 1024
private const val REPORT_MIN_QUALITY = 0.64f
private val reportQualities = listOf(0.86f, 0.75f, REPORT_MIN_QUALITY)
private const val REPORT_REDUCED_SCALE = 0.75

internal data class ShowcaseRendition(
    val width: Int,
    val height: Int,
    val bytes: ByteArray,
)

internal data class SanitizedShowcaseImage(
    val contentType: String,
    val full: ShowcaseRendition,
    val preview: ShowcaseRendition,
)

internal fun sanitizeShowcaseImage(
    source: Path,
    contentType: String,
    photoReport: Boolean = false,
): SanitizedShowcaseImage {
    val format =
        when (contentType) {
            "image/png" -> "png"
            "image/jpeg" -> "jpeg"
            else -> fail("unsupported_media_type")
        }
    val size = Files.size(source)
    if (size > SHOWCASE_SOURCE_BYTES) fail("payload_too_large")
    if (size == 0L) fail("invalid_showcase_image")
    try {
        val input = FileImageInputStream(source.toFile()).use { decodeShowcaseImage(it, format) }
        try {
            if (photoReport) {
                return SanitizedShowcaseImage(
                    "image/jpeg",
                    encodeReportRendition(input, MAX_FULL_DIMENSION, REPORT_FULL_BYTES),
                    encodeReportRendition(input, REPORT_PREVIEW_DIMENSION, REPORT_PREVIEW_BYTES),
                )
            }
            val full = encodeShowcaseImage(input, format, MAX_FULL_DIMENSION)
            val preview = encodeShowcaseImage(input, format, MAX_PREVIEW_DIMENSION)
            if (full.bytes.size + preview.bytes.size > SHOWCASE_RENDITIONS_BYTES) fail("payload_too_large")
            return SanitizedShowcaseImage(contentType, full, preview)
        } finally {
            input.flush()
        }
    } catch (_: IOException) {
        fail("invalid_showcase_image")
    } catch (_: IllegalArgumentException) {
        fail("invalid_showcase_image")
    }
}

private fun encodeReportRendition(
    input: BufferedImage,
    edge: Int,
    limit: Int,
): ShowcaseRendition {
    for (quality in reportQualities) {
        val encoded = encodeShowcaseImage(input, "jpeg", edge, quality)
        if (encoded.bytes.size <= limit) return encoded
    }
    val smaller = encodeShowcaseImage(input, "jpeg", (edge * REPORT_REDUCED_SCALE).toInt(), REPORT_MIN_QUALITY)
    if (smaller.bytes.size > limit) fail("payload_too_large")
    return smaller
}

private fun decodeShowcaseImage(
    stream: FileImageInputStream,
    format: String,
): BufferedImage {
    val readers = ImageIO.getImageReaders(stream)
    if (!readers.hasNext()) fail("invalid_showcase_image")
    val reader = readers.next()
    try {
        if (!reader.formatName.equals(format, ignoreCase = true)) fail("invalid_showcase_image")
        reader.setInput(stream, true, true)
        val width = reader.getWidth(0)
        val height = reader.getHeight(0)
        if (width !in 1..MAX_SOURCE_DIMENSION ||
            height !in 1..MAX_SOURCE_DIMENSION ||
            width.toLong() * height > MAX_SOURCE_PIXELS
        ) {
            fail("invalid_showcase_image")
        }
        return reader.read(0) ?: fail("invalid_showcase_image")
    } finally {
        reader.dispose()
    }
}

private fun encodeShowcaseImage(
    input: BufferedImage,
    format: String,
    edge: Int,
    quality: Float? = null,
): ShowcaseRendition {
    val denominator = maxOf(edge, input.width, input.height)
    val width = maxOf(1, input.width * edge / denominator)
    val height = maxOf(1, input.height * edge / denominator)
    val type =
        if (format == "png" && input.colorModel.hasAlpha()) {
            BufferedImage.TYPE_INT_ARGB
        } else {
            BufferedImage.TYPE_INT_RGB
        }
    val image = BufferedImage(width, height, type)
    try {
        val graphics = image.createGraphics()
        try {
            graphics.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC)
            graphics.drawImage(input, 0, 0, width, height, null)
        } finally {
            graphics.dispose()
        }
        val output = ByteArrayOutputStream()
        MemoryCacheImageOutputStream(output).use { stream ->
            writeRendition(image, format, stream, quality)
        }
        return ShowcaseRendition(width, height, output.toByteArray())
    } finally {
        image.flush()
    }
}

private fun writeRendition(
    image: BufferedImage,
    format: String,
    stream: MemoryCacheImageOutputStream,
    quality: Float?,
) {
    // Writing a fresh pixel surface discards source metadata and appended bytes.
    if (quality == null) {
        if (!ImageIO.write(image, format, stream)) fail("invalid_showcase_image")
        return
    }
    val writer = ImageIO.getImageWritersByFormatName("jpeg").next()
    try {
        writer.output = stream
        val settings = writer.defaultWriteParam
        settings.compressionMode = ImageWriteParam.MODE_EXPLICIT
        settings.compressionQuality = quality
        writer.write(null, IIOImage(image, null, null), settings)
    } finally {
        writer.dispose()
    }
}

/** Shared bounded decoder removes metadata before the pilot transfers a JPEG to Telegram. */
fun prepareManagedPilotAvatar(
    source: Path,
    contentType: String,
): ByteArray = sanitizeShowcaseImage(source, contentType, photoReport = true).preview.bytes
