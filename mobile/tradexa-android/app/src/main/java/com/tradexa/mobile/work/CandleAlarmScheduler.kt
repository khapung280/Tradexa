package com.tradexa.mobile.work

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import com.tradexa.mobile.domain.ReminderPlan

class CandleReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val timeframe = intent.getStringExtra(TIMEFRAME) ?: return
        val lead = intent.getIntExtra(LEAD, 5)
        val cached = intent.getBooleanExtra(CACHED, false)
        val manager = context.getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26) {
            manager.createNotificationChannel(NotificationChannel(CHANNEL, "Candle schedule", NotificationManager.IMPORTANCE_DEFAULT))
        }
        val text = buildString {
            append("$timeframe candle is expected to close in $lead minutes. This is not a collected candle.")
            if (cached) append(" This reminder uses a cached schedule.")
        }
        val notification = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle("Tradexa candle schedule")
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .build()
        manager.notify(timeframe.hashCode(), notification)
    }

    companion object {
        const val CHANNEL = "tradexa-candle-schedule"
        const val TIMEFRAME = "timeframe"
        const val LEAD = "lead"
        const val CACHED = "cached"
    }
}

class CandleAlarmScheduler(private val context: Context) {
    private val alarmManager = context.getSystemService(AlarmManager::class.java)

    fun apply(plans: List<ReminderPlan>): String {
        listOf("H1", "H4").forEach { timeframe ->
            alarmManager.cancel(pending(timeframe, 5, false))
        }
        if (Build.VERSION.SDK_INT >= 31 && !alarmManager.canScheduleExactAlarms()) {
            return "Exact reminder permission is not granted. No reminder was scheduled."
        }
        plans.forEach { plan ->
            alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, plan.triggerAtMs, pending(plan.timeframe, plan.leadMinutes, plan.cached))
        }
        return if (plans.isEmpty()) "No upcoming reminder." else "Reminder set for ${plans.joinToString { it.timeframe }}."
    }

    private fun pending(timeframe: String, lead: Int, cached: Boolean): PendingIntent {
        val intent = Intent(context, CandleReminderReceiver::class.java)
            .putExtra(CandleReminderReceiver.TIMEFRAME, timeframe)
            .putExtra(CandleReminderReceiver.LEAD, lead)
            .putExtra(CandleReminderReceiver.CACHED, cached)
        return PendingIntent.getBroadcast(
            context,
            timeframe.hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }
}
