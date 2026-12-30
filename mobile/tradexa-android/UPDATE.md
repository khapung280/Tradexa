# Tradexa in-app updates

Version 1.0.2 checks the signed HTTPS manifest, can download the APK into app-private storage, and hands a verified file to Android PackageInstaller. Version 1.0.0 has no production URL. Version 1.0.1 has the URL but no network client, so it cannot use this flow. No phone has retrieved version 1.0.2.

## Manifest

Schema version 1. The signed bytes are the canonical lines, not the JSON document:

```
schemaVersion=1
packageName=com.tradexa.mobile
versionCode=2
versionName=0.2.0
channel=STABLE
releaseNotes=...
apkUrl=https://updates.example/tradexa.apk
apkSha256=<64 hex characters>
apkSizeBytes=128
signingCertificateSha256=<64 hex characters>
minimumSupportedVersionCode=1
publishedAtMs=0
expiresAtMs=0
mandatory=false
```

The JSON field `signature` is Base64 of a SHA256withRSA signature over those bytes. The private key stays outside Git, the APK, and `.env.example`.

The app rejects a bad signature, an expired manifest, a schema other than 1, a package other than `com.tradexa.mobile`, a version code that is not higher, a non-HTTPS URL, a bad checksum, and a signing certificate that does not match the installed app.

## Android install

`REQUEST_INSTALL_PACKAGES` is declared because Tradexa installs its own update. Android still shows the system installer. The app does not uninstall itself and does not clear its data. Success is recorded only after `PackageInstaller` status success.

## Private update server

Tailscale Serve exposes only this tailnet route:

`https://<computer-name>.<tailnet>.ts.net/tradexa-updates/manifest.json`

Set the real host name as `update.host=...` in `local.network.properties`. Git ignores that file.

The file server listens on `127.0.0.1:8788` and reads `%LOCALAPPDATA%\Tradexa\updates\public`. It serves `manifest.json`, versioned APK files, and sanitized notes. It is not Funnel, and port 8788 is not open on the LAN. The dashboard remains on port 8787.

Start the file server after sign-in:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File E:\Tradexa-main\mobile\tradexa-android\scripts\start-update-server.ps1
```

The Serve route is saved by Tailscale. This laptop was not rebooted, so that restore has not been confirmed. The file server process is not registered as a scheduled task, so it does not come back on its own after reboot. Updates are also unavailable while the laptop is asleep or Tailscale is disconnected. Certificate renewal is handled by Tailscale Serve.

Future releases:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File E:\Tradexa-main\mobile\tradexa-android\scripts\publish-update.ps1
```

The script refuses a failed test, a bad APK signature, a bad manifest signature, a version code that has not increased, or an unreachable HTTPS server. It does not replace an existing versioned APK. Keep both `.p12` files and their passwords in an encrypted backup outside this PC. Restore them to `%USERPROFILE%\.tradexa\signing\`; do not generate replacement keys.

The debug-signed app, certificate SHA-256 `2c946cf16c8a463e6e412d7fcc355701860d514f720530c3c82985c50553f4ea`, cannot be updated in place by these release APKs. Replacing it requires an uninstall, which removes the local dashboard token, DataStore preferences, and Room database.
