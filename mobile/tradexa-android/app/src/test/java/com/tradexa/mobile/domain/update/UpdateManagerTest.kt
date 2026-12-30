package com.tradexa.mobile.domain.update

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.security.KeyPairGenerator
import java.security.Signature
import java.util.Base64

class UpdateManagerTest {
    private val now = 1_000L
    private val keys = KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair()
    private val installed = InstalledApp(TRADEXA_PACKAGE, 1, "2c946cf16c8a463e6e412d7fcc355701860d514f720530c3c82985c50553f4ea")

    @Test
    fun reportsNoUpdateWhenTheVersionIsCurrent() {
        val decision = check(manifest(versionCode = 1))
        assertFalse(decision.available)
        assertEquals("Version code is equal to the installed version.", decision.reason)
    }

    @Test
    fun acceptsAHigherVersionAndRejectsOlderOrEqualCodes() {
        assertTrue(check(manifest(versionCode = 2)).available)
        assertEquals("NEW TRADEXA VERSION AVAILABLE", check(manifest(versionCode = 2)).reason)
        assertEquals("Version code is lower than the installed version.", check(manifest(versionCode = 0)).reason)
    }

    @Test
    fun rejectsExpiredSignaturePackageCertificateAndChecksumFaults() {
        assertEquals("Expired manifest.", check(manifest(expiresAtMs = now)).reason)
        assertEquals("Invalid manifest signature.", check(manifest(), signature = "not-a-signature").reason)
        assertEquals("Incorrect package ID.", check(manifest(packageName = "com.other.app")).reason)
        assertEquals("Signing certificate mismatch.", check(manifest(certificate = "ab".repeat(32))).reason)
        assertEquals("Invalid checksum.", check(manifest(sha = "1234")).reason)
        assertEquals("Unsupported manifest schema.", check(manifest(schema = 99)).reason)
        assertEquals("Insecure or missing APK URL.", check(manifest(url = "http://updates.example/app.apk")).reason)
    }

    @Test
    fun verifiesTheApkBytesAndStopsABadDownload() {
        val accepted = manifest(versionCode = 2)
        val bytes = "tradexa-apk".toByteArray()
        val hashed = accepted.copy(apkSha256 = ApkIntegrityVerifier.sha256(bytes), apkSizeBytes = bytes.size.toLong())
        val apk = DownloadedApk(TRADEXA_PACKAGE, installed.certificateSha256, 2, bytes)
        val wrongHash = accepted.copy(apkSizeBytes = bytes.size.toLong())
        assertEquals(null, ApkIntegrityVerifier.verify(hashed, apk))
        assertEquals("Wrong APK checksum.", ApkIntegrityVerifier.verify(wrongHash, apk))
        assertEquals("Insufficient storage.", ApkDownloadManager.start(hashed, availableBytes = 1, wifiOnly = true, onWifi = true, interrupted = false))
        assertEquals("Download interruption.", ApkDownloadManager.start(hashed, availableBytes = 1_000_000, wifiOnly = false, onWifi = false, interrupted = true))
    }

    @Test
    fun interpretsInstallerCallbacksWithoutClaimingSuccessEarly() {
        assertEquals(InstallOutcome.PERMISSION_DENIED, AndroidPackageInstaller.outcome(false, AndroidPackageInstaller.STATUS_SUCCESS))
        assertEquals(InstallOutcome.CANCELLED, AndroidPackageInstaller.outcome(true, AndroidPackageInstaller.STATUS_FAILURE_ABORTED))
        assertEquals(InstallOutcome.SUCCESS, AndroidPackageInstaller.outcome(true, AndroidPackageInstaller.STATUS_SUCCESS))
        assertEquals(InstallOutcome.DOWNGRADE, AndroidPackageInstaller.outcome(true, AndroidPackageInstaller.STATUS_FAILURE_INCOMPATIBLE))
        assertEquals(InstallOutcome.SIGNATURE_MISMATCH, AndroidPackageInstaller.outcome(true, AndroidPackageInstaller.STATUS_FAILURE_CONFLICT))
        assertEquals(InstallOutcome.STORAGE, AndroidPackageInstaller.outcome(true, AndroidPackageInstaller.STATUS_FAILURE_STORAGE))
        assertEquals("UPDATE VERIFIED — READY TO INSTALL", AndroidPackageInstaller.readyLabel(true, null))
        assertEquals("Android confirmed the installation.", AndroidPackageInstaller.readyLabel(true, InstallOutcome.SUCCESS))
        assertFalse(AndroidPackageInstaller.readyLabel(false, null).contains("READY"))
    }

    @Test
    fun preservesLocalDataAndSuppressesDuplicateNotices() {
        assertEquals("preserved", DatabasePreservation.plan(1, 1))
        assertTrue(DatabasePreservation.plan(1, 2).contains("database preserved"))
        assertTrue(PreservedAppData.keys.contains("tradexa_secure"))
        assertTrue(PreservedAppData.keys.contains("tradexa.db"))
        assertFalse(PreservedAppData.clearsDataOnUpdate)
        assertTrue(UpdateNotificationManager.shouldNotify(2, "available", emptySet()))
        assertFalse(UpdateNotificationManager.shouldNotify(2, "available", setOf("available:2")))
        assertEquals(listOf("2 Android confirmed the installation."), UpdateHistoryRepository.record(emptyList(), 2, "Android confirmed the installation."))
    }

    @Test
    fun staysUnconfiguredWhenNoTrustedSourceExists() {
        val decision = UpdateChecker.evaluate("{}", installed, now, "STABLE", sourceConfigured = false, publicKey = keys.public)
        assertEquals(UPDATE_SOURCE_NOT_CONFIGURED, decision.sourceStatus)
        assertFalse(decision.available)
        assertEquals(UPDATE_SOURCE_NOT_CONFIGURED, updateSourceStatus("", ""))
        assertEquals(UPDATE_SOURCE_NOT_CONFIGURED, updateSourceStatus("http://updates.example/manifest.json", "abc"))
    }

    private fun check(manifest: UpdateManifest, signature: String? = null): UpdateDecision {
        val signed = manifest.copy(signature = signature ?: sign(manifest))
        return UpdateChecker.evaluate(encode(signed), installed, now, "STABLE", true, keys.public)
    }

    private fun sign(manifest: UpdateManifest): String {
        val signature = Signature.getInstance("SHA256withRSA")
        signature.initSign(keys.private)
        signature.update(UpdateManifestParser.canonical(manifest).toByteArray())
        return Base64.getEncoder().encodeToString(signature.sign())
    }

    private fun encode(manifest: UpdateManifest): String = """
        {"schemaVersion":${manifest.schemaVersion},"packageName":"${manifest.packageName}","versionCode":${manifest.versionCode},
        "versionName":"${manifest.versionName}","channel":"${manifest.channel}","releaseNotes":"${manifest.releaseNotes}",
        "apkUrl":"${manifest.apkUrl}","apkSha256":"${manifest.apkSha256}","apkSizeBytes":${manifest.apkSizeBytes},
        "signingCertificateSha256":"${manifest.signingCertificateSha256}","minimumSupportedVersionCode":${manifest.minimumSupportedVersionCode},
        "publishedAtMs":${manifest.publishedAtMs},"expiresAtMs":${manifest.expiresAtMs},"mandatory":${manifest.mandatory},
        "signature":"${manifest.signature}"}
    """.trimIndent().replace("\n", "")

    private fun manifest(
        versionCode: Long = 2,
        packageName: String = TRADEXA_PACKAGE,
        certificate: String = installed.certificateSha256,
        sha: String = "ab".repeat(32),
        url: String = "https://updates.tradexa.invalid/tradexa.apk",
        schema: Int = 1,
        expiresAtMs: Long = now + 60_000,
    ) = UpdateManifest(schema, packageName, versionCode, "0.2.0", "STABLE", "Test release", url, sha, 128, certificate, 1, now - 10, expiresAtMs, false)
}
