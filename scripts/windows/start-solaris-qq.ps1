# Start her QQ (SnowCat / V8 channel, QQ 9.9.37)
#
# Usage: powershell -ExecutionPolicy Bypass -File start-solaris-qq.ps1
# Idempotent: do nothing if 3001 is up or QQ is already waiting for login.
# The starter has a lock so watchdog and manual starts cannot launch several QQs.

$ErrorActionPreference = 'Continue'

$shell = 'D:\SnowCat.Portable\SnowCat.9.9.37-54395.Shell'
$identityHome = if ($env:SOLARIS_HOME) { $env:SOLARIS_HOME } else { Join-Path $HOME 'daughter' }
$uin = (Get-Content -LiteralPath (Join-Path $identityHome 'private-identity.json') -Raw -Encoding UTF8 | ConvertFrom-Json).qqSelfId
if ($uin -notmatch '^[1-9][0-9]{4,11}$') { throw 'Missing QQ identity' }
$log = 'D:\NapCat\solaris-qq.log'
$lockPath = 'D:\NapCat\qq-starting.lock'
$pauseFile = 'D:\NapCat\qq-login-pause-until.txt'
$lastLaunchFile = 'D:\NapCat\qq-last-launch.txt'
$cooldownMinutes = 60

function Log($m) {
    Add-Content -Path $log -Value ((Get-Date).ToString('s') + ' ' + $m)
}

# Prevent concurrent starts.
$lock = $null
try {
    $lock = [IO.File]::Open($lockPath, 'CreateNew', 'Write', 'None')
} catch {
    try {
        $age = (Get-Date) - (Get-Item $lockPath).LastWriteTime
        if ($age.TotalSeconds -gt 120) {
            Remove-Item $lockPath -Force -ErrorAction SilentlyContinue
            $lock = [IO.File]::Open($lockPath, 'CreateNew', 'Write', 'None')
        }
    } catch {
        $lock = $null
    }
    if ($null -eq $lock) {
        Log 'another starter is running; skip'
        exit 0
    }
}

try {
    # Risk-control pause: never start while the pause file is in the future.
    if (Test-Path $pauseFile) {
        try {
            $pauseUntil = [datetime]::Parse((Get-Content $pauseFile -Raw).Trim())
            if ((Get-Date) -lt $pauseUntil) {
                Log ('login paused until ' + $pauseUntil.ToString('s') + '; skip')
                exit 0
            }
            Remove-Item $pauseFile -Force -ErrorAction SilentlyContinue
        } catch {
            Remove-Item $pauseFile -Force -ErrorAction SilentlyContinue
        }
    }

    # Minimum 60 minutes between real launch attempts.
    if (Test-Path $lastLaunchFile) {
        try {
            $lastLaunch = [datetime]::Parse((Get-Content $lastLaunchFile -Raw).Trim())
            if (((Get-Date) - $lastLaunch).TotalMinutes -lt $cooldownMinutes) {
                Log ('login cooldown active (' + [math]::Round(((Get-Date) - $lastLaunch).TotalMinutes, 1) + ' min); skip')
                exit 0
            }
        } catch {
            Remove-Item $lastLaunchFile -Force -ErrorAction SilentlyContinue
        }
    }

    $up = Get-NetTCPConnection -State Listen -LocalPort 3001 -ErrorAction SilentlyContinue
    if ($up) {
        Log 'already up (3001 listening)'
        exit 0
    }

    # Port down does not mean QQ is not running: it may be waiting for login.
    # Only count live Solaris QQ processes; if they have been stuck without port 3001
    # for > 3 minutes (or after a 60s grace wait), terminate the stale Solaris QQ processes
    # so we can relaunch cleanly instead of getting stuck forever.
    $existing = @(
        Get-CimInstance Win32_Process -Filter "Name='QQ.exe'" -ErrorAction SilentlyContinue |
            Where-Object {
                $_.ExecutablePath -and (
                    $_.ExecutablePath -like 'D:\SnowCat.Portable\Solaris.QQ.Desktop\*' -or
                    $_.ExecutablePath -like 'D:\SnowCat.Portable\SnowCat.9.9.37-54395.Shell\*'
                )
            }
    )
    if ($existing.Count -gt 0) {
        $oldestAgeSec = 0
        foreach ($p in $existing) {
            if ($p.CreationDate) {
                $ageSec = ((Get-Date) - $p.CreationDate).TotalSeconds
                if ($ageSec -gt $oldestAgeSec) { $oldestAgeSec = $ageSec }
            }
        }
        if ($oldestAgeSec -lt 180) {
            Log ('solaris qq process already running (count=' + $existing.Count + ', age=' + [math]::Round($oldestAgeSec) + 's), waiting up to 60s for login')
            $loginDeadline = (Get-Date).AddSeconds(60)
            while ((Get-Date) -lt $loginDeadline) {
                if (Get-NetTCPConnection -State Listen -LocalPort 3001 -ErrorAction SilentlyContinue) {
                    Log 'up (3001 listening)'
                    exit 0
                }
                Start-Sleep -Seconds 3
            }
        }
        Log ('cleaning stale solaris qq processes (count=' + $existing.Count + ') with no 3001 listener')
        foreach ($p in $existing) {
            Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
        }
        Start-Sleep -Seconds 2
    }

    $desktopRoot = 'D:\SnowCat.Portable\Solaris.QQ.Desktop'
    $desktopFw = Join-Path $desktopRoot 'napcat-framework'
    $desktopLauncher = Join-Path $desktopFw 'napimain.exe'
    $desktopBat = 'D:\SnowCat.Portable\start-solaris-qq-native.bat'
    if (Test-Path $desktopLauncher) {
        Log 'starting Solaris Desktop QQ + NapCat.Framework (Medium integrity)'
        Set-Content -Path $lastLaunchFile -Value ((Get-Date).ToString('o')) -Encoding ASCII
        foreach ($n in 'https_proxy','HTTPS_PROXY','http_proxy','HTTP_PROXY') {
            Remove-Item "Env:$n" -ErrorAction SilentlyContinue
        }
        # If this script is running elevated (e.g. from Watchdog), launch via explorer.exe
        # so QQ.exe runs at Medium integrity and Windows UIPI never blocks voice-sidecar UI clicks.
        $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
            [Security.Principal.WindowsBuiltInRole]::Administrator
        )
        if ($isAdmin -and (Test-Path $desktopBat)) {
            Start-Process -FilePath 'explorer.exe' -ArgumentList $desktopBat
        } else {
            $qqExe = Join-Path $desktopRoot 'QQ.exe'
            $injDll = Join-Path $desktopFw 'napiloader.dll'
            $mainJs = ($desktopFw.Replace('\', '/')) + '/nativeLoader.cjs'
            Start-Process -FilePath $desktopLauncher -ArgumentList @($qqExe, $injDll, $mainJs) -WorkingDirectory $desktopFw
        }
    } else {
        if (-not (Test-Path (Join-Path $shell 'QQ.exe'))) {
            Log "shell missing: $shell"
            exit 1
        }

        # Ensure injector files are present (idempotent).
        $buildDir = 'D:\SnowCat.Portable\tools\build'
        Copy-Item (Join-Path $buildDir 'winmm-v8.dll') (Join-Path $shell 'winmm.dll') -Force -ErrorAction SilentlyContinue
        Copy-Item (Join-Path $buildDir 'snowcat-boot.js') (Join-Path $shell 'snowcat-boot.js') -Force -ErrorAction SilentlyContinue
        Copy-Item (Join-Path $buildDir 'napcat.mjs') (Join-Path $shell 'napcat.mjs') -Force -ErrorAction SilentlyContinue

        Log 'starting SnowCat shell'
        Set-Content -Path $lastLaunchFile -Value ((Get-Date).ToString('o')) -Encoding ASCII
        Start-Process -FilePath (Join-Path $shell 'QQ.exe') -ArgumentList @('--enable-logging','-q',$uin) -WorkingDirectory $shell
    }

    $deadline = (Get-Date).AddSeconds(90)
    while ((Get-Date) -lt $deadline) {
        if (Get-NetTCPConnection -State Listen -LocalPort 3001 -ErrorAction SilentlyContinue) {
            Log 'up (3001 listening)'
            exit 0
        }
        Start-Sleep -Seconds 3
    }

    Log 'timeout: 3001 not listening (may need re-login scan)'
    exit 1
} finally {
    if ($null -ne $lock) {
        $lock.Close()
        Remove-Item $lockPath -Force -ErrorAction SilentlyContinue
    }
}
