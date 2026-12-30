package com.tradexa.mobile.fcm

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import com.tradexa.mobile.MainActivity

class NotificationPresenter(private val context: Context) {
    private val manager = context.getSystemService(NotificationManager::class.java)

    fun ensureChannels() {
        if (Build.VERSION.SDK_INT < 26) return
        listOf(
            Triple("tradexa-critical", "Tradexa critical", NotificationManager.IMPORTANCE_HIGH),
            Triple("tradexa-warning", "Tradexa warning", NotificationManager.IMPORTANCE_DEFAULT),
            Triple("tradexa-success", "Tradexa success", NotificationManager.IMPORTANCE_DEFAULT),
            Triple("tradexa-information", "Tradexa information", NotificationManager.IMPORTANCE_LOW),
        ).forEach { (id, name, importance) ->
            manager.createNotificationChannel(NotificationChannel(id, name, importance))
        }
    }

    fun show(notice: WatchdogNotice) {
        ensureChannels()
        val channel = when (notice.severity) {
            "CRITICAL" -> "tradexa-critical"
            "WARNING" -> "tradexa-warning"
            "SUCCESS" -> "tradexa-success"
            else -> "tradexa-information"
        }
        val open = PendingIntent.getActivity(
            context,
            notice.kind.hashCode(),
            Intent(context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                .putExtra(ALERT_EXTRA, "${notice.title}\n${notice.body}\n${notice.nextAction}"),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification = NotificationCompat.Builder(context, channel)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle(notice.title)
            .setContentText(notice.body)
            .setStyle(NotificationCompat.BigTextStyle().bigText("${notice.body}\n${notice.explanation}\n${notice.nextAction}"))
            .setContentIntent(open)
            .setAutoCancel(true)
            .build()
        manager.notify(notice.kind.hashCode(), notification)
    }

    fun showLocalTest() {
        show(WatchdogMessage.localTest())
    }

    companion object {
        const val ALERT_EXTRA = "tradexa_alert"
    }
}
