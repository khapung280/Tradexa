# Run this in your own PowerShell window. It prompts for passwords and does not print them.
# It refuses to overwrite a keystore that already exists.

$ErrorActionPreference = "Stop"
$signing = Join-Path $env:USERPROFILE ".tradexa\signing"
$apkStore = Join-Path $signing "tradexa-release.p12"
$manifestStore = Join-Path $signing "tradexa-manifest.p12"
$publicFile = Join-Path $signing "manifest-public.spki"
New-Item -ItemType Directory -Force -Path $signing | Out-Null
if (Test-Path $apkStore) { throw "Refusing to overwrite $apkStore" }
if (Test-Path $manifestStore) { throw "Refusing to overwrite $manifestStore" }

function Read-ConfirmedPassword([string]$label) {
    $first = Read-Host -AsSecureString "$label password, at least 12 characters"
    $second = Read-Host -AsSecureString "Repeat the $label password"
    $firstText = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($first))
    $secondText = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($second))
    if ($firstText -ne $secondText -or $firstText.Length -lt 12) {
        throw "The $label passwords did not match or were shorter than 12 characters."
    }
    return $firstText
}

$apkPassword = Read-ConfirmedPassword "APK keystore"
$manifestPassword = Read-ConfirmedPassword "manifest keystore"
$keytool = "C:\Program Files\Java\jdk-21\bin\keytool.exe"
$env:TRADEXA_APK_KEYSTORE_PASSWORD = $apkPassword
$env:TRADEXA_MANIFEST_KEYSTORE_PASSWORD = $manifestPassword
try {
    & $keytool -genkeypair -alias tradexa-release -keyalg RSA -keysize 4096 -sigalg SHA256withRSA -validity 9125 -storetype PKCS12 -keystore $apkStore -storepass:env TRADEXA_APK_KEYSTORE_PASSWORD -keypass:env TRADEXA_APK_KEYSTORE_PASSWORD -dname "CN=Tradexa Release, O=Tradexa, C=NP"
    if ($LASTEXITCODE -ne 0) { throw "APK key creation failed." }
    & $keytool -genkeypair -alias tradexa-manifest -keyalg RSA -keysize 4096 -sigalg SHA256withRSA -validity 9125 -storetype PKCS12 -keystore $manifestStore -storepass:env TRADEXA_MANIFEST_KEYSTORE_PASSWORD -keypass:env TRADEXA_MANIFEST_KEYSTORE_PASSWORD -dname "CN=Tradexa Manifest, O=Tradexa, C=NP"
    if ($LASTEXITCODE -ne 0) { throw "Manifest key creation failed." }
    $java = "C:\Program Files\Java\jdk-21\bin\java.exe"
    $source = Join-Path $env:TEMP "ExportManifestSpki.java"
    @'
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyStore;
import java.util.Base64;
public class ExportManifestSpki {
    public static void main(String[] args) throws Exception {
        KeyStore store = KeyStore.getInstance("PKCS12");
        char[] password = System.getenv("TRADEXA_MANIFEST_KEYSTORE_PASSWORD").toCharArray();
        try (var input = Files.newInputStream(Path.of(args[0]))) { store.load(input, password); }
        byte[] encoded = store.getCertificate(args[1]).getPublicKey().getEncoded();
        Files.writeString(Path.of(args[2]), Base64.getEncoder().encodeToString(encoded));
    }
}
'@ | Set-Content -Path $source -Encoding ascii
    & $java --source 21 $source $manifestStore tradexa-manifest $publicFile
    if ($LASTEXITCODE -ne 0) { throw "Public key export failed." }
    & $keytool -list -keystore $apkStore -storepass:env TRADEXA_APK_KEYSTORE_PASSWORD -alias tradexa-release
} finally {
    Remove-Item Env:TRADEXA_APK_KEYSTORE_PASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:TRADEXA_MANIFEST_KEYSTORE_PASSWORD -ErrorAction SilentlyContinue
}
Write-Output "APK keystore: $apkStore"
Write-Output "Manifest keystore: $manifestStore"
Write-Output "Manifest public key: $publicFile"
Write-Output "Copy both keystores and both passwords to an encrypted backup that is not this PC."
