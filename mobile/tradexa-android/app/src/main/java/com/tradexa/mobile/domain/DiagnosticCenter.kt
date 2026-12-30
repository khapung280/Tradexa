package com.tradexa.mobile.domain

enum class FindingLevel { HEALTHY, WARNING, ERROR, UNKNOWN, NOT_AVAILABLE }

data class DiagnosticFinding(
    val id: String,
    val component: String,
    val level: FindingLevel,
    val happened: String,
    val at: String?,
    val recoveryPossible: Boolean?,
    val maintenanceRequired: Boolean?,
    val approvalRequired: Boolean?,
    val verified: String,
    val possibleCause: String,
    val nextCheck: String,
)

data class IncidentDraft(
    val identity: String,
    val kind: String,
    val component: String,
    val at: String?,
    val summary: String,
)

data class StoredIncident(
    val identity: String,
    val kind: String,
    val component: String,
    val at: String?,
    val summary: String,
    val recordedAtMs: Long,
)

data class DiagnosticReport(
    val source: String,
    val readAtMs: Long?,
    val offline: Boolean,
    val findings: List<DiagnosticFinding>,
    val incidentDrafts: List<IncidentDraft>,
)

object DiagnosticCenter {
    const val SOURCE = "GET /api/operations"
    const val OWNERSHIP = "Cause not confirmed — process ownership requires inspection."

    fun fromSnapshot(snapshot: OperationsSnapshot): DiagnosticReport {
        val findings = listOf(
            collector(snapshot),
            java(snapshot),
            connection(snapshot),
            heartbeat(snapshot),
            supervisor(snapshot),
            lastExit(snapshot),
            continuity("h1", "H1 continuity", snapshot.hourly),
            continuity("h4", "H4 continuity", snapshot.fourHour),
            epoch("h1-epoch", "H1 epoch", snapshot.hourly),
            epoch("h4-epoch", "H4 epoch", snapshot.fourHour),
            store(snapshot),
            rejections(snapshot),
            candle("h1-candle", "Latest H1 candle", snapshot.hourly),
            candle("h4-candle", "Latest H4 candle", snapshot.fourHour),
            recovery(snapshot),
            dashboard(snapshot),
            signal(snapshot),
        )
        return DiagnosticReport(SOURCE, snapshot.generatedAtMs, false, findings, incidents(snapshot, findings))
    }

    fun corrupt(detail: String): DiagnosticReport = DiagnosticReport(
        source = SOURCE,
        readAtMs = null,
        offline = false,
        findings = listOf(finding("input", "Diagnostic input", FindingLevel.ERROR, "The operations payload could not be read.", null, null, true, null, "Parser rejected the payload.", "The payload is incomplete or corrupt. No component state was inferred.", "Read GET /api/operations again. $detail")),
        incidentDrafts = emptyList(),
    )

    fun offline(message: String): DiagnosticReport {
        val dashboard = finding("dashboard", "Dashboard API", FindingLevel.ERROR, "The dashboard API did not return a diagnostic payload.", null, null, false, null, message, "The phone cannot tell a stopped collector from an unreachable laptop.", "Restore the path to the dashboard, then run diagnostics again.")
        val absent = listOf("Collector", "Java adapter", "DEMO connection", "Heartbeat", "Supervisor", "H1 continuity", "H4 continuity", "Candle store", "Rejection log").map {
            finding(it.lowercase().replace(' ', '-'), it, FindingLevel.NOT_AVAILABLE, "No operations payload was returned.", null, null, null, null, "This component was not observed.", "No cause is available.", "Run diagnostics after a successful read.")
        }
        return DiagnosticReport(SOURCE, null, true, listOf(dashboard) + absent, emptyList())
    }

    fun newIncidents(existing: List<StoredIncident>, drafts: List<IncidentDraft>, nowMs: Long): List<StoredIncident> {
        val known = existing.map { it.identity }.toSet()
        return drafts.filter { it.identity !in known }.map { StoredIncident(it.identity, it.kind, it.component, it.at, it.summary, nowMs) }
    }

    private fun collector(snapshot: OperationsSnapshot): DiagnosticFinding = when (snapshot.collectorProcess) {
        "alive" -> finding("collector", "Collector", FindingLevel.HEALTHY, "Collector process is alive.", snapshot.heartbeatAt, false, false, false, "Process state alive. Run ${snapshot.runId ?: "not returned"}.", "None indicated by this field.", "Keep watching the heartbeat.")
        "stopped" -> finding("collector", "Collector", FindingLevel.ERROR, "Collector process is stopped.", snapshot.latestExitAt, true, false, true, "Process state stopped.", "The process is not running. The reason is only the last exit when that field is present.", "The supervisor can evaluate a resume request after approval. This diagnosis does not send one.")
        else -> finding("collector", "Collector", FindingLevel.UNKNOWN, "Collector process state is ${snapshot.collectorProcess}.", null, null, null, null, "Process state ${snapshot.collectorProcess}.", OWNERSHIP, "Inspect the collector command line on the laptop before any recovery.")
    }

    private fun java(snapshot: OperationsSnapshot): DiagnosticFinding {
        val orphan = snapshot.brokerProcess == "alive" && snapshot.collectorProcess != "alive"
        return when {
            snapshot.brokerProcess == "unknown" || snapshot.collectorProcess == "unknown" || orphan -> finding("java", "Java adapter", FindingLevel.UNKNOWN, "Java adapter ownership is not confirmed.", null, null, null, null, "Adapter ${snapshot.brokerProcess}. Collector ${snapshot.collectorProcess}.", OWNERSHIP, "Do not stop or resume until the laptop identifies the owned process.")
            snapshot.collectorProcess == "alive" && snapshot.brokerProcess == "stopped" -> finding("java", "Java adapter", FindingLevel.ERROR, "Java adapter process is stopped while the collector is alive.", snapshot.heartbeatAt, true, false, true, "Adapter stopped. Collector alive.", "The collector is running without the adapter process.", "Check the collector run before approving recovery.")
            snapshot.brokerProcess == "alive" -> finding("java", "Java adapter", FindingLevel.HEALTHY, "Java adapter process is alive with the collector.", snapshot.heartbeatAt, false, false, false, "Adapter alive. Collector alive.", "None indicated by these two process fields.", "Confirm the DEMO connection separately.")
            else -> finding("java", "Java adapter", FindingLevel.NOT_AVAILABLE, "Java adapter process is stopped with the collector.", snapshot.latestExitAt, null, false, null, "Adapter stopped. Collector ${snapshot.collectorProcess}.", "A stopped adapter beside a stopped collector is not by itself a missing-adapter fault.", "Use the collector finding for the stopped pair.")
        }
    }

    private fun connection(snapshot: OperationsSnapshot): DiagnosticFinding = when {
        snapshot.collectorProcess != "alive" -> finding("connection", "DEMO connection", FindingLevel.NOT_AVAILABLE, "DEMO connection is not used while the collector process is not alive.", null, null, false, null, "Logged connection ${snapshot.demoConnection}.", "No live session can be confirmed from a stopped or unknown collector.", "Read the connection again after the collector is alive.")
        snapshot.demoConnection == "connected" -> finding("connection", "DEMO connection", FindingLevel.HEALTHY, "DEMO connection is connected.", snapshot.heartbeatAt, false, false, false, "Logged connection connected.", "None indicated by the logged connection.", "Confirm the heartbeat age.")
        snapshot.demoConnection == "unknown" || snapshot.demoConnection == "UNAVAILABLE" -> finding("connection", "DEMO connection", FindingLevel.UNKNOWN, "DEMO connection was not returned.", null, null, null, null, "Logged connection ${snapshot.demoConnection}.", "The connection field is missing.", "Read GET /api/operations again.")
        else -> finding("connection", "DEMO connection", FindingLevel.ERROR, "DEMO connection is ${snapshot.demoConnection}.", snapshot.heartbeatAt, true, false, true, "Logged connection ${snapshot.demoConnection}. Collector alive.", "The logged session is not connected.", "This diagnosis does not open a broker session.")
    }

    private fun heartbeat(snapshot: OperationsSnapshot): DiagnosticFinding = when {
        snapshot.collectorProcess != "alive" -> finding("heartbeat", "Heartbeat", FindingLevel.NOT_AVAILABLE, "No live heartbeat is expected while the collector is not alive.", snapshot.heartbeatAt, null, false, null, "Heartbeat ${snapshot.heartbeat}.", "A missing beat on a stopped process is not a separate stale-heartbeat fault.", "Use the collector finding.")
        snapshot.heartbeat == "current" && snapshot.heartbeatAgeMs != null && snapshot.heartbeatAgeMs <= 90_000 -> finding("heartbeat", "Heartbeat", FindingLevel.HEALTHY, "Heartbeat is current.", snapshot.heartbeatAt, false, false, false, "Age ${snapshot.heartbeatAgeMs} ms. Limit 90000 ms.", "None indicated.", "The collector writes a beat about every 30 seconds.")
        snapshot.heartbeat == "stale" || (snapshot.heartbeatAgeMs != null && snapshot.heartbeatAgeMs > 90_000) -> finding("heartbeat", "Heartbeat", FindingLevel.WARNING, "Heartbeat is older than three collector polls.", snapshot.heartbeatAt, true, false, false, "Heartbeat ${snapshot.heartbeat}. Age ${snapshot.heartbeatAgeMs ?: "not returned"} ms. Process alive.", "The process was still observed. The beat itself is stale.", "Watch one more operations read before treating the process as stopped.")
        else -> finding("heartbeat", "Heartbeat", FindingLevel.UNKNOWN, "Heartbeat was not returned.", null, null, null, null, "Heartbeat ${snapshot.heartbeat}.", "No age was returned.", "Read the collector progress record.")
    }

    private fun supervisor(snapshot: OperationsSnapshot): DiagnosticFinding = when (snapshot.supervisorTaskState) {
        "ready", "running" -> finding("supervisor", "Supervisor task", FindingLevel.HEALTHY, "Scheduled task is ${snapshot.supervisorTaskState}.", snapshot.latestExitAt, false, false, false, "Task ${snapshot.supervisorTaskState}. Registered ${snapshot.supervisorTaskRegistered}. Process ${snapshot.supervisorProcess}.", "A stopped supervisor process between checks is normal.", "Use the last exit finding for the previous outcome.")
        "disabled" -> finding("supervisor", "Supervisor task", FindingLevel.WARNING, "Scheduled task is disabled.", null, false, true, true, "Task disabled.", "The task will not evaluate requests while disabled.", "Enable the task only from Windows after approval. This phone cannot change it.")
        "not_registered" -> finding("supervisor", "Supervisor task", FindingLevel.ERROR, "Scheduled task is not registered.", null, false, true, true, "Task not registered.", "The supervisor cannot be confirmed from the task list.", "Inspect the task registration on the laptop.")
        else -> finding("supervisor", "Supervisor task", FindingLevel.UNKNOWN, "Scheduled task state is ${snapshot.supervisorTaskState}.", null, null, null, null, "Task ${snapshot.supervisorTaskState}.", "The task state was not a known ready, running, disabled, or missing value.", "Query the scheduled task on the laptop.")
    }

    private fun lastExit(snapshot: OperationsSnapshot): DiagnosticFinding {
        val reason = snapshot.latestExitReason
        if (reason.isNullOrBlank()) return finding("exit", "Last supervisor outcome", FindingLevel.NOT_AVAILABLE, "No supervisor exit was returned.", null, null, false, null, "Exit field empty.", "No outcome was present.", "This does not mean the last run succeeded.")
        val severe = listOf("failure", "corrupt", "rejected", "unverified").any { reason.contains(it, ignoreCase = true) }
        return finding("exit", "Last supervisor outcome", if (severe) FindingLevel.ERROR else FindingLevel.WARNING, "Last recorded exit is $reason.", snapshot.latestExitAt, null, severe, severe, "Exit reason $reason at ${snapshot.latestExitAt ?: "time not returned"}.", "This is the stored exit text. It does not by itself explain the current process.", "Compare it with the current process and heartbeat.")
    }

    private fun continuity(id: String, component: String, candle: CandleProgress): DiagnosticFinding = when (candle.continuity) {
        "contiguous" -> finding(id, component, FindingLevel.HEALTHY, "$component is contiguous.", candle.latestOpenUtc, false, false, false, "Continuity contiguous. Epoch ${candle.epochId ?: "not returned"}.", "None indicated.", "Archived epochs stay separate.")
        "gap", "restarted_after_gap" -> finding(id, component, FindingLevel.ERROR, "$component is ${candle.continuity}.", candle.latestOpenUtc, false, false, false, "Continuity ${candle.continuity}.", "The stored series reported a gap. No candles were stitched.", "Keep the active epoch separate from archived epochs.")
        null, "none", "unavailable" -> finding(id, component, FindingLevel.NOT_AVAILABLE, "$component was not returned.", null, null, false, null, "Continuity ${candle.continuity ?: "empty"}.", "No continuity value was present.", "Read the candle store through the operations API.")
        else -> finding(id, component, FindingLevel.UNKNOWN, "$component value is ${candle.continuity}.", null, null, null, null, "Continuity ${candle.continuity}.", "The value is not one of the known continuity results.", "Inspect the stored series on the laptop.")
    }

    private fun epoch(id: String, component: String, candle: CandleProgress): DiagnosticFinding = if (candle.epochId.isNullOrBlank()) {
        finding(id, component, FindingLevel.NOT_AVAILABLE, "No active epoch id was returned.", null, null, false, null, "Epoch empty.", "No epoch was invented.", "Read the active series again.")
    } else {
        finding(id, component, FindingLevel.HEALTHY, "Active epoch is ${candle.epochId}.", candle.latestOpenUtc, false, false, false, "Epoch ${candle.epochId}.", "None indicated.", "Do not merge this epoch with archived epochs.")
    }

    private fun store(snapshot: OperationsSnapshot): DiagnosticFinding = when (snapshot.storeStatus) {
        "ok" -> finding("store", "Candle store", FindingLevel.HEALTHY, "Candle store is readable.", null, false, false, false, "Store status ok.", "None indicated.", "Stored and archived counts stay separate.")
        "missing" -> finding("store", "Candle store", FindingLevel.WARNING, "Candle store file was not found.", null, false, true, true, "Store status missing.", "A missing file is not an empty healthy store.", "Confirm the store path on the laptop before collection.")
        null -> finding("store", "Candle store", FindingLevel.NOT_AVAILABLE, "Candle store status was not returned.", null, null, null, null, "Store field empty.", "No store state was present.", "Read GET /api/operations again.")
        else -> finding("store", "Candle store", FindingLevel.ERROR, "Candle store status is ${snapshot.storeStatus}.", null, false, true, true, "Store status ${snapshot.storeStatus}.", "The API returned a store error. The file was not rewritten.", "Inspect the store on the laptop. Do not repair it from the phone.")
    }

    private fun rejections(snapshot: OperationsSnapshot): DiagnosticFinding = when (snapshot.rejectionStatus) {
        "ok" -> finding("rejections", "Rejection log", FindingLevel.HEALTHY, "Rejection log is readable.", snapshot.latestRejectionAt, false, false, false, "Status ok. Latest ${snapshot.latestRejectionReason ?: "none"} at ${snapshot.latestRejectionAt ?: "time not returned"}.", "A readable log can still contain rejections.", "Use the latest rejection text as recorded.")
        "missing" -> finding("rejections", "Rejection log", FindingLevel.WARNING, "Rejection log is not present.", null, false, false, false, "Status missing.", "A missing log is not zero rejections.", "Do not treat the absent file as a clean session.")
        null -> finding("rejections", "Rejection log", FindingLevel.NOT_AVAILABLE, "Rejection log status was not returned.", null, null, null, null, "Rejection field empty.", "No log state was present.", "Read GET /api/operations again.")
        else -> finding("rejections", "Rejection log", FindingLevel.ERROR, "Rejection log status is ${snapshot.rejectionStatus}.", null, false, true, true, "Status ${snapshot.rejectionStatus}. Reason ${snapshot.rejectionReason ?: "not returned"}.", "The log could not be read. It was not repaired.", "Inspect the rejection log on the laptop.")
    }

    private fun candle(id: String, component: String, candle: CandleProgress): DiagnosticFinding = if (candle.latestOpenUtc.isNullOrBlank()) {
        finding(id, component, FindingLevel.NOT_AVAILABLE, "No accepted candle open was returned.", null, null, false, null, "Latest open empty.", "No candle was invented.", "Wait for an accepted candle in the operations payload.")
    } else {
        finding(id, component, FindingLevel.HEALTHY, "Latest accepted open is ${candle.latestOpenUtc}.", candle.lastAcceptedAtUtc, false, false, false, "Open ${candle.latestOpenUtc}. Accepted ${candle.lastAcceptedAtUtc ?: "time not returned"}.", "This is the stored candle, not a predicted close.", "Compare it with the market schedule.")
    }

    private fun recovery(snapshot: OperationsSnapshot): DiagnosticFinding {
        val request = snapshot.resume
        if (request == null) return finding("recovery", "Recovery request", FindingLevel.NOT_AVAILABLE, "No recovery request is stored.", null, null, false, null, "Request empty. State ${snapshot.recoveryState ?: "not returned"}.", "No request was inferred.", "A resume still requires a separate confirmed submission.")
        val verified = ResumeContract.recoveryVerified(snapshot)
        return when {
            verified -> finding("recovery", "Recovery request", FindingLevel.HEALTHY, "Recovery is verified by process, connection, and heartbeat.", snapshot.heartbeatAt, false, false, false, "Request ${request.requestId} consumed. Run ${request.resultRunId ?: snapshot.runId ?: "not returned"}.", "The operations read supports the recovery fields together.", "Continue normal monitoring.")
            request.state == "pending" -> finding("recovery", "Recovery request", FindingLevel.WARNING, "A resume request is waiting for the supervisor.", request.requestedAt, true, false, false, "Request ${request.requestId} pending. Expires ${request.expiresAt ?: "not returned"}.", "The supervisor has not recorded a decision.", "Wait for the scheduled supervisor. Do not submit another recovery from this report.")
            request.state == "refused" || snapshot.recoveryState == "RECOVERY_REFUSED" || snapshot.recoveryState == "RECOVERY_FAILED" -> finding("recovery", "Recovery request", FindingLevel.ERROR, "The supervisor refused or failed the request.", request.processedAt, false, false, true, "Decision ${request.decision ?: snapshot.recoveryDecision ?: "not returned"}.", snapshot.recoveryDisabledReason ?: "The refusal text is the recorded decision.", "Read the decision before any new approval.")
            else -> finding("recovery", "Recovery request", FindingLevel.WARNING, "Recovery is not yet confirmed.", request.processedAt ?: request.requestedAt, null, false, false, "State ${snapshot.recoveryState ?: request.state ?: "not returned"}. Decision ${request.decision ?: "none"}.", "A consumed request without process, connection, and heartbeat is not success.", "Read operations again before calling recovery complete.")
        }
    }

    private fun dashboard(snapshot: OperationsSnapshot): DiagnosticFinding = if (snapshot.dashboardApi == "ok") {
        finding("dashboard", "Dashboard API", FindingLevel.HEALTHY, "Dashboard operations read succeeded.", snapshot.generatedAtMs?.toString(), false, false, false, "API ${snapshot.dashboardApi}.", "None indicated.", "This read is the source of the report.")
    } else {
        finding("dashboard", "Dashboard API", FindingLevel.UNKNOWN, "Dashboard API field is ${snapshot.dashboardApi}.", null, null, null, null, "API ${snapshot.dashboardApi}.", "The field was present but not ok.", "Repeat the operations read.")
    }

    private fun signal(snapshot: OperationsSnapshot): DiagnosticFinding = when (snapshot.signalState) {
        "BUY_CANDIDATE", "SELL_CANDIDATE" -> finding("signal", "Signal", FindingLevel.HEALTHY, "The dashboard returned ${snapshot.signalState}.", snapshot.hourly.lastAcceptedAtUtc, false, false, false, "Signal ${snapshot.signalState}. Detail ${snapshot.signalDetail ?: "not returned"}.", "This report did not calculate a signal.", "Open the signal screen for the returned detail.")
        null -> finding("signal", "Signal", FindingLevel.NOT_AVAILABLE, "No signal state was returned.", null, null, false, null, "Signal empty.", "No signal was inferred.", "Read the signal field from operations.")
        else -> finding("signal", "Signal", FindingLevel.HEALTHY, "Signal state is ${snapshot.signalState}.", null, false, false, false, "Signal ${snapshot.signalState}.", "This is not a buy or sell candidate.", "No trade action follows from this report.")
    }

    private fun incidents(snapshot: OperationsSnapshot, findings: List<DiagnosticFinding>): List<IncidentDraft> {
        val drafts = mutableListOf<IncidentDraft>()
        findings.filter { it.level == FindingLevel.ERROR || it.level == FindingLevel.WARNING }.forEach {
            drafts += IncidentDraft("${it.id}|${it.happened}", it.id, it.component, it.at, it.happened)
        }
        val request = snapshot.resume
        if (request?.requestId != null) {
            drafts += IncidentDraft("recovery-attempt|${request.requestId}|${request.state}", "recovery-attempt", "Recovery request", request.requestedAt, "Request ${request.requestId} is ${request.state}.")
        }
        if (ResumeContract.recoveryVerified(snapshot)) {
            drafts += IncidentDraft("recovery-verified|${snapshot.resume?.requestId}", "recovery-verified", "Recovery request", snapshot.heartbeatAt, "Recovery verified for ${snapshot.resume?.requestId}.")
        }
        if (snapshot.signalState == "BUY_CANDIDATE" || snapshot.signalState == "SELL_CANDIDATE") {
            drafts += IncidentDraft("signal|${snapshot.signalState}|${snapshot.hourly.latestOpenUtc}|${snapshot.fourHour.latestOpenUtc}", "signal", "Signal", snapshot.hourly.lastAcceptedAtUtc, "Returned ${snapshot.signalState}.")
        }
        return drafts.distinctBy { it.identity }
    }

    private fun finding(
        id: String,
        component: String,
        level: FindingLevel,
        happened: String,
        at: String?,
        recoveryPossible: Boolean?,
        maintenanceRequired: Boolean?,
        approvalRequired: Boolean?,
        verified: String,
        possibleCause: String,
        nextCheck: String,
    ) = DiagnosticFinding(id, component, level, happened, at, recoveryPossible, maintenanceRequired, approvalRequired, verified, possibleCause, nextCheck)
}
