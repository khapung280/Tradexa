package com.tradexa.mobile.domain.update

import java.security.MessageDigest

const val MANIFEST_MAX_BYTES = 256 * 1024
const val APK_HARD_CAP_BYTES = 80L * 1024 * 1024

class UpdateNetworkException(message: String) : Exception(message)

data class TextFetch(val code: Int, val body: String)

data class StreamResult(val code: Int, val bytesWritten: Long)

interface UpdateTransport {
    fun getText(url: String, maxBytes: Int): TextFetch
    fun stream(url: String, maxBytes: Long, write: (ByteArray, Int) -> Unit): StreamResult
}

data class UpdateCheckReport(val phase: String, val detail: String, val manifest: UpdateManifest? = null)

data class DownloadReport(val phase: String, val detail: String)

data class BackgroundPlan(val phase: String, val notify: Boolean, val download: Boolean)

interface DownloadSlot {
    fun write(bytes: ByteArray, length: Int)
    fun abort()
    fun finish(size: Long, sha256: String): CheckedApk
}

object UpdateRetry {
    const val MAX_ATTEMPTS = 3

    fun delayMs(attempt: Int): Long = when (attempt) {
        0 -> 250L
        1 -> 500L
        else -> 1_000L
    }
}

object BackgroundUpdatePolicy {
    fun plan(checksEnabled: Boolean, report: UpdateCheckReport, alreadySent: Set<String>): BackgroundPlan {
        if (!checksEnabled) return BackgroundPlan(report.phase, false, false)
        val version = report.manifest?.versionCode
        val notify = report.phase == "UPDATE_AVAILABLE" && version != null && UpdateNotificationManager.shouldNotify(version, "available", alreadySent)
        return BackgroundPlan(report.phase, notify, false)
    }
}

class UpdateRepository(
    private val transport: UpdateTransport,
    private val publicKeySpki: String,
    private val manifestUrl: String,
    private val sleeper: (Long) -> Unit = {},
) {
    fun check(installed: InstalledApp, nowMs: Long, channel: String): UpdateCheckReport {
        val url = manifestUrl.trim()
        val key = try {
            if (publicKeySpki.isBlank() || !url.startsWith("https://")) null else UpdateSignatureVerifier.publicKey(publicKeySpki)
        } catch (_: Exception) {
            null
        }
        if (key == null) return UpdateCheckReport("SOURCE_UNAVAILABLE", UPDATE_SOURCE_NOT_CONFIGURED)
        var last = "The update server is unreachable. The laptop may be asleep or Tailscale may be disconnected."
        repeat(UpdateRetry.MAX_ATTEMPTS) { attempt ->
            try {
                val fetched = transport.getText(url, MANIFEST_MAX_BYTES)
                if (fetched.code !in 200..299) {
                    return UpdateCheckReport("SOURCE_UNAVAILABLE", "The update server returned HTTP ${fetched.code}. The laptop may be asleep or the update server may be stopped.")
                }
                return interpret(fetched.body, installed, nowMs, channel, key)
            } catch (error: UpdateNetworkException) {
                last = error.message ?: last
                if (attempt < UpdateRetry.MAX_ATTEMPTS - 1) sleeper(UpdateRetry.delayMs(attempt))
            }
        }
        return UpdateCheckReport("NETWORK_ERROR", last)
    }

    fun download(
        manifest: UpdateManifest,
        installed: InstalledApp,
        nowMs: Long,
        channel: String,
        wifiOnly: Boolean,
        onWifi: Boolean,
        availableBytes: Long,
        openSlot: () -> DownloadSlot,
        onProgress: (Long, Long) -> Unit,
    ): DownloadReport {
        val key = try {
            UpdateSignatureVerifier.publicKey(publicKeySpki)
        } catch (_: Exception) {
            return DownloadReport("SOURCE_UNAVAILABLE", UPDATE_SOURCE_NOT_CONFIGURED)
        }
        if (!UpdateSignatureVerifier.verify(manifest, key)) return DownloadReport("INVALID_SIGNATURE", "Invalid manifest signature.")
        val decision = UpdateChecker.evaluate(encode(manifest), installed, nowMs, channel, true, key)
        if (!decision.available || decision.manifest == null) return DownloadReport("UPDATE_BLOCKED", decision.reason)
        if (manifest.apkSizeBytes <= 0L || manifest.apkSizeBytes > APK_HARD_CAP_BYTES) return DownloadReport("UPDATE_BLOCKED", "The signed APK size is not acceptable.")
        val gate = ApkDownloadManager.start(manifest, availableBytes, wifiOnly, onWifi, false)
        if (gate != "DOWNLOADED") return DownloadReport("UPDATE_BLOCKED", gate)
        val slot = openSlot()
        val digest = MessageDigest.getInstance("SHA-256")
        var written = 0L
        try {
            val streamed = transport.stream(manifest.apkUrl, manifest.apkSizeBytes) { buffer, length ->
                digest.update(buffer, 0, length)
                slot.write(buffer, length)
                written += length
                onProgress(written, manifest.apkSizeBytes)
            }
            if (streamed.code !in 200..299) {
                slot.abort()
                return DownloadReport("SOURCE_UNAVAILABLE", "The APK download returned HTTP ${streamed.code}.")
            }
            if (streamed.bytesWritten != manifest.apkSizeBytes || written != manifest.apkSizeBytes) {
                slot.abort()
                return DownloadReport("UPDATE_BLOCKED", "The APK size does not match the manifest.")
            }
        } catch (error: UpdateNetworkException) {
            slot.abort()
            return DownloadReport("NETWORK_ERROR", error.message ?: "Download interruption.")
        }
        val sha = digest.digest().joinToString("") { "%02x".format(it) }
        if (!sha.equals(manifest.apkSha256, ignoreCase = true)) {
            slot.abort()
            return DownloadReport("UPDATE_BLOCKED", "Wrong APK checksum.")
        }
        val checked = try {
            slot.finish(written, sha)
        } catch (error: Exception) {
            slot.abort()
            return DownloadReport("UPDATE_BLOCKED", error.message ?: "The APK could not be read.")
        }
        val problem = ApkIntegrityVerifier.verifyChecked(manifest, checked)
        if (problem != null) {
            slot.abort()
            return DownloadReport("UPDATE_BLOCKED", problem)
        }
        return DownloadReport("UPDATE_VERIFIED", "UPDATE VERIFIED — READY TO INSTALL")
    }

    private fun interpret(body: String, installed: InstalledApp, nowMs: Long, channel: String, key: java.security.PublicKey): UpdateCheckReport {
        val parsed = try {
            UpdateManifestParser.parse(body)
        } catch (_: Exception) {
            return UpdateCheckReport("INVALID_MANIFEST", "The update manifest could not be read.")
        }
        if (!UpdateSignatureVerifier.verify(parsed, key)) return UpdateCheckReport("INVALID_SIGNATURE", "Invalid manifest signature.")
        val decision = UpdateChecker.evaluate(body, installed, nowMs, channel, true, key)
        val phase = when (decision.reason) {
            "NEW TRADEXA VERSION AVAILABLE" -> "UPDATE_AVAILABLE"
            "Version code is equal to the installed version." -> "UP_TO_DATE"
            "Unsupported manifest schema." -> "INVALID_MANIFEST"
            else -> "UPDATE_BLOCKED"
        }
        val visible = if (phase == "UPDATE_AVAILABLE" || phase == "UP_TO_DATE") parsed else null
        return UpdateCheckReport(phase, decision.reason, visible)
    }

    private fun encode(manifest: UpdateManifest): String = UpdateManifestParser.run {
        val json = kotlinx.serialization.json.Json { encodeDefaults = true }
        json.encodeToString(UpdateManifest.serializer(), manifest)
    }
}
