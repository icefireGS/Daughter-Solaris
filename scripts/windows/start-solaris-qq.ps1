# 启动她的 QQ（SnowCat / V8 通道，QQ 9.9.37）
#
# 用法：powershell -ExecutionPolicy Bypass -File start-solaris-qq.ps1
# 幂等：3001 已监听就什么都不做（避免重复登录触发风控）。

$ErrorActionPreference = 'Continue'

$shell = 'D:\SnowCat.Portable\SnowCat.9.9.37-54395.Shell'
$uin = '700014'
$log = 'D:\NapCat\solaris-qq.log'

function Log($m) {
    Add-Content -Path $log -Value ((Get-Date).ToString('s') + ' ' + $m)
}

$up = Get-NetTCPConnection -State Listen -LocalPort 3001 -ErrorAction SilentlyContinue
if ($up) {
    Log 'already up (3001 listening)'
    exit 0
}

if (-not (Test-Path (Join-Path $shell 'QQ.exe'))) {
    Log "shell missing: $shell"
    exit 1
}

# 注入器所需的文件必须在位（幂等部署）
$build = 'D:\SnowCat.Portable\tools\build'
Copy-Item (Join-Path $build 'winmm-v8.dll') (Join-Path $shell 'winmm.dll') -Force -ErrorAction SilentlyContinue
Copy-Item (Join-Path $build 'snowcat-boot.js') (Join-Path $shell 'snowcat-boot.js') -Force -ErrorAction SilentlyContinue
Copy-Item (Join-Path $build 'napcat.mjs') (Join-Path $shell 'napcat.mjs') -Force -ErrorAction SilentlyContinue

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
