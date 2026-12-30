# Starts the private update server on 127.0.0.1:8788. Does not register a scheduled task.
$ErrorActionPreference = "Stop"
$root = Join-Path $env:LOCALAPPDATA "Tradexa\updates\public"
New-Item -ItemType Directory -Force -Path (Join-Path $root "apk") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $root "notes") | Out-Null
$listeners = Get-NetTCPConnection -LocalPort 8788 -State Listen -ErrorAction SilentlyContinue
foreach ($listener in $listeners) {
    if ($listener.LocalAddress -ne "127.0.0.1") {
        throw "Port 8788 is already bound to $($listener.LocalAddress). Refusing to start."
    }
}
if ($listeners) {
    $owner = $listeners[0].OwningProcess
    $command = (Get-CimInstance Win32_Process -Filter "ProcessId=$owner" -ErrorAction SilentlyContinue).CommandLine
    if ($command -and $command -notlike "*update-server.mjs*") {
        throw "Port 8788 is in use by another process. The update server was not started."
    }
    Write-Output "Update server already listening on 127.0.0.1:8788"
    exit 0
}
$node = "C:\Program Files\nodejs\node.exe"
if (-not (Test-Path $node)) { throw "Node.js was not found at $node" }
$script = Join-Path $PSScriptRoot "update-server.mjs"
$logDir = Join-Path $env:LOCALAPPDATA "Tradexa\updates"
$env:TRADEXA_UPDATE_ROOT = $root
Start-Process -FilePath $node -ArgumentList @($script) -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logDir "server-out.log") -RedirectStandardError (Join-Path $logDir "server-err.log")
$deadline = (Get-Date).AddSeconds(10)
do {
    Start-Sleep -Milliseconds 200
    $ready = Get-NetTCPConnection -LocalPort 8788 -State Listen -ErrorAction SilentlyContinue |
        Where-Object { $_.LocalAddress -eq "127.0.0.1" }
} while (-not $ready -and (Get-Date) -lt $deadline)
if (-not $ready) { throw "The update server did not bind 127.0.0.1:8788. See $logDir\server-err.log" }
Write-Output "Update server listening on 127.0.0.1:8788"
Write-Output "Files: $root"
