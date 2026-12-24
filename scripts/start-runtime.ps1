# Keep her alive in the background. ASCII only.
# IDEMPOTENT: if her runtime is already alive, do not start a second one.
# Installed as a Startup item. Restarts her if the process dies.
# Stop: create %USERPROFILE%\daughter\.no-restart then kill the powershell process.

$ErrorActionPreference = 'Continue'

$repo = 'D:\Daughter-Solaris'
$nodeBin = (Join-Path $env:USERPROFILE '.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin')
$node = Join-Path $nodeBin 'node.exe'
$pnpm = (Join-Path $env:USERPROFILE '.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\pnpm\bin\pnpm.mjs')
$logDir = Join-Path $env:USERPROFILE 'daughter\log'
$launcherLog = Join-Path $logDir 'runtime-launcher.log'
$lockPath = Join-Path $env:USERPROFILE 'daughter\.lock'

$env:PATH = $nodeBin + ';' + $env:PATH

if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Force -Path $logDir | Out-Null }

function Say($msg) {
    $line = (Get-Date).ToString('s') + ' ' + $msg
    Add-Content -Path $launcherLog -Value $line
    Write-Host $msg
}

# Is her runtime already alive? (lock file + pid check)
function Get-RunningPid {
    if (-not (Test-Path $lockPath)) { return 0 }
    try {
        $lock = Get-Content $lockPath -Raw | ConvertFrom-Json
        $pidValue = [int]$lock.pid
        if ($pidValue -le 0) { return 0 }
        $proc = Get-Process -Id $pidValue -ErrorAction SilentlyContinue
        if ($null -eq $proc) { return 0 }
        return $pidValue
    } catch {
        return 0
    }
}

function Ensure-NapCat {
    if (Get-NetTCPConnection -State Listen -LocalPort 3001 -ErrorAction SilentlyContinue) { return }
    Say 'napcat is down, starting it'
    $task = Get-ScheduledTask -TaskName 'DaughterSolaris-QQ' -ErrorAction SilentlyContinue
    if ($null -ne $task) {
        try {
            Start-ScheduledTask -TaskName 'DaughterSolaris-QQ'
            Say 'napcat start requested'
            return
        } catch { }
    }
    try {
        Start-Process -FilePath 'D:\NapCat\shell\NapCatWinBootMain.exe' -WorkingDirectory 'D:\NapCat\shell' -Verb RunAs
        Say 'napcat started directly'
    } catch {
        Say ('napcat start failed: ' + $_.Exception.Message)
    }
}

Say 'launcher started'
Set-Location $repo

$already = Get-RunningPid
if ($already -gt 0) {
    Say ('she is already running (pid ' + $already + ') - this launcher is not needed')
    Start-Sleep -Seconds 2
    exit 0
}

while ($true) {
    if (Test-Path (Join-Path $env:USERPROFILE 'daughter\.no-restart')) {
        Say 'stop flag found, exiting'
        break
    }

    # Someone else may have started her meanwhile (another double-click,
    # startup item, manual run). Never run two.
    $running = Get-RunningPid
    if ($running -gt 0) {
        Say ('she is running (pid ' + $running + ') - waiting instead of starting another')
        Start-Sleep -Seconds 60
        continue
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
