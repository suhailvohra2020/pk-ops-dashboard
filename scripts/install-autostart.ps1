# Makes the live app start automatically when you log in to Windows, and restart if it crashes.
#
#   Install:  powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1
#   Remove:   powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1 -Remove
#
# Creates a Windows Task Scheduler task "PK Ops Dashboard" for your user (no admin rights needed).

param([switch]$Remove)

$ErrorActionPreference = "Stop"
$taskName = "PK Ops Dashboard"
$project = Split-Path $PSScriptRoot -Parent

if ($Remove) {
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "Removed the '$taskName' auto-start task."
  exit 0
}

$script = Join-Path $project "scripts\start-production.ps1"
$action = New-ScheduledTaskAction -Execute "powershell.exe" `
  -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`"" `
  -WorkingDirectory $project
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit ([TimeSpan]::Zero)

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings `
  -Description "Runs the PK Ops Dashboard Shopify app (production) from $project" -Force | Out-Null

Write-Host "Installed: '$taskName' will start the app every time you log in to Windows."
Write-Host "Start it now without logging out:  Start-ScheduledTask -TaskName '$taskName'"
Write-Host "Log file: $project\logs\production.log"
