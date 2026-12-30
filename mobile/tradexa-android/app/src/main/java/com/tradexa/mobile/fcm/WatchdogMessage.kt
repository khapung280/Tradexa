package com.tradexa.mobile.fcm

import java.security.MessageDigest

object PushIdentity {
    fun tokenRef(token: String): String = MessageDigest.getInstance("SHA-256").digest(token.toByteArray()).joinToString("") { "%02x".format(it) }.take(12)

    fun register(token: String, configured: Boolean): RegistrationResult {
        if (token.trim().length < 20 || token.any { it.isWhitespace() }) return RegistrationResult.Rejected("invalid_device_token")
        if (!configured) return RegistrationResult.NotConfigured
        val ref = tokenRef(token)
        val record = "tokenRef=$ref"
        if (record.contains(token)) return RegistrationResult.Rejected("token_leak")
        return RegistrationResult.Accepted(ref)
    }
}

sealed class RegistrationResult {
    data object NotConfigured : RegistrationResult()
    data class Accepted(val tokenRef: String) : RegistrationResult()
    data class Rejected(val reason: String) : RegistrationResult()
}

data class WatchdogNotice(
    val kind: String,
    val severity: String,
    val title: String,
    val body: String,
    val observed: String,
    val explanation: String,
    val nextAction: String,
    val atMs: String,
    val timeframe: String?,
    val localCheck: Boolean,
)

object WatchdogMessage {
    fun parse(data: Map<String, String>): WatchdogNotice? {
        val kind = data["kind"]?.takeIf { it.isNotBlank() } ?: return null
        val severity = data["severity"] ?: return null
        if (severity !in setOf("CRITICAL", "WARNING", "SUCCESS", "INFORMATION")) return null
        val title = data["title"]?.takeIf { it.isNotBlank() } ?: kind
        val body = data["body"]?.takeIf { it.isNotBlank() } ?: return null
        val observed = data["observed"] ?: return null
        val explanation = data["explanation"] ?: return null
        val nextAction = data["nextAction"] ?: return null
        val atMs = data["atMs"] ?: return null
        return WatchdogNotice(kind, severity, title, body, observed, explanation, nextAction, atMs, data["timeframe"]?.ifBlank { null }, localCheck = false)
    }

    fun local(event: com.tradexa.mobile.domain.AlertEvent): WatchdogNotice = WatchdogNotice(
        kind = event.kind,
        severity = event.severity,
        title = event.kind,
        body = "${event.observed} ${event.explanation} Local dashboard check. Not a Firebase message.",
        observed = event.observed,
        explanation = event.explanation,
        nextAction = event.nextAction,
        atMs = event.atMs.toString(),
        timeframe = event.timeframe,
        localCheck = true,
    )

    fun localTest(): WatchdogNotice = WatchdogNotice(
        kind = "LOCAL_TEST",
        severity = "INFORMATION",
        title = "Tradexa local test",
        body = "This notification was created on the phone. Firebase is not configured. No push was sent.",
        observed = "local test",
        explanation = "Firebase Cloud Messaging is NOT_CONFIGURED.",
        nextAction = "No process was changed.",
        atMs = System.currentTimeMillis().toString(),
        timeframe = null,
        localCheck = true,
    )
}
