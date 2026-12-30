package com.example.bot.data.client.onboarding

import java.awt.Color
import java.awt.RenderingHints
import java.awt.image.BufferedImage
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.util.Base64
import java.util.concurrent.Semaphore
import javax.imageio.ImageIO
import javax.imageio.stream.MemoryCacheImageInputStream
import javax.imageio.stream.MemoryCacheImageOutputStream

private const val MAX_EDGE = 8192
private const val MAX_PIXELS = 16_000_000L
private const val MAX_BYTES = 2_097_152
private const val MAX_BASE64 = 2_796_204
private const val PORTRAIT_EDGE = 512
private const val AVATAR_EDGE = 80
private const val MAX_CONCURRENT = 2
private val slots = Semaphore(MAX_CONCURRENT)
private val supported = setOf("jpeg", "png")

/** No original file, path, URL, metadata, or disk-backed ImageIO stream. */
internal class StaffPhotoImage(
    val full: ByteArray,
    val small: ByteArray,
)

internal fun staffPhoto(data: String): StaffPhotoImage {
    if (data.length > MAX_BASE64) fail("payload_too_large")
    if (!slots.tryAcquire()) fail("image_limit")
    return try {
        val bytes = Base64.getDecoder().decode(data)
        if (bytes.size > MAX_BYTES) fail("payload_too_large")
        MemoryCacheImageInputStream(ByteArrayInputStream(bytes)).use { stream ->
            val source = decodePhoto(stream)
            try {
                val orientation = portraitOrientation(bytes)
                StaffPhotoImage(source.square(PORTRAIT_EDGE, orientation), source.square(AVATAR_EDGE, orientation))
            } finally {
                source.flush()
            }
        }
    } catch (_: IOException) {
        fail("validation_error")
    } catch (_: IllegalArgumentException) {
        fail("validation_error")
    } catch (_: IndexOutOfBoundsException) {
        fail("validation_error")
    } finally {
        slots.release()
    }
}

private fun decodePhoto(stream: MemoryCacheImageInputStream): BufferedImage {
    val reader = ImageIO.getImageReaders(stream).asSequence().firstOrNull() ?: fail("unsupported_media_type")
    return try {
        if (reader.formatName.lowercase() !in supported) fail("unsupported_media_type")
        reader.setInput(stream, true, true)
        val w = reader.getWidth(0)
        val h = reader.getHeight(0)
        if (w !in 1..MAX_EDGE || h !in 1..MAX_EDGE || w.toLong() * h > MAX_PIXELS) fail("payload_too_large")
        val options = reader.defaultReadParam
        val sample = maxOf(1, minOf(w, h) / PORTRAIT_EDGE)
        options.setSourceSubsampling(sample, sample, 0, 0)
        reader.read(0, options) ?: fail("validation_error")
    } finally {
        reader.dispose()
    }
}

private fun BufferedImage.square(
    edge: Int,
    orientation: Int,
): ByteArray {
    val side = minOf(width, height)
    val left = (width - side) / 2
    val top = (height - side) / 2
    val target = BufferedImage(edge, edge, BufferedImage.TYPE_INT_RGB)
    val g = target.createGraphics()
    try {
        g.color = Color.WHITE
        g.fillRect(0, 0, edge, edge)
        g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC)
        val mid = edge / 2.0
        g.translate(mid, mid)
        g.transform(orientationTransform(orientation))
        g.translate(-mid, -mid)
        g.drawImage(this, 0, 0, edge, edge, left, top, left + side, top + side, null)
    } finally {
        g.dispose()
    }
    val memory = ByteArrayOutputStream()
    try {
        MemoryCacheImageOutputStream(memory).use { if (!ImageIO.write(target, "jpeg", it)) fail("validation_error") }
        return memory.toByteArray()
    } finally {
        target.flush()
    }
}
