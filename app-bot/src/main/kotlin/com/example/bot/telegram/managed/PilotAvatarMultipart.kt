package com.example.bot.telegram.managed

import java.security.MessageDigest
import java.util.HexFormat
import java.util.UUID

internal fun pilotAvatarDigest(bytes: ByteArray): String =
    HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes))

internal class PilotAvatarMultipart(
    image: ByteArray,
) {
    private val boundary = "pilot-" + UUID.randomUUID().toString()
    val contentType = "multipart/form-data; boundary=$boundary"
    val body: ByteArray =
        (
            "--$boundary\r\n" +
                "Content-Disposition: form-data; name=\"photo\"\r\n\r\n" +
                "{\"type\":\"static\",\"photo\":\"attach://avatar\"}\r\n" +
                "--$boundary\r\n" +
                "Content-Disposition: form-data; name=\"avatar\"; filename=\"avatar.jpg\"\r\n" +
                "Content-Type: image/jpeg\r\n\r\n"
        ).toByteArray() + image + "\r\n--$boundary--\r\n".toByteArray()
}
