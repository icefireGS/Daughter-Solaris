# 锁定版本 + 关闭 Windows 自动重启（需要管理员）
#
# 1. Windows 更新改成"通知我，由我选时间"（不自动下载/不自动重启）
# 2. 锁定她的 QQ 客户端：D:\QQ-her 的版本目录拒绝写入 → QQ 无法自我升级
# 3. 打印结果
#
# 用法：右键"以管理员身份运行 PowerShell"，然后：
#   powershell -ExecutionPolicy Bypass -File D:\Daughter-Solaris\scripts\windows\lock-autoupdate.ps1

param([switch]$SkipQq)
$ErrorActionPreference = 'Continue'
$user = "$env:USERDOMAIN\$env:USERNAME"

Write-Host "== 1) Windows 更新：改为通知模式 =="
$au = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU'
New-Item -Path $au -Force | Out-Null
Set-ItemProperty -Path $au -Name NoAutoUpdate -Value 1 -Type DWord
Set-ItemProperty -Path $au -Name AUOptions -Value 2 -Type DWord
Set-ItemProperty -Path $au -Name NoAutoRebootWithLoggedOnUsers -Value 1 -Type DWord

$wu = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate'
New-Item -Path $wu -Force | Out-Null
# 活动时间放宽：8:00 - 23:00（期间不重启）
Set-ItemProperty -Path $wu -Name ActiveHoursStart -Value 8 -Type DWord
Set-ItemProperty -Path $wu -Name ActiveHoursEnd -Value 23 -Type DWord
Set-ItemProperty -Path $wu -Name SmartScheduler -Value '0' -Type String

Write-Host "   NoAutoUpdate=1  AUOptions=2  NoAutoRebootWithLoggedOnUsers=1"
Write-Host "   活动时间 8:00-23:00"

if ($SkipQq) { Write-Host "== 2) 跳过 QQ 版本锁定（-SkipQq）==" } else {
Write-Host "== 2) 锁定她的 QQ 版本 =="
$versions = 'D:\QQ-her\versions'
if (Test-Path $versions) {
    # 拒绝当前用户写入版本目录：QQ 无法替换版本文件/写更新记录
    icacls $versions /deny "${user}:(OI)(CI)(W)" | Out-Null
    Write-Host "   已拒绝 $user 写入 $versions"
} else {
    Write-Host "   跳过：$versions 不存在"
}

# 锁住 NapCat 目录里的版本标记（防手工覆盖）
Set-Content -Path 'D:\NapCat\PINNED.txt' -Value @"
QQ      = D:\QQ-her  (9.9.37 / 由 QQ-her 独立客户端承载)
NapCat  = D:\NapCat\shell (锁定版本，修改前先备份)
说明    = 版本已锁定。升级 QQ 或 NapCat 前，先备份 D:\QQ-her 与 D:\NapCat\shell，
          并确认 NapCat 支持目标 QQ 版本；升级完成后重新运行本脚本锁定。
"@ -Encoding utf8
Write-Host "   写入 D:\NapCat\PINNED.txt"

Write-Host "== 3) 结果 =="
Get-ItemProperty -Path $au | Select-Object NoAutoUpdate,AUOptions,NoAutoRebootWithLoggedOnUsers | Format-List
(icacls $versions 2>$null | Select-String 'DENY|拒绝' | Out-String)
}
Write-Host "完成。之后系统更新只会通知，不会自己重启。"
