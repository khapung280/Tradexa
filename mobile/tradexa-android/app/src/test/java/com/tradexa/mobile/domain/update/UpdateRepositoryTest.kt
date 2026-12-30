package com.tradexa.mobile.domain.update

import com.tradexa.mobile.data.update.secureUpdateClient
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.security.KeyPairGenerator
import java.security.Signature
import java.util.Base64
import javax.net.ssl.HostnameVerifier

class UpdateRepositoryTest {
    private val now = 1_000L
    private val keys = KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair()
    private val installed = InstalledApp(TRADEXA_PACKAGE, 3, "34bfd2846af8392b2d27f860e056c30cf7d8a67ff5bb641b2a0f5b924e3390db")
    private val spki = Base64.getEncoder().encodeToString(keys.public.encoded)

    @Test
    fun retrievesASignedManifestAndFindsANewerRelease() {
        val manifest = signed(manifest(versionCode = 4))
        val report = repository(FakeTransport(TextFetch(200, json(manifest)))).check(installed, now, "STABLE")
        assertEquals("UPDATE_AVAILABLE", report.phase)
        assertEquals("1.0.2", report.manifest?.versionName)
        assertEquals("Private release", report.manifest?.releaseNotes)
    }

    @Test
    fun reportsTheCurrentReleaseAsUpToDate() {
        val report = repository(FakeTransport(TextFetch(200, json(signed(manifest(versionCode = 3)))))).check(installed, now, "STABLE")
        assertEquals("UP_TO_DATE", report.phase)
        assertEquals("1.0.2", report.manifest?.versionName)
    }

    @Test
    fun rejectsAnInvalidSignatureWithoutExposingReleaseNotes() {
        val broken = signed(manifest()).copy(signature = "not-a-signature")
        val report = repository(FakeTransport(TextFetch(200, json(broken)))).check(installed, now, "STABLE")
        assertEquals("INVALID_SIGNATURE", report.phase)
        assertNull(report.manifest)
    }

    @Test
    fun rejectsExpiredWrongPackageSchemaAndBadJson() {
        assertEquals("UPDATE_BLOCKED", repository(FakeTransport(TextFetch(200, json(signed(manifest(expiresAtMs = now)))))).check(installed, now, "STABLE").phase)
        assertEquals("UPDATE_BLOCKED", repository(FakeTransport(TextFetch(200, json(signed(manifest(packageName = "com.other.app")))))).check(installed, now, "STABLE").phase)
        assertEquals("INVALID_MANIFEST", repository(FakeTransport(TextFetch(200, json(signed(manifest(schema = 99)))))).check(installed, now, "STABLE").phase)
        assertEquals("INVALID_MANIFEST", repository(FakeTransport(TextFetch(200, "{"))).check(installed, now, "STABLE").phase)
    }

    @Test
    fun blocksLowerVersionsAndUntrustedUrls() {
        assertEquals("UPDATE_BLOCKED", repository(FakeTransport(TextFetch(200, json(signed(manifest(versionCode = 2)))))).check(installed, now, "STABLE").phase)
        var calls = 0
        val report = UpdateRepository(object : UpdateTransport {
            override fun getText(url: String, maxBytes: Int): TextFetch { calls += 1; return TextFetch(200, "{}") }
            override fun stream(url: String, maxBytes: Long, write: (ByteArray, Int) -> Unit) = StreamResult(200, 0)
        }, spki, "http://updates.example/manifest.json").check(installed, now, "STABLE")
        assertEquals("SOURCE_UNAVAILABLE", report.phase)
        assertEquals(0, calls)
    }

    @Test
    fun retriesATimeoutThenReportsTheServerUnreachable() {
        val delays = mutableListOf<Long>()
        var calls = 0
        val transport = object : UpdateTransport {
            override fun getText(url: String, maxBytes: Int): TextFetch {
                calls += 1
                throw UpdateNetworkException("timed out")
            }
            override fun stream(url: String, maxBytes: Long, write: (ByteArray, Int) -> Unit) = StreamResult(200, 0)
        }
        val report = UpdateRepository(transport, spki, "https://updates.example/manifest.json") { delays += it }.check(installed, now, "STABLE")
        assertEquals("NETWORK_ERROR", report.phase)
        assertEquals("timed out", report.detail)
        assertEquals(3, calls)
        assertEquals(listOf(250L, 500L), delays)
    }

    @Test
    fun reportsAMissingServerWithoutDownloading() {
        val report = repository(FakeTransport(TextFetch(404, ""))).check(installed, now, "STABLE")
        assertEquals("SOURCE_UNAVAILABLE", report.phase)
        assertTrue(report.detail.contains("asleep") || report.detail.contains("HTTP 404"))
    }

    @Test
    fun downloadsOnceVerifiesTheHashAndCleansAnInterruptedFile() {
        val bytes = "tradexa-apk".toByteArray()
        val manifest = signed(manifest(versionCode = 4, sha = ApkIntegrityVerifier.sha256(bytes), size = bytes.size.toLong()))
        val slot = MemorySlot(CheckedApk(bytes.size.toLong(), ApkIntegrityVerifier.sha256(bytes), TRADEXA_PACKAGE, installed.certificateSha256, 4, "1.0.2"))
        val report = repository(object : UpdateTransport {
            override fun getText(url: String, maxBytes: Int) = TextFetch(200, json(manifest))
            override fun stream(url: String, maxBytes: Long, write: (ByteArray, Int) -> Unit): StreamResult {
                write(bytes, bytes.size)
                return StreamResult(200, bytes.size.toLong())
            }
        }).download(manifest, installed, now, "STABLE", false, true, 10_000, { slot }) { _, _ -> }
        assertEquals("UPDATE_VERIFIED", report.phase)
        assertFalse(slot.aborted)

        val interrupted = MemorySlot(slot.finished)
        val failed = repository(object : UpdateTransport {
            override fun getText(url: String, maxBytes: Int) = TextFetch(200, json(manifest))
            override fun stream(url: String, maxBytes: Long, write: (ByteArray, Int) -> Unit): StreamResult {
                write(bytes, 4)
                throw UpdateNetworkException("Download interruption.")
            }
        }).download(manifest, installed, now, "STABLE", false, true, 10_000, { interrupted }) { _, _ -> }
        assertEquals("NETWORK_ERROR", failed.phase)
        assertEquals("Download interruption.", failed.detail)
        assertTrue(interrupted.aborted)
    }

    @Test
    fun rejectsTheWrongSizeHashCertificateAndUrl() {
        val bytes = "tradexa-apk".toByteArray()
        val manifest = signed(manifest(versionCode = 4, sha = ApkIntegrityVerifier.sha256(bytes), size = bytes.size.toLong()))
        val short = repository(stream(bytes)).download(manifest.copy(apkSizeBytes = bytes.size + 10L, signature = sign(manifest.copy(apkSizeBytes = bytes.size + 10L))), installed, now, "STABLE", false, true, 10_000, { MemorySlot(CheckedApk(0, "", TRADEXA_PACKAGE, installed.certificateSha256, 4, "1.0.2")) }) { _, _ -> }
        assertEquals("The APK size does not match the manifest.", short.detail)

        val wrongHash = signed(manifest(versionCode = 4, sha = "ab".repeat(32), size = bytes.size.toLong()))
        val hashed = repository(stream(bytes)).download(wrongHash, installed, now, "STABLE", false, true, 10_000, { MemorySlot(CheckedApk(bytes.size.toLong(), "ab".repeat(32), TRADEXA_PACKAGE, installed.certificateSha256, 4, "1.0.2")) }) { _, _ -> }
        assertEquals("Wrong APK checksum.", hashed.detail)

        val badCert = repository(stream(bytes)).download(manifest, installed, now, "STABLE", false, true, 10_000, { MemorySlot(CheckedApk(bytes.size.toLong(), ApkIntegrityVerifier.sha256(bytes), TRADEXA_PACKAGE, "ab".repeat(32), 4, "1.0.2")) }) { _, _ -> }
        assertEquals("The APK signing certificate does not match.", badCert.detail)

        val http = signed(manifest(versionCode = 4, url = "http://updates.example/app.apk"))
        val blocked = repository(FakeTransport(TextFetch(200, json(http)))).download(http, installed, now, "STABLE", false, true, 10_000, { MemorySlot(CheckedApk(0, "", null, null, null)) }) { _, _ -> }
        assertEquals("UPDATE_BLOCKED", blocked.phase)
    }

    @Test
    fun backgroundCheckNotifiesOnceAndNeverDownloads() {
        val manifest = signed(manifest(versionCode = 4))
        val report = repository(FakeTransport(TextFetch(200, json(manifest)))).check(installed, now, "STABLE")
        val first = BackgroundUpdatePolicy.plan(true, report, emptySet())
        val second = BackgroundUpdatePolicy.plan(true, report, setOf("available:4"))
        assertTrue(first.notify)
        assertFalse(first.download)
        assertFalse(second.notify)
        assertFalse(BackgroundUpdatePolicy.plan(false, report, emptySet()).notify)
        assertEquals("NETWORK_ERROR", BackgroundUpdatePolicy.plan(true, UpdateCheckReport("NETWORK_ERROR", "The update server is unreachable."), emptySet()).phase)
    }

    @Test
    fun keepsPlatformTlsValidationAndRejectsRedirects() {
        val client = secureUpdateClient()
        assertFalse(client.followRedirects)
        assertFalse(client.followSslRedirects)
        val permissive = HostnameVerifier { _, _ -> true }
        assertFalse(client.hostnameVerifier.javaClass == permissive.javaClass)
        assertTrue(client.hostnameVerifier.javaClass.name.endsWith("OkHostnameVerifier"))
    }

    @Test
    fun installerOutcomesStayTiedToAndroidCallbacks() {
        assertEquals(InstallOutcome.PERMISSION_DENIED, AndroidPackageInstaller.outcome(false, AndroidPackageInstaller.STATUS_SUCCESS))
        assertEquals(InstallOutcome.CANCELLED, AndroidPackageInstaller.outcome(true, AndroidPackageInstaller.STATUS_FAILURE_ABORTED))
        assertEquals(InstallOutcome.SUCCESS, AndroidPackageInstaller.outcome(true, AndroidPackageInstaller.STATUS_SUCCESS))
    }

    private fun repository(transport: UpdateTransport) = UpdateRepository(transport, spki, "https://laptop.example/tradexa-updates/manifest.json")

    private fun stream(bytes: ByteArray) = object : UpdateTransport {
        override fun getText(url: String, maxBytes: Int) = TextFetch(200, "{}")
        override fun stream(url: String, maxBytes: Long, write: (ByteArray, Int) -> Unit): StreamResult {
            write(bytes, bytes.size)
            return StreamResult(200, bytes.size.toLong())
        }
    }

    private fun signed(manifest: UpdateManifest) = manifest.copy(signature = sign(manifest))

    private fun sign(manifest: UpdateManifest): String {
        val signature = Signature.getInstance("SHA256withRSA")
        signature.initSign(keys.private)
        signature.update(UpdateManifestParser.canonical(manifest).toByteArray())
        return Base64.getEncoder().encodeToString(signature.sign())
    }

    private fun json(manifest: UpdateManifest): String =
        """{"schemaVersion":${manifest.schemaVersion},"packageName":"${manifest.packageName}","versionCode":${manifest.versionCode},"versionName":"${manifest.versionName}","channel":"${manifest.channel}","releaseNotes":"${manifest.releaseNotes}","apkUrl":"${manifest.apkUrl}","apkSha256":"${manifest.apkSha256}","apkSizeBytes":${manifest.apkSizeBytes},"signingCertificateSha256":"${manifest.signingCertificateSha256}","minimumSupportedVersionCode":${manifest.minimumSupportedVersionCode},"publishedAtMs":${manifest.publishedAtMs},"expiresAtMs":${manifest.expiresAtMs},"mandatory":${manifest.mandatory},"signature":"${manifest.signature}"}"""

    private fun manifest(
        versionCode: Long = 4,
        packageName: String = TRADEXA_PACKAGE,
        sha: String = "ab".repeat(32),
        size: Long = 128,
        url: String = "https://laptop.example/tradexa-updates/apk/tradexa-4-1.0.2.apk",
        schema: Int = 1,
        expiresAtMs: Long = now + 60_000,
    ) = UpdateManifest(schema, packageName, versionCode, "1.0.2", "STABLE", "Private release", url, sha, size, installed.certificateSha256, 1, now - 10, expiresAtMs, false)

    private class FakeTransport(private val response: TextFetch) : UpdateTransport {
        override fun getText(url: String, maxBytes: Int) = response
        override fun stream(url: String, maxBytes: Long, write: (ByteArray, Int) -> Unit) = StreamResult(200, 0)
    }

    private class MemorySlot(private val metadata: CheckedApk) : DownloadSlot {
        var aborted = false
        lateinit var finished: CheckedApk
        override fun write(bytes: ByteArray, length: Int) = Unit
        override fun abort() { aborted = true }
        override fun finish(size: Long, sha256: String): CheckedApk {
            finished = metadata.copy(size = size, sha256 = sha256)
            return finished
        }
    }
}
