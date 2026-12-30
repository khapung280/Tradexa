package com.tradexa.mobile.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.tradexa.mobile.data.DashboardRepository
import com.tradexa.mobile.data.local.EventEntity
import com.tradexa.mobile.data.security.SecureCredentialStore
import com.tradexa.mobile.data.settings.AppSettings
import com.tradexa.mobile.domain.CandleClock
import com.tradexa.mobile.domain.HealthClassifier
import com.tradexa.mobile.domain.HealthReport
import com.tradexa.mobile.domain.OperationsSnapshot
import com.tradexa.mobile.domain.ReminderPlan
import com.tradexa.mobile.domain.ResumeContract
import com.tradexa.mobile.domain.DiagnosticCenter
import com.tradexa.mobile.domain.DiagnosticReport
import com.tradexa.mobile.domain.SignalOutcome
import com.tradexa.mobile.domain.StoredIncident
import com.tradexa.mobile.data.update.AndroidUpdateCoordinator
import com.tradexa.mobile.domain.ScreenState
import com.tradexa.mobile.domain.update.InstallOutcome
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

data class UpdateScreenState(
    val phase: String = "IDLE",
    val detail: String = "Not checked in this session",
    val versionName: String? = null,
    val versionCode: Long? = null,
    val notes: String? = null,
    val downloaded: Long = 0,
    val total: Long = 0,
    val history: List<String> = emptyList(),
    val installDetail: String = "Android has not confirmed an installation.",
)

class TradexaViewModel(
    private val repository: DashboardRepository,
    private val credentials: SecureCredentialStore,
    private val reminders: (List<ReminderPlan>) -> String,
    private val updates: AndroidUpdateCoordinator,
) : ViewModel() {
    val settings: StateFlow<AppSettings> = repository.settingsFlow.stateIn(
        viewModelScope,
        SharingStarted.WhileSubscribed(5_000),
        AppSettings("", null, "", 15, false, false, 5),
    )
    val operations = MutableStateFlow<ScreenState<OperationsSnapshot>>(ScreenState.Loading)
    val events = MutableStateFlow<List<EventEntity>>(emptyList())
    val notice = MutableStateFlow("")
    val lastRefreshEpochMs = MutableStateFlow<Long?>(null)
    val refreshing = MutableStateFlow(false)
    val reminderMessage = MutableStateFlow("Reminders are off.")
    val openedAlert = MutableStateFlow("")
    val resumeMessage = MutableStateFlow("")
    val diagnostic = MutableStateFlow<DiagnosticReport?>(null)
    val incidents = MutableStateFlow<List<StoredIncident>>(emptyList())
    val signalOutcome = MutableStateFlow<SignalOutcome?>(null)
    val signalHistory = MutableStateFlow<List<String>>(emptyList())
    val updateState = MutableStateFlow(UpdateScreenState())
    private var pollJob: Job? = null

    fun refresh() {
        viewModelScope.launch { refreshOnce() }
    }

    fun startForegroundRefresh() {
        if (pollJob?.isActive == true) return
        pollJob = viewModelScope.launch {
            var failures = 0
            while (isActive) {
                val failed = refreshOnce()
                failures = if (failed) failures + 1 else 0
                val base = settings.value.refreshSeconds.coerceIn(15, 60) * 1000L
                val wait = if (failures == 0) base else (base * (1L shl failures.coerceAtMost(3))).coerceAtMost(120_000)
                delay(wait)
            }
        }
    }

    fun stopForegroundRefresh() {
        pollJob?.cancel()
        pollJob = null
    }

    fun setRefreshSeconds(seconds: Int) {
        viewModelScope.launch { repository.saveRefreshSeconds(seconds) }
    }

    fun setReminder(h1: Boolean? = null, h4: Boolean? = null, lead: Int? = null) {
        viewModelScope.launch {
            repository.saveReminder(h1, h4, lead)
            syncReminders()
        }
    }

    fun setAlerts(critical: Boolean? = null, warning: Boolean? = null, success: Boolean? = null, information: Boolean? = null) {
        viewModelScope.launch { repository.saveAlerts(critical, warning, success, information) }
    }

    fun showOpenedAlert(value: String?) {
        if (!value.isNullOrBlank()) openedAlert.value = value
    }

    fun submitResume(typedToken: String) {
        viewModelScope.launch {
            val saved = credentials.readToken()
            if (!ResumeContract.tokenMatches(typedToken, saved)) {
                resumeMessage.value = "The token did not match the saved dashboard token. No request was sent."
                return@launch
            }
            val state = operations.value
            val snapshot = (state as? ScreenState.Ready)?.value
            if (snapshot == null || !ResumeContract.canSubmit(snapshot, true, true)) {
                resumeMessage.value = snapshot?.recoveryDisabledReason ?: "A resume needs a current dashboard read. No request was sent."
                return@launch
            }
            try {
                val result = repository.submitResume(saved.orEmpty())
                resumeMessage.value = result.message
                refresh()
            } catch (error: Exception) {
                resumeMessage.value = error.message ?: "The resume request was not sent."
            }
        }
    }

    private suspend fun refreshOnce(): Boolean {
        val previous = operations.value
        refreshing.value = true
        val next = repository.refresh()
        refreshing.value = false
        lastRefreshEpochMs.value = System.currentTimeMillis()
        operations.value = when (next) {
            is ScreenState.Ready -> next
            is ScreenState.Stale -> next
            is ScreenState.Empty -> next
            is ScreenState.Failed -> preserve(previous, next.message)
            is ScreenState.Offline -> preserve(previous, next.message)
            ScreenState.Loading -> previous
        }
        events.value = repository.events()
        observeSignal()
        syncReminders()
        return next is ScreenState.Failed || next is ScreenState.Offline
    }

    fun setSignalAlerts(enabled: Boolean) {
        viewModelScope.launch { repository.saveSignalAlerts(enabled) }
    }

    fun setUpdatePreference(checks: Boolean? = null, wifiOnly: Boolean? = null, channel: String? = null) {
        viewModelScope.launch { repository.saveUpdatePreference(checks, wifiOnly, channel) }
    }

    fun openUpdates() {
        viewModelScope.launch {
            val saved = repository.settingsFlow.first()
            val current = updateState.value
            updateState.value = current.copy(
                history = updates.history(),
                installDetail = installLabel(updates.refreshInstall()),
                phase = if (current.phase == "IDLE" && saved.lastUpdatePhase.isNotBlank()) saved.lastUpdatePhase else current.phase,
                detail = if (current.phase == "IDLE" && saved.lastUpdateDetail.isNotBlank()) saved.lastUpdateDetail else current.detail,
            )
        }
    }

    fun checkForUpdates() {
        viewModelScope.launch {
            updateState.value = updateState.value.copy(phase = "CHECKING_FOR_UPDATES", detail = "Checking the signed manifest.", notes = null)
            val channel = repository.settingsFlow.first().updateChannel
            val report = updates.check(channel)
            val manifest = report.manifest
            updateState.value = updateState.value.copy(
                phase = report.phase,
                detail = report.detail,
                versionName = manifest?.versionName,
                versionCode = manifest?.versionCode,
                notes = manifest?.releaseNotes,
                history = updates.history(),
            )
        }
    }

    fun downloadUpdate() {
        val offered = updateState.value
        val version = offered.versionCode ?: return
        viewModelScope.launch {
            updateState.value = offered.copy(phase = "DOWNLOADING", detail = "Downloading the signed APK.")
            val saved = repository.settingsFlow.first()
            val report = updates.download(version, saved.updateChannel, saved.updateWifiOnly) { downloaded, total ->
                updateState.value = updateState.value.copy(phase = "DOWNLOADING", downloaded = downloaded, total = total, detail = "$downloaded of $total bytes")
            }
            updateState.value = updateState.value.copy(phase = report.phase, detail = report.detail, history = updates.history())
        }
    }

    fun installUpdate() {
        val version = updateState.value.versionCode ?: return
        val outcome = updates.install(version)
        updateState.value = updateState.value.copy(
            phase = if (outcome == InstallOutcome.PENDING_USER_ACTION) "AWAITING_ANDROID" else "INSTALLATION_RESULT",
            detail = installLabel(outcome),
            installDetail = installLabel(outcome),
        )
    }

    fun permissionGranted(): Boolean = updates.permissionGranted()

    private fun installLabel(outcome: InstallOutcome?): String = when (outcome) {
        null -> "Android has not confirmed an installation."
        InstallOutcome.PENDING_USER_ACTION -> "Android is waiting for installation approval."
        InstallOutcome.SUCCESS -> "Android confirmed the installation."
        InstallOutcome.CANCELLED -> "The installation was cancelled."
        InstallOutcome.PERMISSION_DENIED -> "Android install permission is not granted."
        InstallOutcome.SIGNATURE_MISMATCH -> "Android rejected the signing certificate."
        InstallOutcome.DOWNGRADE -> "Android rejected the APK as a downgrade."
        InstallOutcome.STORAGE -> "Android reported a storage failure."
        InstallOutcome.FAILED -> "Android reported an installation failure."
    }

    private suspend fun observeSignal() {
        signalOutcome.value = repository.observeSignal()
        signalHistory.value = repository.signalHistory()
    }

    private suspend fun syncReminders() {
        val state = operations.value
        val snapshot = when (state) {
            is ScreenState.Ready -> state.value
            is ScreenState.Stale -> state.value
            else -> null
        }
        if (snapshot == null) {
            reminderMessage.value = reminders(emptyList())
            return
        }
        val saved = repository.settingsFlow.first()
        val enabled = buildSet {
            if (saved.remindH1) add("H1")
            if (saved.remindH4) add("H4")
        }
        val now = System.currentTimeMillis()
        val running = snapshot.collectorProcess == "alive"
        val panels = listOf(
            CandleClock.panel("H1", snapshot.hourly, CandleClock.H1_MS, now, running),
            CandleClock.panel("H4", snapshot.fourHour, CandleClock.H4_MS, now, running),
        )
        val plans = CandleClock.reminders(panels, saved.leadMinutes, enabled, state is ScreenState.Stale, now)
        reminderMessage.value = reminders(plans)
    }

    private fun preserve(previous: ScreenState<OperationsSnapshot>, message: String): ScreenState<OperationsSnapshot> {
        val prior = when (previous) {
            is ScreenState.Ready -> previous.value
            is ScreenState.Stale -> previous.value
            else -> null
        }
        return if (prior == null) {
            if (message.contains("offline", ignoreCase = true)) ScreenState.Offline(message) else ScreenState.Failed(message)
        } else {
            ScreenState.Stale(prior, message)
        }
    }

    fun report(): HealthReport? {
        val state = operations.value
        return when (state) {
            is ScreenState.Ready -> HealthClassifier.fromSnapshot(state.value)
            is ScreenState.Stale -> HealthClassifier.fromSnapshot(state.value)
            is ScreenState.Failed -> HealthClassifier.unreachable(state.message.contains("timeout", ignoreCase = true))
            is ScreenState.Offline -> HealthClassifier.unreachable(false)
            else -> null
        }
    }

    fun saveConnection(baseUrl: String, token: String) {
        viewModelScope.launch {
            try {
                repository.saveBaseUrl(baseUrl)
                if (token.isBlank()) credentials.clearToken() else credentials.saveToken(token)
                val result = repository.testConnection(baseUrl)
                notice.value = result.message
                refresh()
            } catch (error: Exception) {
                notice.value = error.message ?: "The connection was not saved."
            }
        }
    }

    fun runDiagnostics() {
        viewModelScope.launch {
            val report = repository.diagnose()
            val fresh = DiagnosticCenter.newIncidents(repository.incidents(), report.incidentDrafts, System.currentTimeMillis())
            repository.addIncidents(fresh)
            diagnostic.value = report
            incidents.value = repository.incidents()
        }
    }

    fun savedToken(): String = credentials.readToken().orEmpty()

    companion object {
        fun factory(
            repository: DashboardRepository,
            credentials: SecureCredentialStore,
            reminders: (List<ReminderPlan>) -> String,
            updates: AndroidUpdateCoordinator,
        ) = object : ViewModelProvider.Factory {
            @Suppress("UNCHECKED_CAST")
            override fun <T : ViewModel> create(modelClass: Class<T>): T = TradexaViewModel(repository, credentials, reminders, updates) as T
        }
    }
}
