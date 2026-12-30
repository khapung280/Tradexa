package com.tradexa.mobile

import android.app.Application
import com.tradexa.mobile.data.DashboardRepository
import com.tradexa.mobile.data.local.TradexaDatabase
import com.tradexa.mobile.data.remote.DashboardClient
import com.tradexa.mobile.data.security.SecureCredentialStore
import com.tradexa.mobile.data.settings.SettingsStore
import com.tradexa.mobile.data.update.AndroidUpdateCoordinator
import com.tradexa.mobile.fcm.NotificationPresenter
import com.tradexa.mobile.work.CandleAlarmScheduler
import com.tradexa.mobile.work.SyncWorker
import com.tradexa.mobile.work.UpdateCheckWorker

class AppGraph(application: Application) {
    val credentials = SecureCredentialStore(application)
    val settings = SettingsStore(application)
    val reminders = CandleAlarmScheduler(application)
    val updates = AndroidUpdateCoordinator(application, settings)
    val repository = DashboardRepository(
        context = application,
        settings = settings,
        client = DashboardClient(),
        database = TradexaDatabase.create(application),
    )
}

class TradexaApp : Application() {
    lateinit var graph: AppGraph
        private set

    override fun onCreate() {
        super.onCreate()
        graph = AppGraph(this)
        NotificationPresenter(this).ensureChannels()
        SyncWorker.schedule(this)
        UpdateCheckWorker.schedule(this)
    }
}
