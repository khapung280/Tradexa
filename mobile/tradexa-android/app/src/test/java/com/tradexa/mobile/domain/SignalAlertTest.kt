package com.tradexa.mobile.domain

import com.tradexa.mobile.data.remote.SignalParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SignalAlertTest {
    @Test
    fun notifiesANewBuyAndANewSellWithoutSendingAnOrder() {
        val buy = SignalAlert.evaluate(SignalParser.parse(panel("BUY")), emptySet(), true, false)
        assertTrue(buy.notify)
        assertFalse(buy.sent)
        assertEquals("NOT_CONFIGURED", buy.delivery)
        assertEquals("TRADEXA — VALID BUY SIGNAL", buy.pushTitle)
        assertEquals("EURUSD", buy.card?.symbol)
        assertFalse(buy.card?.decisions?.contains("price") == true)
        val sell = SignalAlert.evaluate(SignalParser.parse(panel("SELL")), emptySet(), true, false)
        assertEquals("SELL", sell.card?.direction)
        assertEquals("TRADEXA — VALID SELL SIGNAL", sell.pushTitle)
    }

    @Test
    fun doesNotNotifyARepeatAHistoricalPayloadOrAnIncompleteHistory() {
        val first = SignalAlert.evaluate(SignalParser.parse(panel("BUY")), emptySet(), true, false)
        val repeat = SignalAlert.evaluate(SignalParser.parse(panel("BUY")), setOf(first.card!!.eventId), true, false)
        assertTrue(repeat.duplicate)
        assertFalse(repeat.notify)
        val historical = SignalAlert.evaluate(SignalParser.parse(panel("BUY").replace("\"historicalCandlesUsed\":false", "\"historicalCandlesUsed\":true")), emptySet(), true, false)
        assertFalse(historical.eligible)
        val warmup = SignalAlert.evaluate(SignalParser.parse(panel("BUY").replace("\"warmupEligible\":true", "\"warmupEligible\":false").replace("\"h1AcceptedCount\":200", "\"h1AcceptedCount\":12")), emptySet(), true, false)
        assertFalse(warmup.notify)
        assertTrue(warmup.reason.contains("incomplete"))
    }

    @Test
    fun rejectsDisagreementProvenanceAndAnInvalidEventId() {
        val disagreement = SignalAlert.evaluate(SignalParser.parse(panel("BUY").replace("\"panelState\":\"BUY_CANDIDATE\"", "\"panelState\":\"NO_VALID_SIGNAL\"").replace("\"consensus\":\"BUY CANDIDATE\"", "\"consensus\":\"STRATEGY DISAGREEMENT\"")), emptySet(), true, false)
        assertFalse(disagreement.eligible)
        assertTrue(disagreement.reason.contains("disagreed"))
        val provenance = SignalAlert.evaluate(SignalParser.parse(panel("BUY").replace("\"h1Origin\":\"on_bar\"", "\"h1Origin\":\"csv\"")), emptySet(), true, false)
        assertTrue(provenance.reason.contains("provenance"))
        val invalid = SignalAlert.evaluate(SignalParser.parse(panel("BUY").replace("H1:e-1:1000;H4:e-4:2000", "not-an-event")), emptySet(), true, false)
        assertTrue(invalid.reason.contains("event ID"))
        assertNull(invalid.pushTitle)
    }

    @Test
    fun recordsADeliveryFailureWithoutClaimingThePushWasSent() {
        val failed = SignalAlert.evaluate(SignalParser.parse(panel("BUY")), emptySet(), true, true, transportFailed = true)
        assertTrue(failed.notify)
        assertFalse(failed.sent)
        assertEquals("FCM_DELIVERY_FAILED", failed.delivery)
        val again = SignalAlert.evaluate(SignalParser.parse(panel("BUY")), setOf(failed.card!!.eventId), true, true)
        assertFalse(again.notify)
        val trading = SignalAlert.evaluate(SignalParser.parse(panel("BUY").replace("\"ordersEnabled\":false", "\"ordersEnabled\":true")), emptySet(), true, true)
        assertFalse(trading.eligible)
        assertFalse(trading.sent)
    }

    private fun panel(direction: String): String {
        val state = if (direction == "BUY") "BUY_CANDIDATE" else "SELL_CANDIDATE"
        val consensus = if (direction == "BUY") "BUY CANDIDATE" else "SELL CANDIDATE"
        val decision = if (direction == "BUY") "buy" else "sell"
        val rows = SignalAlert.strategyIds.joinToString(",") { """{"id":"$it","decision":"$decision"}""" }
        return """
            {"panelState":"$state","detail":"valid/valid","environmentVerified":true,"warmupEligible":true,
             "h1AcceptedCount":200,"h4AcceptedCount":200,"h1EpochId":"e-1","h4EpochId":"e-4","consensus":"$consensus",
             "historicalCandlesUsed":false,"ordersEnabled":false,"orderAuthorized":false,"executionAvailable":false,
             "manualDemoExecutionEnabled":false,"liveTradingEnabled":false,"orderSubmission":"NO ORDER SUBMISSION",
             "candidate":{"direction":"$direction","instrument":"EURUSD","timeframeContext":"H1_H4",
               "h1OpenUtc":"2026-12-03T11:00:00Z","h1CloseUtc":"2026-12-03T12:00:00Z",
               "h4OpenUtc":"2026-12-03T08:00:00Z","h4CloseUtc":"2026-12-03T12:00:00Z",
               "h1Decisions":[$rows],"h4Decisions":[$rows],
               "provenance":{"environment":"DEMO","offerSide":"BID","h1Origin":"on_bar","h4Origin":"bar_feed"},
               "signalEventUtc":"2026-12-03T12:00:00Z","evidenceReference":"H1:e-1:1000;H4:e-4:2000"}}
        """.trimIndent()
    }
}
