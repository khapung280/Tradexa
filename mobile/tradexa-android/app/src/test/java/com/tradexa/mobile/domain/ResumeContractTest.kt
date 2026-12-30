package com.tradexa.mobile.domain

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ResumeContractTest {
    private val flags = """"ordersEnabled":false,"orderAuthorized":false,"executionAvailable":false,"manualDemoExecutionEnabled":false,"liveTradingEnabled":false"""

    @Test
    fun acceptsAResumeWithoutCallingItVerified() {
        val parsed = ResumeContract.parseResponse(202, """{"message":"Resume request submitted. Awaiting Supervisor verification.","requestId":"req-1","state":"REQUEST_SUBMITTED","idempotent":false,$flags}""")
        assertTrue(parsed.waitingForSupervisor)
        assertEquals(ResumeContract.WAITING, parsed.message)
        assertEquals("req-1", parsed.requestId)
        assertFalse(parsed.verifiedRecovery)
    }

    @Test
    fun keepsADuplicatePendingRequestIdempotent() {
        val parsed = ResumeContract.parseResponse(202, """{"message":"Resume request submitted. Awaiting Supervisor verification.","requestId":"req-1","state":"REQUEST_SUBMITTED","idempotent":true,$flags}""")
        assertTrue(parsed.idempotent)
        assertEquals("req-1", parsed.requestId)
        assertFalse(parsed.verifiedRecovery)
    }

    @Test
    fun refusesARunningCollectorAndAnUnsafePayload() {
        val refused = ResumeContract.parseResponse(409, """{"error":"A collector process is already running.","state":"COLLECTOR_RUNNING",$flags}""")
        assertFalse(refused.waitingForSupervisor)
        assertEquals("A collector process is already running.", refused.message)
        val unsafe = ResumeContract.parseResponse(202, """{"message":"Resume request submitted. Awaiting Supervisor verification.","requestId":"req-1","state":"REQUEST_SUBMITTED","ordersEnabled":true}""")
        assertFalse(unsafe.waitingForSupervisor)
        assertFalse(unsafe.verifiedRecovery)
    }

    @Test
    fun doesNotConfirmRecoveryFromAWarmupStateWithoutEvidence() {
        assertFalse(ResumeContract.recoveryVerified(sample(state = "STARTING_DEMO_COLLECTOR", collector = "stopped")))
        assertFalse(ResumeContract.recoveryVerified(sample(state = "REQUEST_EXPIRED", collector = "stopped")))
        assertFalse(ResumeContract.recoveryVerified(sample(state = "COLLECTING_WARMUP", collector = "alive", connection = "disconnected")))
        assertTrue(ResumeContract.recoveryVerified(sample(state = "COLLECTING_WARMUP", collector = "alive", broker = "alive", connection = "connected", heartbeat = "current", age = 5_000, health = "COLLECTING", requestState = "consumed")))
    }

    @Test
    fun blocksUncertainOwnershipAndASupervisorConflict() {
        assertFalse(ResumeContract.canSubmit(sample(state = "OWNERSHIP_UNCERTAIN", reason = "Process ownership is uncertain. Resume is unavailable."), true, true))
        assertFalse(ResumeContract.canSubmit(sample(state = "COLLECTOR_RUNNING", reason = "A collector process is already running."), true, true))
        assertFalse(ResumeContract.canSubmit(sample(state = "COLLECTOR_STOPPED", reason = "A supervisor run is already in progress."), true, true))
        assertFalse(ResumeContract.canSubmit(sample(state = "RECOVERY_REFUSED", decision = "duplicate_collector", reason = "A resume request is already pending."), true, true))
        assertFalse(ResumeContract.canSubmit(sample(state = "RECOVERY_REFUSED", decision = "lock_unverified"), false, true))
        assertFalse(ResumeContract.canSubmit(sample(state = "COLLECTOR_STOPPED"), true, false))
        assertTrue(ResumeContract.canSubmit(sample(state = "COLLECTOR_STOPPED"), true, true))
    }

    @Test
    fun neverTreatsGracefulStopAsAvailableOrComplete() {
        assertFalse(ResumeContract.stopSupported())
        val forged = ResumeContract.parseResponse(200, """{"message":"stopped","requestId":"stop-1","state":"STOPPED",$flags}""")
        assertFalse(forged.waitingForSupervisor)
        assertFalse(forged.verifiedRecovery)
        assertTrue(ResumeContract.STOP_UNAVAILABLE.contains("No stop was requested."))
    }

    @Test
    fun matchesOnlyTheSavedToken() {
        assertTrue(ResumeContract.tokenMatches("operator-token", "operator-token"))
        assertFalse(ResumeContract.tokenMatches("operator-token", "other-token"))
        assertFalse(ResumeContract.tokenMatches("", "operator-token"))
    }

    private fun sample(
        state: String,
        collector: String = "stopped",
        broker: String = "stopped",
        connection: String = "stopped",
        heartbeat: String = "unavailable",
        age: Long? = null,
        health: String = "DISCONNECTED",
        reason: String? = null,
        decision: String? = null,
        requestState: String? = null,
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
        runId = "run-old",
        heartbeatAt = if (age == null) null else "2026-12-03T12:00:00Z",
        hourly = CandleProgress(1, 0, 1, 200, "e-1", null, null, "contiguous"),
        fourHour = CandleProgress(1, 0, 1, 200, "e-4", null, null, "contiguous"),
        signalState = null,
        signalDetail = null,
        recoveryState = state,
        recoveryDisabledReason = reason,
        recoveryDecision = decision,
        continuityStatus = "contiguous",
        dashboardApi = "ok",
        latestExitReason = null,
        latestExitAt = null,
        resume = requestState?.let { ResumeRecord("req-1", "2026-12-03T12:00:00Z", "2026-12-03T12:15:00Z", it, decision, null, null) },
    )
}
