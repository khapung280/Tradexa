package com.tradexa.mobile.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import android.Manifest
import android.os.Build
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.tradexa.mobile.BuildConfig
import com.tradexa.mobile.data.settings.AppSettings
import com.tradexa.mobile.domain.CandleClock
import com.tradexa.mobile.domain.CandlePanel
import com.tradexa.mobile.domain.CandleProgress
import com.tradexa.mobile.domain.HealthClassifier
import com.tradexa.mobile.domain.HealthReport
import com.tradexa.mobile.domain.OperationsSnapshot
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import com.tradexa.mobile.domain.ResumeContract
import com.tradexa.mobile.domain.DiagnosticExport
import com.tradexa.mobile.domain.DiagnosticReport
import com.tradexa.mobile.domain.SignalOutcome
import com.tradexa.mobile.domain.StoredIncident
import com.tradexa.mobile.domain.ScreenState
import com.tradexa.mobile.fcm.FcmStatus
import kotlinx.coroutines.delay
import java.text.DateFormat
import java.util.Date

@Composable
fun SetupScreen(settings: AppSettings, savedToken: String, notice: String, onSave: (String, String) -> Unit) {
    var url by rememberSaveable(settings.baseUrl) { mutableStateOf(settings.baseUrl) }
    var token by rememberSaveable(savedToken) { mutableStateOf(savedToken) }
    Page {
        Text("Secure setup", style = MaterialTheme.typography.headlineSmall)
        Text("Tailscale stays in the Tailscale app. This screen stores only the dashboard URL and bearer token.", color = TradexaMuted)
        OutlinedTextField(url, { url = it }, label = { Text("Tradexa base URL") }, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(token, { token = it }, label = { Text("Dashboard bearer token") }, visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth())
        Button(onClick = { onSave(url, token) }) { Text("Test connection and save") }
        if (notice.isNotBlank()) Text(notice)
        Text(syncText(settings), color = TradexaMuted)
    }
}

@Composable
fun HomeScreen(state: ScreenState<OperationsSnapshot>, refreshedAt: Long?, onOpen: (String) -> Unit, onRefresh: () -> Unit, onDiagnose: () -> Unit, onSignals: () -> Unit) {
    Page {
        Text("Home", style = MaterialTheme.typography.headlineSmall)
        Text(refreshLine(state, refreshedAt), color = TradexaMuted)
        val report = reportFor(state)
        if (report != null) {
            InfoCard("Overall health", report.overall.name)
            EvidenceRow(report)
            report.cards.take(4).forEach { card ->
                Button(onClick = { onOpen(card.id) }, modifier = Modifier.fillMaxWidth()) { Text("${card.title}: ${card.state.name}") }
            }
        }
        StateBody(state) { snapshot ->
            InfoCard("Latest heartbeat", snapshot.heartbeatAt ?: "UNAVAILABLE")
            InfoCard("H1", progressLine(snapshot.hourly))
            InfoCard("H4", progressLine(snapshot.fourHour))
            InfoCard("Latest accepted candle", snapshot.hourly.lastAcceptedAtUtc ?: snapshot.fourHour.lastAcceptedAtUtc ?: "UNAVAILABLE")
        }
        Button(onClick = onRefresh) { Text("Refresh") }
        Button(onClick = onDiagnose) { Text("RUN SYSTEM DIAGNOSTICS") }
        Button(onClick = onSignals) { Text("Signal alerts") }
    }
}

@Composable
fun HealthScreen(state: ScreenState<OperationsSnapshot>, onOpen: (String) -> Unit) {
    Page {
        Text("System health", style = MaterialTheme.typography.headlineSmall)
        val report = reportFor(state)
        if (report == null) {
            StateBody(state) { }
        } else {
            if (state is ScreenState.Stale) Text("Showing the last successful read. ${state.message}", color = TradexaWarning)
            report.cards.forEach { card ->
                Button(onClick = { onOpen(card.id) }, modifier = Modifier.fillMaxWidth()) { Text("${card.title}: ${card.state.name}") }
            }
        }
    }
}

@Composable
fun HealthDetailScreen(id: String, state: ScreenState<OperationsSnapshot>) {
    Page {
        val report = reportFor(state)
        val card = report?.cards?.firstOrNull { it.id == id }
        Text(card?.title ?: "Health detail", style = MaterialTheme.typography.headlineSmall)
        if (card == null) {
            Text("No health evidence is available.", color = TradexaMuted)
        } else {
            InfoCard("State", card.state.name)
            InfoCard("Evidence", card.evidence)
            StateBody(state) { snapshot ->
                InfoCard("Run", snapshot.runId ?: "UNAVAILABLE")
                InfoCard("Recovery decision", snapshot.recoveryDecision ?: "none")
                InfoCard("Server time", snapshot.generatedAtMs?.toString() ?: "UNAVAILABLE")
            }
        }
    }
}

@Composable
fun CandlesScreen(
    state: ScreenState<OperationsSnapshot>,
    settings: AppSettings,
    reminderMessage: String,
    refreshedAt: Long?,
    onReminder: (Boolean?, Boolean?, Int?) -> Unit,
) {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) {
        while (true) {
            now = System.currentTimeMillis()
            delay(1_000)
        }
    }
    val clock = CandleClock.formatNepalClock(now)
    Page {
        Text("Candle progress", style = MaterialTheme.typography.headlineSmall)
        if (state is ScreenState.Stale) {
            Text("This countdown uses a cached schedule. ${state.message}", color = TradexaWarning)
        }
        InfoCard("Last synchronization", refreshedAt?.let(CandleClock::formatNepal) ?: "Not synchronized")
        InfoCard("Data freshness", CandleClock.freshness(state is ScreenState.Stale, refreshedAt))
        InfoCard("Nepal Time", "${clock.first}\n${clock.second}")
        InfoCard("UTC", CandleClock.formatUtc(now))
        StateBody(state) { snapshot ->
            val running = snapshot.collectorProcess == "alive"
            ProgressPanel(CandleClock.panel("H1", snapshot.hourly, CandleClock.H1_MS, now, running))
            ProgressPanel(CandleClock.panel("H4", snapshot.fourHour, CandleClock.H4_MS, now, running))
            Text("Archived candles stay out of the active warmup count. A countdown is an expected close, not a collected candle.", color = TradexaMuted)
            Text("WorkManager only refreshes the saved schedule. Exact reminders use AlarmManager after the exact-alarm permission is granted.", color = TradexaMuted)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Checkbox(settings.remindH1, { onReminder(it, null, null) })
                Text("H1 reminder", color = TradexaText)
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Checkbox(settings.remindH4, { onReminder(null, it, null) })
                Text("H4 reminder", color = TradexaText)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf(5, 10, 15).forEach { minutes ->
                    Button(onClick = { onReminder(null, null, minutes) }) { Text("$minutes min") }
                }
            }
            Text("Lead time ${settings.leadMinutes} minutes. $reminderMessage", color = TradexaMuted)
        }
    }
}

@Composable
fun CollectorScreen(
    state: ScreenState<OperationsSnapshot>,
    events: List<com.tradexa.mobile.data.local.EventEntity>,
    resumeMessage: String,
    tokenSaved: Boolean,
    onResume: (String) -> Unit,
) {
    var confirm by rememberSaveable { mutableStateOf(false) }
    var typedToken by remember { mutableStateOf("") }
    Page {
        Text("Collector operations", style = MaterialTheme.typography.headlineSmall)
        Text("A resume asks the scheduled supervisor to check the DEMO collector. This phone does not start Java, spawn a collector, or open a broker session.", color = TradexaMuted)
        StateBody(state) { snapshot ->
            val current = state is ScreenState.Ready
            InfoCard("Collector", snapshot.collectorProcess)
            InfoCard("Java adapter", snapshot.brokerProcess)
            InfoCard("Supervisor", "${snapshot.supervisorProcess}. Task ${snapshot.supervisorTaskState}.")
            InfoCard("Run ID", snapshot.runId ?: "UNAVAILABLE")
            InfoCard("Last heartbeat", snapshot.heartbeatAt ?: "UNAVAILABLE")
            InfoCard("Recovery", snapshot.recoveryState ?: "UNAVAILABLE")
            InfoCard("Active H1 epoch", snapshot.hourly.epochId ?: "UNAVAILABLE")
            InfoCard("Active H4 epoch", snapshot.fourHour.epochId ?: "UNAVAILABLE")
            Text("Resume request", color = TradexaText, style = MaterialTheme.typography.titleMedium)
            val pending = snapshot.resume?.state == "pending" || snapshot.recoveryState == "WAITING_FOR_SUPERVISOR"
            if (pending) Text(ResumeContract.WAITING, color = TradexaWarning)
            InfoCard("Request ID", snapshot.resume?.requestId ?: "none")
            InfoCard("Request time", snapshot.resume?.requestedAt ?: "none")
            InfoCard("Supervisor decision", snapshot.resume?.decision ?: "none")
            InfoCard("Refusal reason", snapshot.recoveryDisabledReason ?: snapshot.resume?.decision ?: "none")
            InfoCard("New run ID", snapshot.resume?.resultRunId ?: "not verified")
            Text("A new active epoch is shown only when the supervisor records one. Archived epochs stay archived. Stopping collection can interrupt the active H1 and H4 epochs.", color = TradexaMuted)
            if (ResumeContract.recoveryVerified(snapshot)) {
                Text("Recovery is verified by a live collector, a connected DEMO session, and a current heartbeat.", color = TradexaBuy)
            } else {
                Text("Collector recovery is not yet confirmed.", color = TradexaWarning)
            }
            val enabled = ResumeContract.canSubmit(snapshot, current, tokenSaved)
            if (!enabled) Text(snapshot.recoveryDisabledReason ?: if (tokenSaved) "Resume is unavailable on this read." else "Save the dashboard token before requesting a resume.", color = TradexaWarning)
            Button(onClick = { confirm = true }, enabled = enabled) { Text("RESUME COLLECTOR") }
            if (confirm) {
                Text("Confirm resume. Collector ${snapshot.collectorProcess}. Java ${snapshot.brokerProcess}. Supervisor ${snapshot.supervisorProcess}. Run ${snapshot.runId ?: "none"}. Heartbeat ${snapshot.heartbeatAt ?: "none"}. Orders stay off.", color = TradexaText)
                OutlinedTextField(typedToken, { typedToken = it }, label = { Text("Dashboard token") }, visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth())
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = { onResume(typedToken); typedToken = ""; confirm = false }) { Text("Submit request") }
                    Button(onClick = { typedToken = ""; confirm = false }) { Text("Cancel") }
                }
            }
            if (resumeMessage.isNotBlank()) Text(resumeMessage, color = TradexaText)
            Text("Graceful stop", color = TradexaText, style = MaterialTheme.typography.titleMedium)
            Button(onClick = {}, enabled = ResumeContract.stopSupported()) { Text("GRACEFUL STOP") }
            Text(ResumeContract.STOP_UNAVAILABLE, color = TradexaMuted)
            Text("Recent phone operations", color = TradexaText, style = MaterialTheme.typography.titleMedium)
            val resumeEvents = events.filter { it.category == "resume" }
            if (resumeEvents.isEmpty()) Text("No resume response has been recorded on this phone.", color = TradexaMuted)
            resumeEvents.take(8).forEach { event ->
                InfoCard(if (event.message == ResumeContract.WAITING) "Pending" else "Operation", "${DateFormat.getDateTimeInstance().format(Date(event.recordedAtEpochMs))}\n${event.message}")
            }
        }
    }
}

@Composable
fun AlertsScreen(events: List<com.tradexa.mobile.data.local.EventEntity>, settings: AppSettings, openedAlert: String, onAlerts: (Boolean?, Boolean?, Boolean?, Boolean?) -> Unit) {
    val context = LocalContext.current
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }
    Page {
        Text("Alerts", style = MaterialTheme.typography.headlineSmall)
        InfoCard("Push", FcmStatus.message())
        if (openedAlert.isNotBlank()) InfoCard("Opened notification", openedAlert)
        if (Build.VERSION.SDK_INT >= 33) {
            Button(onClick = { permission.launch(Manifest.permission.POST_NOTIFICATIONS) }) { Text("Allow notifications") }
        }
        AlertToggle("Critical", settings.notifyCritical) { onAlerts(it, null, null, null) }
        AlertToggle("Warning", settings.notifyWarning) { onAlerts(null, it, null, null) }
        AlertToggle("Success", settings.notifySuccess) { onAlerts(null, null, it, null) }
        AlertToggle("Information", settings.notifyInformation) { onAlerts(null, null, null, it) }
        Button(onClick = { com.tradexa.mobile.fcm.NotificationPresenter(context).showLocalTest() }) { Text("Send local test notification") }
        Text("The local test is created on this phone. It is not a Firebase delivery. While push is NOT_CONFIGURED, a closed app can only use the 15-minute dashboard check when the laptop is reachable.", color = TradexaMuted)
        if (events.isEmpty()) Text("No local alert history yet.", color = TradexaMuted)
        events.forEach { event ->
            InfoCard(event.category, "${DateFormat.getDateTimeInstance().format(Date(event.recordedAtEpochMs))}\n${event.message}")
        }
    }
}

@Composable
private fun AlertToggle(label: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Checkbox(checked, onChange)
        Text(label, color = TradexaText)
    }
}

@Composable
fun DiagnosticsScreen(report: DiagnosticReport?, incidents: List<StoredIncident>, notice: String, onRun: () -> Unit) {
    val clipboard = LocalClipboardManager.current
    var copied by remember { mutableStateOf(notice) }
    Page {
        Text("Diagnostics", style = MaterialTheme.typography.headlineSmall)
        Text("This report is read from GET /api/operations. It does not run commands, stop processes, or upload a bundle.", color = TradexaMuted)
        Button(onClick = onRun) { Text("RUN SYSTEM DIAGNOSTICS") }
        if (copied.isNotBlank()) Text(copied, color = TradexaMuted)
        if (report == null) {
            Text("No diagnostic report yet.", color = TradexaMuted)
        } else {
            Text(if (report.offline) "Offline read. Current status was not invented." else "Current status from the latest operations read.", color = if (report.offline) TradexaWarning else TradexaMuted)
            report.findings.forEach { finding ->
                InfoCard(
                    "${finding.component} ${finding.level.name}",
                    "${finding.happened}\nWhen: ${finding.at ?: "not returned"}\nVerified: ${finding.verified}\nPossible cause: ${finding.possibleCause}\nNext check: ${finding.nextCheck}\nRecovery possible: ${finding.recoveryPossible ?: "not confirmed"}. Maintenance: ${finding.maintenanceRequired ?: "not confirmed"}. Approval: ${finding.approvalRequired ?: "not confirmed"}.",
                )
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = { clipboard.setText(AnnotatedString(DiagnosticExport.text(report, incidents))); copied = "Summary copied on this phone. Nothing was uploaded." }) { Text("Copy summary") }
                Button(onClick = { clipboard.setText(AnnotatedString(DiagnosticExport.json(report, incidents))); copied = "Sanitized JSON copied on this phone. Nothing was uploaded." }) { Text("Export JSON") }
                Button(onClick = { clipboard.setText(AnnotatedString(DiagnosticExport.text(report, incidents))); copied = "Sanitized text copied on this phone. Nothing was uploaded." }) { Text("Export text") }
            }
        }
        Text("Incident history", style = MaterialTheme.typography.titleMedium, color = TradexaText)
        Text("Stored incidents stay separate from the current findings above.", color = TradexaMuted)
        if (incidents.isEmpty()) Text("No incidents stored on this phone.", color = TradexaMuted)
        incidents.forEach { incident ->
            InfoCard(incident.kind, "${incident.component}\n${incident.summary}\nRecorded ${incident.recordedAtMs}")
        }
    }
}

@Composable
fun SignalScreen(outcome: SignalOutcome?, history: List<String>, alertsEnabled: Boolean, onAlerts: (Boolean) -> Unit) {
    Page {
        Text("Signal alerts", style = MaterialTheme.typography.headlineSmall)
        Text("Signals come from GET /api/demo-signal. This screen does not calculate a BUY or SELL and does not submit an order.", color = TradexaMuted)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Checkbox(alertsEnabled, onAlerts)
            Text("Signal alerts", color = TradexaText)
        }
        if (outcome == null) {
            Text("No signal payload has been read yet.", color = TradexaMuted)
        } else {
            Text(outcome.reason, color = if (outcome.notify) TradexaBuy else TradexaMuted)
            Text("Push ${outcome.delivery}. Sent ${if (outcome.sent) "yes" else "no"}.", color = TradexaMuted)
            val card = outcome.card
            if (card == null) {
                Text("No confirmed signal card.", color = TradexaWarning)
            } else {
                InfoCard(card.direction, "${card.symbol}\nCreated ${card.createdAt}\nAgreement ${card.agreement}\nH1 epoch ${card.h1EpochId}\nH4 epoch ${card.h4EpochId}\nH1 ${card.h1OpenUtc} to ${card.h1CloseUtc}\nH4 ${card.h4OpenUtc} to ${card.h4CloseUtc}\nEvent ${card.eventId}\nValidation ${card.validation}\n${card.decisions}")
                if (outcome.pushTitle != null) InfoCard("Push text", "${outcome.pushTitle}\n${outcome.pushBody}")
            }
        }
        Text("Notification history", color = TradexaText, style = MaterialTheme.typography.titleMedium)
        if (history.isEmpty()) Text("No signal notifications have been recorded on this phone.", color = TradexaMuted)
        history.forEach { line ->
            val parts = line.split("\u001f")
            InfoCard(parts.getOrElse(1) { "signal" }, "Event ${parts.getOrElse(0) { "unknown" }}\nCreated ${parts.getOrElse(2) { "not returned" }}\nDelivery ${parts.getOrElse(3) { "not returned" }}")
        }
        Text("Orders, authorization, execution, manual demo execution, and live trading stay off.", color = TradexaMuted)
    }
}

@Composable
fun UpdatesScreen(
    settings: AppSettings,
    state: UpdateScreenState,
    permissionGranted: Boolean,
    onPreference: (Boolean?, Boolean?, String?) -> Unit,
    onOpen: () -> Unit,
    onCheck: () -> Unit,
    onDownload: () -> Unit,
    onInstall: () -> Unit,
) {
    val context = LocalContext.current
    LaunchedEffect(Unit) { onOpen() }
    val trustedNotes = state.phase == "UPDATE_AVAILABLE" || state.phase == "UP_TO_DATE" || state.phase == "DOWNLOADING" || state.phase == "UPDATE_VERIFIED" || state.phase == "AWAITING_ANDROID" || state.phase == "INSTALLATION_RESULT"
    Page {
        Text("APP UPDATES", style = MaterialTheme.typography.headlineSmall)
        InfoCard("Installed version", "${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})")
        InfoCard("Latest available version", if (trustedNotes && state.versionName != null) "${state.versionName} (${state.versionCode})" else "Not verified")
        InfoCard("Status", state.phase)
        InfoCard("Last update check", state.detail)
        InfoCard("Release channel", settings.updateChannel)
        InfoCard("Update source", com.tradexa.mobile.domain.update.updateSourceStatus(settings.updateManifestUrl.ifBlank { BuildConfig.UPDATE_MANIFEST_URL }, BuildConfig.UPDATE_MANIFEST_PUBLIC_KEY))
        Row(verticalAlignment = Alignment.CenterVertically) {
            Checkbox(settings.updateChecksEnabled, { onPreference(it, null, null) })
            Text("Automatic update checking", color = TradexaText)
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Checkbox(settings.updateWifiOnly, { onPreference(null, it, null) })
            Text("Download on Wi-Fi only", color = TradexaText)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = { onPreference(null, null, "STABLE") }) { Text("STABLE") }
            Button(onClick = { onPreference(null, null, "BETA") }) { Text("BETA") }
        }
        Button(onClick = onCheck, enabled = state.phase != "CHECKING_FOR_UPDATES" && state.phase != "DOWNLOADING") { Text("Check for updates") }
        if (state.phase == "UPDATE_AVAILABLE") Button(onClick = onDownload) { Text("Download APK") }
        if (state.phase == "UPDATE_VERIFIED" && permissionGranted) Button(onClick = onInstall) { Text("Install update") }
        if (state.phase == "UPDATE_VERIFIED" && !permissionGranted) {
            Button(onClick = {
                context.startActivity(android.content.Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES).setData(android.net.Uri.parse("package:${context.packageName}")).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
            }) { Text("Allow Android installs") }
        }
        InfoCard("Release notes", if (trustedNotes && !state.notes.isNullOrBlank()) state.notes else "Release notes appear after the manifest signature is verified.")
        if (state.total > 0) {
            LinearProgressIndicator(progress = { (state.downloaded.toFloat() / state.total.toFloat()).coerceIn(0f, 1f) }, modifier = Modifier.fillMaxWidth())
        }
        InfoCard("Download progress", if (state.total > 0) "${state.downloaded} of ${state.total} bytes" else "Not started")
        InfoCard("APK verification", if (state.phase == "UPDATE_VERIFIED" || state.phase == "AWAITING_ANDROID" || state.installDetail.contains("confirmed")) state.detail else "Not verified")
        InfoCard("Installation status", state.installDetail)
        InfoCard("Update history", if (state.history.isEmpty()) "No update has been recorded on this phone." else state.history.joinToString("\n"))
        Text("An in-place update keeps the dashboard URL, encrypted token, settings, and local database. Android still asks you to approve the package installer. This phone cannot install silently.", color = TradexaMuted)
    }
}

@Composable
fun SettingsScreen(onOpenSetup: () -> Unit, onRefreshSeconds: (Int) -> Unit, onAgent: () -> Unit = {}, onUpdates: () -> Unit) {
    Page {
        Text("Settings", style = MaterialTheme.typography.headlineSmall)
        InfoCard("Version", "${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE}) ${BuildConfig.BUILD_LABEL}")
        Button(onClick = onAgent) { Text("Agent controller") }
        Text("Foreground refresh", color = TradexaMuted)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf(15, 30, 60).forEach { seconds ->
                Button(onClick = { onRefreshSeconds(seconds) }) { Text("${seconds}s") }
            }
        }
        InfoCard("Notifications", FcmStatus.message())
        Button(onClick = onUpdates) { Text("APP UPDATES") }
        Button(onClick = onOpenSetup) { Text("Connection setup") }
        Text("DEMO planning and testing only. Orders stay off.", color = TradexaMuted)
    }
}

@Composable
private fun Page(content: @Composable () -> Unit) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
        content = { content() },
    )
}

@Composable
private fun <T> StateBody(state: ScreenState<T>, ready: @Composable (T) -> Unit) {
    when (state) {
        ScreenState.Loading -> Text("Loading recorded dashboard data…", color = TradexaMuted)
        ScreenState.Empty -> Text("No dashboard URL is saved. Open Settings and test a connection.", color = TradexaMuted)
        is ScreenState.Failed -> Text(state.message, color = TradexaSell)
        is ScreenState.Offline -> Text(state.message, color = TradexaWarning)
        is ScreenState.Ready -> ready(state.value)
        is ScreenState.Stale -> {
            Text("Showing the last successful read. ${state.message}", color = TradexaWarning)
            ready(state.value)
        }
    }
}

@Composable
private fun InfoCard(title: String, value: String) {
    Card(colors = CardDefaults.cardColors(containerColor = TradexaCard), modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(title, color = TradexaMuted, style = MaterialTheme.typography.labelLarge)
            Text(value, color = TradexaText)
        }
    }
}

@Composable
private fun ProgressPanel(panel: CandlePanel) {
    val active = panel.active
    val required = panel.required
    val fraction = if (active == null || required == null || required <= 0) 0f else (active.toFloat() / required).coerceIn(0f, 1f)
    Card(colors = CardDefaults.cardColors(containerColor = TradexaCard), modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(panel.label, color = TradexaText, style = MaterialTheme.typography.titleMedium)
            CandleClock.displayLines(active, panel.stored, panel.archived, required).forEach { line ->
                Text(line, color = TradexaText)
            }
            LinearProgressIndicator(progress = { fraction }, modifier = Modifier.fillMaxWidth())
            Text("Active epoch ${panel.epochId ?: "UNAVAILABLE"}", color = TradexaText)
            Text("Continuity ${panel.continuity ?: "UNAVAILABLE"}", color = TradexaText)
            Text("Current open ${panel.schedule?.let { CandleClock.formatNepal(it.currentOpenMs) } ?: "SCHEDULE UNAVAILABLE"}", color = TradexaText)
            Text("Expected close ${panel.expectedCloseMs?.let(CandleClock::formatNepal) ?: "SCHEDULE UNAVAILABLE"}", color = TradexaText)
            Text("Countdown ${panel.schedule?.let { CandleClock.formatCountdown(it.closeInMs) } ?: "SCHEDULE UNAVAILABLE"}", color = TradexaText)
            Text("Next open ${panel.schedule?.let { CandleClock.formatNepal(it.nextOpenMs) } ?: "SCHEDULE UNAVAILABLE"}", color = TradexaText)
            Text("Latest accepted candle ${panel.acceptedAtMs?.let(CandleClock::formatNepal) ?: "UNAVAILABLE"}", color = TradexaText)
            Text("Persistence confirmation is not a separate API field. The acceptance time is the stored record time.", color = TradexaMuted)
            Text(panel.collectionLine, color = if (panel.collectionLine == "WAITING FOR COLLECTOR" || panel.collectionLine == "SCHEDULE UNAVAILABLE") TradexaWarning else TradexaMuted)
            Text(panel.scheduleLine, color = TradexaMuted)
        }
    }
}

@Composable
fun SectionTitle(title: String, padding: PaddingValues) {
    Row(Modifier.padding(padding)) { Text(title) }
}

private fun progressLine(candle: CandleProgress): String = CandleClock.displayLines(candle.active, candle.stored, candle.archived, candle.required).joinToString("\n")

private fun reportFor(state: ScreenState<OperationsSnapshot>): HealthReport? = when (state) {
    is ScreenState.Ready -> HealthClassifier.fromSnapshot(state.value)
    is ScreenState.Stale -> HealthClassifier.fromSnapshot(state.value)
    is ScreenState.Failed -> HealthClassifier.unreachable(state.message.contains("timeout", ignoreCase = true))
    is ScreenState.Offline -> HealthClassifier.unreachable(false)
    else -> null
}

private fun refreshLine(state: ScreenState<OperationsSnapshot>, refreshedAt: Long?): String {
    val server = when (state) {
        is ScreenState.Ready -> state.value.generatedAtMs
        is ScreenState.Stale -> state.value.generatedAtMs
        else -> null
    }
    val local = refreshedAt?.let { DateFormat.getTimeInstance().format(Date(it)) } ?: "not yet"
    return "Last phone refresh $local. Server timestamp ${server ?: "UNAVAILABLE"}."
}

@Composable
private fun EvidenceRow(report: HealthReport) {
    Text(
        "Process ${yes(report.processRunning)}. Broker ${yes(report.brokerConnected)}. Heartbeat ${yes(report.heartbeatHealthy)}. Collection ${yes(report.collectionActive)}. Continuity ${yes(report.continuityValid)}.",
        color = TradexaMuted,
    )
}

private fun yes(value: Boolean): String = if (value) "yes" else "no"

private fun syncText(settings: AppSettings): String {
    val whenText = settings.lastSuccessEpochMs?.let { DateFormat.getDateTimeInstance().format(Date(it)) } ?: "none"
    return "Last successful synchronization: $whenText. Status: ${settings.lastMessage.ifBlank { "not tested" }}."
}
