package com.example.bot.data.client.onboarding

import java.awt.geom.AffineTransform
import java.nio.ByteBuffer
import java.nio.ByteOrder

private const val JPEG_START = 0xffd8
private const val APP_ONE = 0xffe1
private const val BEGIN_SCAN = 0xffda
private const val JPEG_END = 0xffd9
private const val MARKER_BYTES = 4
private const val PREAMBLE = 6
private const val PNG_START = 8
private const val CHUNK_OVERHEAD = 12
private const val EXIF_CHUNK = 0x65584966
private const val HEADER_SIZE = 8
private const val RECORD_SIZE = 12
private const val ORIENTATION = 0x112
private const val TIFF = 42
private const val INTEL = 0x4949
private const val MOTOROLA = 0x4d4d
private const val SHORT = 3
private const val MASK = 0xffff

/** Axis mapping of the eight TIFF orientations, about the centre of the crop. */
private val rotations =
    listOf(
        intArrayOf(1, 0, 0, 1),
        intArrayOf(-1, 0, 0, 1),
        intArrayOf(-1, 0, 0, -1),
        intArrayOf(1, 0, 0, -1),
        intArrayOf(0, 1, 1, 0),
        intArrayOf(0, 1, -1, 0),
        intArrayOf(0, -1, -1, 0),
        intArrayOf(0, -1, 1, 0),
    )

internal fun orientationTransform(value: Int): AffineTransform =
    AffineTransform(rotations[value - 1].map(Int::toDouble).toDoubleArray())

internal fun portraitOrientation(bytes: ByteArray): Int {
    val data = ByteBuffer.wrap(bytes)
    val exif = if (data.u16(0) == JPEG_START) data.jpegMetadata() else data.pngMetadata()
    return exif?.rotation() ?: 1
}

private fun ByteBuffer.u16(index: Int) = getShort(index).toInt() and MASK

private fun ByteBuffer.jpegMetadata(): ByteBuffer? {
    var offset = 2
    while (offset <= limit() - MARKER_BYTES) {
        val marker = u16(offset)
        val size = u16(offset + 2) - 2
        offset += MARKER_BYTES
        val ending = marker == BEGIN_SCAN || marker == JPEG_END
        if (ending || size !in 0..limit() - offset) break
        if (marker == APP_ONE &&
            size >= PREAMBLE &&
            String(array(), offset, PREAMBLE, Charsets.US_ASCII) == "Exif\u0000\u0000"
        ) {
            return slice(offset + PREAMBLE, size - PREAMBLE)
        }
        offset += size
    }
    return null
}

private fun ByteBuffer.pngMetadata(): ByteBuffer? {
    var offset = PNG_START
    while (offset <= limit() - CHUNK_OVERHEAD) {
        val size = getInt(offset)
        if (size !in 0..limit() - offset - CHUNK_OVERHEAD) break
        if (getInt(offset + Int.SIZE_BYTES) == EXIF_CHUNK) return slice(offset + HEADER_SIZE, size)
        offset += size + CHUNK_OVERHEAD
    }
    return null
}

private fun ByteBuffer.rotation(): Int? {
    if (limit() < HEADER_SIZE) fail("validation_error")
    when (u16(0)) {
        INTEL -> order(ByteOrder.LITTLE_ENDIAN)
        MOTOROLA -> order(ByteOrder.BIG_ENDIAN)
        else -> fail("validation_error")
    }
    val start = getInt(Int.SIZE_BYTES)
    if (u16(2) != TIFF || start !in HEADER_SIZE..limit() - 2) fail("validation_error")
    val count = u16(start)
    if (count > (limit() - start - 2) / RECORD_SIZE) fail("validation_error")
    repeat(count) { i ->
        val position = start + 2 + i * RECORD_SIZE
        if (u16(position) == ORIENTATION) {
            if (u16(position + 2) != SHORT || getInt(position + Int.SIZE_BYTES) != 1) fail("validation_error")
            return u16(position + HEADER_SIZE).takeIf { it in 1..rotations.size } ?: fail("validation_error")
        }
    }
    return null
}
