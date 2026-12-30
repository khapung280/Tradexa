package com.tradexa.mobile.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HealthClassifierTest {
    @Test
    fun separatesARunningCollectorFromAConnectedCollectingSession() {
        val report = HealthClassifier.fromSnapshot(sample(
            collector = "alive",
            broker = "alive",
            connection = "connected",
            heartbeat = "current",
            age = 10_000,
            health = "COLLECTING",
            continuity = "contiguous",
        ))
        assertTrue(report.processRunning)
        assertTrue(report.brokerConnected)
        assertTrue(report.heartbeatHealthy)
        assertTrue(report.collectionActive)
        assertTrue(report.continuityValid)
        assertEquals(HealthState.COLLECTING, report.overall)
    }

    @Test
    fun doesNotTreatAVisibleJavaProcessAsAConnectedBroker() {
        val report = HealthClassifier.fromSnapshot(sample(collector = "stopped", broker = "alive", connection = "stopped", heartbeat = "stale", age = 120_000, health = "DISCONNECTED"))
        assertEquals(HealthState.OWNERSHIP_UNCERTAIN, report.cards.first { it.id == "java" }.state)
        assertFalse(report.brokerConnected)
        assertFalse(report.collectionActive)
    }

    @Test
    fun marksAMissingAdapterAndAStaleHeartbeatSeparately() {
        val missing = HealthClassifier.fromSnapshot(sample(collector = "alive", broker = "stopped", connection = "connected", heartbeat = "current", age = 5_000, health = "CONNECTED"))
        assertEquals(HealthState.JAVA_ADAPTER_MISSING, missing.cards.first { it.id == "java" }.state)
        val stale = HealthClassifier.fromSnapshot(sample(collector = "alive", broker = "alive", connection = "connected", heartbeat = "stale", age = 120_000, health = "STALE_HEARTBEAT", continuity = "contiguous"))
        assertEquals(HealthState.HEARTBEAT_STALE, stale.cards.first { it.id == "heartbeat" }.state)
        assertTrue(stale.processRunning)
        assertTrue(stale.brokerConnected)
        assertFalse(stale.heartbeatHealthy)
        assertFalse(stale.collectionActive)
    }

    @Test
    fun marksAGapAndAContinuityFailureFromReturnedEvidence() {
        val gap = HealthClassifier.fromSnapshot(sample(collector = "alive", broker = "alive", connection = "connected", heartbeat = "current", age = 5_000, health = "COLLECTING", continuity = "gap", series = "H1 gap; H4 contiguous"))
        assertEquals(HealthState.DATA_GAP, gap.cards.first { it.id == "h1" }.state)
        val failure = HealthClassifier.fromSnapshot(sample(collector = "stopped", broker = "stopped", connection = "stopped", heartbeat = "unavailable", age = null, health = "CONTINUITY_FAILURE", exit = "h1_continuity_failure"))
        assertEquals(HealthState.CONTINUITY_FAILURE, failure.cards.first { it.id == "h1" }.state)
    }

    @Test
    fun reportsAnUnreachableApiWithoutInventingComponentStates() {
        val report = HealthClassifier.unreachable(timeout = true)
        assertEquals(HealthState.API_UNREACHABLE, report.overall)
        assertEquals(2, report.cards.size)
    }

    private fun sample(
        collector: String,
        broker: String,
        connection: String,
        heartbeat: String,
        age: Long?,
        health: String,
        continuity: String = "contiguous",
        series: String = "H1 contiguous; H4 contiguous",
        exit: String? = null,
    ) = OperationsSnapshot(
        generatedAtMs = 10L,
        safety = SafetyFlags("DEMO_PLANNING_AND_TESTING_ONLY", false, false, false, false, false),
        collectorProcess = collector,
        brokerProcess = broker,
        demoConnection = connection,
        supervisorProcess = "stopped",
        supervisorTaskState = "ready",
        supervisorTaskRegistered = true,
        collectionHealth = health,
        heartbeat = heartbeat,
        heartbeatAgeMs = age,
        runId = "run",
        heartbeatAt = "2026-12-03T12:00:00Z",
        hourly = CandleProgress(1, 0, 1, 200, "e-1", "2026-12-03T11:00:00Z", "2026-12-03T12:00:00Z", continuity),
        fourHour = CandleProgress(1, 0, 1, 200, "e-4", "2026-12-03T08:00:00Z", "2026-12-03T12:00:00Z", "contiguous"),
        signalState = "DATA_GAP",
        signalDetail = null,
        recoveryState = null,
        recoveryDisabledReason = null,
        recoveryDecision = null,
        continuityStatus = series,
        dashboardApi = "ok",
        latestExitReason = exit,
        latestExitAt = null,
    )
}
