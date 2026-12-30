# Builds a release APK with the permanent keystore. Passwords are prompted locally and cleared afterward.
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

function Read-LocalSecret([string]$title) {
    $form = New-Object System.Windows.Forms.Form
    $form.Text = $title
    $form.Width = 460
    $form.Height = 170
    $form.StartPosition = "CenterScreen"
    $form.TopMost = $true
    $label = New-Object System.Windows.Forms.Label
    $label.Text = $title
    $label.Left = 16
    $label.Top = 12
    $label.Width = 410
    $box = New-Object System.Windows.Forms.TextBox
    $box.UseSystemPasswordChar = $true
    $box.Left = 16
    $box.Top = 40
    $box.Width = 410
    $ok = New-Object System.Windows.Forms.Button
    $ok.Text = "Continue"
    $ok.Left = 16
    $ok.Top = 78
    $ok.DialogResult = [System.Windows.Forms.DialogResult]::OK
    $cancel = New-Object System.Windows.Forms.Button
    $cancel.Text = "Cancel"
    $cancel.Left = 120
    $cancel.Top = 78
    $cancel.DialogResult = [System.Windows.Forms.DialogResult]::Cancel
    $form.AcceptButton = $ok
    $form.CancelButton = $cancel
    $form.Controls.AddRange(@($label, $box, $ok, $cancel))
    $result = $form.ShowDialog()
    $value = $box.Text
    $box.Text = ""
    if ($result -ne [System.Windows.Forms.DialogResult]::OK -or [string]::IsNullOrEmpty($value)) {
        throw "Password entry was cancelled."
    }
    return $value
}

$store = Join-Path $env:USERPROFILE ".tradexa\signing\tradexa-release.p12"
$manifestStore = Join-Path $env:USERPROFILE ".tradexa\signing\tradexa-manifest.p12"
$publicFile = Join-Path $env:USERPROFILE ".tradexa\signing\manifest-public.spki"
if (-not (Test-Path $store)) { throw "Permanent APK keystore is missing: $store" }
if (-not (Test-Path $manifestStore)) { throw "Manifest keystore is missing: $manifestStore" }
if (-not (Test-Path $publicFile)) { throw "Manifest public key is missing: $publicFile" }
$expected = "34BFD2846AF8392B2D27F860E056C30CF7D8A67FF5BB641B2A0F5B924E3390DB"
$apkText = Read-LocalSecret "Tradexa APK keystore password"
$manifestText = Read-LocalSecret "Tradexa manifest keystore password"
$env:TRADEXA_KEYSTORE_PATH = $store
$env:TRADEXA_KEYSTORE_PASSWORD = $apkText
$env:TRADEXA_KEY_PASSWORD = $apkText
$env:TRADEXA_KEY_ALIAS = "tradexa-release"
$env:TRADEXA_MANIFEST_KEYSTORE_PASSWORD = $manifestText
$env:JAVA_HOME = "C:\Program Files\Java\jdk-21"
$keytool = Join-Path $env:JAVA_HOME "bin\keytool.exe"
try {
    $listed = & $keytool -list -v -keystore $store -alias tradexa-release -storepass:env TRADEXA_KEYSTORE_PASSWORD 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) { throw "The APK keystore did not open or the tradexa-release alias is missing." }
    $found = [regex]::Match($listed, "SHA256:\s*([0-9A-F:]+)")
    $actual = ($found.Groups[1].Value -replace ":", "").ToUpperInvariant()
    if ($actual -ne $expected) { throw "APK certificate fingerprint does not match the expected permanent certificate." }
    Write-Output "APK certificate fingerprint matches the expected permanent certificate."
    $java = Join-Path $env:JAVA_HOME "bin\java.exe"
    $source = Join-Path $env:TEMP "CheckManifestKey.java"
    @'
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyStore;
import java.util.Base64;
public class CheckManifestKey {
    public static void main(String[] args) throws Exception {
        KeyStore store = KeyStore.getInstance("PKCS12");
        char[] password = System.getenv("TRADEXA_MANIFEST_KEYSTORE_PASSWORD").toCharArray();
        try (var input = Files.newInputStream(Path.of(args[0]))) { store.load(input, password); }
        if (store.getCertificate(args[1]) == null) { System.out.println("ALIAS_MISSING"); System.exit(2); }
        String derived = Base64.getEncoder().encodeToString(store.getCertificate(args[1]).getPublicKey().getEncoded());
        String pinned = Files.readString(Path.of(args[2])).replaceAll("\\s", "");
        System.out.println(derived.equals(pinned) ? "PUBLIC_KEY_MATCH" : "PUBLIC_KEY_MISMATCH");
        if (!derived.equals(pinned)) System.exit(3);
    }
}
'@ | Set-Content -Path $source -Encoding ascii
    & $java --source 21 $source $manifestStore tradexa-manifest $publicFile
    if ($LASTEXITCODE -ne 0) { throw "The manifest public key does not match the manifest private key." }
    & .\gradlew.bat :app:testDebugUnitTest --offline --no-daemon
    if ($LASTEXITCODE -ne 0) { throw "Unit tests failed." }
    & .\gradlew.bat :app:assembleRelease --no-daemon
    if ($LASTEXITCODE -ne 0) { throw "Release build failed." }
    $apk = "app\build\outputs\apk\release\app-release.apk"
    $signer = Join-Path $env:LOCALAPPDATA "Android\Sdk\build-tools\35.0.0\apksigner.bat"
    & $signer verify --print-certs $apk
    if ($LASTEXITCODE -ne 0) { throw "APK signature verification failed." }
    $hash = (Get-FileHash -Algorithm SHA256 $apk).Hash
    $item = Get-Item $apk
    Write-Output "APK: $($item.FullName)"
    Write-Output "Bytes: $($item.Length)"
    Write-Output "SHA256: $hash"
} finally {
    Remove-Item Env:TRADEXA_KEYSTORE_PASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:TRADEXA_KEY_PASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:TRADEXA_MANIFEST_KEYSTORE_PASSWORD -ErrorAction SilentlyContinue
}
