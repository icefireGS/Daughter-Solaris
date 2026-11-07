# Bring her QQ (NapCat) up through the scheduled task. ASCII only.
$ErrorActionPreference = 'Continue'
$taskName = 'DaughterSolaris-QQ'

$task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($null -eq $task) {
    Write-Output 'task-missing'
    exit 1
}

Write-Output ('task-state: ' + $task.State)
try {
    Start-ScheduledTask -TaskName $taskName
    Write-Output 'started'
} catch {
    Write-Output ('start-failed: ' + $_.Exception.Message)
    exit 1
}

Start-Sleep -Seconds 25
$listening = Get-NetTCPConnection -State Listen -LocalPort 3001 -ErrorAction SilentlyContinue
if ($listening) { Write-Output 'port-3001: up' } else { Write-Output 'port-3001: down' }
