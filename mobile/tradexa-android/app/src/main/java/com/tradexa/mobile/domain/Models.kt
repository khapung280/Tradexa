package com.tradexa.mobile.domain

data class SafetyFlags(
    val mode: String,
    val ordersEnabled: Boolean,
    val orderAuthorized: Boolean,
    val executionAvailable: Boolean,
    val manualDemoExecutionEnabled: Boolean,
    val liveTradingEnabled: Boolean,
)

data class CandleProgress(
    val stored: Int?,
    val archived: Int?,
    val active: Int?,
    val required: Int?,
    val epochId: String?,
    val latestOpenUtc: String?,
    val lastAcceptedAtUtc: String?,
    val continuity: String?,
    val latestRejection: String? = null,
)

data class ResumeRecord(
    val requestId: String?,
    val requestedAt: String?,
    val expiresAt: String?,
    val state: String?,
    val decision: String?,
    val resultRunId: String?,
    val processedAt: String?,
)

data class OperationsSnapshot(
    val generatedAtMs: Long?,
    val safety: SafetyFlags,
    val collectorProcess: String,
    val brokerProcess: String,
    val demoConnection: String,
    val supervisorProcess: String,
    val supervisorTaskState: String,
    val supervisorTaskRegistered: Boolean?,
    val collectionHealth: String,
    val heartbeat: String,
    val heartbeatAgeMs: Long?,
    val runId: String?,
    val heartbeatAt: String?,
    val hourly: CandleProgress,
    val fourHour: CandleProgress,
    val signalState: String?,
    val signalDetail: String?,
    val recoveryState: String?,
    val recoveryDisabledReason: String?,
    val recoveryDecision: String?,
    val continuityStatus: String?,
    val dashboardApi: String,
    val latestExitReason: String?,
    val latestExitAt: String?,
    val resume: ResumeRecord? = null,
    val storeStatus: String? = null,
    val rejectionStatus: String? = null,
    val rejectionReason: String? = null,
    val latestRejectionReason: String? = null,
    val latestRejectionAt: String? = null,
    val latestRejectionTimeframe: String? = null,
)

data class ConnectionResult(
    val reachable: Boolean,
    val message: String,
    val checkedAtEpochMs: Long,
)

sealed class ScreenState<out T> {
    data object Loading : ScreenState<Nothing>()
    data object Empty : ScreenState<Nothing>()
    data class Ready<T>(val value: T) : ScreenState<T>()
    data class Stale<T>(val value: T, val message: String) : ScreenState<T>()
    data class Offline(val message: String) : ScreenState<Nothing>()
    data class Failed(val message: String) : ScreenState<Nothing>()
}
