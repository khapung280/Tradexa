package com.tradexa.mobile.domain.update

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.security.KeyFactory
import java.security.MessageDigest
import java.security.PublicKey
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import java.util.Base64

const val UPDATE_SOURCE_NOT_CONFIGURED = "UPDATE_SOURCE_NOT_CONFIGURED"
const val UPDATE_SCHEMA_VERSION = 1
const val TRADEXA_PACKAGE = "com.tradexa.mobile"

@Serializable
data class UpdateManifest(
    val schemaVersion: Int,
    val packageName: String,
    val versionCode: Long,
    val versionName: String,
    val channel: String,
    val releaseNotes: String,
    val apkUrl: String,
    val apkSha256: String,
    val apkSizeBytes: Long,
    val signingCertificateSha256: String,
    val minimumSupportedVersionCode: Long,
    val publishedAtMs: Long,
    val expiresAtMs: Long,
    val mandatory: Boolean,
    val signature: String = "",
)

data class InstalledApp(val packageName: String, val versionCode: Long, val certificateSha256: String)

data class UpdateDecision(
    val sourceStatus: String,
    val available: Boolean,
    val reason: String,
    val manifest: UpdateManifest? = null,
)

data class DownloadedApk(val packageName: String?, val certificateSha256: String?, val versionCode: Long?, val bytes: ByteArray)

data class CheckedApk(
    val size: Long,
    val sha256: String,
    val packageName: String?,
    val certificateSha256: String?,
    val versionCode: Long?,
    val versionName: String? = null,
)

enum class InstallOutcome { PENDING_USER_ACTION, SUCCESS, CANCELLED, STORAGE, SIGNATURE_MISMATCH, DOWNGRADE, FAILED, PERMISSION_DENIED }

fun updateSourceStatus(url: String, publicKey: String): String {
    return if (url.startsWith("https://") && publicKey.isNotBlank()) "CONFIGURED" else UPDATE_SOURCE_NOT_CONFIGURED
}

object UpdateManifestParser {
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false }

    fun parse(body: String): UpdateManifest = json.decodeFromString(UpdateManifest.serializer(), body)

    fun canonical(manifest: UpdateManifest): String = listOf(
        "schemaVersion" to manifest.schemaVersion.toString(),
        "packageName" to manifest.packageName,
        "versionCode" to manifest.versionCode.toString(),
        "versionName" to manifest.versionName,
        "channel" to manifest.channel,
        "releaseNotes" to manifest.releaseNotes,
        "apkUrl" to manifest.apkUrl,
        "apkSha256" to manifest.apkSha256,
        "apkSizeBytes" to manifest.apkSizeBytes.toString(),
        "signingCertificateSha256" to manifest.signingCertificateSha256,
        "minimumSupportedVersionCode" to manifest.minimumSupportedVersionCode.toString(),
        "publishedAtMs" to manifest.publishedAtMs.toString(),
        "expiresAtMs" to manifest.expiresAtMs.toString(),
        "mandatory" to manifest.mandatory.toString(),
    ).joinToString("\n") { "${it.first}=${it.second}" }
}

object UpdateSignatureVerifier {
    fun verify(manifest: UpdateManifest, publicKey: PublicKey): Boolean {
        if (manifest.signature.isBlank()) return false
        return try {
            val signature = Signature.getInstance("SHA256withRSA")
            signature.initVerify(publicKey)
            signature.update(UpdateManifestParser.canonical(manifest).toByteArray())
            signature.verify(Base64.getDecoder().decode(manifest.signature))
        } catch (_: Exception) {
            false
        }
    }

    fun publicKey(spkiBase64: String): PublicKey = KeyFactory.getInstance("RSA").generatePublic(X509EncodedKeySpec(Base64.getDecoder().decode(spkiBase64)))
}

object UpdateChecker {
    fun evaluate(
        body: String?,
        installed: InstalledApp,
        nowMs: Long,
        selectedChannel: String,
        sourceConfigured: Boolean,
        publicKey: PublicKey?,
    ): UpdateDecision {
        if (!sourceConfigured || publicKey == null) return UpdateDecision(UPDATE_SOURCE_NOT_CONFIGURED, false, UPDATE_SOURCE_NOT_CONFIGURED)
        val manifest = try {
            body?.let(UpdateManifestParser::parse) ?: return UpdateDecision("CONFIGURED", false, "The update manifest was missing.")
        } catch (_: Exception) {
            return UpdateDecision("CONFIGURED", false, "The update manifest could not be read.")
        }
        val reason = rejection(manifest, installed, nowMs, selectedChannel, publicKey)
        return UpdateDecision("CONFIGURED", reason == null, reason ?: "NEW TRADEXA VERSION AVAILABLE", if (reason == null) manifest else null)
    }

    private fun rejection(manifest: UpdateManifest, installed: InstalledApp, nowMs: Long, selectedChannel: String, publicKey: PublicKey): String? = when {
        manifest.schemaVersion != UPDATE_SCHEMA_VERSION -> "Unsupported manifest schema."
        !UpdateSignatureVerifier.verify(manifest, publicKey) -> "Invalid manifest signature."
        nowMs >= manifest.expiresAtMs -> "Expired manifest."
        manifest.packageName != installed.packageName || manifest.packageName != TRADEXA_PACKAGE -> "Incorrect package ID."
        !manifest.signingCertificateSha256.equals(installed.certificateSha256, ignoreCase = true) -> "Signing certificate mismatch."
        manifest.channel != selectedChannel -> "This release is not on the selected channel."
        manifest.apkUrl.isBlank() || !manifest.apkUrl.startsWith("https://") -> "Insecure or missing APK URL."
        !manifest.apkSha256.matches(Regex("^[0-9a-fA-F]{64}$")) -> "Invalid checksum."
        installed.versionCode < manifest.minimumSupportedVersionCode -> "The installed version is below the minimum supported by this release."
        manifest.versionCode == installed.versionCode -> "Version code is equal to the installed version."
        manifest.versionCode < installed.versionCode -> "Version code is lower than the installed version."
        else -> null
    }
}

object ApkIntegrityVerifier {
    fun sha256(bytes: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    fun verify(manifest: UpdateManifest, apk: DownloadedApk): String? = verifyChecked(
        manifest,
        CheckedApk(apk.bytes.size.toLong(), sha256(apk.bytes), apk.packageName, apk.certificateSha256, apk.versionCode, manifest.versionName),
    )

    fun verifyChecked(manifest: UpdateManifest, apk: CheckedApk): String? = when {
        apk.size != manifest.apkSizeBytes -> "The APK size does not match the manifest."
        !apk.sha256.equals(manifest.apkSha256, ignoreCase = true) -> "Wrong APK checksum."
        apk.packageName != manifest.packageName -> "The APK package name does not match."
        apk.certificateSha256 == null || !apk.certificateSha256.equals(manifest.signingCertificateSha256, ignoreCase = true) -> "The APK signing certificate does not match."
        apk.versionCode != manifest.versionCode -> "The APK version code does not match."
        apk.versionName != null && apk.versionName != manifest.versionName -> "The APK version name does not match."
        else -> null
    }
}

object ApkDownloadManager {
    fun start(manifest: UpdateManifest, availableBytes: Long, wifiOnly: Boolean, onWifi: Boolean, interrupted: Boolean): String = when {
        !manifest.apkUrl.startsWith("https://") -> "Insecure download URL."
        wifiOnly && !onWifi -> "Waiting for Wi-Fi."
        availableBytes < manifest.apkSizeBytes -> "Insufficient storage."
        interrupted -> "Download interruption."
        else -> "DOWNLOADED"
    }
}

object AndroidPackageInstaller {
    const val STATUS_PENDING_USER_ACTION = -1
    const val STATUS_SUCCESS = 0
    const val STATUS_FAILURE = 1
    const val STATUS_FAILURE_ABORTED = 3
    const val STATUS_FAILURE_INVALID = 4
    const val STATUS_FAILURE_CONFLICT = 5
    const val STATUS_FAILURE_STORAGE = 6
    const val STATUS_FAILURE_INCOMPATIBLE = 7

    fun outcome(permissionGranted: Boolean, status: Int?): InstallOutcome = when {
        !permissionGranted -> InstallOutcome.PERMISSION_DENIED
        status == null -> InstallOutcome.PENDING_USER_ACTION
        status == STATUS_PENDING_USER_ACTION -> InstallOutcome.PENDING_USER_ACTION
        status == STATUS_SUCCESS -> InstallOutcome.SUCCESS
        status == STATUS_FAILURE_ABORTED -> InstallOutcome.CANCELLED
        status == STATUS_FAILURE_STORAGE -> InstallOutcome.STORAGE
        status == STATUS_FAILURE_CONFLICT -> InstallOutcome.SIGNATURE_MISMATCH
        status == STATUS_FAILURE_INCOMPATIBLE -> InstallOutcome.DOWNGRADE
        else -> InstallOutcome.FAILED
    }

    fun readyLabel(verified: Boolean, outcome: InstallOutcome?): String = when {
        outcome == InstallOutcome.SUCCESS -> "Android confirmed the installation."
        outcome == InstallOutcome.PENDING_USER_ACTION -> "Android is waiting for installation approval."
        verified -> "UPDATE VERIFIED — READY TO INSTALL"
        else -> "The APK is not ready to install."
    }
}

object UpdateNotificationManager {
    fun shouldNotify(versionCode: Long, kind: String, alreadySent: Set<String>): Boolean = "$kind:$versionCode" !in alreadySent
}

object UpdateHistoryRepository {
    fun record(existing: List<String>, versionCode: Long, outcome: String): List<String> {
        val line = "$versionCode $outcome"
        return if (existing.contains(line)) existing else listOf(line) + existing
    }
}

object DatabasePreservation {
    const val CURRENT_VERSION = 1

    fun plan(installedVersion: Int, targetVersion: Int = CURRENT_VERSION, migrations: Set<Pair<Int, Int>> = emptySet()): String = when {
        installedVersion == targetVersion -> "preserved"
        installedVersion > targetVersion -> "blocked: downgrade would keep the existing database"
        (installedVersion until targetVersion).any { it to it + 1 !in migrations } -> "blocked: unsupported migration, database preserved"
        else -> "migrated"
    }
}

object PreservedAppData {
    val keys = listOf(
        "base_url",
        "tradexa_secure",
        "remind_h1",
        "remind_h4",
        "notify_critical",
        "notify_warning",
        "notify_success",
        "notify_information",
        "signal_alerts",
        "seen_signals",
        "incident_log",
        "tradexa.db",
    )
    const val clearsDataOnUpdate = false
}
