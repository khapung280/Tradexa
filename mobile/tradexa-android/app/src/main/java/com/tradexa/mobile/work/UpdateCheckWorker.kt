package com.tradexa.mobile.work

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.tradexa.mobile.TradexaApp
import com.tradexa.mobile.domain.update.BackgroundUpdatePolicy
import com.tradexa.mobile.fcm.NotificationPresenter
import com.tradexa.mobile.fcm.WatchdogNotice
import kotlinx.coroutines.flow.first
import java.util.concurrent.TimeUnit

class UpdateCheckWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val app = applicationContext as? TradexaApp ?: return Result.success()
        val settings = app.graph.settings
        val saved = settings.settings.first()
        if (!saved.updateChecksEnabled) return Result.success()
        val report = app.graph.updates.check(saved.updateChannel)
        val plan = BackgroundUpdatePolicy.plan(true, report, settings.notifiedUpdates())
        val manifest = report.manifest
        if (plan.notify && !plan.download && manifest != null) {
            NotificationPresenter(applicationContext).show(
                WatchdogNotice(
                    kind = "update-available-${manifest.versionCode}",
                    severity = "INFORMATION",
                    title = "Tradexa update available",
                    body = "Version ${manifest.versionName} is available.",
                    observed = manifest.versionName,
                    explanation = manifest.releaseNotes,
                    nextAction = "Open Tradexa and review the update. Nothing is installed automatically.",
                    atMs = System.currentTimeMillis().toString(),
                    timeframe = null,
                    localCheck = true,
                ),
            )
            settings.rememberUpdateNotification(manifest.versionCode)
        }
        return Result.success()
    }

    companion object {
        fun schedule(context: Context) {
            val request = PeriodicWorkRequestBuilder<UpdateCheckWorker>(12, TimeUnit.HOURS)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork("tradexa-update-check", ExistingPeriodicWorkPolicy.KEEP, request)
        }
    }
}
