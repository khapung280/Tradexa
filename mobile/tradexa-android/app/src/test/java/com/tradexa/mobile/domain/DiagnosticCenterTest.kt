package com.tradexa.mobile.domain

import com.tradexa.mobile.data.remote.OperationsParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DiagnosticCenterTest {
    @Test
    fun classifiesAHealthyRead() {
        val report = DiagnosticCenter.fromSnapshot(sample())
        assertEquals(FindingLevel.HEALTHY, level(report, "collector"))
        assertEquals(FindingLevel.HEALTHY, level(report, "java"))
        assertEquals(FindingLevel.HEALTHY, level(report, "heartbeat"))
        assertEquals(FindingLevel.HEALTHY, level(report, "store"))
        assertEquals(FindingLevel.HEALTHY, level(report, "rejections"))
        assertTrue(report.findings.none { it.level == FindingLevel.ERROR })
    }

    @Test
    fun separatesAStoppedCollectorFromAMissingAdapterAndAStaleBeat() {
        val stopped = DiagnosticCenter.fromSnapshot(sample(collector = "stopped", broker = "stopped", connection = "stopped", heartbeat = "unavailable", age = null))
        assertEquals(FindingLevel.ERROR, level(stopped, "collector"))
        assertEquals(FindingLevel.NOT_AVAILABLE, level(stopped, "heartbeat"))
        val missing = DiagnosticCenter.fromSnapshot(sample(broker = "stopped"))
        assertEquals(FindingLevel.ERROR, level(missing, "java"))
        val stale = DiagnosticCenter.fromSnapshot(sample(heartbeat = "stale", age = 120_000))
        assertEquals(FindingLevel.WARNING, level(stale, "heartbeat"))
        assertEquals(FindingLevel.HEALTHY, level(stale, "collector"))
    }

    @Test
    fun doesNotInventACauseForUnknownOwnershipOrAMissingRejectionLog() {
        val unknown = DiagnosticCenter.fromSnapshot(sample(collector = "unknown", broker = "alive"))
        val collector = unknown.findings.first { it.id == "collector" }
        assertEquals(FindingLevel.UNKNOWN, collector.level)
        assertEquals(DiagnosticCenter.OWNERSHIP, collector.possibleCause)
        val log = DiagnosticCenter.fromSnapshot(sample(rejection = "missing"))
        val rejections = log.findings.first { it.id == "rejections" }
        assertEquals(FindingLevel.WARNING, rejections.level)
        assertTrue(rejections.possibleCause.contains("not zero"))
    }

    @Test
    fun rejectsCorruptInputAndAnOfflineReadWithoutComponentClaims() {
        val corrupt = OperationsParser.diagnose("not-json")
        assertEquals(1, corrupt.findings.size)
        assertEquals(FindingLevel.ERROR, corrupt.findings.first().level)
        assertTrue(corrupt.incidentDrafts.isEmpty())
        val offline = DiagnosticCenter.offline("API timeout.")
        assertTrue(offline.offline)
        assertEquals(FindingLevel.ERROR, level(offline, "dashboard"))
        assertEquals(FindingLevel.NOT_AVAILABLE, level(offline, "collector"))
        assertTrue(offline.incidentDrafts.isEmpty())
    }

    @Test
    fun redactsSecretsAndBuildsBothExports() {
        val leaked = DiagnosticCenter.fromSnapshot(sample(exit = "Bearer secret-token password=hunter2 tskey-livekey user@example.com"))
        val json = DiagnosticExport.json(leaked, emptyList())
        val text = DiagnosticExport.text(leaked, emptyList())
        assertTrue(json.contains("\"schema\":\"tradexa.diagnostic.v1\""))
        assertTrue(json.contains("\"source\":\"GET /api/operations\""))
        assertFalse(json.contains("secret-token"))
        assertFalse(json.contains("hunter2"))
        assertFalse(json.contains("tskey-livekey"))
        assertFalse(json.contains("user@example.com"))
        assertFalse(text.contains("secret-token"))
        val env = DiagnosticExport.redact("BOT_TOKEN=real-token\n-----BEGIN PRIVATE KEY-----\nSECRET\n-----END PRIVATE KEY-----")
        assertFalse(env.contains("real-token"))
        assertFalse(env.contains("SECRET"))
        assertTrue(env.contains("[redacted private key]"))
    }

    @Test
    fun recordsAnIncidentOnce() {
        val report = DiagnosticCenter.fromSnapshot(sample(collector = "stopped", broker = "stopped", connection = "stopped", heartbeat = "unavailable", age = null))
        val first = DiagnosticCenter.newIncidents(emptyList(), report.incidentDrafts, 10)
        val second = DiagnosticCenter.newIncidents(first, report.incidentDrafts, 20)
        assertTrue(first.any { it.kind == "collector" })
        assertTrue(second.isEmpty())
    }

    private fun level(report: DiagnosticReport, id: String): FindingLevel = report.findings.first { it.id == id }.level

    private fun sample(
        collector: String = "alive",
        broker: String = "alive",
        connection: String = "connected",
        heartbeat: String = "current",
        age: Long? = 1_000,
        rejection: String = "ok",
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
        collectionHealth = "COLLECTING",
        heartbeat = heartbeat,
        heartbeatAgeMs = age,
        runId = "run-1",
        heartbeatAt = "2026-12-03T12:00:00Z",
        hourly = CandleProgress(1, 0, 1, 200, "e-1", "2026-12-03T11:00:00Z", "2026-12-03T12:00:00Z", "contiguous"),
        fourHour = CandleProgress(1, 0, 1, 200, "e-4", "2026-12-03T08:00:00Z", "2026-12-03T12:00:00Z", "contiguous"),
        signalState = "NO_VALID_SIGNAL",
        signalDetail = null,
        recoveryState = "COLLECTOR_RUNNING",
        recoveryDisabledReason = null,
        recoveryDecision = null,
        continuityStatus = "contiguous",
        dashboardApi = "ok",
        latestExitReason = exit,
        latestExitAt = if (exit == null) null else "2026-12-03T11:00:00Z",
        storeStatus = "ok",
        rejectionStatus = rejection,
    )
}
