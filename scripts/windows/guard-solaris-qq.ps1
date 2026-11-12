# 她的 QQ 看护：端口检查 → 版本漂移检测 → 必要时从备份恢复 → 启动
#
# 背景：QQ 会在 versions\ 里自我升级，升级后 SnowCat 注入内核不匹配，
# 表现为 QQ 报"文件已损坏"或端口不监听。这里不锁 ACL（QQ 需要写 versions），
# 改为：版本一变就还原到备份的可用运行时。
#
# 由 DaughterSolaris-QQ-Watchdog 每 5 分钟调用（提权或普通均可）。

$ErrorActionPreference = 'Continue'

$shell = 'D:\SnowCat.Portable\SnowCat.9.9.37-54395.Shell'
$backup = 'D:\SnowCat.Portable\backup\shell-9.9.37-54395'
$expected = '9.9.37-54395'
$log = 'D:\NapCat\solaris-qq.log'

function Log($m) { Add-Content -Path $log -Value ((Get-Date).ToString('s') + ' guard: ' + $m) }

# 已经在线就什么都不做
if (Get-NetTCPConnection -State Listen -LocalPort 3001 -ErrorAction SilentlyContinue) {
    exit 0
}

# 版本漂移检测
$versions = Join-Path $shell 'versions'
$dirs = @(Get-ChildItem $versions -Directory -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Name)
$drifted = ($dirs.Count -eq 0) -or ($dirs -notcontains $expected)
if ($drifted) {
    Log ('version drift: ' + ($dirs -join ',') + ' -> restore backup')
    if (Test-Path $backup) {
        # 先确保 QQ 不在跑，否则文件被占用
        Get-Process QQ -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 3
        Start-Process robocopy.exe -ArgumentList @($backup, $shell, "/MIR", "/COPY:DAT", "/R:1", "/W:1", "/MT:8", "/NFL", "/NDL", "/NP") -Wait -NoNewWindow | Out-Null
        Log ('restored (exit ' + $LASTEXITCODE + ')')
    } else {
        Log 'backup missing — cannot restore'
    }
} else {
    Log 'version ok, starting'
}

& powershell.exe -NoProfile -ExecutionPolicy Bypass -File 'D:\Daughter-Solaris\scripts\windows\start-solaris-qq.ps1'
if (Get-NetTCPConnection -State Listen -LocalPort 3001 -ErrorAction SilentlyContinue) {
    Log 'up'
} else {
    Log 'still down (maybe needs login)'
}
