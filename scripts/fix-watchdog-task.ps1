# One-shot: make the watchdog task launch via wscript (no console window ever).
# Must run elevated (the task was created elevated).
$ErrorActionPreference = 'Stop'

$action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument '"D:\NapCat\watchdog-hidden.vbs"'
Set-ScheduledTask -TaskName 'DaughterSolaris-QQ-Watchdog' -Action $action | Out-Null

$t = Get-ScheduledTask -TaskName 'DaughterSolaris-QQ-Watchdog'
Write-Output ('execute: ' + $t.Actions[0].Execute)
Write-Output ('args: ' + $t.Actions[0].Arguments)
