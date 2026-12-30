package com.tradexa.mobile.domain

enum class HealthState {
    HEALTHY,
    COLLECTING,
    DISCONNECTED,
    HEARTBEAT_STALE,
    DATA_GAP,
    CONTINUITY_FAILURE,
    JAVA_ADAPTER_MISSING,
    SUPERVISOR_UNAVAILABLE,
    OWNERSHIP_UNCERTAIN,
    API_UNREACHABLE,
    STATUS_UNAVAILABLE,
}

data class HealthCard(
    val id: String,
    val title: String,
    val state: HealthState,
    val evidence: String,
)

data class HealthReport(
    val overall: HealthState,
    val cards: List<HealthCard>,
    val processRunning: Boolean,
    val brokerConnected: Boolean,
    val heartbeatHealthy: Boolean,
    val collectionActive: Boolean,
    val continuityValid: Boolean,
)

object HealthClassifier {
    fun fromSnapshot(snapshot: OperationsSnapshot): HealthReport {
        val processRunning = snapshot.collectorProcess == "alive"
        val brokerConnected = processRunning && snapshot.demoConnection == "connected"
        val heartbeatKnown = snapshot.heartbeatAgeMs != null
        val heartbeatFresh = processRunning && snapshot.heartbeat == "current" && heartbeatKnown && (snapshot.heartbeatAgeMs ?: Long.MAX_VALUE) <= 90_000
        val collectionActive = processRunning && brokerConnected && heartbeatFresh && snapshot.collectionHealth == "COLLECTING"
        val continuityValid = !hasGap(snapshot) && snapshot.collectionHealth != "CONTINUITY_FAILURE"
        val cards = listOf(
            collectorCard(snapshot, processRunning),
            javaCard(snapshot, processRunning),
            brokerCard(snapshot, processRunning, brokerConnected),
            heartbeatCard(snapshot, processRunning, heartbeatFresh),
            supervisorCard(snapshot),
            taskCard(snapshot),
            apiCard(snapshot),
            timeframeCard("h1", "H1 collection", snapshot.hourly, snapshot, processRunning, brokerConnected, heartbeatFresh, collectionActive),
            timeframeCard("h4", "H4 collection", snapshot.fourHour, snapshot, processRunning, brokerConnected, heartbeatFresh, collectionActive),
            HealthCard("tailscale", "Tailscale reachability", HealthState.HEALTHY, "The configured dashboard URL returned this payload. That does not measure the Tailscale service itself."),
        )
        return HealthReport(
            overall = worst(cards.map { it.state }),
            cards = cards,
            processRunning = processRunning,
            brokerConnected = brokerConnected,
            heartbeatHealthy = heartbeatFresh,
            collectionActive = collectionActive,
            continuityValid = continuityValid,
        )
    }

    fun unreachable(timeout: Boolean): HealthReport {
        val evidence = if (timeout) "The dashboard request timed out." else "The dashboard API could not be reached."
        val card = HealthCard("api", "Dashboard API", HealthState.API_UNREACHABLE, evidence)
        val tailscale = HealthCard("tailscale", "Tailscale reachability", HealthState.API_UNREACHABLE, "The dashboard URL did not respond. This does not by itself prove the Tailscale service is down.")
        return HealthReport(HealthState.API_UNREACHABLE, listOf(card, tailscale), false, false, false, false, false)
    }

    private fun collectorCard(snapshot: OperationsSnapshot, running: Boolean): HealthCard {
        val state = when (snapshot.collectorProcess) {
            "alive" -> HealthState.HEALTHY
            "stopped" -> HealthState.DISCONNECTED
            else -> HealthState.OWNERSHIP_UNCERTAIN
        }
        return HealthCard("collector", "DEMO Collector Node", state, "Process ${snapshot.collectorProcess}. Run ${snapshot.runId ?: "UNAVAILABLE"}. A visible process is not a broker connection.")
    }

    private fun javaCard(snapshot: OperationsSnapshot, collectorRunning: Boolean): HealthCard {
        val state = when {
            snapshot.brokerProcess == "unknown" || snapshot.collectorProcess == "unknown" -> HealthState.OWNERSHIP_UNCERTAIN
            snapshot.brokerProcess == "alive" && !collectorRunning -> HealthState.OWNERSHIP_UNCERTAIN
            snapshot.brokerProcess != "alive" && collectorRunning -> HealthState.JAVA_ADAPTER_MISSING
            snapshot.brokerProcess == "alive" -> HealthState.HEALTHY
            else -> HealthState.DISCONNECTED
        }
        return HealthCard("java", "Java JForex adapter", state, "Adapter process ${snapshot.brokerProcess}. Java running without the collector is not a connected broker.")
    }

    private fun brokerCard(snapshot: OperationsSnapshot, collectorRunning: Boolean, connected: Boolean): HealthCard {
        val state = when {
            !collectorRunning -> HealthState.DISCONNECTED
            snapshot.demoConnection == "unknown" -> HealthState.STATUS_UNAVAILABLE
            connected -> HealthState.HEALTHY
            else -> HealthState.DISCONNECTED
        }
        return HealthCard("broker", "DEMO broker connection", state, "Logged connection ${snapshot.demoConnection}. This is used only while the collector process is alive.")
    }

    private fun heartbeatCard(snapshot: OperationsSnapshot, collectorRunning: Boolean, fresh: Boolean): HealthCard {
        val state = when {
            snapshot.heartbeatAgeMs == null || snapshot.heartbeat == "unavailable" -> HealthState.STATUS_UNAVAILABLE
            !collectorRunning -> HealthState.DISCONNECTED
            fresh -> HealthState.HEALTHY
            else -> HealthState.HEARTBEAT_STALE
        }
        val age = snapshot.heartbeatAgeMs?.let { "${it / 1000}s at the server clock" } ?: "UNAVAILABLE"
        return HealthCard("heartbeat", "Collector heartbeat", state, "Heartbeat ${snapshot.heartbeat}. Age $age. Timestamp ${snapshot.heartbeatAt ?: "UNAVAILABLE"}.")
    }

    private fun supervisorCard(snapshot: OperationsSnapshot): HealthCard {
        val state = when {
            snapshot.supervisorTaskRegistered == false || snapshot.supervisorTaskState == "not_registered" || snapshot.supervisorTaskState == "unknown" -> HealthState.SUPERVISOR_UNAVAILABLE
            snapshot.supervisorProcess == "unknown" -> HealthState.STATUS_UNAVAILABLE
            else -> HealthState.HEALTHY
        }
        return HealthCard("supervisor", "Windows Supervisor", state, "Process ${snapshot.supervisorProcess}. A stopped supervisor process is normal between scheduled checks. Last exit ${snapshot.latestExitReason ?: "UNAVAILABLE"} at ${snapshot.latestExitAt ?: "UNAVAILABLE"}.")
    }

    private fun taskCard(snapshot: OperationsSnapshot): HealthCard {
        val state = when (snapshot.supervisorTaskState) {
            "ready", "running" -> HealthState.HEALTHY
            "disabled", "not_registered", "unknown" -> HealthState.SUPERVISOR_UNAVAILABLE
            else -> HealthState.STATUS_UNAVAILABLE
        }
        return HealthCard("task", "Windows Scheduled Task", state, "Task ${snapshot.supervisorTaskState}. Registered ${snapshot.supervisorTaskRegistered ?: "UNAVAILABLE"}.")
    }

    private fun apiCard(snapshot: OperationsSnapshot): HealthCard {
        val state = if (snapshot.dashboardApi == "ok") HealthState.HEALTHY else HealthState.STATUS_UNAVAILABLE
        return HealthCard("api", "Dashboard API", state, "API ${snapshot.dashboardApi}. Server time ${snapshot.generatedAtMs ?: "UNAVAILABLE"}.")
    }

    private fun timeframeCard(
        id: String,
        title: String,
        candle: CandleProgress,
        snapshot: OperationsSnapshot,
        processRunning: Boolean,
        brokerConnected: Boolean,
        heartbeatFresh: Boolean,
        collectionActive: Boolean,
    ): HealthCard {
        val gap = candle.continuity == "gap" || (snapshot.continuityStatus?.contains("restarted_after_gap") == true && candle.continuity != "contiguous")
        val state = when {
            candle.stored == null && candle.epochId == null -> HealthState.STATUS_UNAVAILABLE
            snapshot.collectionHealth == "CONTINUITY_FAILURE" && snapshot.latestExitReason?.startsWith(id) == true -> HealthState.CONTINUITY_FAILURE
            gap -> HealthState.DATA_GAP
            !processRunning -> HealthState.DISCONNECTED
            !heartbeatFresh && snapshot.heartbeat != "unavailable" -> HealthState.HEARTBEAT_STALE
            !brokerConnected -> HealthState.DISCONNECTED
            collectionActive && candle.continuity == "contiguous" -> HealthState.COLLECTING
            processRunning && brokerConnected && heartbeatFresh -> HealthState.HEALTHY
            else -> HealthState.STATUS_UNAVAILABLE
        }
        val counts = CandleClock.displayLines(candle.active, candle.stored, candle.archived, candle.required).joinToString(". ")
        return HealthCard(id, title, state, "$counts. Accepted ${candle.lastAcceptedAtUtc ?: "UNAVAILABLE"}. Continuity ${candle.continuity ?: "UNAVAILABLE"}.")
    }

    private fun hasGap(snapshot: OperationsSnapshot): Boolean {
        val text = snapshot.continuityStatus ?: return false
        return text.contains("gap") || snapshot.hourly.continuity == "gap" || snapshot.fourHour.continuity == "gap"
    }

    private fun worst(states: List<HealthState>): HealthState {
        val rank = listOf(
            HealthState.API_UNREACHABLE,
            HealthState.OWNERSHIP_UNCERTAIN,
            HealthState.JAVA_ADAPTER_MISSING,
            HealthState.CONTINUITY_FAILURE,
            HealthState.DATA_GAP,
            HealthState.HEARTBEAT_STALE,
            HealthState.DISCONNECTED,
            HealthState.SUPERVISOR_UNAVAILABLE,
            HealthState.STATUS_UNAVAILABLE,
            HealthState.COLLECTING,
            HealthState.HEALTHY,
        )
        return states.minBy { rank.indexOf(it) }
    }
}
