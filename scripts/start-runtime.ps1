# Keep her alive in the background. ASCII only.
# Installed as a Startup item (no admin needed). Restarts her if the process dies.
# Also makes sure NapCat (her QQ) is up before she runs.
# Stop: create %USERPROFILE%\daughter\.no-restart then kill the powershell process.

$ErrorActionPreference = 'Continue'

$repo = 'D:\Daughter-Solaris'
$nodeBin = 'C:\Users\USER\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin'
$node = Join-Path $nodeBin 'node.exe'
$pnpm = 'C:\Users\USER\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\pnpm\bin\pnpm.mjs'
$logDir = Join-Path $env:USERPROFILE 'daughter\log'
$launcherLog = Join-Path $logDir 'runtime-launcher.log'
$qqTask = 'DaughterSolaris-QQ'

# tsx / pnpm spawn "node" themselves: the hidden window does not inherit PATH.
$env:PATH = $nodeBin + ';' + $env:PATH

if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Force -Path $logDir | Out-Null }

function Say($msg) {
    $line = (Get-Date).ToString('s') + ' ' + $msg
    Add-Content -Path $launcherLog -Value $line
}

# Her QQ lives in NapCat. If port 3001 is not listening, her ears are gone.
function Ensure-NapCat {
    $listening = Get-NetTCPConnection -State Listen -LocalPort 3001 -ErrorAction SilentlyContinue
    if ($listening) { return }

    Say 'napcat is down, starting it'
    $task = Get-ScheduledTask -TaskName $qqTask -ErrorAction SilentlyContinue
    if ($null -ne $task) {
        try {
            Start-ScheduledTask -TaskName $qqTask
            Say 'napcat start requested via scheduled task'
            return
        } catch {
            Say ('scheduled task failed: ' + $_.Exception.Message)
        }
    }

    # no task: try the launcher directly (may need admin; will fail quietly)
    try {
        Start-Process -FilePath 'D:\NapCat\shell\NapCatWinBootMain.exe' `
            -ArgumentList @('D:\QQ\QQ.exe', 'D:\NapCat\shell\NapCatWinBootHook.dll') `
            -WorkingDirectory 'D:\NapCat\shell' -Verb RunAs
        Say 'napcat started directly'
    } catch {
        Say ('napcat start failed: ' + $_.Exception.Message)
    }
}

Say 'launcher started'
Set-Location $repo

while ($true) {
    if (Test-Path (Join-Path $env:USERPROFILE 'daughter\.no-restart')) {
        Say 'stop flag found, exiting'
        break
    }

    Ensure-NapCat

    Say 'starting serve'
    try {
        & $node $pnpm serve 2>&1 | ForEach-Object { Say $_ }
    } catch {
        Say ('serve threw: ' + $_.Exception.Message)
    }

    Say 'serve exited, waiting 60s'
    Start-Sleep -Seconds 60
}
