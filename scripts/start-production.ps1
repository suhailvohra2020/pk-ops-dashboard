# Starts the LIVE app on this PC (production mode, port 3000).
#
#   Run:  powershell -ExecutionPolicy Bypass -File scripts\start-production.ps1
#
# - Reads settings from .env.production (never prints any value).
# - Applies database updates to the live database (prisma\prod.sqlite).
# - Builds the app if needed (or always with -Rebuild), then starts it.
# - Writes a log to logs\production.log.
# Stop it with Ctrl+C (or end the scheduled task).

param(
  [string]$EnvFile = ".env.production",
  [switch]$Rebuild
)

$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)
New-Item -ItemType Directory -Force logs | Out-Null
$log = Join-Path (Get-Location) "logs\production.log"

function Write-Log([string]$msg) {
  $line = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $msg"
  Write-Host $line
  Add-Content -Path $log -Value $line
}

# Run a tool through cmd.exe, appending its output to the log. (Windows PowerShell 5.1 would otherwise
# treat normal tool messages written to stderr as fatal errors.)
function Invoke-Logged([string]$cmd) {
  cmd.exe /d /c "$cmd >> `"$log`" 2>&1"
  return $LASTEXITCODE
}

if (-not (Test-Path $EnvFile)) { Write-Log "ERROR: $EnvFile not found."; exit 1 }

# Load KEY=VALUE lines into this process only. Values are never printed.
foreach ($raw in Get-Content $EnvFile) {
  $line = $raw.Trim()
  if (-not $line -or $line.StartsWith("#") -or -not $line.Contains("=")) { continue }
  $i = $line.IndexOf("=")
  $key = $line.Substring(0, $i).Trim()
  $value = $line.Substring($i + 1).Trim().Trim('"')
  if ($value) { [Environment]::SetEnvironmentVariable($key, $value, "Process") }
}

# Required settings (only names are reported, never values)
$required = "SHOPIFY_API_KEY", "SHOPIFY_API_SECRET", "SHOPIFY_APP_URL", "SCOPES", "DATABASE_URL", "ENCRYPTION_KEY", "CRON_SECRET"
$missing = $required | Where-Object { -not [Environment]::GetEnvironmentVariable($_, "Process") }
if ($missing) {
  Write-Log "ERROR: these settings are empty in ${EnvFile}: $($missing -join ', '). Fill them in with Notepad and run again."
  exit 1
}
$env:NODE_ENV = "production"
if (-not $env:PORT) { $env:PORT = "3000" }

$dbFile = "prisma\" + ($env:DATABASE_URL -replace '^file:', '')
Write-Log "Applying database updates ($dbFile)..."
if ((Invoke-Logged "npx prisma migrate deploy") -ne 0) { Write-Log "ERROR: database update failed. See $log"; exit 1 }

if ($Rebuild -or -not (Test-Path "build\server\index.js")) {
  Write-Log "Building the app (takes about a minute)..."
  if ((Invoke-Logged "npx prisma generate") -ne 0) { Write-Log "ERROR: prisma generate failed. See $log"; exit 1 }
  if ((Invoke-Logged "npm run build") -ne 0) { Write-Log "ERROR: build failed. See $log"; exit 1 }
}

Write-Log "Starting PK Ops Dashboard on http://localhost:$($env:PORT) (public address: $($env:SHOPIFY_APP_URL))"
$code = Invoke-Logged "npx react-router-serve .\build\server\index.js"
Write-Log "App stopped (exit code $code)."
exit $code
