# RC2.1 speed (audit H-RC21-2): switch pushed chat replies on only where IIS passes them on line by line.
#
# A typed chat turn can send the rest of its reply down the same response as its early answer (ENGAGE_TURN_PUSH=on,
# server/shared/early-answer.ts). Behind IIS ARR's default response buffer both lines would arrive only when the turn
# ends, holding the early answer back, so pushing stays off until this script has:
#   1. set ARR's server-level responseBufferLimit to 0 and read it back;
#   2. proved through this server's IIS site that the two lines of /api/health/push-probe arrive apart
#      (scripts/check-push-iis.mjs, real hostname for SNI, local address);
# and only then writes ENGAGE_TURN_PUSH=on into the application .env. If either step fails it writes
# ENGAGE_TURN_PUSH=off. When the value changes it restarts the API once and waits for it to be ready again.
# Called by deploy/Install-Application-Backends.ps1 and deploy/Update-Application-Backends.ps1 for Engage, from the
# application folder (it is copied with scripts/). Safe to run again.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$AppRoot,[Parameter(Mandatory)][string]$ServiceName,[Parameter(Mandatory)][int]$Port,
  [ValidateSet('Live','Dev')][string]$Environment = 'Live',[string]$Node = 'C:\DetentRuntime\node-v24.22.2-win-x64\node.exe')
$ErrorActionPreference = 'Stop'
$envFile = Join-Path $AppRoot '.env'
if (!(Test-Path -LiteralPath $envFile)) { throw "$envFile was not found." }
$push = 'off'
try {
  Import-Module WebAdministration
  Set-WebConfigurationProperty -PSPath 'MACHINE/WEBROOT/APPHOST' -Filter 'system.webServer/proxy' -Name 'responseBufferLimit' -Value 0
  $limit = [int](Get-WebConfigurationProperty -PSPath 'MACHINE/WEBROOT/APPHOST' -Filter 'system.webServer/proxy' -Name 'responseBufferLimit').Value
  if ($limit -ne 0) { Write-Warning "ARR responseBufferLimit reads $limit after setting it to 0. Pushed replies stay off." }
  else {
    $probeArgs = @((Join-Path $AppRoot 'scripts\check-push-iis.mjs'),'engage')
    if ($Environment -eq 'Dev') { $probeArgs += '--dev' }
    & $Node @probeArgs
    if ($LASTEXITCODE -eq 0) { $push = 'on' } else { Write-Warning 'IIS still delivers the push probe in one piece (buffering or compression). Pushed replies stay off; typed chat collects replies as before.' }
  }
} catch { Write-Warning "Could not set or check ARR response buffering: $($_.Exception.Message). Pushed replies stay off." }
$lines = @(Get-Content -LiteralPath $envFile)
$current = ($lines | Where-Object { $_ -match '^\s*ENGAGE_TURN_PUSH\s*=' } | Select-Object -Last 1)
$currentValue = if ($current) { ($current -split '=',2)[1].Trim().ToLowerInvariant() } else { 'off' }
if ($currentValue -ne $push) {
  $kept = @($lines | Where-Object { $_ -notmatch '^\s*ENGAGE_TURN_PUSH\s*=' })
  Set-Content -LiteralPath $envFile -Value ($kept + "ENGAGE_TURN_PUSH=$push") -Encoding ASCII
  Restart-Service -Name $ServiceName
  $ready = $false
  for ($attempt = 0; $attempt -lt 30 -and !$ready; $attempt++) {
    Start-Sleep -Seconds 2
    try { $ready = (Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$Port/api/health/ready" -TimeoutSec 3).StatusCode -eq 200 } catch { }
  }
  if (!$ready) { throw "The API did not become ready after setting ENGAGE_TURN_PUSH=$push. Check the logs." }
}
Write-Host "Pushed chat replies: $push (ENGAGE_TURN_PUSH in $envFile)."
