package com.tradexa.mobile.domain

import java.security.MessageDigest

data class ResumeSubmission(
    val statusCode: Int,
    val waitingForSupervisor: Boolean,
    val idempotent: Boolean,
    val requestId: String?,
    val apiState: String?,
    val message: String,
    val verifiedRecovery: Boolean,
)

object ResumeContract {
    const val WAITING = "REQUEST SUBMITTED — WAITING FOR SUPERVISOR"
    const val STOP_UNAVAILABLE = "Graceful stop is unavailable. The supervisor stops only when that supervisor process receives a local stop signal. There is no durable stop request it evaluates, so this phone cannot prove the owned process is unchanged. No stop was requested."

    fun parseResponse(statusCode: Int, body: String): ResumeSubmission {
        val json = body.trim()
        val message = stringField(json, "message") ?: stringField(json, "error") ?: "The resume request was not accepted."
        val requestId = stringField(json, "requestId")
        val apiState = stringField(json, "state")
        val idempotent = field(json, "idempotent") == "true"
        val accepted = statusCode == 202
            && field(json, "ordersEnabled") == "false"
            && field(json, "orderAuthorized") == "false"
            && field(json, "executionAvailable") == "false"
            && field(json, "manualDemoExecutionEnabled") == "false"
            && field(json, "liveTradingEnabled") == "false"
            && requestId != null
            && apiState == "REQUEST_SUBMITTED"
        return ResumeSubmission(
            statusCode = statusCode,
            waitingForSupervisor = accepted,
            idempotent = idempotent,
            requestId = requestId,
            apiState = apiState,
            message = when {
                accepted -> WAITING
                field(json, "ordersEnabled") == "true" || field(json, "liveTradingEnabled") == "true" -> "The response tried to enable trading. No request was accepted."
                else -> message
            },
            verifiedRecovery = false,
        )
    }

    fun canSubmit(snapshot: OperationsSnapshot, currentRead: Boolean, tokenSaved: Boolean): Boolean {
        if (!currentRead || !tokenSaved) return false
        if (snapshot.safety.ordersEnabled || snapshot.safety.liveTradingEnabled) return false
        return snapshot.recoveryDisabledReason.isNullOrBlank()
    }

    fun recoveryVerified(snapshot: OperationsSnapshot): Boolean {
        val heartbeatFresh = snapshot.heartbeat == "current" && snapshot.heartbeatAgeMs != null && snapshot.heartbeatAgeMs <= 90_000
        return snapshot.collectorProcess == "alive"
            && snapshot.brokerProcess == "alive"
            && snapshot.demoConnection == "connected"
            && heartbeatFresh
            && (snapshot.collectionHealth == "COLLECTING" || snapshot.collectionHealth == "CONNECTED")
            && snapshot.recoveryState == "COLLECTING_WARMUP"
            && snapshot.resume?.state == "consumed"
    }

    fun tokenMatches(typed: String, saved: String?): Boolean {
        if (saved.isNullOrBlank() || typed.isBlank()) return false
        val left = digest(typed.trim())
        val right = digest(saved.trim())
        return left.contentEquals(right)
    }

    fun stopSupported(): Boolean = false

    private fun digest(value: String): ByteArray = MessageDigest.getInstance("SHA-256").digest(value.toByteArray())

    private fun stringField(json: String, name: String): String? {
        val match = Regex(""""$name"\s*:\s*"([^"\\]*)"""").find(json) ?: return null
        return match.groupValues[1].ifBlank { null }
    }

    private fun field(json: String, name: String): String? {
        val match = Regex(""""$name"\s*:\s*(true|false|"[^"\\]*"|null)""").find(json) ?: return null
        return match.groupValues[1].trim('"')
    }
}
