package com.tradexa.mobile.work

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.tradexa.mobile.TradexaApp
import com.tradexa.mobile.data.settings.AppSettings
import com.tradexa.mobile.domain.AlertObservation
import com.tradexa.mobile.domain.AlertPolicy
import com.tradexa.mobile.domain.CandleClock
import com.tradexa.mobile.domain.OperationsSnapshot
import com.tradexa.mobile.domain.ScreenState
import com.tradexa.mobile.fcm.FcmStatus
import com.tradexa.mobile.fcm.NotificationPresenter
import com.tradexa.mobile.fcm.WatchdogMessage
import kotlinx.coroutines.flow.first
import java.util.concurrent.TimeUnit

class SyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val graph = (applicationContext as TradexaApp).graph
        val state = graph.repository.refresh()
        val snapshot = when (state) {
            is ScreenState.Ready -> state.value
            is ScreenState.Stale -> state.value
            else -> null
        }
        if (snapshot != null) {
            val saved = graph.repository.settingsFlow.first()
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
            graph.reminders.apply(CandleClock.reminders(panels, saved.leadMinutes, enabled, state is ScreenState.Stale, now))
            if (!FcmStatus.configured()) {
                val memory = AlertPolicy.decode(graph.repository.alertMemory())
                val evaluated = AlertPolicy.evaluate(memory, observationFrom(snapshot, now))
                graph.repository.saveAlertMemory(AlertPolicy.encode(evaluated.first))
                val presenter = NotificationPresenter(applicationContext)
                evaluated.second.filter { allowed(saved, it.severity) }.forEach { presenter.show(WatchdogMessage.local(it)) }
            }
        }
        return when (state) {
            is ScreenState.Ready, is ScreenState.Stale, is ScreenState.Empty -> Result.success()
            is ScreenState.Offline -> Result.retry()
            is ScreenState.Failed -> Result.retry()
            ScreenState.Loading -> Result.retry()
        }
    }

    companion object {
        fun schedule(context: Context) {
            val request = PeriodicWorkRequestBuilder<SyncWorker>(15, TimeUnit.MINUTES)
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                "tradexa-sync",
                ExistingPeriodicWorkPolicy.KEEP,
                request,
            )
        }
    }
}

private fun observationFrom(snapshot: OperationsSnapshot, now: Long) = AlertObservation(
    nowMs = now,
    collectorProcess = snapshot.collectorProcess,
    brokerProcess = snapshot.brokerProcess,
    loggedConnection = if (snapshot.collectorProcess == "alive") snapshot.demoConnection else null,
    heartbeatAgeMs = snapshot.heartbeatAgeMs,
    collectionHealth = snapshot.collectionHealth,
    supervisorTaskRegistered = snapshot.supervisorTaskRegistered,
    supervisorTaskState = snapshot.supervisorTaskState,
    h1Continuity = snapshot.hourly.continuity,
    h4Continuity = snapshot.fourHour.continuity,
    recoveryState = snapshot.recoveryState,
    signalState = snapshot.signalState,
    acceptedCandleKey = listOfNotNull(snapshot.hourly.latestOpenUtc, snapshot.fourHour.latestOpenUtc).joinToString("|").ifBlank { null },
)

private fun allowed(settings: AppSettings, severity: String): Boolean = when (severity) {
    "CRITICAL" -> settings.notifyCritical
    "WARNING" -> settings.notifyWarning
    "SUCCESS" -> settings.notifySuccess
    else -> settings.notifyInformation
}
