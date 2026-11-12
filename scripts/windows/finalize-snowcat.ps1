# 收尾：禁用旧 NapCat 开机任务 + 锁定便携 QQ 版本（需要管理员）
#
# 用法（管理员）：
#   powershell -ExecutionPolicy Bypass -File D:\Daughter-Solaris\scripts\windows\finalize-snowcat.ps1
# 回滚：
#   powershell -ExecutionPolicy Bypass -File D:\Daughter-Solaris\scripts\windows\finalize-snowcat.ps1 -Rollback

param([switch]$Rollback)

$ErrorActionPreference = 'Continue'
$user = "$env:USERDOMAIN\$env:USERNAME"
$shell = 'D:\SnowCat.Portable\SnowCat.9.9.37-54395.Shell'
$versions = Join-Path $shell 'versions'
$log = 'D:\NapCat\solaris-qq.log'

function Log($m) {
    Add-Content -Path $log -Value ((Get-Date).ToString('s') + ' finalize: ' + $m)
    Write-Host $m
}

if ($Rollback) {
    Log 'ROLLBACK: 恢复 versions 写入权限'
    icacls $versions /remove:d $user | Out-Null
    Log ('icacls 已移除拒绝项')
    exit 0
}

# ① 禁用旧的 NapCat 开机任务
$old = schtasks /query /tn "DaughterSolaris-QQ" 2>&1
if ($LASTEXITCODE -eq 0) {
    schtasks /Change /TN "DaughterSolaris-QQ" /DISABLE 2>&1 | Out-Null
    Log '旧任务 DaughterSolaris-QQ 已禁用'
} else {
    Log '旧任务不存在（跳过）'
}

# ② 锁定便携 QQ 版本：当前用户不能写 versions 目录
icacls $versions /deny "${user}:(OI)(CI)(W)" 2>&1 | Out-Null
$deny = (icacls $versions 2>&1 | Select-String "DENY|拒绝")
Log ('versions 锁定: ' + ($deny -join ' | '))

# ③ 记录
Set-Content -Path 'D:\NapCat\PINNED.txt' -Value @"
锁定时间: $(Get-Date -Format s)
QQ 运行时: $shell (9.9.37-54395)
QQ 通道  : SnowCat V8 (napcat.mjs 4.18.42 内核)
版本策略 : versions 目录对 $user 拒写 —— QQ 无法自我升级
回滚命令 : powershell -File D:\Daughter-Solaris\scripts\windows\finalize-snowcat.ps1 -Rollback
"@ -Encoding utf8
Log 'PINNED.txt 已写入'
Log '完成'
