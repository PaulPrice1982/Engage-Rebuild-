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
# Audit M-RC21-5: the .env holds SQL and SMTP secrets that may contain any character (accented letters, the pound sign), so it
# is never read or written through a text encoding (Get-Content and Set-Content use the ANSI code page or ASCII on
# Windows PowerShell 5.1 and replaced them with ?). The file's bytes are mapped one to one onto characters with
# Latin-1 (code page 28591, every byte value 0 to 255 is one character and back), so UTF-8 with or without a BOM,
# CRLF or LF, and every other line come back byte for byte. Only lines matching $pushLine (ASCII) are changed; a new
# line is added with the file's own line ending when there is none.
$pushLine = '^[ \t]*ENGAGE_TURN_PUSH[ \t]*=[^\r\n]*'
$bytewise = [Text.Encoding]::GetEncoding(28591)
$text = $bytewise.GetString([IO.File]::ReadAllBytes($envFile))
$found = [regex]::Matches($text, $pushLine, 'Multiline')
$currentValue = if ($found.Count -gt 0) { ($found[$found.Count - 1].Value -split '=',2)[1].Trim().Trim("'").Trim('"').ToLowerInvariant() } else { 'off' }
if ($currentValue -ne $push) {
  if ($found.Count -gt 0) { $text = [regex]::Replace($text, $pushLine, "ENGAGE_TURN_PUSH=$push", 'Multiline') }
  else {
    $newline = if ($text.Contains("`r`n")) { "`r`n" } else { "`n" }
    if ($text.Length -gt 0 -and !$text.EndsWith("`n")) { $text += $newline }
    $text += "ENGAGE_TURN_PUSH=$push$newline"
  }
  [IO.File]::WriteAllBytes($envFile, $bytewise.GetBytes($text))
  Restart-Service -Name $ServiceName
  $ready = $false
  for ($attempt = 0; $attempt -lt 30 -and !$ready; $attempt++) {
    Start-Sleep -Seconds 2
    try { $ready = (Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$Port/api/health/ready" -TimeoutSec 3).StatusCode -eq 200 } catch { }
  }
  if (!$ready) { throw "The API did not become ready after setting ENGAGE_TURN_PUSH=$push. Check the logs." }
}
Write-Host "Pushed chat replies: $push (ENGAGE_TURN_PUSH in $envFile)."
