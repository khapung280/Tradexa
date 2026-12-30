package com.tradexa.mobile.domain

data class AlertObservation(
    val nowMs: Long,
    val collectorProcess: String,
    val brokerProcess: String,
    val loggedConnection: String?,
    val heartbeatAgeMs: Long?,
    val collectionHealth: String?,
    val supervisorTaskRegistered: Boolean?,
    val supervisorTaskState: String?,
    val h1Continuity: String?,
    val h4Continuity: String?,
    val recoveryState: String?,
    val signalState: String?,
    val acceptedCandleKey: String?,
)

data class AlertEvent(
    val kind: String,
    val severity: String,
    val atMs: Long,
    val timeframe: String?,
    val observed: String,
    val explanation: String,
    val nextAction: String,
)

data class AlertTrack(val consecutive: Int = 0, val active: Boolean = false)

data class AlertMemory(
    val tracks: Map<String, AlertTrack> = emptyMap(),
    val seenCandleKey: String? = null,
    val seenSignalKey: String? = null,
    val primed: Boolean = false,
)

object AlertPolicy {
    const val STALE_MS = 90_000L
    private const val MISSES = 2
    private val failures = setOf(
        "COLLECTOR_DISCONNECTED",
        "HEARTBEAT_STALE",
        "JAVA_ADAPTER_MISSING",
        "OWNERSHIP_UNCERTAIN",
        "BROKER_DISCONNECTED",
        "CONTINUITY_H1",
        "CONTINUITY_H4",
        "SUPERVISOR_UNAVAILABLE",
        "COLLECTOR_RECOVERY_REFUSED",
    )
    private const val ACTION = "Open the Tradexa health screen and read the observed state. This alert does not start, stop, or restart any process."

    fun evaluate(memory: AlertMemory, observation: AlertObservation): Pair<AlertMemory, List<AlertEvent>> {
        val tracks = memory.tracks.toMutableMap()
        val events = mutableListOf<AlertEvent>()
        val failureWasActive = memory.tracks.any { it.key in failures && it.value.active }
        val collectorAlive = observation.collectorProcess == "alive"
        val collectorStopped = observation.collectorProcess == "stopped"
        val brokerAlive = observation.brokerProcess == "alive"
        val brokerStopped = observation.brokerProcess == "stopped"
        val fresh = observation.heartbeatAgeMs != null && observation.heartbeatAgeMs <= STALE_MS
        val verified = collectorAlive && brokerAlive && observation.loggedConnection == "connected" && fresh
        if (collectorStopped && brokerStopped) {
            raise(tracks, events, observation, "COLLECTOR_DISCONNECTED", "CRITICAL", null, "Collector process stopped. Java adapter process stopped.", "The collector process was observed stopped. This is not a stale heartbeat on a running process.")
        } else if (tracks["COLLECTOR_DISCONNECTED"]?.active == true && verified) {
            events += event(observation, "COLLECTOR_RECOVERY_SUCCEEDED", "SUCCESS", null, "Collector process alive, Java adapter alive, broker connected, and heartbeat current.", "Recovery is reported only after the process, session, and heartbeat all agree.")
            tracks["COLLECTOR_DISCONNECTED"] = AlertTrack()
        } else if (!collectorStopped && verified) {
            tracks["COLLECTOR_DISCONNECTED"] = AlertTrack()
        }
        val ownershipUnknown = observation.collectorProcess == "unknown" || observation.brokerProcess == "unknown" || (brokerAlive && !collectorAlive)
        if (ownershipUnknown) {
            raise(tracks, events, observation, "OWNERSHIP_UNCERTAIN", "WARNING", null, "Collector ${observation.collectorProcess}. Java adapter ${observation.brokerProcess}.", "Process ownership is uncertain. An orphaned Java adapter is not treated as a normal collector stop.")
        } else tracks["OWNERSHIP_UNCERTAIN"] = AlertTrack()
        if (collectorAlive && brokerStopped) {
            raise(tracks, events, observation, "JAVA_ADAPTER_MISSING", "CRITICAL", null, "Collector process alive. Java adapter process stopped.", "The collector is running without the Java adapter.")
        } else tracks["JAVA_ADAPTER_MISSING"] = AlertTrack()
        if (collectorAlive && observation.heartbeatAgeMs != null && observation.heartbeatAgeMs > STALE_MS) {
            raise(tracks, events, observation, "HEARTBEAT_STALE", "WARNING", null, "Collector process alive. Heartbeat age ${observation.heartbeatAgeMs} ms.", "The process is still running. The heartbeat is older than three 30-second collector polls.")
        } else tracks["HEARTBEAT_STALE"] = AlertTrack()
        if (collectorAlive && observation.loggedConnection != null && observation.loggedConnection != "connected") {
            raise(tracks, events, observation, "BROKER_DISCONNECTED", "CRITICAL", null, "Logged broker connection ${observation.loggedConnection}.", "The collector is alive, and the logged broker session is not connected.")
        } else tracks["BROKER_DISCONNECTED"] = AlertTrack()
        continuity(tracks, events, observation, "H1", observation.h1Continuity)
        continuity(tracks, events, observation, "H4", observation.h4Continuity)
        if (observation.supervisorTaskRegistered == false || observation.supervisorTaskState == "not_registered" || observation.supervisorTaskState == "unknown") {
            raise(tracks, events, observation, "SUPERVISOR_UNAVAILABLE", "WARNING", null, "Scheduled task ${observation.supervisorTaskState ?: "missing"}.", "The scheduled task is missing or unknown. A stopped supervisor process between checks is not this event.")
        } else tracks["SUPERVISOR_UNAVAILABLE"] = AlertTrack()
        if (observation.recoveryState == "WAITING_FOR_SUPERVISOR") {
            raise(tracks, events, observation, "COLLECTOR_RECOVERY_REQUESTED", "INFORMATION", null, "Recovery state WAITING_FOR_SUPERVISOR.", "A resume request is pending. The supervisor still decides whether to launch.")
        } else tracks["COLLECTOR_RECOVERY_REQUESTED"] = AlertTrack()
        if (observation.recoveryState == "RECOVERY_REFUSED" || observation.recoveryState == "RECOVERY_FAILED") {
            raise(tracks, events, observation, "COLLECTOR_RECOVERY_REFUSED", "WARNING", null, "Recovery state ${observation.recoveryState}.", "The existing supervisor rules refused or failed the resume request.")
        } else tracks["COLLECTOR_RECOVERY_REFUSED"] = AlertTrack()
        var resumed = tracks["COLLECTION_RESUMED"] ?: AlertTrack()
        if (verified && observation.collectionHealth == "COLLECTING" && failureWasActive && !resumed.active) {
            events += event(observation, "COLLECTION_RESUMED", "SUCCESS", null, "Collection health COLLECTING.", "The collector, broker session, and heartbeat all support active collection.")
            resumed = AlertTrack(MISSES, true)
        }
        if (!verified || observation.collectionHealth != "COLLECTING") resumed = AlertTrack()
        tracks["COLLECTION_RESUMED"] = resumed
        var seenSignal = memory.seenSignalKey
        if (memory.primed && (observation.signalState == "BUY_CANDIDATE" || observation.signalState == "SELL_CANDIDATE") && observation.signalState != memory.seenSignalKey) {
            events += event(observation, "SIGNAL_AVAILABLE", "SUCCESS", null, "Signal state ${observation.signalState}.", "The dashboard reported an existing candidate. This alert did not calculate a new signal.")
        }
        if (observation.signalState != null) seenSignal = observation.signalState
        var seenCandle = memory.seenCandleKey
        if (memory.primed && observation.acceptedCandleKey != null && observation.acceptedCandleKey != memory.seenCandleKey) {
            events += event(observation, "CANDLE_ACCEPTED", "INFORMATION", null, "Accepted candle ${observation.acceptedCandleKey}.", "The store accepted a newer candle. This is not a predicted close.")
        }
        if (observation.acceptedCandleKey != null) seenCandle = observation.acceptedCandleKey
        return AlertMemory(tracks, seenCandle, seenSignal, true) to events
    }

    fun encode(memory: AlertMemory): String {
        val tracks = memory.tracks.entries.joinToString(",") { "${it.key}=${it.value.consecutive}:${if (it.value.active) 1 else 0}" }
        return listOf(tracks, memory.seenCandleKey ?: "", memory.seenSignalKey ?: "", if (memory.primed) "1" else "0").joinToString("\n")
    }

    fun decode(value: String?): AlertMemory {
        if (value.isNullOrBlank()) return AlertMemory()
        val lines = value.split("\n")
        val tracks = linkedMapOf<String, AlertTrack>()
        lines.getOrElse(0) { "" }.split(",").forEach { item ->
            val parts = item.split("=")
            if (parts.size == 2) {
                val state = parts[1].split(":")
                if (state.size == 2) tracks[parts[0]] = AlertTrack(state[0].toIntOrNull() ?: 0, state[1] == "1")
            }
        }
        return AlertMemory(tracks, lines.getOrNull(1)?.ifBlank { null }, lines.getOrNull(2)?.ifBlank { null }, lines.getOrNull(3) == "1")
    }

    private fun continuity(tracks: MutableMap<String, AlertTrack>, events: MutableList<AlertEvent>, observation: AlertObservation, timeframe: String, continuity: String?) {
        val key = if (timeframe == "H1") "CONTINUITY_H1" else "CONTINUITY_H4"
        if (continuity == "gap" || continuity == "restarted_after_gap") {
        val before = events.size
        raise(tracks, events, observation, key, "WARNING", timeframe, "$timeframe continuity $continuity.", "The stored series reported a continuity gap.")
        if (events.size > before) events[events.lastIndex] = events.last().copy(kind = "CONTINUITY_FAILURE")
        } else tracks[key] = AlertTrack()
    }

    private fun raise(tracks: MutableMap<String, AlertTrack>, events: MutableList<AlertEvent>, observation: AlertObservation, key: String, severity: String, timeframe: String?, observed: String, explanation: String) {
        val prior = tracks[key] ?: AlertTrack()
        val consecutive = prior.consecutive + 1
        val emit = consecutive >= MISSES && !prior.active
        tracks[key] = AlertTrack(consecutive, emit || prior.active)
        if (emit) events += event(observation, key, severity, timeframe, observed, explanation)
    }

    private fun event(observation: AlertObservation, kind: String, severity: String, timeframe: String?, observed: String, explanation: String) = AlertEvent(
        kind, severity, observation.nowMs, timeframe, observed, explanation, ACTION,
    )
}
