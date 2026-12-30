package com.tradexa.mobile.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NavigationStatusTest {
    @Test
    fun keepsFivePhoneTabsAndNestedRoutes() {
        assertEquals(listOf("health", "candles", "collector", "alerts", "settings"), NavigationStatus.phoneTabs)
        assertTrue(NavigationStatus.tabSelected("health/h1", "health"))
        assertTrue(NavigationStatus.tabSelected("updates", "settings"))
        assertTrue(NavigationStatus.tabSelected("setup", "settings"))
        assertFalse(NavigationStatus.tabSelected("home", "health"))
        assertFalse(NavigationStatus.tabSelected(null, "alerts"))
    }

    @Test
    fun colorsTheCollectorOnlyFromConfirmedStatus() {
        assertEquals(CollectorIndicator.HEALTHY, NavigationStatus.collectorIndicator(snapshot(process = "alive", connection = "connected", heartbeat = "current", age = 1_000, health = "COLLECTING")))
        assertEquals(CollectorIndicator.FAILURE, NavigationStatus.collectorIndicator(snapshot(process = "stopped", connection = "disconnected", heartbeat = "unavailable", age = null, health = "DISCONNECTED")))
        assertEquals(CollectorIndicator.FAILURE, NavigationStatus.collectorIndicator(snapshot(process = "alive", connection = "connected", heartbeat = "current", age = 1_000, health = "CONTINUITY_FAILURE")))
        assertEquals(CollectorIndicator.WARNING, NavigationStatus.collectorIndicator(snapshot(process = "unknown", connection = "unavailable", heartbeat = "unavailable", age = null, health = "STATUS_UNAVAILABLE")))
        assertEquals(CollectorIndicator.WARNING, NavigationStatus.collectorIndicator(snapshot(process = "alive", connection = "disconnected", heartbeat = "stale", age = 200_000, health = "STALE_HEARTBEAT")))
    }

    private fun snapshot(process: String, connection: String, heartbeat: String, age: Long?, health: String) = OperationsSnapshot(
        generatedAtMs = 1L,
        safety = SafetyFlags("DEMO_PLANNING_AND_TESTING_ONLY", false, false, false, false, false),
        collectorProcess = process,
        brokerProcess = if (process == "alive") "alive" else "stopped",
        demoConnection = connection,
        supervisorProcess = "stopped",
        supervisorTaskState = "ready",
        supervisorTaskRegistered = true,
        collectionHealth = health,
        heartbeat = heartbeat,
        heartbeatAgeMs = age,
        runId = null,
        heartbeatAt = null,
        hourly = CandleProgress(null, null, null, 200, null, null, null, "contiguous"),
        fourHour = CandleProgress(null, null, null, 200, null, null, null, "contiguous"),
        signalState = null,
        signalDetail = null,
        recoveryState = null,
        recoveryDisabledReason = null,
        recoveryDecision = null,
        continuityStatus = if (health == "CONTINUITY_FAILURE") "gap" else "contiguous",
        dashboardApi = "ok",
        latestExitReason = null,
        latestExitAt = null,
    )
}
