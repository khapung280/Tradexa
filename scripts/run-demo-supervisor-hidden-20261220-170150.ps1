$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$cmd = Join-Path $PSScriptRoot "run-demo-supervisor.cmd"

$p = Start-Process `
    -FilePath "$env:SystemRoot\System32\cmd.exe" `
    -ArgumentList "/d /c `"$cmd`"" `
    -WorkingDirectory $root `
    -WindowStyle Hidden `
    -Wait `
    -PassThru

exit $p.ExitCode
