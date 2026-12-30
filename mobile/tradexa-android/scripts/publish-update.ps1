# Publishes a signed Tradexa release to the private update directory.
# Passwords are prompted locally and cleared afterward. Existing versioned APKs are never replaced.
param(
    [string]$ExistingApk = ""
)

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

function Write-Utf8NoBom([string]$path, [string]$text) {
    $encoding = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($path, $text, $encoding)
}

$project = Split-Path -Parent $PSScriptRoot
$gradleFile = Join-Path $project "app\build.gradle.kts"
$store = Join-Path $env:USERPROFILE ".tradexa\signing\tradexa-release.p12"
$manifestStore = Join-Path $env:USERPROFILE ".tradexa\signing\tradexa-manifest.p12"
$publicFile = Join-Path $env:USERPROFILE ".tradexa\signing\manifest-public.spki"
$publicRoot = Join-Path $env:LOCALAPPDATA "Tradexa\updates\public"
$archiveRoot = Join-Path $env:LOCALAPPDATA "Tradexa\updates\archive"
$expectedCert = "34bfd2846af8392b2d27f860e056c30cf7d8a67ff5bb641b2a0f5b924e3390db"
# The private host name stays in local.network.properties, which Git ignores.
$networkFile = Join-Path $project "local.network.properties"
$expectedHost = ""
if (Test-Path $networkFile) {
    $hostMatch = [regex]::Match((Get-Content $networkFile -Raw), "(?m)^update\.host=([^\r\n]+)")
    if ($hostMatch.Success) { $expectedHost = $hostMatch.Groups[1].Value.Trim() }
}
if ($expectedHost -eq "") { throw "Set update.host in $networkFile to this computer's Tailscale DNS name." }
if (-not (Test-Path $store) -or -not (Test-Path $manifestStore) -or -not (Test-Path $publicFile)) {
    throw "Permanent signing files are unavailable."
}

$ts = "C:\Program Files\Tailscale\tailscale.exe"
$status = & $ts status --json | ConvertFrom-Json
$dnsName = $status.Self.DNSName.TrimEnd(".")
if ($dnsName -ne $expectedHost) { throw "Tailscale DNS name is $dnsName, expected $expectedHost." }
$manifestUrl = "https://$dnsName/tradexa-updates/manifest.json"
$probeCode = curl.exe --silent --show-error --output NUL --write-out "%{http_code}" --max-time 20 $manifestUrl
if ($probeCode -ne "200" -and $probeCode -ne "404") { throw "HTTPS hosting is unreachable (HTTP $probeCode)." }
Write-Utf8NoBom (Join-Path $env:USERPROFILE ".tradexa\signing\manifest-url.txt") $manifestUrl

$published = @()
$apkDir = Join-Path $publicRoot "apk"
if (Test-Path $apkDir) {
    Get-ChildItem $apkDir -Filter "tradexa-*.apk" | ForEach-Object {
        if ($_.Name -match "^tradexa-([0-9]+)-") { $published += [int]$Matches[1] }
    }
}
$maxPublished = 0
if ($published.Count -gt 0) { $maxPublished = ($published | Measure-Object -Maximum).Maximum }

$env:JAVA_HOME = "C:\Program Files\Java\jdk-21"
if ([string]::IsNullOrWhiteSpace($ExistingApk)) {
    Push-Location $project
    try {
        & .\gradlew.bat :app:testDebugUnitTest --offline --no-daemon
        if ($LASTEXITCODE -ne 0) { throw "Unit tests failed." }
        $gradle = Get-Content $gradleFile -Raw
        $codeMatch = [regex]::Match($gradle, "versionCode = ([0-9]+)")
        $nameMatch = [regex]::Match($gradle, 'versionName = "([^"]+)"')
        if (-not $codeMatch.Success -or -not $nameMatch.Success) { throw "versionCode or versionName is missing from the Android project." }
        $code = [int]$codeMatch.Groups[1].Value
        $name = $nameMatch.Groups[1].Value
        if ($code -le $maxPublished) {
            $code = $maxPublished + 1
            $parts = $name.Split(".")
            if ($parts.Length -lt 3) { throw "versionName must have three numeric parts before it can be incremented." }
            $parts[$parts.Length - 1] = [string]([int]$parts[$parts.Length - 1] + 1)
            $name = $parts -join "."
            $gradle = [regex]::Replace($gradle, "versionCode = [0-9]+", "versionCode = $code", 1)
            $gradle = [regex]::Replace($gradle, 'versionName = "[^"]+"', ('versionName = "' + $name + '"'), 1)
            $gradle = [regex]::Replace($gradle, 'BUILD_LABEL", "\\"[^"]+\\""', ('BUILD_LABEL", "\"' + $name + '\""'), 1)
            Write-Utf8NoBom $gradleFile $gradle
        }
        $apkPassword = Read-LocalSecret "Tradexa APK keystore password"
        $manifestPassword = Read-LocalSecret "Tradexa manifest keystore password"
        $env:TRADEXA_KEYSTORE_PATH = $store
        $env:TRADEXA_KEYSTORE_PASSWORD = $apkPassword
        $env:TRADEXA_KEY_PASSWORD = $apkPassword
        $env:TRADEXA_KEY_ALIAS = "tradexa-release"
        $env:TRADEXA_MANIFEST_KEYSTORE_PASSWORD = $manifestPassword
        & .\gradlew.bat :app:assembleRelease --no-daemon
        if ($LASTEXITCODE -ne 0) { throw "Release build failed." }
        $apk = Join-Path $project "app\build\outputs\apk\release\app-release.apk"
    } finally {
        Pop-Location
    }
} else {
    if (-not (Test-Path $ExistingApk)) { throw "Existing APK was not found." }
    $apk = (Resolve-Path $ExistingApk).Path
    $env:TRADEXA_MANIFEST_KEYSTORE_PASSWORD = Read-LocalSecret "Tradexa manifest keystore password"
}

$aapt = Join-Path $env:LOCALAPPDATA "Android\Sdk\build-tools\35.0.0\aapt.exe"
$signer = Join-Path $env:LOCALAPPDATA "Android\Sdk\build-tools\35.0.0\apksigner.bat"
$badging = & $aapt dump badging $apk | Out-String
$pkg = [regex]::Match($badging, "package: name='([^']+)' versionCode='([^']+)' versionName='([^']+)'")
if (-not $pkg.Success) { throw "The APK package identity could not be read." }
if ($pkg.Groups[1].Value -ne "com.tradexa.mobile") { throw "The APK package is not com.tradexa.mobile." }
$versionCode = [int]$pkg.Groups[2].Value
$versionName = $pkg.Groups[3].Value
if ($versionName -notmatch "^[0-9A-Za-z.]+$") { throw "The version name cannot be used in a file name." }
if ($versionCode -le $maxPublished) { throw "Version code $versionCode has not increased past $maxPublished." }
$signed = & $signer verify --print-certs $apk 2>&1 | Out-String
if ($LASTEXITCODE -ne 0) { throw "APK signature verification failed." }
$digest = [regex]::Match($signed, "certificate SHA-256 digest: ([0-9a-f]+)")
if (-not $digest.Success -or $digest.Groups[1].Value -ne $expectedCert) { throw "APK signing certificate does not match the permanent certificate." }
$hash = (Get-FileHash -Algorithm SHA256 $apk).Hash.ToLowerInvariant()
if ($hash -notmatch "^[0-9a-f]{64}$") { throw "APK hash is invalid." }
$size = (Get-Item $apk).Length
$apkName = "tradexa-$versionCode-$versionName.apk"
$apkDest = Join-Path $publicRoot "apk\$apkName"
$apkUrl = "https://$dnsName/tradexa-updates/apk/$apkName"
if ((Test-Path $apkDest) -and (Get-FileHash -Algorithm SHA256 $apkDest).Hash.ToLowerInvariant() -ne $hash) {
    throw "Refusing to overwrite a different existing release artifact: $apkDest"
}

$now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
$expires = [DateTimeOffset]::UtcNow.AddDays(180).ToUnixTimeMilliseconds()
$notes = "Tradexa Mobile $versionName private release."
$canonical = @(
    "schemaVersion=1",
    "packageName=com.tradexa.mobile",
    "versionCode=$versionCode",
    "versionName=$versionName",
    "channel=STABLE",
    "releaseNotes=$notes",
    "apkUrl=$apkUrl",
    "apkSha256=$hash",
    "apkSizeBytes=$size",
    "signingCertificateSha256=$expectedCert",
    "minimumSupportedVersionCode=1",
    "publishedAtMs=$now",
    "expiresAtMs=$expires",
    "mandatory=false"
) -join "`n"
$temp = Join-Path $env:TEMP ("tradexa-manifest-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $temp | Out-Null
try {
    $canonicalPath = Join-Path $temp "canonical.txt"
    $unsignedPath = Join-Path $temp "unsigned.json"
    $signedPath = Join-Path $temp "manifest.json"
    $sourcePath = Join-Path $temp "SignTradexaManifest.java"
    Write-Utf8NoBom $canonicalPath $canonical
    $json = '{"schemaVersion":1,"packageName":"com.tradexa.mobile","versionCode":' + $versionCode +
        ',"versionName":"' + $versionName + '","channel":"STABLE","releaseNotes":"' + $notes +
        '","apkUrl":"' + $apkUrl + '","apkSha256":"' + $hash + '","apkSizeBytes":' + $size +
        ',"signingCertificateSha256":"' + $expectedCert + '","minimumSupportedVersionCode":1,"publishedAtMs":' +
        $now + ',"expiresAtMs":' + $expires + ',"mandatory":false,"signature":""}'
    Write-Utf8NoBom $unsignedPath $json
    @'
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.Signature;
import java.util.Base64;
public class SignTradexaManifest {
    public static void main(String[] args) throws Exception {
        char[] password = System.getenv("TRADEXA_MANIFEST_KEYSTORE_PASSWORD").toCharArray();
        KeyStore store = KeyStore.getInstance("PKCS12");
        try (var input = Files.newInputStream(Path.of(args[0]))) { store.load(input, password); }
        var key = (PrivateKey) store.getKey(args[1], password);
        var certificate = store.getCertificate(args[1]);
        if (key == null || certificate == null) { System.out.println("ALIAS_MISSING"); System.exit(2); }
        String derived = Base64.getEncoder().encodeToString(certificate.getPublicKey().getEncoded());
        String pinned = Files.readString(Path.of(args[2])).replaceAll("\\s", "");
        if (!derived.equals(pinned)) { System.out.println("PUBLIC_KEY_MISMATCH"); System.exit(3); }
        byte[] payload = Files.readAllBytes(Path.of(args[3]));
        Signature signature = Signature.getInstance("SHA256withRSA");
        signature.initSign(key);
        signature.update(payload);
        byte[] signed = signature.sign();
        signature.initVerify(certificate.getPublicKey());
        signature.update(payload);
        if (!signature.verify(signed)) { System.out.println("SIGNATURE_VERIFY_FAILED"); System.exit(4); }
        String encoded = Base64.getEncoder().encodeToString(signed);
        String body = Files.readString(Path.of(args[4]), StandardCharsets.UTF_8);
        if (!body.contains("\"signature\":\"\"")) System.exit(5);
        Files.writeString(Path.of(args[5]), body.replace("\"signature\":\"\"", "\"signature\":\"" + encoded + "\""));
        System.out.println("MANIFEST_SIGNATURE_OK");
    }
}
'@ | Set-Content -Path $sourcePath -Encoding ascii
    & (Join-Path $env:JAVA_HOME "bin\java.exe") --source 21 $sourcePath $manifestStore tradexa-manifest $publicFile $canonicalPath $unsignedPath $signedPath
    if ($LASTEXITCODE -ne 0) { throw "Manifest signing failed." }
    New-Item -ItemType Directory -Force -Path $apkDir | Out-Null
    New-Item -ItemType Directory -Force -Path (Join-Path $publicRoot "notes") | Out-Null
    New-Item -ItemType Directory -Force -Path $archiveRoot | Out-Null
    if (-not (Test-Path $apkDest)) { Copy-Item $apk $apkDest }
    $archiveApk = Join-Path $archiveRoot $apkName
    if (-not (Test-Path $archiveApk)) { Copy-Item $apk $archiveApk }
    $notePath = Join-Path $publicRoot "notes\$versionName.txt"
    if (-not (Test-Path $notePath)) { Write-Utf8NoBom $notePath $notes }
    $liveManifest = Join-Path $publicRoot "manifest.json"
    if (Test-Path $liveManifest) {
        $previous = Join-Path $archiveRoot "manifest-$maxPublished.json"
        if (-not (Test-Path $previous)) { Copy-Item $liveManifest $previous }
    }
    $archivedManifest = Join-Path $archiveRoot "manifest-$versionCode.json"
    if (Test-Path $archivedManifest) { throw "Refusing to overwrite archived manifest $archivedManifest" }
    Copy-Item $signedPath $archivedManifest
    Copy-Item $signedPath $liveManifest -Force
} finally {
    Remove-Item $temp -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item Env:TRADEXA_KEYSTORE_PASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:TRADEXA_KEY_PASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:TRADEXA_MANIFEST_KEYSTORE_PASSWORD -ErrorAction SilentlyContinue
}

$servedManifest = Join-Path $env:TEMP "tradexa-served-manifest.json"
$servedApk = Join-Path $env:TEMP "tradexa-served-$apkName"
curl.exe --fail --silent --show-error --max-time 30 -o $servedManifest $manifestUrl
if ($LASTEXITCODE -ne 0) { throw "The signed manifest was not served over HTTPS." }
curl.exe --fail --silent --show-error --max-time 120 -o $servedApk $apkUrl
if ($LASTEXITCODE -ne 0) { throw "The APK was not served over HTTPS." }
$servedHash = (Get-FileHash -Algorithm SHA256 $servedApk).Hash.ToLowerInvariant()
if ($servedHash -ne $hash) { throw "Served APK checksum does not match the local APK." }
Remove-Item $servedApk -Force
Write-Output "PUBLISHED versionCode=$versionCode versionName=$versionName"
Write-Output "MANIFEST $manifestUrl"
Write-Output "APK $apkUrl"
Write-Output "SHA256 $hash"
