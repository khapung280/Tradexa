package com.tradexa.mobile.domain

data class SignalDecisionRow(val id: String, val decision: String)

data class SignalRead(
    val panelState: String?,
    val detail: String?,
    val environmentVerified: Boolean,
    val warmupEligible: Boolean,
    val h1Count: Int?,
    val h4Count: Int?,
    val h1EpochId: String?,
    val h4EpochId: String?,
    val consensus: String?,
    val direction: String?,
    val instrument: String?,
    val timeframeContext: String?,
    val h1OpenUtc: String?,
    val h1CloseUtc: String?,
    val h4OpenUtc: String?,
    val h4CloseUtc: String?,
    val h1Decisions: List<SignalDecisionRow>,
    val h4Decisions: List<SignalDecisionRow>,
    val provenanceEnvironment: String?,
    val provenanceOffer: String?,
    val provenanceH1: String?,
    val provenanceH4: String?,
    val signalEventUtc: String?,
    val evidenceReference: String?,
    val historicalCandlesUsed: Boolean,
    val ordersEnabled: Boolean,
    val orderAuthorized: Boolean,
    val executionAvailable: Boolean,
    val manualDemoExecutionEnabled: Boolean,
    val liveTradingEnabled: Boolean,
    val orderSubmission: String?,
)

data class SignalCard(
    val direction: String,
    val symbol: String,
    val createdAt: String,
    val agreement: String,
    val h1EpochId: String,
    val h4EpochId: String,
    val h1OpenUtc: String,
    val h1CloseUtc: String,
    val h4OpenUtc: String,
    val h4CloseUtc: String,
    val eventId: String,
    val validation: String,
    val decisions: String,
)

data class SignalOutcome(
    val eligible: Boolean,
    val notify: Boolean,
    val duplicate: Boolean,
    val reason: String,
    val card: SignalCard?,
    val pushTitle: String?,
    val pushBody: String?,
    val sent: Boolean,
    val delivery: String,
)

object SignalAlert {
    val strategyIds = listOf("EMA_CROSSOVER", "EMA_TREND", "RSI", "MACD", "EMA_RSI")
    private val eventId = Regex("^H1:[^;:]+:\\d+;H4:[^;:]+:\\d+$")

    fun evaluate(read: SignalRead, knownEventIds: Set<String>, alertsEnabled: Boolean, fcmConfigured: Boolean, transportFailed: Boolean = false): SignalOutcome {
        val flagsFalse = !read.ordersEnabled && !read.orderAuthorized && !read.executionAvailable && !read.manualDemoExecutionEnabled && !read.liveTradingEnabled && read.orderSubmission == "NO ORDER SUBMISSION"
        if (!flagsFalse) return blocked("Execution flags are not all false. No notification was created.")
        if (read.historicalCandlesUsed) return blocked("Historical candles were marked in use. No notification was created.")
        val direction = read.direction
        val stateMatches = (read.panelState == "BUY_CANDIDATE" && direction == "BUY" && read.consensus == "BUY CANDIDATE") || (read.panelState == "SELL_CANDIDATE" && direction == "SELL" && read.consensus == "SELL CANDIDATE")
        if (!stateMatches) return blocked(reasonFor(read))
        val eventId = read.evidenceReference
        if (eventId.isNullOrBlank() || !this.eventId.matches(eventId)) return blocked("The signal event ID is missing or invalid. No notification was created.")
        if (read.instrument != "EURUSD" || read.timeframeContext != "H1_H4") return blocked("The instrument or timeframe context was not the EURUSD H1/H4 consensus.")
        if (!read.environmentVerified || !provenanceAccepted(read)) return blocked("Candle provenance was not accepted. No notification was created.")
        if (!read.warmupEligible || (read.h1Count ?: 0) < 200 || (read.h4Count ?: 0) < 200) return blocked("Active H1/H4 history is incomplete. No notification was created.")
        if (read.h1EpochId.isNullOrBlank() || read.h4EpochId.isNullOrBlank()) return blocked("Active epoch identifiers were not returned.")
        if (listOf(read.h1OpenUtc, read.h1CloseUtc, read.h4OpenUtc, read.h4CloseUtc, read.signalEventUtc).any { it.isNullOrBlank() }) return blocked("Verified candle timestamps were not returned.")
        if (!decisionsAccepted(read.h1Decisions) || !decisionsAccepted(read.h4Decisions)) return blocked("The strategy decision summary was not the existing five-decision set.")
        if (read.consensus == "STRATEGY DISAGREEMENT") return blocked("H1/H4 consensus was not valid.")
        val card = SignalCard(
            direction = direction!!,
            symbol = "EURUSD",
            createdAt = read.signalEventUtc!!,
            agreement = "${read.consensus} / ${read.timeframeContext}",
            h1EpochId = read.h1EpochId,
            h4EpochId = read.h4EpochId,
            h1OpenUtc = read.h1OpenUtc!!,
            h1CloseUtc = read.h1CloseUtc!!,
            h4OpenUtc = read.h4OpenUtc!!,
            h4CloseUtc = read.h4CloseUtc!!,
            eventId = eventId,
            validation = read.panelState ?: "UNAVAILABLE",
            decisions = (read.h1Decisions.map { "H1 ${it.id} ${it.decision}" } + read.h4Decisions.map { "H4 ${it.id} ${it.decision}" }).joinToString("; "),
        )
        if (eventId in knownEventIds) return SignalOutcome(true, false, true, "This signal event was already seen. No new notification was created.", card, null, null, false, "NOT_SENT")
        if (!alertsEnabled) return SignalOutcome(true, false, false, "Signal alerts are off. The event was not notified.", card, null, null, false, "DISABLED")
        val title = "TRADEXA — VALID $direction SIGNAL"
        val body = "EURUSD | H1 + H4 consensus confirmed\nOpen Tradexa to inspect the signal details."
        val delivery = when {
            !fcmConfigured -> "NOT_CONFIGURED"
            transportFailed -> "FCM_DELIVERY_FAILED"
            else -> "SENT"
        }
        return SignalOutcome(true, true, false, if (delivery == "SENT") "A new valid signal was handed to push delivery." else "A new valid signal was recorded. Push was not delivered.", card, title, body, delivery == "SENT", delivery)
    }

    private fun provenanceAccepted(read: SignalRead): Boolean = read.provenanceEnvironment == "DEMO" && read.provenanceOffer == "BID" && read.provenanceH1 == "on_bar" && read.provenanceH4 == "bar_feed"

    private fun decisionsAccepted(rows: List<SignalDecisionRow>): Boolean = rows.map { it.id }.sorted() == strategyIds.sorted() && rows.all { it.decision.isNotBlank() }

    private fun reasonFor(read: SignalRead): String = when (read.panelState) {
        "PROVENANCE_REJECTED" -> "Candle provenance was rejected. No notification was created."
        "COLLECTING_WARMUP", "INSUFFICIENT_DATA", "DATA_GAP" -> "Active H1/H4 history is incomplete. No notification was created."
        "NO_VALID_SIGNAL" -> if (read.consensus == "STRATEGY DISAGREEMENT") "H1/H4 consensus disagreed. No notification was created." else "The backend did not return a valid consensus. No notification was created."
        "WAITING_FOR_COMPLETED_CANDLE", "SIGNAL_STALE" -> "The backend is not confirming a completed valid signal. No notification was created."
        else -> "The backend did not confirm a genuine BUY or SELL. No notification was created."
    }

    private fun blocked(reason: String) = SignalOutcome(false, false, false, reason, null, null, null, false, "NOT_SENT")
}
