package com.tradexa.mobile.update

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import android.provider.Settings
import com.tradexa.mobile.domain.update.AndroidPackageInstaller
import com.tradexa.mobile.domain.update.InstallOutcome
import java.io.File

class UpdateInstallReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        val message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE).orEmpty()
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putInt(STATUS, status).putString(MESSAGE, message).apply()
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            val confirmation = if (Build.VERSION.SDK_INT >= 33) {
                intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
            } else {
                @Suppress("DEPRECATION")
                intent.getParcelableExtra(Intent.EXTRA_INTENT)
            }
            confirmation?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            if (confirmation != null) context.startActivity(confirmation)
        }
    }

    companion object {
        const val PREFS = "tradexa_update_status"
        const val STATUS = "status"
        const val MESSAGE = "message"
    }
}

class TradexaPackageInstaller(private val context: Context) {
    fun permissionGranted(): Boolean = if (Build.VERSION.SDK_INT >= 26) context.packageManager.canRequestPackageInstalls() else true

    fun permissionSettingsIntent(): Intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES).setData(android.net.Uri.parse("package:${context.packageName}"))

    fun currentOutcome(): InstallOutcome? {
        val prefs = context.getSharedPreferences(UpdateInstallReceiver.PREFS, Context.MODE_PRIVATE)
        if (!prefs.contains(UpdateInstallReceiver.STATUS)) return null
        return AndroidPackageInstaller.outcome(permissionGranted(), prefs.getInt(UpdateInstallReceiver.STATUS, AndroidPackageInstaller.STATUS_FAILURE))
    }

    fun installVerified(apk: File, verified: Boolean): InstallOutcome {
        if (!verified || !apk.isFile) return InstallOutcome.FAILED
        if (!permissionGranted()) return InstallOutcome.PERMISSION_DENIED
        val installer = context.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        val sessionId = installer.createSession(params)
        installer.openSession(sessionId).use { session ->
            apk.inputStream().use { input ->
                session.openWrite("tradexa.apk", 0, apk.length()).use { output ->
                    input.copyTo(output)
                    session.fsync(output)
                }
            }
            val callback = PendingIntent.getBroadcast(
                context,
                sessionId,
                Intent(context, UpdateInstallReceiver::class.java),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
            )
            session.commit(callback.intentSender)
        }
        return InstallOutcome.PENDING_USER_ACTION
    }
}
