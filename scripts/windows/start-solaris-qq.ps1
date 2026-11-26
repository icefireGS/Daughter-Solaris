# 启动她的 QQ（SnowCat / V8 通道，QQ 9.9.37）
#
# 用法：powershell -ExecutionPolicy Bypass -File start-solaris-qq.ps1
# 幂等：3001 已监听、或已有 QQ 正在登录时，什么都不做。
# 启动器本身加锁，避免看护和手动启动同时拉起多个 QQ。

$ErrorActionPreference = 'Continue'

$shell = 'D:\SnowCat.Portable\SnowCat.9.9.37-54395.Shell'
$uin = '700014'
$log = 'D:\NapCat\solaris-qq.log'
$lockPath = 'D:\NapCat\qq-starting.lock'

function Log($m) {
    Add-Content -Path $log -Value ((Get-Date).ToString('s') + ' ' + $m)
}

# 防止看护和手动/连续启动并发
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
    $up = Get-NetTCPConnection -State Listen -LocalPort 3001 -ErrorAction SilentlyContinue
    if ($up) {
        Log 'already up (3001 listening)'
        exit 0
    }

    # 关键：端口没起来不等于 QQ 没在跑（可能正在扫码/登录）。
    # 看护每 5 分钟跑一次；这里若不检查已有进程，会不断再拉一个 QQ。
    $existing = @(Get-Process QQ -ErrorAction SilentlyContinue)
    if ($existing.Count -gt 0) {
        Log ('qq process already running (count=' + $existing.Count + '), waiting for login; not starting another')
        $loginDeadline = (Get-Date).AddSeconds(60)
        while ((Get-Date) -lt $loginDeadline) {
            if (Get-NetTCPConnection -State Listen -LocalPort 3001 -ErrorAction SilentlyContinue) {
                Log 'up (3001 listening)'
                exit 0
            }
            Start-Sleep -Seconds 3
        }
        Log 'still waiting for login; leaving existing process alone'
        exit 0
    }

    if (-not (Test-Path (Join-Path $shell 'QQ.exe'))) {
        Log "shell missing: $shell"
        exit 1
    }

    # ensure injector files are present (idempotent)
    $buildDir = 'D:\SnowCat.Portable\tools\build'
    Copy-Item (Join-Path $buildDir 'winmm-v8.dll') (Join-Path $shell 'winmm.dll') -Force -ErrorAction SilentlyContinue
    Copy-Item (Join-Path $buildDir 'snowcat-boot.js') (Join-Path $shell 'snowcat-boot.js') -Force -ErrorAction SilentlyContinue
    Copy-Item (Join-Path $buildDir 'napcat.mjs') (Join-Path $shell 'napcat.mjs') -Force -ErrorAction SilentlyContinue

    Log 'starting SnowCat shell'
    Start-Process -FilePath (Join-Path $shell 'QQ.exe') -ArgumentList @('--enable-logging','-q',$uin) -WorkingDirectory $shell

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
