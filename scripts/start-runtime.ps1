# Keep her alive in the background. ASCII only.
# Installed as a Startup item (no admin needed). Restarts her if the process dies.
# Stop: create %USERPROFILE%\daughter\.no-restart then kill the powershell process.

$ErrorActionPreference = 'Continue'

$repo = 'D:\Daughter-Solaris'
$nodeBin = 'C:\Users\USER\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin'
$node = Join-Path $nodeBin 'node.exe'
$pnpm = 'C:\Users\USER\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\pnpm\bin\pnpm.mjs'
$logDir = Join-Path $env:USERPROFILE 'daughter\log'
$launcherLog = Join-Path $logDir 'runtime-launcher.log'

# tsx / pnpm spawn "node" themselves: the hidden window does not inherit PATH.
$env:PATH = $nodeBin + ';' + $env:PATH

if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Force -Path $logDir | Out-Null }

function Say($msg) {
    $line = (Get-Date).ToString('s') + ' ' + $msg
    Add-Content -Path $launcherLog -Value $line
}

Say 'launcher started'
Set-Location $repo

while ($true) {
    if (Test-Path (Join-Path $env:USERPROFILE 'daughter\.no-restart')) {
        Say 'stop flag found, exiting'
        break
    }

    Say 'starting serve'
    try {
        & $node $pnpm serve 2>&1 | ForEach-Object { Say $_ }
    } catch {
        Say ('serve threw: ' + $_.Exception.Message)
    }

    Say 'serve exited, waiting 60s'
    Start-Sleep -Seconds 60
}
